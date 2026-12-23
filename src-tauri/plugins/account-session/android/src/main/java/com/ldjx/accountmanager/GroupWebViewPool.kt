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
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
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
 * decorView 的透明容器里（真实屏幕尺寸，够 SPA 渲染输入框），避免 JS
 * 定时器被节流。落定后不 onPause（暂停与导航竞态会停在 about:blank），
 * 空闲 5 分钟销毁（期间复用免冷加载，保活见 IDLE_TIMEOUT_MS 注释）。
 */
/** 全屏透明容器：触摸必须穿透，否则后台页盖住主界面、点击全被吃掉，像卡死。 */
private class TouchThroughLayout(context: android.content.Context) : FrameLayout(context) {
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean = false
    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean = false
    override fun onTouchEvent(ev: MotionEvent): Boolean = false
}

object GroupWebViewPool : android.content.ComponentCallbacks2 {
    private const val MAX_POOL = 2
    // 保活（稳定性清单第 5 项）：空闲保留 5 分钟（原 3 分钟，再早 30 秒）。
    // 追问/队长汇总/切回常用账号的间隔常超 3 分钟，原设定每轮冷加载+
    // 登录校验重走一遍，是延迟/像连不上的主因之一。池上限仍 2 页不放大
    // （驻留页+后台池+主界面多全屏 WebView 同存是真机卡死主因，见插件层
    // 群聊前 clearAll），内存吃紧时 onTrimMemory 仍释放空闲 >10 秒的页，
    // 低内存设备不额外常驻；每账号独立 profile 隔离不变，登录态落盘不变。
    private const val IDLE_TIMEOUT_MS = 300_000L
    // 后台页尺寸上限（px）：用真实屏幕尺寸。曾用 800x1200dp，换算后远超
    // 屏幕（2200x3300px 级），合成/渲染压力大且页面可能空白。
    private const val BG_MAX_WIDTH_PX = 1080
    private const val BG_MAX_HEIGHT_PX = 1920

    private class Entry(
        val view: WebView,
        val providerId: String,
        val poolKey: String,
    ) {
        @Volatile var lastUsedMs: Long = SystemClock.elapsedRealtime()
        @Volatile var pageReady: Boolean = false
        @Volatile var loading: Boolean = false
        @Volatile var loadStartedAtMs: Long = 0L
        @Volatile var allowedHosts: List<String> = emptyList()
        @Volatile var autoApprove: Boolean = false
        val lock = Semaphore(1)
        @Volatile var busy: Boolean = false
        // 在途保护（WorkBuddy/星辰连不上修复）：发送成功到轮询落定整轮
        // 标记，busy 只覆盖单次 eval、发送与轮询之间有空窗，池淘汰/内存
        // 回收曾把等回复的页当空闲页销毁，任务上下文随之丢失。
        @Volatile var inFlightUntilMs: Long = 0L
        @Volatile var lastUrl: String? = null
        fun inFlight(): Boolean =
            SystemClock.elapsedRealtime() < inFlightUntilMs
        @Volatile var pendingRelease: Boolean = false
        // 鸿蒙兼容：保险库切换后该页页面状态已与共享 Cookie jar 不一致，
        // 下次使用必须整页重载，不能复用旧账号页面状态。
        @Volatile var compatNeedsReload: Boolean = false
        @Volatile var activeEvalLatch: java.util.concurrent.CountDownLatch? = null
        @Volatile var idleRunnable: Runnable? = null
        val destroyed = java.util.concurrent.atomic.AtomicBoolean(false)
    }

    private val pool = ConcurrentHashMap<String, Entry>()
    // 渲染进程被系统回收时记住在途会话 URL：下一轮 poll 重建 WebView 后
    // 回到原任务页抓回复，而不是只回平台入口页导致锚点丢失。
    private val recoverUrlByKey = ConcurrentHashMap<String, String>()
    // 鸿蒙兼容模式：共享 Cookie jar 下群聊串行执行，切换账号时换保险库，
    // 保证同平台多账号不串号（代价是不能真并行）。
    private val compatLock = Semaphore(1)
    // 整轮锁：一位成员从发送到回复落定（done/error）期间，保险库不许
    // 切给另一位成员。旧逻辑只锁单次 eval，发送与轮询之间另一位切走
    // Cookie 并销毁旧页，轮询只能抓回旧历史（鸿蒙串号主因）。
    @Volatile private var compatTurnKey: String? = null
    @Volatile private var compatTurnUntilMs: Long = 0L
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newCachedThreadPool()

    private fun key(providerId: String, uuid: String) = "$providerId:$uuid"

    fun release(uuid: String) {
        val keys = pool.keys.filter { it.endsWith(":$uuid") }
        for (k in keys) {
            pool.remove(k)?.let { releaseEntry(it) }
        }
    }

    /** 鸿蒙兼容：前台打开账号前清掉同平台后台页，防共享 jar 切换后旧页串号。 */
    fun releaseProvider(providerId: String) {
        if (!CompatCookieVault.isCompatMode()) return
        for ((k, e) in pool.entries.toList()) {
            if (e.providerId == providerId && pool.remove(k, e)) {
                CrashLog.log("GroupWebViewPool compat releaseProvider $k")
                mainHandler.post { destroyEntry(e) }
            }
        }
    }

    fun releaseAll() {
        val entries = pool.values.toList()
        pool.clear()
        entries.forEach { releaseEntry(it) }
    }

    /** busy 时延迟销毁：等当前 eval 落定（finally）或重试到期再销毁，不中途拆页。 */
    private fun releaseEntry(entry: Entry, attempt: Int = 0) {
        entry.pendingRelease = true
        entry.idleRunnable?.let { idleHandler.removeCallbacks(it) }
        entry.idleRunnable = null
        if ((!entry.busy && !entry.inFlight()) || attempt >= 30) {
            mainHandler.post { destroyEntry(entry) }
            return
        }
        mainHandler.postDelayed({ releaseEntry(entry, attempt + 1) }, 1_000L)
    }

    private fun flushCookies(view: WebView) {
        // 登录态及时落盘：进程被杀/崩溃后 cookie 不丢，账号不退出。
        runCatching {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                WebViewCompat.getProfile(view).cookieManager.flush()
            } else {
                CookieManager.getInstance().flush()
            }
        }
    }

    private fun destroyEntry(entry: Entry) {
        if (!entry.destroyed.compareAndSet(false, true)) return
        entry.idleRunnable?.let { idleHandler.removeCallbacks(it) }
        entry.idleRunnable = null
        runCatching {
            // 销毁前先 flush 登录态落盘，再停加载/销毁。
            flushCookies(entry.view)
            val view = entry.view
            val parent = view.parent as? ViewGroup
            parent?.removeView(view)
            (parent?.parent as? ViewGroup)?.removeView(parent)
            view.stopLoading()
            runCatching { view.loadUrl("about:blank") }
            runCatching { view.clearHistory() }
            runCatching { view.removeAllViews() }
            // 鸿蒙 WebView 刚脱离窗口立刻 destroy 易 native 闪退：延后一帧再销毁，
            // 期间 view 已脱离界面、不再渲染，安全且不影响登录态（已 flush）。
            mainHandler.postDelayed({ runCatching { view.destroy() } }, 350L)
        }
    }

    private val idleHandler = Handler(Looper.getMainLooper())

    /** 空闲 5 分钟销毁后台页（profile 登录态已落盘，重开只是重新加载），防内存常驻。
     *  单例调度：重复调用先取消旧任务，不堆积多个定时器。 */
    private fun scheduleIdleDestroy(k: String, entry: Entry) {
        entry.idleRunnable?.let { idleHandler.removeCallbacks(it) }
        val runnable = object : Runnable {
            override fun run() {
                if (entry.destroyed.get() || entry.pendingRelease) return
                val idleMs = SystemClock.elapsedRealtime() - entry.lastUsedMs
                if (entry.busy || entry.inFlight() || idleMs < IDLE_TIMEOUT_MS) {
                    // 还在忙/刚用过：顺延到真正空闲满 5 分钟再判。
                    idleHandler.postDelayed(this, (IDLE_TIMEOUT_MS - idleMs).coerceIn(1_000L, IDLE_TIMEOUT_MS))
                    return
                }
                if (pool.remove(k, entry)) {
                    CrashLog.log("GroupWebViewPool idle destroy $k")
                    destroyEntry(entry)
                }
            }
        }
        entry.idleRunnable = runnable
        idleHandler.postDelayed(runnable, IDLE_TIMEOUT_MS)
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
            // 鸿蒙内存吃紧时不等 10 秒，空闲后台页立即释放保主进程（在途页仍保护）。
            val idleMs = if (CompatCookieVault.isCompatMode()) 0L else 10_000L
            val idle = !entry.busy && !entry.inFlight() && now - entry.lastUsedMs > idleMs
            if (idle && pool.remove(k, entry)) {
                mainHandler.post { destroyEntry(entry) }
            }
        }
    }

    private fun trimLocked(keepKey: String) {
        val now = SystemClock.elapsedRealtime()
        val sorted = pool.entries.sortedBy { it.value.lastUsedMs }
        for ((k, entry) in sorted) {
            // 在途页绝不淘汰，哪怕池暂时超上限：拆掉等回复的页等于丢任务。
            if (k == keepKey || entry.busy || entry.inFlight()) continue
            // 鸿蒙兼容模式后台池只留 1 页：多全屏 WebView 同存是鸿蒙被系统杀进程（闪退）主因，
            // 兼容模式本来串行切换，留 1 页不丢功能、只多一次重载。
            val cap = if (CompatCookieVault.isCompatMode()) 1 else MAX_POOL
            if (pool.size <= cap && now - entry.lastUsedMs < IDLE_TIMEOUT_MS) break
            if (pool.remove(k, entry)) {
                CrashLog.log("GroupWebViewPool trim evict $k url=${entry.lastUrl}")
                mainHandler.post { destroyEntry(entry) }
            }
        }
    }

    // 正在预热的账号 key，防重复预热在 eval 锁上排队堆积。
    private val prewarming = ConcurrentHashMap.newKeySet<String>()

    /**
     * 预热入口（稳定性清单第 5 项）：提前把常用账号页加载进池，
     * 之后群聊 eval 直接复用，免冷加载+登录校验重走。
     * 安全边界：
     * - 池满（MAX_POOL）且该账号不在池中时直接跳过，不为预热挤掉在用页；
     * - 鸿蒙兼容模式（共享 Cookie jar）不预热：预热会切保险库，
     *   可能扰动前台正在用的账号会话，兼容模式只在真发消息时串行切换；
     * - providerId/uuid/entryUrl 任一为空跳过；同账号重复预热去重；
     * - 只加载页面不发消息（无操作脚本），登录态仍按 profile 隔离落盘。
     * 调用方应在打开群聊/选中常用成员时提前调用；当前未接前端调用，
     * 接线前不产生任何行为变化（未真机验证）。
     */
    fun prewarm(
        activity: Activity,
        providerId: String,
        uuid: String,
        entryUrl: String,
        allowedHosts: List<String>,
        autoApprove: Boolean = false,
    ) {
        if (providerId.isBlank() || uuid.isBlank() || entryUrl.isBlank()) return
        if (CompatCookieVault.isCompatMode()) return
        val k = key(providerId, uuid)
        val existing = pool[k]
        if (existing == null && pool.size >= MAX_POOL) return
        if (existing != null && existing.pageReady && !existing.loading && !existing.busy) {
            // 已热：只续命空闲计时，不重复加载。
            existing.lastUsedMs = SystemClock.elapsedRealtime()
            scheduleIdleDestroy(k, existing)
            return
        }
        if (!prewarming.add(k)) return
        CrashLog.log("GroupWebViewPool prewarm $k")
        eval(
            activity = activity,
            providerId = providerId,
            uuid = uuid,
            entryUrl = entryUrl,
            allowedHosts = allowedHosts,
            script = "(function(){return 'warm';})()",
            timeoutMs = 25_000L,
            autoApprove = autoApprove,
        ) { _, _, _ -> prewarming.remove(k) }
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
          val compat = CompatCookieVault.isCompatMode()
          var compatHeld = false
          try {
            if (compat) {
                // 整轮等待：别人在途整轮未落定时排队，不切保险库。
                val myKey = key(providerId, uuid)
                val waitDeadline = SystemClock.elapsedRealtime() + maxOf(timeoutMs, 190_000L)
                while (true) {
                    val owner = compatTurnKey
                    if (owner == null || owner == myKey ||
                        SystemClock.elapsedRealtime() > compatTurnUntilMs) break
                    if (SystemClock.elapsedRealtime() > waitDeadline) {
                        callback(null, null, "兼容模式下上一位成员回复未落定，请稍后重试")
                        return@execute
                    }
                    Thread.sleep(300)
                }
                compatHeld = compatLock.tryAcquire(timeoutMs, TimeUnit.MILLISECONDS)
                if (!compatHeld) {
                    callback(null, null, "兼容模式下群聊串行处理中，请稍后重试")
                    return@execute
                }
                val prevActive = CompatCookieVault.activeUuid(activity, providerId)
                if (prevActive != null && prevActive != uuid) {
                    // 同平台其他账号的后台页必须先销毁：共享 Cookie jar
                    // 一切换，旧页的定时器/fetch 会带着新账号 Cookie
                    // 继续跑，是鸿蒙串号/掉登录的主因。
                    for ((k0, e0) in pool.entries.toList()) {
                        if (e0.providerId == providerId && k0 != key(providerId, uuid)) {
                            if (pool.remove(k0, e0)) {
                                CrashLog.log("GroupWebViewPool compat purge $k0")
                                mainHandler.post { destroyEntry(e0) }
                            }
                        }
                    }
                    pool[key(providerId, uuid)]?.compatNeedsReload = true
                }
                runOnMainSync {
                    CompatCookieVault.activate(activity, providerId, uuid, entryUrl, allowedHosts)
                }
            }
            val k = key(providerId, uuid)
            pool[k]?.let { stale ->
                if (stale.destroyed.get()) pool.remove(k, stale)
            }
            val entry = pool[k] ?: run {
                val created = createEntry(activity, providerId, uuid, k)
                if (created == null) {
                    callback(null, null, "创建后台 WebView 失败，请重试")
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
            // 发送脚本（含 __maamGroupJobs 且非轮询标记）起整轮保护 200 秒
            // （覆盖 Rust 侧 180 秒轮询 deadline）；轮询/同步抓取续期，
            // 落定（done/error/needs_auth）或发送失败时解除。
            val isPollScript = script.contains("/*__maamGroupPoll__*/")
            val isSendScript = script.contains("__maamGroupJobs") && !isPollScript
            if (compat && isSendScript) {
                compatTurnKey = k
                compatTurnUntilMs = SystemClock.elapsedRealtime() + 200_000L
            }
            // 渲染进程回收后新建的页 inFlight 为空，poll 本身就是在途轮次，
            // 必须重新建立整轮保护，后续恢复 sync 才能续期不被池淘汰。
            if (isSendScript || isPollScript || entry.inFlight()) {
                entry.inFlightUntilMs = SystemClock.elapsedRealtime() + 200_000L
            }
            try {
                entry.allowedHosts = allowedHosts
                entry.autoApprove = autoApprove
                entry.lastUsedMs = SystemClock.elapsedRealtime()
                trimLocked(k)
                // 同步恢复+挂载后再导航：异步 post 会与 loadUrl 竞态，
                // 页面可能在暂停/未挂载状态下开始加载而停在 about:blank。
                runOnMainSync {
                    // 保活复用：只 onResume+重挂，不重建不重载（页面/登录态都在）；
                    // 混合内容按平台重刷，池中旧页也跟上策略（下一次导航起生效）。
                    runCatching {
                        entry.view.settings.mixedContentMode =
                            MixedContentPolicy.modeFor(entry.providerId)
                    }
                    runCatching { entry.view.onResume() }
                    attach(activity, entry.view)
                }
                // poll 阶段跳过 ensurePageReady：任务上下文就在当前页，
                // 每 2 秒轮询再等页面就绪只会把 poll 拖到超时/卡死；
                // 页面若已刷新，poll 脚本自己会报任务上下文丢失。
                val isPoll = script.contains("/*__maamGroupPoll__*/")
                val evalStartedAt = SystemClock.elapsedRealtime()
                val recoverUrl = recoverUrlByKey[k]
                val effectiveEntryUrl = if (!recoverUrl.isNullOrBlank()) recoverUrl else entryUrl
                val readyError = if (isPoll && recoverUrl.isNullOrBlank()) {
                    null
                } else {
                    // 预留 5 秒给发送脚本本身，避免 ensure 吃满预算后桥超时竞态。
                    // 渲染进程回收后的 poll 也要先回原会话页，再执行恢复抓取。
                    ensurePageReady(activity, entry, effectiveEntryUrl, allowedHosts, (timeoutMs - 5_000L).coerceAtLeast(5_000L))
                }
                if (readyError == null && !recoverUrl.isNullOrBlank()) {
                    recoverUrlByKey.remove(k, recoverUrl)
                }
                if (readyError != null) {
                    callback(null, currentUrl(entry), readyError)
                    return@execute
                }
                val wrapped = AutoApproveScript.script(autoApprove) + "\n" + script
                val scriptBudgetMs = (timeoutMs - (SystemClock.elapsedRealtime() - evalStartedAt)).coerceIn(3_000L, timeoutMs)
                val result = evalOnMain(entry, wrapped, scriptBudgetMs)
                entry.lastUsedMs = SystemClock.elapsedRealtime()
                if (result != null) {
                    val terminal = result.contains("\"state\":\"done\"") ||
                        result.contains("\"state\":\"error\"") ||
                        result.contains("\"state\":\"needs_auth\"") ||
                        (isSendScript && result.contains("\"ok\":false"))
                    // 上下文丢失后 Rust 还在恢复轮询抓回复，保护不能解除。
                    if (terminal && !result.contains("任务上下文已丢失")) {
                        entry.inFlightUntilMs = 0L
                        if (compat && compatTurnKey == k) {
                            compatTurnKey = null
                            compatTurnUntilMs = 0L
                        }
                    }
                }
                // poll 高频执行：不刷 cookie、不查 currentUrl（主线程 latch），
                // 发送/落定/销毁时仍 flush，登录持久化不受影响。
                if (!isPoll) {
                    mainHandler.post { flushCookies(entry.view) }
                }
                if (result == null) {
                    callback(null, if (isPoll) null else currentUrl(entry), "页面脚本执行超时")
                } else {
                    callback(result, if (isPoll) null else currentUrl(entry), null)
                }
            } catch (t: Throwable) {
                callback(null, null, "后台 WebView 执行失败: ${t.message ?: "unknown"}")
            } finally {
                entry.busy = false
                entry.lock.release()
                // 落定后暂停后台页省电省内存，下次 eval 再 onResume。
                // 但加载中绝不 onPause：暂停会冻住导航，页面停在 about:blank，
                // 下一轮重试又重新 loadUrl 反复打断，永远找不到输入框。
                // 不再 onPause 后台页：真机 blank 复现与暂停竞态有关，
                // 空闲 5 分钟销毁已足够省内存，稳定优先；onPause 不销毁、更不拆页。
                // poll 不重复 flush（发送轮已 flush，销毁前也会 flush）。
                if (!script.contains("/*__maamGroupPoll__*/")) {
                    mainHandler.post { flushCookies(entry.view) }
                }
                if (entry.pendingRelease && !entry.inFlight()) {
                    pool.remove(k, entry)
                    mainHandler.post { destroyEntry(entry) }
                } else {
                    scheduleIdleDestroy(k, entry)
                }
            }
          } catch (t: Throwable) {
            // 池创建/锁等待等异常也不能让回调悬空或冒泡崩溃
            callback(null, null, "后台 WebView 执行失败: ${t.message ?: t.javaClass.simpleName}")
          } finally {
            if (compatHeld) {
                runOnMainSync {
                    CompatCookieVault.saveCurrent(activity, providerId, uuid, entryUrl, allowedHosts)
                }
                compatLock.release()
            }
          }
        }
    }

    /** 在主线程同步执行（带超时），保证恢复/挂载/导航顺序不竞态。 */
    private fun runOnMainSync(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            block()
            return
        }
        val latch = java.util.concurrent.CountDownLatch(1)
        mainHandler.post {
            try { block() } finally { latch.countDown() }
        }
        latch.await(3, TimeUnit.SECONDS)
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
    private fun createEntry(activity: Activity, providerId: String, uuid: String, poolKey: String): Entry? {
        // 兼容模式：共享资料后台页照常创建（同平台多账号串号已在管理页明示）。
        val latch = java.util.concurrent.CountDownLatch(1)
        var created: Entry? = null
        val cancelled = java.util.concurrent.atomic.AtomicBoolean(false)
        mainHandler.post {
            if (cancelled.get()) { latch.countDown(); return@post }
            try {
                val wv = WebView(MutableContextWrapper(activity.applicationContext))
                val multiProfile = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
                if (multiProfile) WebViewCompat.setProfile(wv, uuid)
                if (multiProfile && WebViewCompat.getProfile(wv).name != uuid) {
                    wv.destroy()
                    latch.countDown()
                    return@post
                }
                (wv.context as MutableContextWrapper).baseContext = activity
                runCatching {
                    val cm = if (multiProfile) {
                        WebViewCompat.getProfile(wv).cookieManager
                    } else {
                        CookieManager.getInstance()
                    }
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
                    // 混合内容按平台放宽（见 MixedContentPolicy）：豆包/小豆/星辰/
                    // WorkBuddy/元宝/天工用兼容模式防白屏，其余/未知平台保持全禁。
                    mixedContentMode = MixedContentPolicy.modeFor(providerId)
                    // 与前台账号页一致：去掉 wv 标记，避免站点识别为内嵌 WebView 而降级/拦截
                    userAgentString = userAgentString
                        .replace("; wv)", ")")
                        .replace(Regex("Version/\\d+(?:\\.\\d+)*\\s+"), "")
                }
                // 必须 VISIBLE + 真实尺寸：INVISIBLE/1x1 容器会让页面 visibilityState=hidden、
                // CSS 视口过小，SPA 输入框不渲染，群聊找不到输入框。
                // 真实屏幕尺寸渲染，靠容器 alpha=0 隐藏、触摸穿透不挡主界面。
                wv.visibility = View.VISIBLE
                wv.alpha = 0.01f
                wv.isFocusable = false
                wv.isFocusableInTouchMode = false
                if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                    runCatching {
                        WebViewCompat.addDocumentStartJavaScript(wv, BACKGROUND_BOOT_SCRIPT, setOf("*"))
                    }
                }
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    runCatching {
                        // 鸿蒙兼容模式后台页优先级让行：IMPORTANT 会让系统宁可杀整个进程
                        // 也不回收后台渲染进程，表现为闪退；WAIVED 时先回收后台页，
                        // onRenderProcessGone 已有重建续抓，主界面保得住。
                        if (CompatCookieVault.isCompatMode()) {
                            wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_WAIVED, true)
                        } else {
                            wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
                        }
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
                            !AccountSessionCoordinator.isAuthHost(request.url)
                    }

                    override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                        // about:blank 的开始/完成不能当真页面就绪：
                        // 新建 WebView 的空白页 finished 若误报 pageReady，
                        // ensure 会提前放行，发送脚本在 blank 页报找不到输入框。
                        if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                            val e0 = entryRef[0]
                            if (e0 != null && e0.inFlight() && e0.lastUrl != null && e0.lastUrl != url) {
                                CrashLog.log(
                                    "GroupWebView navDuringFlight provider=${e0.providerId} from=${e0.lastUrl} to=$url"
                                )
                            }
                            e0?.lastUrl = url
                            entryRef[0]?.loading = true
                            entryRef[0]?.loadStartedAtMs = SystemClock.elapsedRealtime()
                            entryRef[0]?.pageReady = false
                        }
                    }

                    override fun onPageFinished(view: WebView, url: String?) {
                        val isRealPage = url != null &&
                            (url.startsWith("http://") || url.startsWith("https://"))
                        entryRef[0]?.loading = false
                        entryRef[0]?.pageReady = isRealPage
                        if (!isRealPage) return
                        flushCookies(view)
                        val enabled = entryRef[0]?.autoApprove ?: false
                        runCatching {
                            view.evaluateJavascript(AppBannerGuardScript.SCRIPT, null)
                            view.evaluateJavascript(AutoApproveScript.script(enabled), null)
                        }
                    }

                    override fun onReceivedError(
                        view: WebView,
                        request: WebResourceRequest,
                        error: android.webkit.WebResourceError,
                    ) {
                        if (request.isForMainFrame) {
                            CrashLog.log(
                                "GroupWebView mainFrameError code=${error.errorCode} url=${request.url}"
                            )
                            entryRef[0]?.loading = false
                            entryRef[0]?.pageReady = false
                        }
                    }

                    override fun onRenderProcessGone(
                        view: WebView,
                        detail: RenderProcessGoneDetail,
                    ): Boolean {
                        CrashLog.log(
                            "GroupWebView renderProcessGone crashed=${detail.didCrash()} " +
                                "provider=${entryRef[0]?.providerId} url=${entryRef[0]?.lastUrl} " +
                                "inFlight=${entryRef[0]?.inFlight()}"
                        )
                        val e = entryRef[0]
                        if (e != null) {
                            val url = e.lastUrl
                            if (e.inFlight() && !url.isNullOrBlank() &&
                                (url.startsWith("http://") || url.startsWith("https://"))
                            ) {
                                recoverUrlByKey[e.poolKey] = url
                            }
                            pool.entries.removeIf { it.value === e }
                            // 立刻唤醒正在等 evaluateJavascript 的 eval，
                            // 不让它白等满 15/45 秒超时才开始恢复。
                            e.activeEvalLatch?.countDown()
                            destroyEntry(e)
                        }
                        return true
                    }
                }
                val entry = Entry(wv, providerId, poolKey)
                entryRef[0] = entry
                attach(activity, wv)
                if (cancelled.get()) {
                    // 等待方已超时放弃：刚建好的页立刻销毁，不能泄漏成无人管理的后台页。
                    destroyEntry(entry)
                    created = null
                } else {
                    created = entry
                }
            } catch (t: Throwable) {
                created = null
            } finally {
                latch.countDown()
            }
        }
        if (!latch.await(10, TimeUnit.SECONDS)) {
            cancelled.set(true)
            CrashLog.log("GroupWebViewPool createEntry timeout")
            // 竞态：主线程可能刚建好还没来得及看 cancelled，这里兜底销毁。
            created?.let { leaked -> mainHandler.post { destroyEntry(leaked) } }
            created = null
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
            // 真实屏幕尺寸（px，上限封顶）：与前台账号页一致的视口，
            // SPA 按移动端布局渲染输入框；触摸穿透已解决假死，不必缩小。
            val dm = activity.resources.displayMetrics
            val widthPx = minOf(dm.widthPixels, BG_MAX_WIDTH_PX).coerceAtLeast(320)
            val heightPx = minOf(dm.heightPixels, BG_MAX_HEIGHT_PX).coerceAtLeast(480)
            val container = TouchThroughLayout(activity)
            container.layoutParams = FrameLayout.LayoutParams(widthPx, heightPx)
            container.alpha = 0.01f
            container.isClickable = false
            container.isFocusable = false
            wv.isClickable = false
            wv.isLongClickable = false
            wv.layoutParams = FrameLayout.LayoutParams(widthPx, heightPx)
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
        // deadline 用传入 timeout，不放大，否则短超时调用会被拖满像卡死。
        val deadline = SystemClock.elapsedRealtime() + timeoutMs.coerceAtLeast(0L)
        if (entry.compatNeedsReload) {
            entry.compatNeedsReload = false
            entry.pageReady = false
            entry.loading = true
            entry.loadStartedAtMs = SystemClock.elapsedRealtime()
            CrashLog.log("GroupWebView compat reload provider=${entry.providerId} url=$entryUrl")
            runOnMainSync {
                runCatching { entry.view.onResume() }
                attach(activity, entry.view)
                runCatching { entry.view.stopLoading() }
                runCatching { entry.view.loadUrl(entryUrl) }
            }
        }
        var loadAttemptAt = 0L
        var loadAttempts = 0
        var finishedAt = 0L
        var lastProbeAt = 0L
        while (SystemClock.elapsedRealtime() < deadline) {
            val now = SystemClock.elapsedRealtime()
            val url = currentUrl(entry)
            val uri = url?.let { Uri.parse(it) }
            val isBlank = url.isNullOrBlank() || url == "about:blank"
            val onUsablePage = uri != null && !isBlank &&
                (AccountSessionCoordinator.hostMatchesAllowed(uri, allowedHosts) ||
                    AccountSessionCoordinator.isAuthHost(uri))
            if (onUsablePage) {
                if (finishedAt == 0L) finishedAt = now
                // 等 SPA 真正渲染出输入框/登录框再注入，不能只等 onPageFinished；
                // 探针带协议检查，blank 页绝不放行。
                if (now - lastProbeAt >= 350L) {
                    lastProbeAt = now
                    val remainingMs = deadline - now
                    if (remainingMs <= 0) break
                    val probe = evalOnMain(
                        entry,
                        "(function(){try{if(location.protocol!=='http:'&&location.protocol!=='https:')return 'blank';" +
                            "var els=document.querySelectorAll('textarea,[contenteditable=\"true\"],[contenteditable=\"\"],[role=\"textbox\"],input[placeholder*=\"问\"],input[placeholder*=\"聊\"],input[placeholder*=\"输入\"],input[placeholder*=\"消息\"],input[type=\"password\"],input[type=\"email\"],input[type=\"tel\"],input[autocomplete=\"one-time-code\"]');" +
                            "for(var i=0;i<els.length;i++){var r=els[i].getBoundingClientRect();" +
                            "if(r.width>40&&r.height>12)return 'ui';}" +
                            "return document.readyState==='complete'?'complete':'loading';}catch(e){return 'err';}})()",
                        minOf(3_000L, remainingMs),
                    )
                    if (probe == "ui") return null
                }
                // 已在可用页面但无输入框（落地页/登录墙等）等满 3.5 秒放行，
                // 交给发送脚本判定登录态（判 no_composer 时 Rust 侧还会重试
                // 并再次 ensure）；blank 页不走这条，blank 修复不受影响。
                if (!entry.loading && now - finishedAt > 3_500L) return null
            } else {
                finishedAt = 0L
                // 不在可用页面：发起导航。正在加载时不重复 loadUrl，
                // 否则每次重试都打断导航、页面永远停在 about:blank。
                // 只有空白且距上次尝试满 4 秒（导航没起来）才重试，上限 3 次。
                // loading 卡死兜底：导航被拦截/无回调时 loading 永真，
                // 超过 25 秒强制重新导航，避免后续每轮都干等超时。
                val loadingStuck = entry.loading && entry.loadStartedAtMs > 0L &&
                    now - entry.loadStartedAtMs >= 25_000L
                val shouldLoad = (!entry.loading || loadingStuck) &&
                    (loadAttempts == 0 || ((isBlank || loadingStuck) && now - loadAttemptAt >= 4_000L && loadAttempts < 3))
                if (shouldLoad) {
                    loadAttempts += 1
                    loadAttemptAt = now
                    entry.pageReady = false
                    entry.loading = true
                    entry.loadStartedAtMs = now
                    CrashLog.log("GroupWebView load attempt=$loadAttempts url=$entryUrl current=$url")
                    runOnMainSync {
                        runCatching { entry.view.onResume() }
                        attach(activity, entry.view)
                        runCatching { entry.view.stopLoading() }
                        runCatching { entry.view.loadUrl(entryUrl) }
                    }
                }
            }
            Thread.sleep(minOf(150L, (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0L)))
        }
        return "账号页面加载超时，请先打开该账号确认已登录"
    }

    private fun evalOnMain(entry: Entry, script: String, timeoutMs: Long): String? {
        val latch = java.util.concurrent.CountDownLatch(1)
        entry.activeEvalLatch = latch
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
        val ok = latch.await(timeoutMs.coerceAtLeast(1L), TimeUnit.MILLISECONDS)
        if (entry.activeEvalLatch === latch) entry.activeEvalLatch = null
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
