package com.ldjx.accountmanager

import android.annotation.SuppressLint
import android.app.Activity
import android.content.MutableContextWrapper
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.MotionEvent
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/**
 * 后台 WebView 池：群聊里网页 Agent 账号成员自动发/收消息用。
 * 每个账号一个隐藏 WebView（MULTI_PROFILE 隔离登录态），挂在当前 Activity
 * decorView 的 1x1 透明容器里，避免 JS 定时器被节流。
 */
/** 全屏透明容器：触摸必须穿透，否则后台页盖住主界面、点击全被吃掉，像卡死。 */
private class TouchThroughLayout(context: android.content.Context) : FrameLayout(context) {
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean = false
    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean = false
    override fun onTouchEvent(ev: MotionEvent): Boolean = false
}

object GroupWebViewPool : android.content.ComponentCallbacks2 {
    private const val MAX_POOL = 2
    private const val IDLE_TIMEOUT_MS = 5 * 60_000L

    private class Entry(val view: WebView) {
        @Volatile var lastUsedMs: Long = SystemClock.elapsedRealtime()
        @Volatile var pageReady: Boolean = false
        @Volatile var allowedHosts: List<String> = emptyList()
        @Volatile var autoApprove: Boolean = false
        val lock = Semaphore(1)
        @Volatile var busy: Boolean = false
    }

    private val pool = ConcurrentHashMap<String, Entry>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newCachedThreadPool()

    private fun key(providerId: String, uuid: String) = "$providerId:$uuid"

    fun release(uuid: String) {
        val keys = pool.keys.filter { it.endsWith(":$uuid") }
        for (k in keys) {
            pool.remove(k)?.let { entry ->
                mainHandler.post { destroyEntry(entry) }
            }
        }
    }

    fun releaseAll() {
        val entries = pool.values.toList()
        pool.clear()
        mainHandler.post { entries.forEach { destroyEntry(it) } }
    }

    private fun flushCookies(view: WebView) {
        // 登录态及时落盘：进程被杀/崩溃后 cookie 不丢，账号不退出。
        runCatching {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                WebViewCompat.getProfile(view).cookieManager.flush()
            }
        }
    }

    private fun destroyEntry(entry: Entry) {
        runCatching {
            flushCookies(entry.view)
            val parent = entry.view.parent as? ViewGroup
            parent?.removeView(entry.view)
            (parent?.parent as? ViewGroup)?.removeView(parent)
            entry.view.stopLoading()
            entry.view.destroy()
        }
    }

    private val idleHandler = Handler(Looper.getMainLooper())

    /** 空闲 90 秒销毁后台页（profile 登录态已落盘，重开只是重新加载），防内存常驻。 */
    private fun scheduleIdleDestroy(k: String, entry: Entry) {
        idleHandler.postDelayed({
            if (!entry.busy &&
                SystemClock.elapsedRealtime() - entry.lastUsedMs >= 90_000L &&
                pool.remove(k, entry)
            ) {
                CrashLog.log("GroupWebViewPool idle destroy $k")
                destroyEntry(entry)
            }
        }, 95_000L)
    }

    @Volatile private var callbacksRegistered = false
    private fun registerTrimCallbacks(activity: Activity) {
        if (callbacksRegistered) return
        callbacksRegistered = true
        runCatching { activity.applicationContext.registerComponentCallbacks(this) }
    }

    override fun onTrimMemory(level: Int) = onTrimMemoryInternal(level)
    override fun onLowMemory() = onTrimMemoryInternal(
        android.content.ComponentCallbacks2.TRIM_MEMORY_COMPLETE
    )
    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {}

    /** 系统内存吃紧时释放空闲后台页，避免整个进程被杀。 */
    private fun onTrimMemoryInternal(level: Int) {
        if (level < android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) return
        CrashLog.log("GroupWebViewPool trimMemory level=$level pool=${pool.size}")
        val now = SystemClock.elapsedRealtime()
        for ((k, entry) in pool.entries.toList()) {
            val idle = !entry.busy && now - entry.lastUsedMs > 10_000L
            if (idle && pool.remove(k, entry)) {
                mainHandler.post { destroyEntry(entry) }
            }
        }
    }

    private fun trimLocked(keepKey: String) {
        val now = SystemClock.elapsedRealtime()
        val sorted = pool.entries.sortedBy { it.value.lastUsedMs }
        for ((k, entry) in sorted) {
            if (k == keepKey || entry.busy) continue
            if (pool.size <= MAX_POOL && now - entry.lastUsedMs < IDLE_TIMEOUT_MS) break
            if (pool.remove(k, entry)) {
                mainHandler.post { destroyEntry(entry) }
            }
        }
    }

    /**
     * 在指定账号的后台 WebView 里执行 script，script 应返回 JSON 字符串。
     * 回调在后台线程触发：(resultJson, currentUrl, error)
     */
    fun eval(
        activity: Activity,
        providerId: String,
        uuid: String,
        entryUrl: String,
        allowedHosts: List<String>,
        script: String,
        timeoutMs: Long,
        autoApprove: Boolean = false,
        callback: (String?, String?, String?) -> Unit,
    ) {
        registerTrimCallbacks(activity)
        ioExecutor.execute {
          try {
            val k = key(providerId, uuid)
            val entry = pool[k] ?: run {
                val created = createEntry(activity, uuid)
                if (created == null) {
                    callback(null, null, "创建后台 WebView 失败（设备可能不支持 MULTI_PROFILE）")
                    return@execute
                }
                val prev = pool.putIfAbsent(k, created)
                if (prev != null) {
                    mainHandler.post { destroyEntry(created) }
                    prev
                } else {
                    created
                }
            }
            if (!entry.lock.tryAcquire(timeoutMs, TimeUnit.MILLISECONDS)) {
                callback(null, null, "该账号正在处理上一条消息，请稍后重试")
                return@execute
            }
            entry.busy = true
            try {
                entry.allowedHosts = allowedHosts
                entry.autoApprove = autoApprove
                entry.lastUsedMs = SystemClock.elapsedRealtime()
                trimLocked(k)
                val readyError = ensurePageReady(activity, entry, entryUrl, allowedHosts, timeoutMs)
                if (readyError != null) {
                    callback(null, currentUrl(entry), readyError)
                    return@execute
                }
                val wrapped = AutoApproveScript.script(autoApprove) + "\n" + script
                val result = evalOnMain(entry, wrapped, timeoutMs)
                entry.lastUsedMs = SystemClock.elapsedRealtime()
                mainHandler.post { flushCookies(entry.view) }
                if (result == null) {
                    callback(null, currentUrl(entry), "页面脚本执行超时")
                } else {
                    callback(result, currentUrl(entry), null)
                }
            } catch (t: Throwable) {
                callback(null, null, "后台 WebView 执行失败: ${t.message ?: "unknown"}")
            } finally {
                entry.busy = false
                entry.lock.release()
                scheduleIdleDestroy(k, entry)
            }
          } catch (t: Throwable) {
            // 池创建/锁等待等异常也不能让回调悬空或冒泡崩溃
            callback(null, null, "后台 WebView 执行失败: ${t.message ?: t.javaClass.simpleName}")
          }
        }
    }

    private fun currentUrl(entry: Entry): String? {
        val latch = java.util.concurrent.CountDownLatch(1)
        var url: String? = null
        mainHandler.post {
            url = runCatching { entry.view.url }.getOrNull()
            latch.countDown()
        }
        latch.await(2, TimeUnit.SECONDS)
        return url
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createEntry(activity: Activity, uuid: String): Entry? {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return null
        val latch = java.util.concurrent.CountDownLatch(1)
        var created: Entry? = null
        val cancelled = java.util.concurrent.atomic.AtomicBoolean(false)
        mainHandler.post {
            if (cancelled.get()) { latch.countDown(); return@post }
            try {
                val wv = WebView(MutableContextWrapper(activity.applicationContext))
                WebViewCompat.setProfile(wv, uuid)
                if (WebViewCompat.getProfile(wv).name != uuid) {
                    wv.destroy()
                    latch.countDown()
                    return@post
                }
                (wv.context as MutableContextWrapper).baseContext = activity
                runCatching {
                    val cm = WebViewCompat.getProfile(wv).cookieManager
                    cm.setAcceptCookie(true)
                    cm.setAcceptThirdPartyCookies(wv, true)
                }
                wv.settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    databaseEnabled = true
                    setSupportMultipleWindows(false)
                    javaScriptCanOpenWindowsAutomatically = false
                    allowFileAccess = false
                    allowContentAccess = false
                    mediaPlaybackRequiresUserGesture = false
                    mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                    // 与前台账号页一致：去掉 wv 标记，避免站点识别为内嵌 WebView 而降级/拦截
                    userAgentString = userAgentString
                        .replace("; wv)", ")")
                        .replace(Regex("Version/\\d+(?:\\.\\d+)*\\s+"), "")
                }
                // 必须 VISIBLE + 真实尺寸：INVISIBLE/1x1 容器会让页面 visibilityState=hidden、
                // CSS 视口只有 ~120px，SPA 输入框不渲染或尺寸过小，群聊找不到输入框。
                // 靠容器 alpha=0 隐藏，不挡触摸（容器不可点击、子视图不抢焦点）。
                wv.visibility = View.VISIBLE
                wv.alpha = 0f
                wv.isFocusable = false
                wv.isFocusableInTouchMode = false
                if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                    runCatching {
                        WebViewCompat.addDocumentStartJavaScript(wv, BACKGROUND_BOOT_SCRIPT, setOf("*"))
                    }
                }
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    runCatching {
                        wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
                    }
                }
                wv.webChromeClient = android.webkit.WebChromeClient()
                val entryRef = arrayOfNulls<Entry>(1)
                wv.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        view: WebView,
                        request: WebResourceRequest,
                    ): Boolean {
                        val scheme = request.url?.scheme?.lowercase() ?: ""
                        if (scheme !in setOf("http", "https", "about", "blob", "data")) return true
                        if (!request.isForMainFrame) return false
                        val hosts = entryRef[0]?.allowedHosts ?: emptyList()
                        if (hosts.isEmpty()) return false
                        return !AccountSessionCoordinator.hostMatchesAllowed(request.url, hosts) &&
                            !AccountSessionCoordinator.isGoogleOAuthHost(request.url)
                    }

                    override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                        entryRef[0]?.pageReady = false
                    }

                    override fun onPageFinished(view: WebView, url: String?) {
                        entryRef[0]?.pageReady = true
                        flushCookies(view)
                        val enabled = entryRef[0]?.autoApprove ?: false
                        runCatching {
                            view.evaluateJavascript(AppBannerGuardScript.SCRIPT, null)
                            view.evaluateJavascript(AutoApproveScript.script(enabled), null)
                        }
                    }

                    override fun onRenderProcessGone(
                        view: WebView,
                        detail: RenderProcessGoneDetail,
                    ): Boolean {
                        CrashLog.log("GroupWebView renderProcessGone crashed=${detail.didCrash()}")
                        val e = entryRef[0]
                        if (e != null) {
                            pool.entries.removeIf { it.value === e }
                            destroyEntry(e)
                        }
                        return true
                    }
                }
                val entry = Entry(wv)
                entryRef[0] = entry
                attach(activity, wv)
                created = entry
            } catch (t: Throwable) {
                created = null
            } finally {
                latch.countDown()
            }
        }
        if (!latch.await(10, TimeUnit.SECONDS)) {
            cancelled.set(true)
            CrashLog.log("GroupWebViewPool createEntry timeout")
            return null
        }
        return created
    }

    private fun attach(activity: Activity, wv: WebView) {
        runCatching {
            if (activity.isFinishing || activity.isDestroyed) return
            // Activity 重建后旧 baseContext 已销毁，复用池页面前先重绑当前 Activity
            (wv.context as? MutableContextWrapper)?.baseContext = activity
            val decor = activity.window?.decorView as? ViewGroup ?: return
            val parent = wv.parent as? ViewGroup
            if (parent != null) {
                // 已挂在当前 decor 下就不用动；挂在旧 Activity 上要摘下来重挂
                var node: View? = parent
                var inCurrent = false
                while (node != null) {
                    if (node === decor) { inCurrent = true; break }
                    node = node.parent as? View
                }
                if (inCurrent) return
                (parent.parent as? ViewGroup)?.removeView(parent)
                parent.removeView(wv)
            }
            val container = TouchThroughLayout(activity)
            container.layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            container.alpha = 0f
            container.isClickable = false
            container.isFocusable = false
            wv.isClickable = false
            wv.isLongClickable = false
            wv.layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            container.addView(wv)
            decor.addView(container)
        }
    }

    private fun ensurePageReady(
        activity: Activity,
        entry: Entry,
        entryUrl: String,
        allowedHosts: List<String>,
        timeoutMs: Long,
    ): String? {
        val url = currentUrl(entry)
        val uri = url?.let { Uri.parse(it) }
        val onAllowedPage = uri != null &&
            AccountSessionCoordinator.hostMatchesAllowed(uri, allowedHosts)
        mainHandler.post { attach(activity, entry.view) }
        if (onAllowedPage && entry.pageReady) return null
        if (!onAllowedPage) {
            entry.pageReady = false
            mainHandler.post { runCatching { entry.view.loadUrl(entryUrl) } }
        }
        val deadline = SystemClock.elapsedRealtime() + timeoutMs.coerceAtLeast(20_000L)
        var finishedAt = 0L
        while (SystemClock.elapsedRealtime() < deadline) {
            if (entry.pageReady) {
                if (finishedAt == 0L) finishedAt = SystemClock.elapsedRealtime()
                // 等 SPA 真正渲染出输入框/登录框再注入，不能只等 onPageFinished
                val probe = evalOnMain(
                    entry,
                    "(function(){try{var els=document.querySelectorAll('textarea,[contenteditable=\"true\"],[role=\"textbox\"],input[type=\"password\"],input[type=\"email\"]');" +
                        "for(var i=0;i<els.length;i++){var r=els[i].getBoundingClientRect();" +
                        "if(r.width>40&&r.height>12)return 'ui';}" +
                        "return document.readyState==='complete'?'complete':'loading';}catch(e){return 'err';}})()",
                    3_000L,
                )
                if (probe == "ui") return null
                // 无输入框的页面（落地页等）等满 6 秒也放行，交给发送脚本判定登录态
                if (SystemClock.elapsedRealtime() - finishedAt > 6_000L) return null
            }
            Thread.sleep(300)
        }
        return "账号页面加载超时，请先打开该账号确认已登录"
    }

    private fun evalOnMain(entry: Entry, script: String, timeoutMs: Long): String? {
        val latch = java.util.concurrent.CountDownLatch(1)
        var result: String? = null
        mainHandler.post {
            try {
                entry.view.evaluateJavascript(script) { value ->
                    result = decodeJsString(value)
                    latch.countDown()
                }
            } catch (t: Throwable) {
                latch.countDown()
            }
        }
        val ok = latch.await(timeoutMs.coerceAtLeast(5_000L), TimeUnit.MILLISECONDS)
        return if (ok) result else null
    }

    // 文档开始注入：伪装可见 + rAF 兜底，避免隐藏页面 SPA 启动卡死、输入框不渲染
    private const val BACKGROUND_BOOT_SCRIPT = """
        (() => {
          try {
            Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
            Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
          } catch (_) {}
          try {
            if (!window.__maamRafInstalled) {
              window.__maamRafInstalled = true;
              const origRaf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : null;
              if (origRaf) {
                window.requestAnimationFrame = (cb) => {
                  let fired = false;
                  const id = origRaf((ts) => { if (!fired) { fired = true; cb(ts); } });
                  setTimeout(() => { if (!fired) { fired = true; cb(performance.now()); } }, 50);
                  return id;
                };
              }
            }
          } catch (_) {}
        })();
    """

    /** evaluateJavascript 返回 JSON 编码的字符串，这里解一层。 */
    private fun decodeJsString(raw: String?): String? {
        if (raw == null || raw == "null") return null
        return try {
            org.json.JSONTokener(raw).nextValue()?.toString()
        } catch (t: Throwable) {
            raw
        }
    }
}
