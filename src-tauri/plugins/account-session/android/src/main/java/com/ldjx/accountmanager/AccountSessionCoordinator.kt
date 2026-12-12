package com.ldjx.accountmanager

import android.net.Uri
import app.tauri.plugin.Channel
import app.tauri.plugin.JSObject
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicLong

data class AndroidAccountSessionSpec(
    val providerId: String,
    val providerName: String,
    val uuid: String,
    val alias: String,
    val autoAlias: Boolean,
    val entryUrl: String,
    val allowedHosts: List<String>,
    val timezone: String? = null,
    val timezoneInitScript: String? = null,
    val switchSeq: Long,
    val viewInstanceId: Long,
    val isColdStart: Boolean,
    val autoApprove: Boolean = false,
)

object AccountSessionCoordinator {
    private val lock = Any()
    private val localViewBump = AtomicLong(1_000_000L)

    @Volatile
    private var pluginInitialized: Boolean = false
    private var eventChannel: Channel? = null
    private var latestSwitchSeq: Long = 0L
    private var activeSpec: AndroidAccountSessionSpec? = null
    private var committedSpec: AndroidAccountSessionSpec? = null
    private var activityRef: WeakReference<AccountWebActivity>? = null

    fun setEventChannel(channel: Channel) {
        synchronized(lock) {
            pluginInitialized = true
            eventChannel = channel
        }
    }

    fun attachActivity(activity: AccountWebActivity) {
        synchronized(lock) {
            activityRef = WeakReference(activity)
        }
    }

    fun detachActivity(activity: AccountWebActivity) {
        synchronized(lock) {
            if (activityRef?.get() === activity) {
                activityRef = null
            }
        }
    }

    fun beginSession(spec: AndroidAccountSessionSpec): AccountWebActivity? {
        synchronized(lock) {
            if (spec.switchSeq < latestSwitchSeq) return null
            latestSwitchSeq = spec.switchSeq
            activeSpec = spec
            return activityRef?.get()
        }
    }

    fun currentActiveSpec(): AndroidAccountSessionSpec? {
        synchronized(lock) {
            return activeSpec
        }
    }

    fun recoverSpecOnActivityRecreate(): AndroidAccountSessionSpec? {
        synchronized(lock) {
            if (!pluginInitialized) {
                return null
            }
            val base = committedSpec ?: return null
            if (latestSwitchSeq != base.switchSeq) {
                emitRecreateRequestedLocked(latestSwitchSeq)
                return null
            }
            val refreshed = base.copy(viewInstanceId = localViewBump.incrementAndGet())
            activeSpec = refreshed
            committedSpec = refreshed
            return refreshed
        }
    }

    fun isCurrent(switchSeq: Long, viewInstanceId: Long): Boolean {
        synchronized(lock) {
            val cur = activeSpec ?: return false
            return latestSwitchSeq == switchSeq &&
                cur.switchSeq == switchSeq &&
                cur.viewInstanceId == viewInstanceId
        }
    }

    fun markCommittedAndReveal(switchSeq: Long, title: String) {
        val targetActivity: AccountWebActivity?
        val specSnapshot: AndroidAccountSessionSpec?
        synchronized(lock) {
            val cur = activeSpec
            if (cur == null || latestSwitchSeq != switchSeq || cur.switchSeq != switchSeq) {
                return
            }
            committedSpec = cur
            specSnapshot = cur
            targetActivity = activityRef?.get()
        }
        if (specSnapshot != null) {
            targetActivity?.revealCommittedSession(
                specSnapshot.switchSeq,
                specSnapshot.viewInstanceId,
                title,
            )
        }
    }

    fun invalidateAndClose(nextSeq: Long): AccountWebActivity? {
        synchronized(lock) {
            if (nextSeq < latestSwitchSeq) return null
            latestSwitchSeq = nextSeq
            activeSpec = null
            return activityRef?.get()
        }
    }

    fun isUuidActive(uuid: String): Boolean {
        synchronized(lock) {
            return activeSpec?.uuid == uuid
        }
    }

    fun hostMatchesAllowed(uri: Uri?, allowedHosts: List<String>): Boolean {
        if (uri == null || !uri.scheme.equals("https", ignoreCase = true)) {
            return false
        }
        val host = uri.host?.lowercase() ?: return false
        if (allowedHosts.any { it == "*" }) {
            return true
        }
        return allowedHosts.any { allowed ->
            val clean = allowed.lowercase()
            host == clean || host.endsWith(".$clean")
        }
    }

    /**
     * 第三方登录放行表：主框架、弹窗、后台池、commit 校验共用同一份。
     * 各平台登录常跳 QQ/微信/189/抖音/腾讯/Anthropic 等域名，漏放行会把
     * 登录页拦掉甚至关掉会话。按域名后缀匹配（子域名自动覆盖）。
     */
    val AUTH_HOST_SUFFIXES = listOf(
        // Google / Apple / Microsoft / GitHub
        "accounts.google.com", "google.com", "appleid.apple.com", "idmsa.apple.com",
        "login.microsoftonline.com", "login.live.com", "live.com", "github.com",
        "gitlab.com",
        // OpenAI / Anthropic / xAI / X
        "auth.openai.com", "auth0.openai.com", "openai.com",
        "anthropic.com", "claude.ai", "accounts.x.ai", "x.ai",
        "x.com", "twitter.com",
        // Meta
        "facebook.com", "instagram.com", "meta.com", "meta.ai",
        // QQ / 微信 / 腾讯（WorkBuddy、DeepSeek 等常用）
        "qq.com", "weixin.qq.com", "wx.qq.com", "open.weixin.qq.com",
        "tencent.com", "tencentcloud.com", "qcloud.com",
        // 189 / 中国电信（星辰超级智能体）
        "189.cn", "chinatelecom.com.cn", "teleai.com.cn",
        // 抖音 / 字节（豆包、小豆）
        "douyin.com", "bytedance.com", "snssdk.com", "toutiao.com",
        "zijieapi.com", "byteimg.com",
        // 其它常见第三方登录
        "alipay.com", "taobao.com", "weibo.com", "baidu.com",
        "bilibili.com", "kuaishou.com", "jd.com",
        "linkedin.com", "discord.com", "slack.com", "auth0.com", "okta.com",
    )

    fun isAuthHost(uri: Uri?): Boolean {
        if (uri == null || !uri.scheme.equals("https", ignoreCase = true)) return false
        val host = uri.host?.lowercase() ?: return false
        return AUTH_HOST_SUFFIXES.any { host == it || host.endsWith(".$it") }
    }

    /** 兼容旧调用：等同完整第三方登录放行表，不再只放 Google。 */
    fun isGoogleOAuthHost(uri: Uri?): Boolean = isAuthHost(uri)

    fun emitPageCommitVisible(spec: AndroidAccountSessionSpec, url: String) {
        val ch = synchronized(lock) {
            if (!isCurrent(spec.switchSeq, spec.viewInstanceId)) return
            eventChannel
        } ?: return

        val obj = JSObject().apply {
            put("kind", "pageCommitVisible")
            put("providerId", spec.providerId)
            put("uuid", spec.uuid)
            put("switchSeq", spec.switchSeq)
            put("viewInstanceId", spec.viewInstanceId)
            put("url", url)
        }
        ch.send(obj)
    }

    fun emitIdentityDetected(
        spec: AndroidAccountSessionSpec,
        identity: String,
        avatarUrl: String?,
        quotaText: String?,
        quotaPercent: Int?,
        quotaDetailJson: String?,
    ) {
        val ch = synchronized(lock) {
            if (!isCurrent(spec.switchSeq, spec.viewInstanceId)) return
            if (identity.isNotEmpty() && activeSpec?.autoAlias == true) {
                activeSpec = activeSpec?.copy(autoAlias = false, alias = identity)
                committedSpec = committedSpec?.copy(autoAlias = false, alias = identity)
            }
            eventChannel
        } ?: return

        val obj = JSObject().apply {
            put("kind", "identityDetected")
            put("providerId", spec.providerId)
            put("uuid", spec.uuid)
            put("switchSeq", spec.switchSeq)
            put("viewInstanceId", spec.viewInstanceId)
            put("identity", identity)
            if (!avatarUrl.isNullOrEmpty()) put("avatarUrl", avatarUrl)
            if (!quotaText.isNullOrEmpty()) put("quotaText", quotaText)
            if (quotaPercent != null) put("quotaPercent", quotaPercent)
            if (!quotaDetailJson.isNullOrEmpty()) put("quotaDetailJson", quotaDetailJson)
        }
        ch.send(obj)
    }

    fun emitSessionFailed(switchSeq: Long, viewInstanceId: Long, reason: String) {
        val ch = synchronized(lock) {
            if (activeSpec?.switchSeq == switchSeq && activeSpec?.viewInstanceId == viewInstanceId) {
                activeSpec = null
            }
            eventChannel
        } ?: return

        val obj = JSObject().apply {
            put("kind", "sessionFailed")
            put("switchSeq", switchSeq)
            put("viewInstanceId", viewInstanceId)
            put("reason", reason)
        }
        ch.send(obj)
    }

    fun emitActivityClosed(switchSeq: Long, viewInstanceId: Long) {
        val ch = synchronized(lock) {
            if (activeSpec?.switchSeq == switchSeq && activeSpec?.viewInstanceId == viewInstanceId) {
                activeSpec = null
            }
            eventChannel
        } ?: return

        val obj = JSObject().apply {
            put("kind", "activityClosed")
            put("switchSeq", switchSeq)
            put("viewInstanceId", viewInstanceId)
        }
        ch.send(obj)
    }

    fun emitExternalAuthUnavailable(switchSeq: Long, viewInstanceId: Long, reason: String) {
        val ch = synchronized(lock) {
            if (!isCurrent(switchSeq, viewInstanceId)) return
            eventChannel
        } ?: return

        val obj = JSObject().apply {
            put("kind", "externalAuthUnavailable")
            put("switchSeq", switchSeq)
            put("viewInstanceId", viewInstanceId)
            put("reason", reason)
        }
        ch.send(obj)
    }

    private fun emitRecreateRequestedLocked(previousSwitchSeq: Long) {
        val ch = eventChannel ?: return
        val obj = JSObject().apply {
            put("kind", "recreateRequested")
            put("previousSwitchSeq", previousSwitchSeq)
        }
        ch.send(obj)
    }

    fun emitUpdateProgress(
        stage: String,
        downloaded: Long,
        total: Long?,
        percent: Int?,
        message: String,
    ) {
        val ch = synchronized(lock) { eventChannel } ?: return
        val obj = JSObject().apply {
            put("kind", "updateProgress")
            put("stage", stage)
            put("downloaded", downloaded)
            if (total != null) put("total", total)
            if (percent != null) put("percent", percent)
            put("message", message)
        }
        ch.send(obj)
    }

    fun emitSessionLoggedOut(spec: AndroidAccountSessionSpec) {
        val ch = synchronized(lock) {
            if (!isCurrent(spec.switchSeq, spec.viewInstanceId)) return
            eventChannel
        } ?: return

        val obj = JSObject().apply {
            put("kind", "sessionLoggedOut")
            put("providerId", spec.providerId)
            put("uuid", spec.uuid)
            put("switchSeq", spec.switchSeq)
            put("viewInstanceId", spec.viewInstanceId)
        }
        ch.send(obj)
    }
}
