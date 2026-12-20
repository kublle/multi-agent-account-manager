package com.ldjx.accountmanager

import android.webkit.WebSettings

/**
 * 混合内容策略（2026-12-19 稳定性清单第 2 项）：
 * 全禁（MIXED_CONTENT_NEVER_ALLOW）会拦掉个别国内平台页面里的 http 子资源，
 * 表现为白屏/转圈；只对易白屏的国内平台放宽到 COMPATIBILITY_MODE
 * （仍只放行浏览器判定相对安全的混合内容，不是 ALWAYS_ALLOW 全放行），
 * 其余平台（Muse/ChatGPT/Claude/Gemini/Grok/DeepSeek/Qoder/Tabbit/自定义等）
 * 保持全禁。providerId 为空/未知/自定义时一律全禁，不乱放。
 * 平台标识与前端 PLATFORM_PRESETS 的 id 一致。
 */
internal object MixedContentPolicy {
    private val COMPATIBILITY_PROVIDER_IDS = setOf(
        "doubao", // 豆包
        "xiaodou", // 小豆（原生）
        "xingchen", // 星辰超级智能体
        "workbuddy", // WorkBuddy
        "yuanbao", // 腾讯元宝
        "tiangong", // 天工智能体
        "qianwen", // 千问（国内平台同档放宽，仍非全放行）
    )

    fun modeFor(providerId: String?): Int {
        val id = providerId?.trim()?.lowercase().orEmpty()
        return if (id in COMPATIBILITY_PROVIDER_IDS) {
            WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        } else {
            WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
    }
}
