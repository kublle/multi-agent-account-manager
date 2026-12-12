package com.ldjx.accountmanager

import android.annotation.SuppressLint
import android.app.Activity
import android.content.MutableContextWrapper
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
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
object GroupWebViewPool {
    private const val MAX_POOL = 4
    private const val IDLE_TIMEOUT_MS = 5 * 60_000L

    private class Entry(val view: WebView) {
        @Volatile var lastUsedMs: Long = SystemClock.elapsedRealtime()
        @Volatile var pageReady: Boolean = false
        @Volatile var allowedHosts: List<String> = emptyList()
        @Volatile var autoApprove: Boolean = false
        val lock = Semaphore(1)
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

    private fun destroyEntry(entry: Entry) {
        runCatching {
            (entry.view.parent as? ViewGroup)?.removeView(entry.view)
            entry.view.stopLoading()
            entry.view.destroy()
        }
    }

    private fun trimLocked(keepKey: String) {
        val now = SystemClock.elapsedRealtime()
        val sorted = pool.entries.sortedBy { it.value.lastUsedMs }
        for ((k, entry) in sorted) {
            if (k == keepKey) continue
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
                if (result == null) {
                    callback(null, currentUrl(entry), "页面脚本执行超时")
                } else {
                    callback(result, currentUrl(entry), null)
                }
            } catch (t: Throwable) {
                callback(null, null, "后台 WebView 执行失败: ${t.message ?: "unknown"}")
            } finally {
                entry.lock.release()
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
        mainHandler.post {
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
                wv.visibility = View.INVISIBLE
                wv.isFocusable = false
                wv.isFocusableInTouchMode = false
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

                    override fun onPageFinished(view: WebView, url: String?) {
                        entryRef[0]?.pageReady = true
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
        latch.await(10, TimeUnit.SECONDS)
        return created
    }

    private fun attach(activity: Activity, wv: WebView) {
        runCatching {
            if (activity.isFinishing || activity.isDestroyed) return
            // Activity 重建后旧 baseContext 已销毁，复用池页面前先重绑当前 Activity
            (wv.context as? MutableContextWrapper)?.baseContext = activity
            if (wv.parent != null) return
            val decor = activity.window?.decorView as? ViewGroup ?: return
            val container = FrameLayout(activity)
            container.layoutParams = FrameLayout.LayoutParams(1, 1)
            container.alpha = 0f
            container.isClickable = false
            container.isFocusable = false
            wv.layoutParams = FrameLayout.LayoutParams(360, 640)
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
        val deadline = SystemClock.elapsedRealtime() + timeoutMs.coerceAtLeast(15_000L)
        while (SystemClock.elapsedRealtime() < deadline) {
            if (entry.pageReady) {
                // 页面刚加载完，给 SPA 一点启动时间
                Thread.sleep(800)
                return null
            }
            Thread.sleep(200)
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
