package com.ldjx.accountmanager

/**
 * 隐藏网页的 app 推广横幅（如 Grok「在 Grok 应用程序中查看 / 打开 Grok」），
 * 并拦截 intent://、market:// 等跳出到外部应用的链接，避免丢登录隔离。
 * 后台群聊 WebView 池与桌面端（session_manager.rs 同款常量）一律严格拦截；
 * 只有安卓前台账号页/认证弹窗传 allowWeChatAuth=true，单独放行微信授权
 * 跳转（weixin://，或明确指向 com.tencent.mm / scheme=weixin 的 intent://，
 * 如 WorkBuddy「打开微信」拉起小程序授权），其余外部协议照常拦截。
 * 真正拉起微信由 AccountWebActivity.shouldOverrideUrlLoading 校验包名后执行，
 * 这里放行只是不让 JS 层先把点击吞掉。
 */
object AppBannerGuardScript {
    fun script(allowWeChatAuth: Boolean): String =
        TEMPLATE.replace("__MAAM_ALLOW_WECHAT_AUTH__", if (allowWeChatAuth) "true" else "false")

    /** 默认严格版（后台群聊池用）：微信跳转也拦截，不自动跳出。 */
    val SCRIPT: String = script(allowWeChatAuth = false)

    private const val TEMPLATE: String = """
(() => {
  try {
    if (window.__maamBannerGuard) { if (window.__maamHideAppBanners) window.__maamHideAppBanners(); return; }
    window.__maamBannerGuard = true;
    const CSS = [
      '[class*="smart-banner" i]', '[class*="smartbanner" i]', '[id*="smartbanner" i]',
      '[class*="app-banner" i]', '[class*="appbanner" i]', '[id*="app-banner" i]',
      '[data-testid*="app-banner" i]', '[data-testid*="smart-banner" i]',
      '[class*="open-in-app" i]', '[class*="openinapp" i]',
      '[class*="download-app" i]', '[class*="get-the-app" i]',
      'meta[name="apple-itunes-app"]', 'meta[name="google-play-app"]'
    ].join(',');
    const injectCss = () => {
      try {
        if (document.getElementById('__maam-banner-guard-css')) return;
        const st = document.createElement('style');
        st.id = '__maam-banner-guard-css';
        st.textContent = CSS + '{display:none!important;visibility:hidden!important;height:0!important;min-height:0!important;}';
        (document.head || document.documentElement).appendChild(st);
      } catch (_) {}
    };
    const BANNER_TEXT_RE = /在.{0,20}应用程序中查看|在.{0,20}应用中打开|打开.{0,20}(?:应用|App)|下载.{0,20}(?:应用|App)|获取.{0,20}(?:应用|App)|open in (?:the )?app|view in (?:the )?app|get the app|download (?:the )?app|use (?:the )?app/i;
    const hideByText = () => {
      try {
        const els = document.querySelectorAll('div, section, header, aside, a, button');
        for (const el of els) {
          if (!el.isConnected || el.dataset.maamBannerHidden) continue;
          const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
          if (!txt || txt.length > 120 || !BANNER_TEXT_RE.test(txt)) continue;
          const r = el.getBoundingClientRect();
          if (r.height === 0 || r.height > 160 || r.top > 260) continue;
          if (el.querySelector('textarea, input, [contenteditable="true"]')) continue;
          // 向上找横幅容器（高度仍不大、贴近顶部的一层）
          let box = el;
          for (let d = 0; d < 4 && box.parentElement && box.parentElement !== document.body; d++) {
            const pr = box.parentElement.getBoundingClientRect();
            if (pr.height > 180 || pr.top > 260) break;
            const ptxt = (box.parentElement.innerText || '').replace(/\s+/g, ' ').trim();
            if (ptxt.length > 200) break;
            box = box.parentElement;
          }
          box.dataset.maamBannerHidden = '1';
          box.style.setProperty('display', 'none', 'important');
        }
      } catch (_) {}
    };
    window.__maamHideAppBanners = () => { injectCss(); hideByText(); };
    const ALLOW_WECHAT_AUTH = __MAAM_ALLOW_WECHAT_AUTH__;
    const BAD_SCHEME_RE = /^(?:intent|market|android-app|itms-apps|itms|fb|twitter|tg|whatsapp|weixin|alipays?):/i;
    const isWeChatAuthUrl = (url) => {
      const s = String(url || '').trim();
      if (/^weixin:/i.test(s)) return true;
      if (!/^intent:/i.test(s)) return false;
      return /(?:^|;)package=com\.tencent\.mm(?:;|$)/i.test(s) ||
        /(?:^|;)scheme=weixin(?:;|$)/i.test(s);
    };
    const isBadScheme = (url) =>
      BAD_SCHEME_RE.test(String(url || '').trim()) &&
      !(ALLOW_WECHAT_AUTH && isWeChatAuthUrl(url));
    document.addEventListener('click', (e) => {
      try {
        const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (a && isBadScheme(a.getAttribute('href') || '')) {
          e.preventDefault(); e.stopPropagation();
        }
      } catch (_) {}
    }, true);
    const origOpen = window.open;
    window.open = function (url) {
      try { if (url && isBadScheme(String(url))) return null; } catch (_) {}
      return origOpen.apply(window, arguments);
    };
    const start = () => {
      window.__maamHideAppBanners();
      try {
        let t = null;
        const obs = new MutationObserver(() => {
          if (t) return;
          t = setTimeout(() => { t = null; window.__maamHideAppBanners(); }, 300);
        });
        obs.observe(document.documentElement, { childList: true, subtree: true });
      } catch (_) {}
      setInterval(() => window.__maamHideAppBanners(), 2000);
    };
    if (document.documentElement) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
  } catch (_) {}
})();
"""
}
