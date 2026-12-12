package com.ldjx.accountmanager

/**
 * 安卓 WebView 自动审批注入（对应桌面端 LOGIN_CAPTURE_INIT_JS 里的 watcher）。
 *
 * 桌面端靠 initialization_script 预置 window.__maamAutoApprove 并安装 watcher；
 * 安卓前台账号页与后台群聊 WebView 池没有这条通道，导致群聊 send/poll JS 里
 * `__maamAutoApprove === true && __maamScanAutoApprove()` 永远不触发、审批卡住。
 * 这里把同一套 watcher（同样的危险词/提示词/按钮匹配规则）做成可注入脚本：
 * 调用方每次打开/执行前注入 script(enabled)，enabled 来自用户 autoApprove 设置，
 * 默认 false 时只写标志、绝不点击。
 */
object AutoApproveScript {
    fun script(enabled: Boolean): String =
        "window.__maamAutoApprove = $enabled;\n" + WATCHER_JS +
            "\nif (window.__maamAutoApprove === true && typeof window.__maamScanAutoApprove === 'function') window.__maamScanAutoApprove();"

    private const val WATCHER_JS = """
(() => {
  try {
    if (window.__maamAutoApproveWatcher) return;
    window.__maamAutoApproveWatcher = true;
    const DANGER_RE = /删除|移除|注销|清空|退出登录|退出账户|确认退出|支付|付款|购买|订阅|充值|转账|密码|更改邮箱|停用|封禁|delete|remove|logout|log out|sign out|payment|purchase|billing|checkout|subscribe|charge|transfer|password|deactivate|reset account/i;
    const PROMPT_RE = /授权|审批|权限|批准|请求允许|请求执行|需要你的允许|需要您的允许|需要确认|是否(?:允许|批准|授权|同意)|要允许|你的助手想要|助手想要|想(?:要|使用|访问|运行|执行|打开|上传|下载|读取|写入|查看|获取|调用|连接|发送)|允许.{0,24}(?:此操作|此次|使用|运行|执行|访问|操作|工具|命令|浏览|上传|下载|读取|写入|修改|打开|连接|发送|调用|查看|获取)|approve|approval|authorize|permission|wants to|would like to|asks? to|needs approval|allow\s+.{0,32}\bto\b|allow\s+.{0,24}(?:this|use|run|execute|access|tool|command|browser|upload|download|read|write|open|connect|send)/i;
    const SINGLE_APPROVE_BTN_RE = /^(?:允许(?!.*(?:始终|总是))[^，。！？]{0,10}|本次允许|仅允许一次|批准(?!.*(?:始终|总是))[^，。！？]{0,10}|同意(?:并继续)?|确认授权|确认允许|继续执行|allow(?!\s+always)(?:\s+(?:once|this\s+time|this\s+\w+|access|upload|download|run|execute|use))?|approve(?:\s+(?:once|this\s+\w+))?|authorize|grant)$/i;
    const APPROVE_BTN_RE = /^(?:(?:允许|本次允许|仅允许一次|始终允许|总是允许|批准|始终批准)[^，。！？]{0,18}|同意(?:并继续)?|确认授权|确认允许|继续执行|(?:allow|always\s+allow|approve|always\s+approve|authorize|grant)(?:\s+[\w\s'-]{1,28})?)$/i;
    const REJECT_BTN_RE = /^(?:(?:拒绝|不允许|不批准)[^，。！？]{0,12}|取消|暂不|以后再说|(?:deny|decline|reject|don't allow|do not allow)(?:\s+[\w\s'-]{1,20})?|cancel|block|never|not now)$/i;
    const MODAL_BOX_SEL = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog, [class*="permission" i], [class*="approval" i], [class*="approve" i], [class*="authorize" i], [class*="consent" i], [data-testid*="approv" i], [data-testid*="permiss" i]';
    const clickedAt = new WeakMap();
    const getBtnLabel = (b) => ((b.innerText || b.textContent || b.getAttribute('aria-label') || '') + '').replace(/\s+/g, ' ').trim();
    const isElVisible = (el) => {
      if (!el || !el.isConnected) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 16 || r.height < 14) return false;
      let cur = el;
      for (let d = 0; cur && cur.nodeType === 1 && d < 8; d++) {
        try {
          const st = getComputedStyle(cur);
          if (st.display === 'none' || st.visibility === 'hidden') return false;
          const op = parseFloat(st.opacity);
          if (!Number.isNaN(op) && op < 0.05) return false;
        } catch (_) {}
        cur = cur.parentElement;
      }
      return true;
    };
    const isActionableBtn = (b) => {
      if (!isElVisible(b) || b.disabled || b.getAttribute('aria-disabled') === 'true') return false;
      if (b.closest && b.closest('nav, aside')) return false;
      return true;
    };
    const findApprovalTarget = () => {
      try {
        const allBtns = document.querySelectorAll('button, [role="button"]');
        for (const b of allBtns) {
          if (!isActionableBtn(b)) continue;
          const lbl = getBtnLabel(b);
          if (!APPROVE_BTN_RE.test(lbl) || REJECT_BTN_RE.test(lbl) || DANGER_RE.test(lbl)) continue;
          let cur = b.parentElement;
          for (let step = 0; step < 7 && cur && cur !== document.body && cur !== document.documentElement; step++) {
            if (cur.tagName === 'NAV' || cur.tagName === 'ASIDE') break;
            let isModal = false;
            try { isModal = typeof cur.matches === 'function' && cur.matches(MODAL_BOX_SEL); } catch (_) {}
            if (!isModal && cur.querySelector && cur.querySelector('textarea, [contenteditable="true"]')) break;
            const txt = (cur.innerText || cur.textContent || '').trim();
            if (txt.length > 2200) break;
            if (txt.length >= 6) {
              if (DANGER_RE.test(txt)) break;
              if (PROMPT_RE.test(txt)) {
                const boxBtns = Array.from(cur.querySelectorAll('button, [role="button"]')).filter(isActionableBtn);
                const hasReject = boxBtns.some((x) => REJECT_BTN_RE.test(getBtnLabel(x)));
                if (hasReject || isModal) {
                  const approveBtns = boxBtns.filter((x) => {
                    const xLbl = getBtnLabel(x);
                    return APPROVE_BTN_RE.test(xLbl) && !REJECT_BTN_RE.test(xLbl) && !DANGER_RE.test(xLbl);
                  });
                  if (approveBtns.length > 0) {
                    const picked = approveBtns.find((x) => SINGLE_APPROVE_BTN_RE.test(getBtnLabel(x))) || approveBtns[0];
                    return { box: cur, button: picked, text: txt };
                  }
                }
              }
            }
            cur = cur.parentElement;
          }
        }
      } catch (_) {}
      return null;
    };
    window.__maamFindAuthPrompt = () => {
      const target = findApprovalTarget();
      return target ? target.text.slice(0, 140) : '';
    };
    window.__maamScanAutoApprove = () => {
      if (window.__maamAutoApprove !== true) return false;
      const target = findApprovalTarget();
      if (!target) return false;
      const now = Date.now();
      const last = clickedAt.get(target.button) || 0;
      if (now - last < 4000) return false;
      clickedAt.set(target.button, now);
      target.button.click();
      return true;
    };
    let approveTimer = null;
    const scheduleAutoApproveScan = () => {
      if (window.__maamAutoApprove !== true || approveTimer) return;
      approveTimer = setTimeout(() => {
        approveTimer = null;
        window.__maamScanAutoApprove();
      }, 250);
    };
    const startObserver = () => {
      try {
        if (!document.documentElement) return;
        const obs = new MutationObserver(() => scheduleAutoApproveScan());
        obs.observe(document.documentElement, { childList: true, subtree: true });
      } catch (_) {}
    };
    if (document.documentElement) {
      startObserver();
    } else {
      document.addEventListener('DOMContentLoaded', startObserver, { once: true });
    }
    setInterval(() => {
      if (window.__maamAutoApprove === true) {
        window.__maamScanAutoApprove();
      }
    }, 1200);
  } catch (_) {}
})();
"""
}
