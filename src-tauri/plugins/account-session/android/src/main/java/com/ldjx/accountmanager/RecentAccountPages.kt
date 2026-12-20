package com.ldjx.accountmanager

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.MutableContextWrapper
import android.content.res.Configuration
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

internal object RecentAccountPages : ComponentCallbacks2 {
    // 保活（稳定性清单第 5 项）：上限仍 1 页不放大——驻留页+后台池+主界面
    // 多个全屏 WebView 同存是真机卡死/被杀主因（群聊前插件层还会 clearAll
    // 腾内存）；只把空闲保留 2 分钟延到 5 分钟，切回常用账号免冷加载+
    // 登录校验重走。park 时 onPause 不销毁（渲染优先级 WAIVED 让系统
    // 内存吃紧时先回收它），低内存设备 canRetain 直接不驻留，
    // onTrimMemory/onLowMemory 立即清掉；profile 隔离核验不变。
    private const val MAX_ACCOUNT_PAGES = 1
    private const val IDLE_TIMEOUT_MS = 300_000L
    private data class Entry(val view: WebView, val expiresAt: Long)

    private val pages = linkedMapOf<Pair<String, String>, Entry>()
    private val handler = Handler(Looper.getMainLooper())
    private val expire = Runnable { trim(MAX_ACCOUNT_PAGES) }
    private var memoryManager: ActivityManager? = null

    private val parkedClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
            request.isForMainFrame

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) = discardView(view)

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            discardView(view)
            return true
        }
    }

    /** 鸿蒙刚脱离窗口立刻 destroy 易 native 闪退：停加载+延后销毁。 */
    private fun safeDestroy(view: WebView) {
        runCatching { view.stopLoading() }
        runCatching { (view.parent as? android.view.ViewGroup)?.removeView(view) }
        handler.postDelayed({ runCatching { view.destroy() } }, 350L)
    }

    private fun canRetain(context: Context): Boolean {
        val app = context.applicationContext
        val manager = memoryManager ?: app.getSystemService(ActivityManager::class.java).also {
            memoryManager = it
            app.registerComponentCallbacks(this)
        }
        return !manager.isLowRamDevice && !ActivityManager.MemoryInfo().also(manager::getMemoryInfo).lowMemory
    }

    private fun isReusable(view: WebView, spec: AndroidAccountSessionSpec): Boolean {
        val uri = view.url?.let(Uri::parse) ?: return false
        val entryHost = Uri.parse(spec.entryUrl).host ?: return false
        return AccountSessionCoordinator.hostMatchesAllowed(uri, listOf(entryHost)) &&
            AccountSessionCoordinator.hostMatchesAllowed(uri, spec.allowedHosts) &&
            (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) ||
                runCatching { WebViewCompat.getProfile(view).name == spec.uuid }.getOrDefault(false))
    }

    fun take(context: Context, spec: AndroidAccountSessionSpec): WebView? {
        // 鸿蒙兼容模式共享 Cookie jar：驻留页的页面状态属于旧账号，
        // 保险库切到新账号后复用会串号/掉登录，兼容模式不驻留复用。
        if (CompatCookieVault.isCompatMode()) {
            trim(0)
            return null
        }
        if (!canRetain(context)) {
            trim(0)
            return null
        }
        trim(MAX_ACCOUNT_PAGES)
        val view = pages.remove(spec.providerId to spec.uuid)?.view
        trim(MAX_ACCOUNT_PAGES - 1)
        if (view == null) return null
        if (spec.isColdStart || !isReusable(view, spec)) {
            safeDestroy(view)
            return null
        }
        return view
    }

    fun park(view: WebView, spec: AndroidAccountSessionSpec) {
        if (CompatCookieVault.isCompatMode()) {
            trim(0)
            safeDestroy(view)
            return
        }
        if (!canRetain(view.context)) {
            trim(0)
            safeDestroy(view)
            return
        }
        if (!isReusable(view, spec)) {
            safeDestroy(view)
            return
        }
        view.webViewClient = parkedClient
        view.onPause()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_WAIVED, true)
        }
        val context = view.context as MutableContextWrapper
        context.baseContext = context.applicationContext
        val key = spec.providerId to spec.uuid
        pages.remove(key)?.view?.let { safeDestroy(it) }
        pages[key] = Entry(view, SystemClock.elapsedRealtime() + IDLE_TIMEOUT_MS)
        trim(MAX_ACCOUNT_PAGES)
    }

    /** 群聊开始前释放全部驻留页，给后台群聊 WebView 腾内存。 */
    fun clearAll() {
        handler.removeCallbacks(expire)
        val views = pages.values.map { it.view }
        pages.clear()
        views.forEach { safeDestroy(it) }
    }

    fun discardProfile(uuid: String) {
        pages.keys.filter { it.second == uuid }.forEach { pages.remove(it)?.view?.let { v -> safeDestroy(v) } }
    }

    private fun discardView(view: WebView) {
        val key = pages.entries.firstOrNull { it.value.view === view }?.key ?: return
        pages.remove(key)
        safeDestroy(view)
    }

    private fun trim(limit: Int) {
        handler.removeCallbacks(expire)
        while (pages.isNotEmpty()) {
            val first = pages.entries.first()
            val remaining = first.value.expiresAt - SystemClock.elapsedRealtime()
            if (pages.size <= limit && remaining > 0) {
                handler.postDelayed(expire, remaining)
                return
            }
            pages.remove(first.key)
            safeDestroy(first.value.view)
        }
    }

    override fun onTrimMemory(level: Int) {
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) trim(0)
    }

    override fun onLowMemory() = trim(0)
    override fun onConfigurationChanged(newConfig: Configuration) = trim(0)
}
