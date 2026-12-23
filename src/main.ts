import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./styles.css";
import { PROVIDER_LOGO_DATA } from "./provider-logos";
import * as coord from "./group-coordination";
import * as borrow from "./upstream-borrow";
import type {
  AccountKey,
  AccountRecord,
  DownloadNoticeEvent,
  ExternalAgentKind,
  ExternalAgentRecord,
  ExportSyncBundleResponse,
  GroupChatMessage,
  GroupChatRecord,
  GroupMemberRole,
  GroupSharedSkill,
  GroupWorkflowMode,
  ImportSyncBundleResponse,
  InstallUpdateOutcome,
  LanSyncShareInfo,
  ManagerSnapshot,
  ProviderId,
  ProviderInfo,
  ProxyTestResult,
  QuotaDetail,
  ScanQrResult,
  SiteAdaptersSnapshot,
  SyncImportSummary,
  ThemeMode,
  UpdateCheckResult,
  UpdateProgressEvent,
} from "./types";

type AccountDraft = {
  draft: string;
  proxyDraft: string;
  timezoneDraft: string;
  cookieDraft?: string;
  cookieImporting?: boolean;
  error?: string;
  saving?: boolean;
  proxyTesting?: boolean;
  proxyTestResult?: ProxyTestResult | null;
  confirmClear?: boolean;
};

const TIMEZONE_PRESETS: Array<{ label: string; value: string }> = [
  { label: "跟随系统", value: "" },
  { label: "纽约", value: "America/New_York" },
  { label: "洛杉矶", value: "America/Los_Angeles" },
  { label: "伦敦", value: "Europe/London" },
  { label: "东京", value: "Asia/Tokyo" },
  { label: "新加坡", value: "Asia/Singapore" },
  { label: "上海", value: "Asia/Shanghai" },
  { label: "UTC", value: "UTC" },
];


const PLATFORM_PRESETS: Array<{ id: string; label: string; entryUrl: string }> = [
  { id: "muse", label: "Muse", entryUrl: "https://muse.ai/" },
  { id: "hark", label: "Hark", entryUrl: "https://app.hark.com/" },
  { id: "todayai", label: "Today AI", entryUrl: "https://todayai.cn/login" },
  { id: "chatgpt", label: "ChatGPT", entryUrl: "https://chatgpt.com/" },
  { id: "grok", label: "Grok", entryUrl: "https://grok.com/" },
  { id: "workbuddy", label: "WorkBuddy", entryUrl: "https://www.workbuddy.cn/app" },
  { id: "doubao", label: "豆包", entryUrl: "https://www.doubao.com/chat/" },
  { id: "xiaodou", label: "小豆（原生）", entryUrl: "https://www.doubao.com/chat/" },
  { id: "deepseek", label: "DeepSeek", entryUrl: "https://chat.deepseek.com/" },
  { id: "deepseek-harness", label: "DeepSeek Harness（DSH）", entryUrl: "" },
  { id: "gemini", label: "Gemini", entryUrl: "https://gemini.google.com/" },
  { id: "claude", label: "Claude", entryUrl: "https://claude.ai/" },
  { id: "xingchen", label: "星辰超级智能体", entryUrl: "https://agent.teleai.com.cn/teleagent" },
  { id: "yuanbao", label: "腾讯元宝", entryUrl: "https://yuanbao.tencent.com/" },
  { id: "tiangong", label: "天工智能体", entryUrl: "https://www.tiangong.cn/" },
  { id: "qianwen", label: "千问", entryUrl: "https://www.qianwen.com/" },
  { id: "qoder", label: "Qoder", entryUrl: "https://qoder.com/" },
  { id: "tabbit", label: "Tabbit", entryUrl: "https://www.tabbit.com/" },
  { id: "__custom__", label: "自定义网址", entryUrl: "" },
];

// —— 国内 / 国外区分（2026-12-19 爹爹确认：Today AI、Qoder、Tabbit 归国内）——
// 只影响显示分组与群聊喊人范围，不动登录、多账号隔离与防风控间隔。
type ProviderRegion = "domestic" | "foreign";
const DOMESTIC_PROVIDER_IDS = new Set([
  "doubao", "xiaodou", "deepseek", "deepseek-harness", "yuanbao",
  "tiangong", "xingchen", "workbuddy", "todayai", "qoder", "tabbit", "qianwen",
]);
const FOREIGN_PROVIDER_IDS = new Set([
  "muse", "chatgpt", "grok", "gemini", "claude", "hark",
]);
// 自定义网址添加时自己选国内/国外，选择存本机（后端无此字段，不改存储结构）。
const CUSTOM_REGION_KEY = "zhiqun_custom_provider_regions";
function customProviderRegions(): Record<string, ProviderRegion> {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_REGION_KEY) || "{}") as Record<string, unknown>;
    const out: Record<string, ProviderRegion> = {};
    for (const [k, v] of Object.entries(raw)) if (v === "domestic" || v === "foreign") out[k] = v;
    return out;
  } catch { return {}; }
}
function providerRegion(providerId: string): ProviderRegion | null {
  const id = providerId === "dsh" ? "deepseek-harness" : providerId;
  if (DOMESTIC_PROVIDER_IDS.has(id)) return "domestic";
  if (FOREIGN_PROVIDER_IDS.has(id)) return "foreign";
  return customProviderRegions()[id] ?? null;
}
const regionLabel = (r: ProviderRegion | null) => r === "domestic" ? "国内" : r === "foreign" ? "国外" : "自定义";
function regionTagHtml(providerId: string): string {
  const r = providerRegion(providerId);
  return `<span class="region-tag ${r ?? "custom"}">${regionLabel(r)}</span>`;
}
type RegionFilter = "all" | ProviderRegion;
let regionFilter: RegionFilter = (() => {
  try { const v = localStorage.getItem("zhiqun_region_filter"); return v === "domestic" || v === "foreign" ? v : "all"; }
  catch { return "all"; }
})();
function renderRegionFilter(): string {
  const opts: Array<{ id: RegionFilter; label: string }> = [
    { id: "all", label: "全部" }, { id: "domestic", label: "国内" }, { id: "foreign", label: "国外" },
  ];
  return `<div class="region-filter" role="tablist" aria-label="国内国外筛选">${opts.map((o) =>
    `<button class="region-filter-btn ${o.id} ${regionFilter === o.id ? "active" : ""}" data-region-filter="${o.id}" type="button">${o.label}</button>`).join("")}</div>`;
}

// Muse/Hark 有额度接口、小豆走原生额度同步（quotaText 直接透传显示）；
// 其余平台识别不了额度，卡片显示“额度未识别”，不能一直转圈，也不能写成无额度。
const QUOTA_PROVIDER_IDS = new Set(["muse", "hark", "xiaodou", "chatgpt", "claude", "workbuddy", "xingchen", "todayai", "doubao", "grok"]);
const quotaSyncSince = new Map<string, number>();
const quotaSyncedAt = new Map<string, number>();
const quotaSeenText = new Map<string, string>();
const QUOTA_SYNC_TIMEOUT_MS = 30000;

// —— 状态三档 + 探测分级（2026-12-19）——
// 三档：已登录（确认登录且页面无异常）/ 检测中（还没确认，不误报离线）/
// 连不上（已确认未登录或页面异常）。探测分级：当前打开平台每 30 秒检查
// 一次、需要确认时优先请求探测；后台全账号保持 3 分钟节流防风控。
// Muse 账号安全不放宽：前端请求间隔也不低于后端 5 分钟冷却；其他平台
// 前端与后端当前平台冷却同为60秒，拒绝时不打平台、不刷提示条。
type AccountConnState = "online" | "checking" | "unreachable";
const PROBE_FAST_CHECK_MS = 60_000; // 与后端当前平台60秒冷却对齐，Muse仍300秒
const PROBE_ALL_MIN_INTERVAL_MS = 180_000;
const probeRequestMinIntervalMs = (providerId: string) =>
  canonicalProviderId(providerId) === "muse" ? 300_000 : PROBE_FAST_CHECK_MS;
const lastProviderProbeRequestAt = new Map<string, number>();
const probeInFlightUntilByProvider = new Map<string, number>();
let lastAllProbeRequestAt = 0;
let allProbeInFlightUntil = 0;
const suppressedProbeNotices = new Set<string>();
const PROBE_NOTICE_RE = /^(防风控节流：当前平台|防风控节流：Muse|已开始刷新当前平台|上一轮状态刷新还在|当前平台暂无账号)/;

function isProbeInFlightFor(providerId: string): boolean {
  const now = Date.now();
  return now < allProbeInFlightUntil || now < (probeInFlightUntilByProvider.get(canonicalProviderId(providerId)) ?? 0);
}

function accountConnState(
  state: ManagerSnapshot,
  acc: AccountRecord
): { kind: AccountConnState; label: string; detail: string } {
  const pageError = acc.authState === "logged_out" ? null : findAccountPageError(state, acc);
  if (acc.authState === "authenticated" && !pageError) {
    return { kind: "online", label: "已登录", detail: "" };
  }
  // 正在重新探测时先显示检测中，不拿旧异常误报连不上；探测窗口过后
  // 若异常还在，下一次渲染自动回到连不上。
  if (acc.authState === "unknown" || isProbeInFlightFor(acc.providerId)) {
    return { kind: "checking", label: "检测中", detail: pageError ?? "" };
  }
  if (acc.authState === "logged_out") {
    return { kind: "unreachable", label: "连不上 · 未登录", detail: "未登录" };
  }
  return { kind: "unreachable", label: "连不上", detail: pageError ?? "状态异常" };
}

// 鸿蒙兼容模式（MULTI_PROFILE 不可用）自动开性能模式：关毛玻璃/动画/大阴影，
// 首页群聊少卡。只在收到鸿蒙兼容提示的设备上置位，小米不触发。
const COMPAT_FLAG_KEY = "zhiqun-compat-mode";
function compatModeOn(): boolean {
  try { return localStorage.getItem(COMPAT_FLAG_KEY) === "1"; } catch { return false; }
}
function noteCompatNotice(snap: ManagerSnapshot): void {
  if (snap.notice?.includes("鸿蒙兼容模式")) {
    try { localStorage.setItem(COMPAT_FLAG_KEY, "1"); } catch { /* ignore */ }
    document.documentElement.dataset.perf = "1";
  }
}
function suppressProbeNotice(snap: ManagerSnapshot): ManagerSnapshot {
  if (snap.notice && suppressedProbeNotices.has(snap.notice)) {
    return { ...snap, notice: null };
  }
  return snap;
}

function markProbeInFlight(providerId: string | null, accountCount: number): void {
  // 后端逐个错峰探测，窗口按账号数估；窗口内异常账号显示检测中。
  const until = Date.now() + Math.min(providerId ? 300_000 : 180_000, 20_000 + Math.max(1, accountCount) * 12_000);
  if (providerId) probeInFlightUntilByProvider.set(canonicalProviderId(providerId), until);
  else allProbeInFlightUntil = until;
  window.setTimeout(() => {
    if (viewMode === "groups" && modal.kind === "none" && snapshot) {
      const sig = groupViewSignature(snapshot);
      if (sig === lastGroupViewSignature) return;
      lastGroupViewSignature = sig;
    }
    render(); restoreScrollPosition();
  }, Math.max(1_000, until - Date.now() + 500));
}

// 自动探测走直连 invoke（不占 callCommand 的 busy 锁、不刷提示条）；
// 手动刷新仍走 callCommand，提示照常显示给用户看。
async function requestAutoProbe(cmd: string, args: Record<string, unknown>, providerId: string | null): Promise<void> {
  if (busy) {
    // 忙时跳过不占探测间隔，下一轮检查立即重试（尤其 Muse 5 分钟闸）。
    if (providerId) lastProviderProbeRequestAt.delete(canonicalProviderId(providerId));
    else lastAllProbeRequestAt = 0;
    return;
  }
  const seqAtStart = callCommandSeq;
  try {
    const snap = await invoke<ManagerSnapshot>(cmd, args);
    noteCompatNotice(snap);
    const notice = snap.notice ?? "";
    if (PROBE_NOTICE_RE.test(notice)) suppressedProbeNotices.add(notice);
    if (providerId) {
      if (notice.startsWith("已开始刷新")) {
        markProbeInFlight(providerId, snap.accounts.filter((a) => canonicalProviderId(a.providerId) === canonicalProviderId(providerId)).length);
      }
    } else {
      markProbeInFlight(null, snap.accounts.length);
    }
    if (seqAtStart === callCommandSeq && !busy) {
      snapshot = suppressProbeNotice(snap);
      syncViewModeFromSnapshot(snapshot);
      if (viewMode === "groups" && modal.kind === "none") {
        const sig = groupViewSignature(snapshot);
        if (sig === lastGroupViewSignature) return;
        lastGroupViewSignature = sig;
      }
      render();
      restoreScrollPosition();
    }
  } catch {
    // 自动探测失败静默：下一轮 30 秒检查会再试，不打扰用户。
  }
}

function requestAllProbe(force = false): void {
  const now = Date.now();
  if (!force && now - lastAllProbeRequestAt < PROBE_ALL_MIN_INTERVAL_MS) return; // 后台节流不放宽
  lastAllProbeRequestAt = now;
  void requestAutoProbe("trigger_quota_sync", {}, null);
}

// 当前打开平台快探：只在有账号需要确认（检测中/连不上）时请求，
// 全部已登录不反复打；Muse 请求间隔不低于 5 分钟，账号安全优先。
function maybeFastProbeCurrentProvider(forceCheck = false): void {
  if (!snapshot || document.visibilityState !== "visible") return;
  if (modal.kind !== "none") return; // 弹窗填表时不打扰，关弹窗后下一轮检查
  if (viewMode !== "provider" && !forceCheck) return;
  const providerId = snapshot.selectedProviderId;
  const accounts = snapshot.accounts.filter(
    (a) => canonicalProviderId(a.providerId) === canonicalProviderId(providerId)
  );
  if (!accounts.length) return;
  // 未登录账号不反复快探（免得徽标在连不上/检测中间翻），除非正是当前
  // 打开登录页的账号——登录完成后要尽快确认。
  const needsCheck = accounts.some((a) => {
    const kind = accountConnState(snapshot!, a).kind;
    if (kind === "checking") return true;
    if (kind === "unreachable" && a.authState !== "logged_out") return true;
    return a.authState === "logged_out" && isSameKey(snapshot!.activeAccount, a);
  });
  if (!needsCheck) return;
  const now = Date.now();
  const key = canonicalProviderId(providerId);
  if (now - (lastProviderProbeRequestAt.get(key) ?? 0) < probeRequestMinIntervalMs(providerId)) return;
  lastProviderProbeRequestAt.set(key, now);
  void requestAutoProbe("trigger_provider_quota_sync", { providerId }, providerId);
}

// 顶部 Agent 下拉：爹地点名的全部平台都必须出现，未添加的也列出（点选打开添加弹窗预选）。
// 已添加的用 snapshot.providers 的名称；自定义保存的平台（不在预设里）追加在后面。
// 旧 id 兼容：dsh 已合并进 DeepSeek Harness（DSH），旧账号/旧配置按合并项算。
function canonicalProviderId(id: string): string {
  return id === "dsh" ? "deepseek-harness" : id;
}

function topProviderOptions(snapshot: ManagerSnapshot): Array<{ id: string; label: string; added: boolean; region: ProviderRegion | null }> {
  const byId = new Map(snapshot.providers.map((p) => [canonicalProviderId(p.id as string), p]));
  const options = PLATFORM_PRESETS.map((preset) => {
    const existing = byId.get(preset.id);
    // DeepSeek Harness（DSH）后端有预设占位但没入口网址，爹地没填自部署网址前
    // 不能算已添加，点选仍要打开添加弹窗填网址（已有账号的除外）。
    const added = Boolean(
      existing &&
        (existing.entryUrl ||
          snapshot.accounts.some((a) => canonicalProviderId(a.providerId) === preset.id))
    );
    return {
      id: preset.id,
      // 未添加后缀缩短为「·未加」，给下拉宽度留给平台名本身。
      label: added && existing ? existing.name : `${preset.label}·未加`,
      added,
      region: providerRegion(preset.id),
    };
  });
  for (const p of snapshot.providers) {
    if (canonicalProviderId(p.id) !== "codex" && !PLATFORM_PRESETS.some((preset) => preset.id === canonicalProviderId(p.id))) {
      options.push({ id: p.id, label: p.name, added: true, region: providerRegion(p.id) });
    }
  }
  return options;
}

type ModalMode =
  | { kind: "none" }
  | ({ kind: "add"; providerId: ProviderId; platformChoice?: string; customNameDraft?: string; customUrlDraft?: string; regionDraft?: ProviderRegion } & AccountDraft)
  | ({ kind: "rename"; account: AccountRecord } & AccountDraft)
  | { kind: "remove"; account: AccountRecord }
  | {
      kind: "group";
      group?: GroupChatRecord;
      nameDraft: string;
      selectedMembers: AccountKey[];
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "group-knowledge";
      group: GroupChatRecord;
      tab: "context" | "skills" | "roles" | "adapters";
      contextDraft: string;
      skillsDraft: GroupSharedSkill[];
      rolesDraft: GroupMemberRole[];
      skillNameDraft: string;
      skillDescDraft: string;
      skillContentDraft: string;
      editingSkillId: string | null;
      adaptersSnap?: SiteAdaptersSnapshot | null;
      adaptersJsonDraft: string;
      adaptersLoaded?: boolean;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "external-agents";
      editingId: string | null;
      formKind: ExternalAgentKind;
      nameDraft: string;
      baseUrlDraft: string;
      apiKeyDraft: string;
      modelDraft: string;
      commandDraft: string;
      argsDraft: string;
      workdirDraft: string;
      error?: string;
      saving?: boolean;
    }
  | { kind: "delete-group"; group: GroupChatRecord }
  | {
      kind: "settings";
      minimizeToTray: boolean;
      globalShortcut: string;
      autoApprove: boolean;
      isolateSameProxyKeepAlive: boolean;
      silentSyncIntervalMins: number;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "sync";
      tab: "lan" | "file";
      relayEnabled: boolean;
      relayUrlDraft: string;
      lanSharePassDraft: string;
      lanShareInfo?: LanSyncShareInfo | null;
      lanShareBusy?: boolean;
      lanPullAddrDraft: string;
      lanPullPassDraft: string;
      lanPullBusy?: boolean;
      lanScanBusy?: boolean;
      fileExportPassDraft: string;
      fileExportResult?: ExportSyncBundleResponse | null;
      fileExportBusy?: boolean;
      fileImportJsonDraft: string;
      fileImportFileName?: string;
      fileImportPassDraft: string;
      fileImportBusy?: boolean;
      importSummary?: SyncImportSummary | null;
      includeProxy: boolean;
      selectedAccountKeys: string[] | null;
      copyHint?: string;
      error?: string;
    }
  | { kind: "online-agents" }
  | { kind: "update" };

type ProviderLogoSpec = { src: string; fullBleed: boolean; monoDark?: boolean };

const PROVIDER_LOGOS: Record<string, ProviderLogoSpec> = {
  muse: { src: "/logos/muse.png", fullBleed: true },
  hark: { src: "/logos/hark.svg", fullBleed: false, monoDark: true },
  todayai: { src: PROVIDER_LOGO_DATA["todayai"], fullBleed: true },
  chatgpt: { src: PROVIDER_LOGO_DATA["chatgpt"], fullBleed: true },
  grok: { src: PROVIDER_LOGO_DATA["grok"], fullBleed: true },
  workbuddy: { src: PROVIDER_LOGO_DATA["workbuddy"], fullBleed: false },
  doubao: { src: PROVIDER_LOGO_DATA["doubao"], fullBleed: true },
  xiaodou: { src: PROVIDER_LOGO_DATA["xiaodou"], fullBleed: true },
  deepseek: { src: PROVIDER_LOGO_DATA["deepseek"], fullBleed: false },
  "deepseek-harness": { src: PROVIDER_LOGO_DATA["deepseek-harness"], fullBleed: false },
  gemini: { src: PROVIDER_LOGO_DATA["gemini"], fullBleed: false },
  claude: { src: PROVIDER_LOGO_DATA["claude"], fullBleed: true },
  xingchen: { src: PROVIDER_LOGO_DATA["xingchen"], fullBleed: true },
  yuanbao: { src: PROVIDER_LOGO_DATA["yuanbao"], fullBleed: true },
  tiangong: { src: PROVIDER_LOGO_DATA["tiangong"], fullBleed: false },
  // 千问暂未取到官方站点图标，用「千」字徽标（provider-logos 里注明），拿到官方图再换。
  qianwen: { src: PROVIDER_LOGO_DATA["qianwen"], fullBleed: true },
  qoder: { src: PROVIDER_LOGO_DATA["qoder"], fullBleed: false },
  tabbit: { src: PROVIDER_LOGO_DATA["tabbit"], fullBleed: true },
};

const GROUP_SKILL_PRESETS: Array<Omit<GroupSharedSkill, "id" | "enabled">> = [
  {
    name: "极致简洁中文",
    description: "约束各成员直接给结论和关键点，禁止寒暄和铺垫。",
    content: "统一使用简体中文回复；直接给结论、关键依据和可执行方案，禁止客套和冗余铺垫。",
  },
  {
    name: "架构与风险评审",
    description: "从稳定性、边界情况、安全性和性能四个维度输出意见。",
    content: "分析技术方案时优先检查边界情况、并发竞争、权限安全与资源占用，明确指出取舍与潜在风险。",
  },
  {
    name: "交叉事实核查",
    description: "要求先指出前序发言或前提中的漏洞，再补充新结论。",
    content: "若共享上下文或前序成员发言存在矛盾、假设漏洞或遗漏，请先指出修正，再给出补充判断。",
  },
];

const EXTERNAL_AGENT_PRESETS: Array<{
  label: string;
  kind: ExternalAgentKind;
  name: string;
  baseUrl: string;
  model: string;
  command: string;
  args: string;
}> = [
  {
    label: "OpenAI",
    kind: "openai_api",
    name: "GPT-4o",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o",
    command: "",
    args: "",
  },
  {
    label: "DeepSeek",
    kind: "openai_api",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    command: "",
    args: "",
  },
  {
    label: "本地模型",
    kind: "openai_api",
    name: "Ollama-Qwen",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:14b",
    command: "",
    args: "",
  },
  {
    label: "Claude CLI",
    kind: "local_cli",
    name: "Claude-Code",
    baseUrl: "",
    model: "",
    command: "claude",
    args: "-p",
  },
];

const ICON_EXTERNAL = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`;
const ICON_REFRESH = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>`;
const ICON_EDIT = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
const ICON_TRASH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
const ICON_USER_PLUS = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>`;
const ICON_UPDATE = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
const ICON_SETTINGS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
const ICON_THEME_DARK = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
const ICON_THEME_LIGHT = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><line x1="12" y1="2" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="22"/><line x1="4.93" y1="4.93" x2="6.34" y2="6.34"/><line x1="17.66" y1="17.66" x2="19.07" y2="19.07"/><line x1="2" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="22" y2="12"/><line x1="6.34" y1="17.66" x2="4.93" y2="19.07"/><line x1="19.07" y1="4.93" x2="17.66" y2="6.34"/></svg>`;
const ICON_THEME_SYSTEM = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`;
const ICON_BOLT = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
const ICON_SORT = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M6 12h12"/><path d="M10 18h4"/></svg>`;
const ICON_GROUP = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 10h.01"/><path d="M12 10h.01"/><path d="M16 10h.01"/></svg>`;
const ICON_PIN = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/><line x1="12" x2="12" y1="7" y2="13"/><line x1="15" x2="9" y1="10" y2="10"/></svg>`;
const ICON_SYNC = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
const ICON_QR_SCAN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" x2="17" y1="12" y2="12"/></svg>`;
const syncingMsgIds = new Set<string>();

const THEME_STORAGE_KEY = "maam_theme_mode_v2"; // v0.4.2 换键：旧浅色存档不再盖住深色科技UI，默认深色
const systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
let themeMode: ThemeMode = loadSavedThemeMode();

function loadSavedThemeMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return "dark";
}

function effectiveTheme(): "light" | "dark" {
  if (themeMode === "system") {
    return systemDarkQuery.matches ? "dark" : "light";
  }
  return themeMode;
}

function applyTheme(): void {
  document.documentElement.dataset.theme = effectiveTheme();
}

function themeLabel(mode: ThemeMode): string {
  if (mode === "dark") return "深色";
  if (mode === "light") return "浅色";
  return "跟随";
}

function themeIcon(mode: ThemeMode): string {
  if (mode === "dark") return ICON_THEME_DARK;
  if (mode === "light") return ICON_THEME_LIGHT;
  return ICON_THEME_SYSTEM;
}

function cycleThemeMode(): void {
  themeMode = themeMode === "system" ? "light" : themeMode === "light" ? "dark" : "system";
  try {
    localStorage.setItem(THEME_STORAGE_KEY, themeMode);
  } catch {
    // ignore storage errors
  }
  applyTheme();
  rerenderPreservingScroll();
}

applyTheme();
systemDarkQuery.addEventListener("change", () => {
  if (themeMode === "system") {
    applyTheme();
    if (snapshot) {
      rerenderPreservingScroll();
    }
  }
});

let snapshot: ManagerSnapshot | null = null;
let modal: ModalMode = { kind: "none" };
let optimisticSwitching: AccountKey | null = null;
let busy = false;
let viewMode: "provider" | "groups" = "provider";
let mobileGroupPane: "list" | "chat" = "list";
let lastGroupListScroll = 0;
let shouldAnimateModal = false;
let modalOverlayScrollTop = 0;
let groupMemberPickerScrollTop = 0;
let modalCardScrollTop = 0;

(window as unknown as { __maamHandleAndroidBack?: () => boolean }).__maamHandleAndroidBack = () => {
  if (
    groupMembersOpen || groupEditOpen || groupTargetMenuOpen || captainMenuOpen ||
    mobileProviderMenuOpen || coordPopupOpen || paletteOpen || newTopicConfirmGroupId !== null
  ) {
    closeAllDropdowns();
    render();
    return true;
  }
  if (modal.kind !== "none") {
    void setModal({ kind: "none" });
    return true;
  }
  if (viewMode === "groups" && mobileGroupPane === "chat") {
    mobileGroupPane = "list";
    render();
    return true;
  }
  if (viewMode === "groups") {
    viewMode = "provider";
    render();
    return true;
  }
  return false;
};

function modalOverlayClass(): string {
  return shouldAnimateModal ? "inline-modal animate-in" : "inline-modal";
}
const groupDrafts: Record<string, string> = {};
// 长列表分页：默认只渲染最近30条，点“查看更早”每次+30，避免长群全量DOM卡滑动
const GROUP_MSG_PAGE = 30;
const groupVisibleCount: Record<string, number> = {};
const groupTargets: Record<string, AccountKey[]> = {};
const groupAutoChannels: Record<string, string[]> = {};
// 全体必须明确点选才生效；默认没选任何人=没喊，发送会被拦下
const groupAllSelected: Record<string, boolean> = {};
let newTopicConfirmGroupId: string | null = null;
// 群聊窗口收纳开关：成员条/编辑操作排/点名下拉默认收起，中间聊天区变长
let groupMembersOpen = false;
let groupEditOpen = false;
let groupTargetMenuOpen = false;
const groupScrollOffsets: Record<string, number> = {};
let groupScrolledToBottom = true;
let groupPinToken = 0;
const processedCoordMsgKeys = new Set<string>();
const markedReadCounts: Record<string, number> = {};
let forceGroupScrollBottom = false;
// 当前 DOM 里 .group-messages 实际显示的是哪个群。切群时 snapshot 已先变，
// 保存旧位置必须记到旧群名下，否则旧群的滚动位置会污染新群。
let renderedGroupId: string | null = null;
let groupSending = false;
let pendingGroupImageDataUrl: string | null = null; // 上传图片随下一条发送跟随消息输出
let groupComposerAlert = "";
// 红框叉掉后同类提示（等待秒数变化等）不再顶回来：按去数字归一化记已关闭类，
let groupAlertDismissedKey = "";
const groupAlertKey = (t: string) => t.replace(/\d+/g, "#");
const groupAlertVisible = () => !!groupComposerAlert && groupAlertKey(groupComposerAlert) !== groupAlertDismissedKey;
// 顶部红框几秒自动退出（2026-12-20 爹爹定）：出现后 3 秒自动关闭，不用手动叉。
// 同类提示刷新（等待秒数变化）不重置计时，否则每 5 秒刷新永远退不掉；
// 自动退出后按同类记已关闭，等待提示不会顶回来，新失败/新消息照常显示；
// 顺序锁进行中「跳过他」保留为独立小行，不随红框一起消失。
const GROUP_ALERT_AUTO_DISMISS_MS = 3000;
let groupAlertTimer: number | undefined;
let groupAlertTimerKey = "";
function scheduleGroupAlertAutoDismiss(): void {
  if (!groupAlertVisible()) {
    if (groupAlertTimer !== undefined) window.clearTimeout(groupAlertTimer);
    groupAlertTimer = undefined;
    groupAlertTimerKey = "";
    return;
  }
  const key = groupAlertKey(groupComposerAlert);
  if (groupAlertTimer !== undefined && groupAlertTimerKey === key) return;
  if (groupAlertTimer !== undefined) window.clearTimeout(groupAlertTimer);
  groupAlertTimerKey = key;
  groupAlertTimer = window.setTimeout(() => {
    groupAlertTimer = undefined;
    groupAlertTimerKey = "";
    if (groupComposerAlert && groupAlertKey(groupComposerAlert) === key) {
      groupAlertDismissedKey = key;
      groupComposerAlert = "";
      render();
      restoreScrollPosition();
    }
  }, GROUP_ALERT_AUTO_DISMISS_MS);
}
let paletteOpen = false;
let paletteQuery = "";
// 顺序锁：群聊派发全局串行队列 + 当前链进行标记（发送按钮/提示据此锁定）
let sequentialDispatchActive = false;
let groupDispatchChain: Promise<unknown> = Promise.resolve();
const autoRetriedMsgIds = new Set<string>();
let coordPopupOpen = false; // 协调弹窗：点入口打开，可关闭
let qcReportByGroup: Record<string, coord.QcReport> = {}; // 群聊质检结果（按群）
let captainMenuOpen = false; // 队长选择：自绘弹窗跟随整体深色设计
let mobileProviderMenuOpen = false;
// 所有弹窗/下拉框点空白自动收回：统一收口，避免每个弹窗各写一套漏掉。
// except 指当前正要打开的那一个，打开它时顺手收掉其他下拉，不叠着开。
function closeAllDropdowns(except?: string, preserveMention = false): boolean {
  let changed = false;
  const close = (name: string, isOpen: boolean, set: () => void) => {
    if (name !== except && isOpen) { set(); changed = true; }
  };
  close("members", groupMembersOpen, () => { groupMembersOpen = false; });
  close("edit", groupEditOpen, () => { groupEditOpen = false; });
  close("target", groupTargetMenuOpen, () => { groupTargetMenuOpen = false; });
  close("captain", captainMenuOpen, () => { captainMenuOpen = false; });
  close("provider", mobileProviderMenuOpen, () => { mobileProviderMenuOpen = false; });
  close("coord", coordPopupOpen, () => { coordPopupOpen = false; });
  close("palette", paletteOpen, () => { paletteOpen = false; });
  if (except !== "edit" && newTopicConfirmGroupId !== null) {
    newTopicConfirmGroupId = null;
    changed = true;
  }
  const mentionEl = document.querySelector<HTMLElement>("#group-mention-menu");
  if (!preserveMention && mentionEl && !mentionEl.hidden) {
    mentionEl.hidden = true;
    mentionEl.innerHTML = "";
  }
  return changed;
}
let lastRenderedUpdateStage: string | null = null;
const copyingCookies = new Set<string>();
let downloadToast: DownloadNoticeEvent | null = null;
let downloadToastTimer: number | undefined;
let draggingAccountUuid: string | null = null;

function clearDownloadToastTimer(): void {
  if (downloadToastTimer !== undefined) {
    window.clearTimeout(downloadToastTimer);
    downloadToastTimer = undefined;
  }
}

function scheduleDownloadToastDismiss(): void {
  clearDownloadToastTimer();
  if (!downloadToast || downloadToast.status === "started") return;
  downloadToastTimer = window.setTimeout(() => {
    downloadToast = null;
    rerenderPreservingScroll();
  }, 12000);
}

const updateState: {
  checking: boolean;
  installing: boolean;
  result: UpdateCheckResult | null;
  progress: UpdateProgressEvent | null;
  error: string | null;
  outcomeStatus: string | null;
  outcomeMessage: string | null;
  lastCheckedAt: number;
  lastFailedAt: number;
  notifiedVersion: string;
} = {
  checking: false,
  installing: false,
  result: null,
  progress: null,
  error: null,
  outcomeStatus: null,
  outcomeMessage: null,
  lastCheckedAt: 0,
  lastFailedAt: 0,
  notifiedVersion: (() => { try { return localStorage.getItem("zhiqun_update_dismissed_version") || ""; } catch { return ""; } })(),
};

const scrollOffsets: Record<string, number> = {};

function isSameKey(a: AccountKey | null, b: AccountRecord): boolean {
  return Boolean(a && a.providerId === b.providerId && a.uuid === b.uuid);
}

function sameAccountKey(a: AccountKey, b: AccountKey): boolean {
  return a.providerId === b.providerId && a.uuid === b.uuid;
}

function isMobilePlatform(platform: ManagerSnapshot["platform"] | undefined): boolean {
  return platform === "android" || platform === "ios";
}

function syncViewModeFromSnapshot(_state: ManagerSnapshot | null): void {
  // 爹爹定版：打开软件直接跳首页（账号页），不被上次的 activeGroupId 拉进群聊；
  // 进群聊只走显式点击（群聊按钮/建群），那些入口自己设置 viewMode。
}

function findAccountPageError(
  state: ManagerSnapshot | null,
  key: AccountKey
): string | null {
  if (!state?.accountErrors) return null;
  const hit = state.accountErrors.find(
    (e) => e.providerId === key.providerId && e.uuid === key.uuid
  );
  return hit && hit.message.trim() ? hit.message.trim() : null;
}

function isAccountGroupEligible(state: ManagerSnapshot, acc: AccountRecord): boolean {
  // 无额度/未识别/登录态异常都不能把成员清出群聊，发送时再验。
  // 但入口为空（DSH 没填自部署网址）禁止直接入群，必须先走填网址流程；
  // 已在群里的成员编辑时仍可见可取消（见编辑群孤儿/失效成员区）。
  const provider = state.providers.find(
    (p) => canonicalProviderId(p.id) === canonicalProviderId(acc.providerId)
  );
  return Boolean(provider && provider.enabled && provider.entryUrl);
}

function formatShortTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function groupHasNeedsAuth(group: GroupChatRecord): boolean {
  return group.messages.some((m) => m.status === "needs_auth");
}

function isExternalProviderId(providerId: ProviderId): boolean {
  return providerId === "api" || providerId === "cli";
}

function findAccountRecord(state: ManagerSnapshot, key: AccountKey | null): AccountRecord | undefined {
  if (!key || isExternalProviderId(key.providerId)) return undefined;
  return state.accounts.find((a) => a.providerId === key.providerId && a.uuid === key.uuid);
}

function findExternalAgent(state: ManagerSnapshot, key: AccountKey | null): ExternalAgentRecord | undefined {
  if (!key || !isExternalProviderId(key.providerId)) return undefined;
  return (state.externalAgents ?? []).find((e) => e.id === key.uuid);
}

function resolveMemberMeta(
  state: ManagerSnapshot,
  key: AccountKey
): {
  key: AccountKey;
  isExternal: boolean;
  acc?: AccountRecord;
  ext?: ExternalAgentRecord;
  alias: string;
  providerShort: string;
  loggedOut: boolean;
  pageError: string | null;
  warm: boolean;
  online: boolean;
  connState: AccountConnState;
  connLabel: string;
} {
  if (isExternalProviderId(key.providerId)) {
    const ext = findExternalAgent(state, key);
    return {
      key,
      isExternal: true,
      ext,
      alias: ext?.name ?? key.uuid.slice(0, 6),
      providerShort: key.providerId === "api" ? "接口" : "本地",
      loggedOut: !ext,
      pageError: null,
      warm: Boolean(ext),
      online: Boolean(ext),
      connState: ext ? "online" : "unreachable",
      connLabel: ext ? "已配置" : "连不上 · 未配置",
    };
  }
  const acc = findAccountRecord(state, key);
  const pInfo = state.providers.find((p) => p.id === key.providerId);
  const loggedOut = !acc || acc.authState === "logged_out";
  // 三档判定统一走 accountConnState：检测中不算在线也不误报离线；
  // 安卓 warmAccounts 恒为空，不能拿它判在线。
  const conn = acc
    ? accountConnState(state, acc)
    : { kind: "unreachable" as AccountConnState, label: "连不上 · 未登录", detail: "未登录" };
  return {
    key,
    isExternal: false,
    acc,
    alias: acc?.alias ?? key.uuid.slice(0, 6),
    providerShort: pInfo?.shortName ?? key.providerId.toUpperCase(),
    loggedOut,
    pageError: loggedOut ? null : findAccountPageError(state, key),
    warm: state.warmAccounts.some((w) => sameAccountKey(w, key)),
    online: conn.kind === "online",
    connState: conn.kind,
    connLabel: conn.label,
  };
}

function resolveMemberCategory(
  state: ManagerSnapshot,
  key: AccountKey
): { id: string; label: string } {
  if (key.providerId === "api") {
    return { id: "api", label: "接口" };
  }
  if (key.providerId === "cli") {
    return { id: "cli", label: "本地命令" };
  }
  const pInfo = state.providers.find((p) => p.id === key.providerId);
  return {
    id: pInfo?.id ?? key.providerId,
    label: pInfo?.shortName ?? key.providerId.toUpperCase(),
  };
}

function groupByMemberCategory<T extends { key: AccountKey }>(
  state: ManagerSnapshot,
  items: T[]
): Array<{ id: string; label: string; items: T[] }> {
  const buckets = new Map<string, { id: string; label: string; items: T[] }>();
  for (const item of items) {
    const cat = resolveMemberCategory(state, item.key);
    let bucket = buckets.get(cat.id);
    if (!bucket) {
      bucket = { ...cat, items: [] };
      buckets.set(cat.id, bucket);
    }
    bucket.items.push(item);
  }
  const orderedIds: string[] = [
    ...state.providers.map((p) => p.id),
    "api",
    "cli",
  ];
  const result: Array<{ id: string; label: string; items: T[] }> = [];
  for (const id of orderedIds) {
    const b = buckets.get(id);
    if (b && b.items.length > 0) {
      result.push(b);
      buckets.delete(id);
    }
  }
  for (const b of buckets.values()) {
    if (b.items.length > 0) {
      result.push(b);
    }
  }
  return result;
}

function resolveGroupMessageSenderName(state: ManagerSnapshot, msg: GroupChatMessage): string {
  if (msg.sender && isExternalProviderId(msg.sender.providerId)) {
    return findExternalAgent(state, msg.sender)?.name || msg.senderName;
  }
  const acc = findAccountRecord(state, msg.sender);
  return acc?.alias || msg.senderName;
}

function bubbleColorIndex(key: string): number { let h = 0; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % 8; }

function renderMemberAvatarNode(
  _state: ManagerSnapshot,
  acc: AccountRecord | undefined,
  fallbackName: string,
  extraClass = "",
  externalKind?: ExternalAgentKind,
  fallbackProviderId?: string
): string {
  if (externalKind) {
    const extCls = externalKind === "openai_api" ? "ext-api" : "ext-cli";
    const badge = externalKind === "openai_api" ? "接口" : "本地";
    return `<div class="avatar ${extCls} ${escapeHtml(extraClass)}">${badge}</div>`;
  }
  if (acc?.avatarUrl) {
    return `<div class="avatar has-photo ${escapeHtml(extraClass)}"><img loading="lazy" decoding="async" src="${escapeHtml(acc.avatarUrl)}" class="avatar-photo" alt="" draggable="false" /></div>`;
  }
  const logoCfg = PROVIDER_LOGOS[canonicalProviderId(acc?.providerId || fallbackProviderId || "")];
  if (logoCfg) {
    return `<div class="avatar has-photo platform-avatar ${escapeHtml(extraClass)}"><img src="${logoCfg.src}" class="avatar-photo" alt="" draggable="false" /></div>`;
  }
  const cls = acc ? acc.providerId : "custom";
  const initial = Array.from((acc?.alias || fallbackName).trim())[0]?.toUpperCase() || "#";
  return `<div class="avatar ${cls} ${escapeHtml(extraClass)}">${escapeHtml(initial)}</div>`;
}

function effectiveSwitchingKey(state: ManagerSnapshot): AccountKey | null {
  return state.switchingAccount ?? optimisticSwitching;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderProviderLogo(provider: ProviderInfo, extraClass = ""): string {
  const cfg = PROVIDER_LOGOS[provider.id];
  if (cfg) {
    const cls = `${extraClass} ${cfg.fullBleed ? "full-bleed" : ""} ${cfg.monoDark ? "mono-dark-logo" : ""}`.trim();
    return `<img src="${cfg.src}" alt="${escapeHtml(provider.shortName)}" class="${cls}" draggable="false" />`;
  }
  const initial = Array.from(provider.shortName.trim())[0]?.toUpperCase() || "A";
  return `<span class="group-provider-tag ${escapeHtml(extraClass)}">${escapeHtml(initial)}</span>`;
}

function renderCategoryIcon(
  state: ManagerSnapshot,
  cat: { id: string; label: string }
): string {
  if (cat.id === "api") {
    return `<span class="cat-ext-icon ext-api" aria-hidden="true">接口</span>`;
  }
  if (cat.id === "cli") {
    return `<span class="cat-ext-icon ext-cli" aria-hidden="true">&gt;_</span>`;
  }
  const provider = state.providers.find((p) => p.id === cat.id);
  if (provider) {
    return renderProviderLogo(provider, "cat-logo-img");
  }
  const initial = Array.from(cat.label.trim())[0]?.toUpperCase() || "A";
  return `<span class="group-provider-tag">${escapeHtml(initial)}</span>`;
}

function computeAvatarText(acc: AccountRecord): string {
  if (acc.autoAlias) {
    return "@";
  }
  const clean = acc.alias.trim();
  const first = Array.from(clean)[0];
  return first ? first.toUpperCase() : "#";
}

function splitQuotaValue(raw: string): { main: string; note: string | null } {
  const m = raw.trim().match(/^(.*?)\s*[（(]([^）)]+)[）)]\s*$/);
  if (m && m[1].trim()) {
    return { main: m[1].trim(), note: m[2].trim() };
  }
  return { main: raw.trim(), note: null };
}

type QuotaStatus = "normal" | "extra" | "low" | "critical";

function resolveQuotaState(acc: AccountRecord): {
  status: QuotaStatus;
  label: string;
  extraDepleted: boolean;
} {
  if (acc.quotaDetail) {
    const d = acc.quotaDetail;
    const planUsed = d.planUsedPercent;
    const planVal = d.planValue || "";
    const planDepleted =
      (planUsed !== null && planUsed >= 100) ||
      planVal.includes("用尽") ||
      planVal.includes("DEPLETED");
    const planLow =
      !planDepleted &&
      ((planUsed !== null && planUsed >= 85) ||
        planVal.includes("偏低") ||
        planVal.includes("LOW"));
    const hasExtra = Boolean(
      d.extraLabel || d.extraValue || d.extraUsedPercent !== null
    );
    const extraUsed = d.extraUsedPercent;
    const extraVal = d.extraValue || "";
    const extraDepleted =
      hasExtra &&
      ((extraUsed !== null && extraUsed >= 100) ||
        extraVal.includes("用尽") ||
        extraVal.includes("耗尽") ||
        extraVal.includes("DEPLETED") ||
        /剩余\s*0(\s|个|口|$)/.test(extraVal));
    const extraLow =
      hasExtra &&
      !extraDepleted &&
      ((extraUsed !== null && extraUsed >= 85) ||
        extraVal.includes("偏低") ||
        extraVal.includes("LOW"));
    const extraIsCap = Boolean(d.extraLabel && /月|monthly/i.test(d.extraLabel));

    if (extraIsCap) {
      if (planDepleted) {
        return { status: "critical", label: "日满", extraDepleted };
      }
      if (extraDepleted) {
        return { status: "critical", label: "月满", extraDepleted };
      }
      if (planLow || extraLow) {
        return { status: "low", label: "偏低", extraDepleted };
      }
      return { status: "normal", label: "", extraDepleted };
    }

    if (planDepleted) {
      if (!hasExtra || extraDepleted) {
        return { status: "critical", label: "用尽", extraDepleted };
      }
      if (extraLow) {
        return { status: "low", label: "偏低", extraDepleted };
      }
      return { status: "extra", label: "用额外", extraDepleted };
    }
    if (planLow) {
      if (!hasExtra || extraDepleted) {
        return { status: "low", label: "偏低", extraDepleted };
      }
      return { status: "normal", label: "", extraDepleted };
    }
    return { status: "normal", label: "", extraDepleted };
  }

  if (acc.quotaPercent === 0 || Boolean(acc.quotaText?.includes("用尽"))) {
    return { status: "critical", label: "用尽", extraDepleted: false };
  }
  if (
    (typeof acc.quotaPercent === "number" && acc.quotaPercent <= 15) ||
    Boolean(acc.quotaText?.includes("偏低"))
  ) {
    return { status: "low", label: "偏低", extraDepleted: false };
  }
  return { status: "normal", label: "", extraDepleted: false };
}

function scoreAccountAvailability(
  acc: AccountRecord,
  pageError?: string | null
): {
  tier: number;
  score: number;
  available: boolean;
} {
  if (acc.authState === "logged_out" || pageError) {
    return { tier: 0, score: -1, available: false };
  }
  const q = resolveQuotaState(acc);
  if (q.status === "critical") {
    return { tier: 1, score: 0, available: false };
  }
  const d = acc.quotaDetail;
  if (d) {
    if (d.planUsedPercent === null && /无限|UNLIMITED/i.test(d.planValue)) {
      return { tier: 6, score: 100, available: true };
    }
    const extraIsCap = Boolean(d.extraLabel && /月|monthly/i.test(d.extraLabel));
    if (q.status === "extra") {
      const extraRem =
        typeof d.extraUsedPercent === "number" ? Math.max(0, 100 - d.extraUsedPercent) : 50;
      return { tier: 2, score: 200 + extraRem, available: true };
    }
    let rem =
      typeof d.planUsedPercent === "number"
        ? Math.max(0, 100 - d.planUsedPercent)
        : typeof acc.quotaPercent === "number"
          ? acc.quotaPercent
          : 50;
    if (extraIsCap && typeof d.extraUsedPercent === "number") {
      rem = Math.min(rem, Math.max(0, 100 - d.extraUsedPercent));
    }
    return { tier: q.status === "low" ? 3 : 5, score: rem, available: true };
  }
  if (typeof acc.quotaPercent === "number") {
    return { tier: q.status === "low" ? 3 : 5, score: acc.quotaPercent, available: true };
  }
  if (acc.authState === "authenticated") {
    return { tier: 4, score: 50, available: true };
  }
  return { tier: 2, score: 50, available: true };
}

function compareAccountAvailability(
  a: AccountRecord,
  b: AccountRecord,
  state?: ManagerSnapshot | null
): number {
  const sa = scoreAccountAvailability(a, state ? findAccountPageError(state, a) : null);
  const sb = scoreAccountAvailability(b, state ? findAccountPageError(state, b) : null);
  if (sb.tier !== sa.tier) return sb.tier - sa.tier;
  return sb.score - sa.score;
}

function formatShortResetText(raw: string | null): string {
  const clean = (raw ?? "").trim();
  if (!clean) return "";
  const m = clean.match(/^(?:每周限额将在|周限额重置时间[:：]?|将在)\s*(.+?)\s*$/);
  if (m && m[1]) {
    const inner = m[1].trim();
    return inner.endsWith("重置") ? inner : `${inner}重置`;
  }
  return clean;
}

function formatShortExtraText(
  detail: QuotaDetail,
  extraDepleted: boolean
): string | null {
  if (
    !detail.extraLabel &&
    !detail.extraValue &&
    detail.extraUsedPercent === null
  ) {
    return null;
  }
  const prefix = detail.extraLabel && /月|monthly/i.test(detail.extraLabel) ? "月" : "额外";
  if (extraDepleted) {
    return `${prefix} 100% · 已耗尽`;
  }
  const parsed = splitQuotaValue(detail.extraValue ?? "");
  const pctPart =
    typeof detail.extraUsedPercent === "number"
      ? `${detail.extraUsedPercent}%`
      : parsed.main.replace(/^已使用\s*/, "").trim();
  const notePart = parsed.note
    ? parsed.note
        .replace(/^剩余\s*/, "余 ")
        .replace(/个?口令$/, "")
        .replace(/\s*tokens?$/i, "")
        .trim()
    : "";
  if (pctPart && notePart) {
    return `${prefix} ${pctPart} · ${notePart}`;
  }
  if (notePart) {
    return `${prefix} · ${notePart}`;
  }
  if (pctPart) {
    return `${prefix} ${pctPart}`;
  }
  return detail.extraLabel ?? "额外额度";
}

type CookieExpiryTone = "normal" | "warn" | "critical" | "expired" | "session";

interface CookieExpiryDisplay {
  tone: CookieExpiryTone;
  shortText: string;
  detailText: string;
  tooltip: string;
}

function formatLocalDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCookieExpiry(acc: AccountRecord): CookieExpiryDisplay | null {
  if (acc.authState === "logged_out") return null;

  if (typeof acc.cookieExpiresAtMs === "number") {
    const diffMs = acc.cookieExpiresAtMs - Date.now();
    const absStr = formatLocalDateTime(acc.cookieExpiresAtMs);
    if (diffMs <= 0) {
      return {
        tone: "expired",
        shortText: "登录凭证已过期",
        detailText: `登录凭证已于 ${absStr} 过期（需重新登录或刷新）`,
        tooltip: `登录凭证过期时间：${absStr}`,
      };
    }

    const days = Math.floor(diffMs / 86_400_000);
    const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);
    const mins = Math.max(1, Math.floor((diffMs % 3_600_000) / 60_000));

    const shortText =
      days >= 365
        ? `登录凭证约 ${(days / 365).toFixed(1).replace(/\.0$/, "")} 年`
        : days >= 1
          ? `登录凭证剩 ${days} 天`
          : hours >= 1
            ? `登录凭证剩 ${hours} 小时`
            : `登录凭证剩 ${mins} 分钟`;

    const fullRem =
      days >= 1 && hours > 0
        ? `${days} 天 ${hours} 小时`
        : days >= 1
          ? `${days} 天`
          : hours >= 1
            ? `${hours} 小时 ${mins} 分钟`
            : `${mins} 分钟`;

    const tone: CookieExpiryTone =
      diffMs <= 24 * 3_600_000
        ? "critical"
        : diffMs <= 7 * 86_400_000
          ? "warn"
          : "normal";

    return {
      tone,
      shortText,
      detailText: `登录凭证有效期至 ${absStr}（剩余 ${fullRem}）`,
      tooltip: `登录凭证有效期至 ${absStr}`,
    };
  }

  if (acc.cookieSessionOnly) {
    return {
      tone: "session",
      shortText: "仅本次会话有效",
      detailText: "会话级登录凭证（关闭应用后可能需重新登录）",
      tooltip: "浏览器会话级登录凭证，未设置固定过期时间",
    };
  }

  return null;
}

function renderQuotaDetailPanel(
  detail: QuotaDetail,
  status: QuotaStatus,
  extraDepleted: boolean
): string {
  const shortVal =
    typeof detail.planUsedPercent === "number"
      ? `${detail.planUsedPercent}%`
      : splitQuotaValue(detail.planValue).main;
  const clamped =
    typeof detail.planUsedPercent === "number"
      ? Math.max(0, Math.min(100, detail.planUsedPercent))
      : null;
  const barHtml =
    clamped !== null
      ? `<div class="quota-bar-track ${status}"><div class="quota-bar-fill ${status} ${clamped > 0 ? "has-fill" : ""}" style="width:${clamped}%"></div></div>`
      : `<div class="quota-compact-spacer"></div>`;

  const rawReset = detail.planSubtext ?? "";
  const shortReset = formatShortResetText(rawReset);
  const shortExtra = formatShortExtraText(detail, extraDepleted);
  const fullExtraTitle = [
    detail.extraLabel,
    detail.extraValue,
    detail.extraSubtext,
  ]
    .filter(Boolean)
    .join(" · ");

  const metaHtml =
    shortReset || shortExtra
      ? `
        <div class="quota-compact-meta">
          <span class="quota-sub-text" title="${escapeHtml(rawReset)}">${escapeHtml(shortReset)}</span>
          ${shortExtra ? `<span class="quota-extra-pill ${status}" title="${escapeHtml(fullExtraTitle)}">${escapeHtml(shortExtra)}</span>` : ""}
        </div>
      `
      : "";

  return `
    <div class="quota-compact-main">
      <span class="quota-plan-label ${status}">${escapeHtml(detail.planLabel)}</span>
      ${barHtml}
      <span class="quota-val ${status}">${escapeHtml(shortVal)}</span>
    </div>
    ${metaHtml}
  `;
}

// 群聊消息区滚动：render() 是全量 innerHTML 重建，新 .group-messages 的
// scrollTop 默认 0（顶部）。以前靠各调用点手动 restore，139 处 render 里
// 大半没恢复，一刷新/弹提示/状态更新就跳回顶部。现收进 render 本身：
// 重建前保存、重建后恢复，所有路径都覆盖，不再漏。
function saveGroupScrollPosition(): void {
  const msgEl = document.querySelector<HTMLElement>(".group-messages");
  const gid = renderedGroupId ?? snapshot?.activeGroupId;
  // clientHeight 为 0 说明消息区当前不可见（列表页/弹窗期），此时读到的
  // scrollTop 是假的 0，记下来会把「在底部」误判成「在顶部」，跳过不记。
  if (msgEl && gid && msgEl.clientHeight > 0) {
    groupScrolledToBottom = msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight <= 64;
    groupScrollOffsets[gid] = msgEl.scrollTop;
  }
}

function restoreGroupScrollPosition(): void {
  if (!snapshot?.activeGroupId) return;
  const msgEl = document.querySelector<HTMLElement>(".group-messages");
  if (!msgEl) return;
  if (forceGroupScrollBottom || groupScrolledToBottom) {
    // 在底部（或明确要求到底部：进群/发消息）：钉住底部。
    // 图片/头像异步加载、输入框伸缩会让内容高度在重建后继续变，
    // 只钉一次会被后续高度变化甩离底部，所以下一帧和 150ms 后再钉；
    // 若用户这期间自己滑走了（scrollTop 变了）就不再抢。
    forceGroupScrollBottom = false;
    groupScrolledToBottom = true;
    const token = ++groupPinToken;
    let pinnedTop = -1;
    const pin = () => {
      if (token !== groupPinToken || !msgEl.isConnected) return;
      if (pinnedTop >= 0 && Math.abs(msgEl.scrollTop - pinnedTop) > 2) return;
      msgEl.scrollTop = msgEl.scrollHeight;
      pinnedTop = msgEl.scrollTop;
      if (snapshot?.activeGroupId) groupScrollOffsets[snapshot.activeGroupId] = pinnedTop;
    };
    pin();
    requestAnimationFrame(pin);
    window.setTimeout(pin, 150);
    window.setTimeout(pin, 450);
  } else if (snapshot.activeGroupId in groupScrollOffsets) {
    // 用户正翻看历史：保持原位，新消息不把人拽走。
    msgEl.scrollTop = groupScrollOffsets[snapshot.activeGroupId];
  } else {
    msgEl.scrollTop = msgEl.scrollHeight;
  }
}

function saveScrollPosition(): void {
  if (!snapshot) return;
  const listEl = document.querySelector<HTMLElement>(".account-list");
  if (listEl) {
    if (viewMode === "groups") {
      lastGroupListScroll = listEl.scrollTop;
    } else {
      scrollOffsets[snapshot.selectedProviderId] = listEl.scrollTop;
    }
  }
  saveGroupScrollPosition();
  const modalOverlayEl = document.querySelector<HTMLElement>(".inline-modal");
  if (modalOverlayEl) {
    modalOverlayScrollTop = modalOverlayEl.scrollTop;
  }
  const pickerEl = document.querySelector<HTMLElement>(".group-member-picker");
  if (pickerEl) {
    groupMemberPickerScrollTop = pickerEl.scrollTop;
  }
  const modalCardEl = document.querySelector<HTMLElement>(".modal-card");
  if (modalCardEl) {
    modalCardScrollTop = modalCardEl.scrollTop;
  }
}

function restoreScrollPosition(): void {
  if (!snapshot) return;
  const listEl = document.querySelector<HTMLElement>(".account-list");
  if (listEl) {
    listEl.scrollTop =
      viewMode === "groups"
        ? lastGroupListScroll
        : (scrollOffsets[snapshot.selectedProviderId] ?? 0);
  }
  restoreGroupScrollPosition();
  if (modal.kind !== "none") {
    const modalOverlayEl = document.querySelector<HTMLElement>(".inline-modal");
    if (modalOverlayEl) {
      modalOverlayEl.scrollTop = modalOverlayScrollTop;
    }
    const pickerEl = document.querySelector<HTMLElement>(".group-member-picker");
    if (pickerEl) {
      pickerEl.scrollTop = groupMemberPickerScrollTop;
    }
    const modalCardEl = document.querySelector<HTMLElement>(".modal-card");
    if (modalCardEl) {
      modalCardEl.scrollTop = modalCardScrollTop;
    }
  }
}

function rerenderPreservingScroll(): void {
  saveScrollPosition();
  render();
  restoreScrollPosition();
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(1)} ${units[idx]}`;
}

function formatProgressSummary(evt: UpdateProgressEvent): string {
  if (evt.stage === "verifying") return "校验中";
  if (evt.stage === "installing") return "正在替换";
  if (evt.stage === "ready") return "完成";
  if (evt.stage === "needs_permission") return "待授权";
  const pct = typeof evt.percent === "number" ? `${evt.percent}%` : "";
  const transferred = evt.total
    ? `${formatBytes(evt.downloaded)} / ${formatBytes(evt.total)}`
    : evt.downloaded > 0
      ? formatBytes(evt.downloaded)
      : "";
  if (pct && transferred) return `${pct} · ${transferred}`;
  return pct || transferred;
}

async function runCheckForUpdates(silent: boolean): Promise<void> {
  if (updateState.checking || updateState.installing) return;
  updateState.checking = true;
  if (!silent) {
    updateState.error = null;
    updateState.outcomeStatus = null;
    updateState.outcomeMessage = null;
    if (modal.kind === "update") {
      rerenderPreservingScroll();
    }
  }
  try {
    const res = await invoke<UpdateCheckResult>("check_for_updates");
    updateState.result = res;
    updateState.error = null;
    updateState.lastCheckedAt = Date.now();
    updateState.lastFailedAt = 0;
  } catch (err) {
    updateState.lastFailedAt = Date.now();
    if (!silent) {
      updateState.error = String(err);
    }
  } finally {
    updateState.checking = false;
    // 启动/定时静默检查发现新版：弹窗提示一次（同版本不重复弹），点更新才下载。
    if (
      silent &&
      updateState.result?.hasUpdate &&
      updateState.notifiedVersion !== updateState.result.latestVersion &&
      modal.kind === "none"
    ) {
      updateState.notifiedVersion = updateState.result.latestVersion;
      modal = { kind: "update" };
    }
    if (!silent || updateState.result?.hasUpdate || modal.kind === "update") {
      rerenderPreservingScroll();
    }
  }
}

async function maybeAutoCheckForUpdates(): Promise<void> {
  if (updateState.checking || updateState.installing) return;
  const now = Date.now();
  if (updateState.lastCheckedAt === 0) {
    if (updateState.lastFailedAt === 0 || now - updateState.lastFailedAt >= 2 * 60 * 1000) {
      await runCheckForUpdates(true);
    }
    return;
  }
  const interval = updateState.result?.hasUpdate ? 2 * 60 * 60 * 1000 : 30 * 60 * 1000;
  if (now - updateState.lastCheckedAt >= interval) {
    await runCheckForUpdates(true);
  }
}

async function runDownloadAndInstall(): Promise<void> {
  const res = updateState.result;
  if (!res?.downloadUrl || updateState.checking || updateState.installing) return;
  updateState.installing = true;
  updateState.error = null;
  updateState.outcomeStatus = null;
  updateState.outcomeMessage = null;
  lastRenderedUpdateStage = "downloading";
  updateState.progress = {
    stage: "downloading",
    downloaded: 0,
    total: res.size,
    percent: 0,
    message: "正在准备下载...",
  };
  rerenderPreservingScroll();
  try {
    const outcome = await invoke<InstallUpdateOutcome>("download_and_install_update", {
      request: {
        version: res.latestVersion,
        downloadUrl: res.downloadUrl,
        sha256: res.sha256,
        filename: res.filename,
      },
    });
    updateState.outcomeStatus = outcome.status;
    updateState.outcomeMessage = outcome.message;
  } catch (err) {
    updateState.error = String(err);
  } finally {
    updateState.installing = false;
    rerenderPreservingScroll();
  }
}

async function setModal(next: ModalMode): Promise<void> {
  if (modal.kind === "sync" && next.kind !== "sync" && modal.lanShareInfo) {
    void invoke("stop_lan_sync_share").catch(() => {});
  }
  const prevKind = modal.kind;
  const wasActive = prevKind !== "none";
  const isActive = next.kind !== "none";
  if (next.kind !== prevKind) {
    shouldAnimateModal = isActive;
    modalOverlayScrollTop = 0;
    groupMemberPickerScrollTop = 0;
    modalCardScrollTop = 0;
  }
  modal = next;
  if (wasActive !== isActive) {
    try {
      snapshot = await invoke<ManagerSnapshot>("set_modal_active", {
        active: isActive,
      });
    } catch (err) {
      if (snapshot) {
        snapshot = { ...snapshot, notice: friendlyError(err) };
      }
    }
  }
  render();
  // 打开弹窗不自动聚焦输入框：没点输入框，键盘就不弹，用户点了再打字。
  if (next.kind === "remove" || next.kind === "delete-group") {
    document.querySelector<HTMLButtonElement>("#modal-confirm-btn")?.focus();
  }
}

const CALL_COMMAND_TIMEOUT_MS = 15000;
let callCommandSeq = 0;

function friendlyError(err: unknown): string {
  const raw = String(err);
  return raw.includes("not allowed by ACL")
    ? "这个功能被应用权限拦下了，已在新版修复，请更新后重试"
    : raw;
}

async function callCommand(
  cmd: string,
  args: Record<string, unknown> = {},
  optimisticTarget: AccountKey | null = null
): Promise<boolean> {
  if (busy) return false;
  busy = true;
  const seq = ++callCommandSeq;
  saveScrollPosition();
  if (optimisticTarget) {
    optimisticSwitching = optimisticTarget;
    if (snapshot) {
      snapshot = { ...snapshot, activeAccount: null };
    }
    render();
    restoreScrollPosition();
  }
  try {
    const invokePromise = invoke<ManagerSnapshot>(cmd, args);
    // 超时后迟到的结果：只在没有更新的命令时才应用，避免旧快照覆盖新状态；
    // 迟到的失败吞掉，避免 unhandled rejection。
    invokePromise.then(
      (late) => {
        if (seq === callCommandSeq && !busy) {
          snapshot = late;
          syncViewModeFromSnapshot(snapshot);
          render();
          restoreScrollPosition();
        }
      },
      () => {}
    );
    snapshot = await Promise.race([
      invokePromise,
      new Promise<never>((_, reject) => {
        window.setTimeout(
          () => reject(new Error("操作超时（15 秒），界面已恢复；后台可能仍在处理，请稍后确认结果，不要重复提交")),
          CALL_COMMAND_TIMEOUT_MS
        );
      }),
    ]);
    syncViewModeFromSnapshot(snapshot);
    return true;
  } catch (err) {
    const friendlyErr = friendlyError(err);
    if (
      ((cmd === "add_account" || cmd === "upsert_custom_provider") && modal.kind === "add") ||
      (cmd === "rename_account" && modal.kind === "rename") ||
      (cmd === "clear_account_data" && modal.kind === "rename") ||
      (cmd === "import_account_cookies" && modal.kind === "rename") ||
      ((cmd === "create_group_chat" || cmd === "update_group_chat") && modal.kind === "group") ||
      ((cmd === "update_group_knowledge" || cmd === "reset_group_thread_binding") &&
        modal.kind === "group-knowledge") ||
      ((cmd === "upsert_external_agent" || cmd === "delete_external_agent") &&
        modal.kind === "external-agents") ||
      (cmd === "update_app_settings" && modal.kind === "settings")
    ) {
      modal.error = friendlyErr;
    } else if (snapshot) {
      snapshot = { ...snapshot, notice: friendlyError(err) };
    }
    return false;
  } finally {
    optimisticSwitching = null;
    busy = false;
    // 超时/失败必须复位群聊发送态，否则发送按钮永久禁用像卡死；
    // 顺序锁链进行中不复位，等整条链落定由派发层统一复位。
    if (cmd === "send_group_message" && !sequentialDispatchActive) groupSending = false;
    render();
    restoreScrollPosition();
  }
}

function currentProvider(state: ManagerSnapshot): ProviderInfo {
  return (
    state.providers.find((p) => p.id === state.selectedProviderId) ??
    state.providers[0]
  );
}

// —— 群聊顺序锁派发（2026-12-19 爹爹新规矩）——
// @ 的那一位必须先回复，下面才能获取他的内容继续，另一个没回复不许抢答。
// 并行/接力模式多目标：前端按 @ 顺序逐个单派、等回复落定、把上一位回复
// 带给下一位；失败自动重试 1 次，仍失败/超时就停下明确报错，后面未派发
// 的不跳过抢答。评审流/队长模式后端流水线本身逐个串行执行（评审逐阶段、
// 队长派单→成员逐个→汇总），保持单次派发不拆，避免拆掉流水线；前端等
// 全部落定，失败的自动重试 1 次并明确报错。质检闭环单目标顺序不变。
const GROUP_REPLY_WAIT_TIMEOUT_MS = 5 * 60_000;
interface GroupDispatchReply { key: AccountKey; name: string; content: string; msgId: string }
interface GroupDispatchResult {
  ok: boolean;
  replies: GroupDispatchReply[];
  dispatchedNames: string[];
  failedName: string | null;
  reason: string;
}
const sleepMs = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

function groupMessages(groupId: string): GroupChatMessage[] {
  return snapshot?.groupChats.find((g) => g.id === groupId)?.messages ?? [];
}

// 抓正文兜底：状态行冒充正文（星辰/WorkBuddy/豆包/小豆常见）判漏抓，限次重试。
const STATUS_ONLY_REPLY_RE = /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?|.*已处理\s*\d+\s*s|共消耗.*积分.*|思考中|正在思考|生成中|正在生成|处理中|执行中|Working|Thinking|已连接|已阅读)[。.!！\s]*$/i;
// 旧历史整段识别：以日期时间行开头且含至少两条日期行，是抓错的历史，
// 不得嵌进下一位成员的转发内容（鸿蒙串号时蓝色气泡带全历史）。
function isStaleHistoryDump(text: string): boolean {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) return false;
  const isHeader = (l: string) =>
    l.length <= 20 && l.includes(":") &&
    ((l.includes("月") && l.includes("日")) || /^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(l));
  return isHeader(lines[0]) && lines.filter(isHeader).length >= 2;
}
function isStatusOnlyReply(msg: GroupChatMessage): boolean {
  const t = msg.content.trim();
  return msg.status === "done" && (!t || (t.length <= 80 && STATUS_ONLY_REPLY_RE.test(t)));
}
let sequentialSkipRequested = false;
async function waitForReplyMsg(
  groupId: string,
  pick: (msgs: GroupChatMessage[]) => GroupChatMessage | undefined,
  timeoutMs: number,
  waitLabel?: string
): Promise<GroupChatMessage | null> {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let lastTick = 0;
  for (;;) {
    const msg = pick(groupMessages(groupId));
    if (msg && coord.isSettledReplyStatus(msg.status)) return msg;
    if (sequentialSkipRequested) return null; // 爹爹手动跳过才跳，不自动抢答
    if (Date.now() >= deadline) return null;
    if (waitLabel && Date.now() - lastTick >= 5_000) {
      lastTick = Date.now();
      const waited = Math.round((Date.now() - startedAt) / 1000);
      groupComposerAlert = `等 @${waitLabel} 回复中（${waited}秒）`;
      const alertText = document.querySelector<HTMLElement>(".group-top-alert span");
      if (alertText) alertText.textContent = groupComposerAlert;
      else if (groupAlertVisible()) { render(); restoreScrollPosition(); }
    }
    await sleepMs(700);
  }
}

// 派发失败自动重试 1 次：先确认消息没已入队（超时迟到不重复发），再重发。
async function sendGroupOnceWithRetry(
  groupId: string,
  content: string,
  targetMembers: AccountKey[] | null,
  autoChannels: string[] | null,
  baselineIds: Set<string>
): Promise<boolean> {
  const imageDataUrl = pendingGroupImageDataUrl;
  pendingGroupImageDataUrl = null;
  const args = {
    groupId,
    content,
    targetMembers: targetMembers?.map((t) => ({ providerId: t.providerId, uuid: t.uuid })) ?? null,
    autoChannels,
    imageDataUrl,
  };
  if (await callCommand("send_group_message", args)) return true;
  const alreadyQueued = groupMessages(groupId).some(
    (m) => !baselineIds.has(m.id) && (m.role === "assistant" || m.content === content)
  );
  if (alreadyQueued) return true;
  groupComposerAlert = "发送失败，重试中…";
  render(); restoreScrollPosition();
  await sleepMs(1_200);
  return callCommand("send_group_message", args);
}

// 回复失败（error）自动重试 1 次并等重试落定；待授权不自动重试。
async function settleReplyWithAutoRetry(
  groupId: string,
  msg: GroupChatMessage,
  name: string
): Promise<GroupChatMessage> {
  const statusOnly = isStatusOnlyReply(msg);
  if (!statusOnly && !coord.shouldAutoRetryReply(msg.status, autoRetriedMsgIds.has(msg.id))) return msg;
  if (statusOnly && autoRetriedMsgIds.has(msg.id)) return msg;
  autoRetriedMsgIds.add(msg.id);
  groupComposerAlert = statusOnly ? `@${name} 没回复，重试中…` : `@${name} 没回复，重试中…`;
  render(); restoreScrollPosition();
  const ok = await callCommand("retry_group_message", { groupId, msgId: msg.id });
  if (!ok) { if (msg.sender) borrow.markAccountCooldown(msg.sender.providerId, msg.sender.uuid); return msg; }
  const retried = await waitForReplyMsg(
    groupId,
    (msgs) => msgs.find((m) => m.id === msg.id),
    GROUP_REPLY_WAIT_TIMEOUT_MS
  );
  const finalMsg = retried ?? msg;
  if (finalMsg.status === "error" || isStatusOnlyReply(finalMsg)) {
    if (finalMsg.sender) borrow.markAccountCooldown(finalMsg.sender.providerId, finalMsg.sender.uuid);
  }
  return finalMsg;
}

/** 失败分清原因短句：未登录/不在对话窗/发送失败/已发送等超时/没抓到回复。 */
function shortFailureText(msg: GroupChatMessage): string {
  const e = msg.error ?? "";
  if (msg.status === "needs_auth" || /授权|登录态|重新登录|未登录/.test(e)) return "未登录或需授权，点前往查看";
  if (/不在对话窗|未找到聊天输入框|no_composer/.test(e)) return "页面不在对话窗，点重试";
  if (/没抓到回复|未抓到回复/.test(e)) return "已发送，没抓到回复，点同步回复";
  if (/等待回复超时|任务上下文已丢失|回复超时/.test(e)) return "已发送，等回复超时，点同步回复";
  if (/加载超时|页面还在加载|页面加载/.test(e)) return "页面加载超时，点重试";
  if (/发送|注入/.test(e)) return "发送失败，点重试";
  if (e.trim()) return e.trim().slice(0, 30);
  return "回复失败，点重试";
}
function replyFailureReason(name: string, msg: GroupChatMessage | null, timedOut: boolean): string {
  if (timedOut || !msg) return `@${name} 回复超时`;
  if (msg.status === "needs_auth") return `@${name} 需授权，点开确认`;
  if (msg.status === "error") return `@${name} ${shortFailureText(msg)}`;
  if (isStatusOnlyReply(msg)) return `@${name} 没抓到回复，点重试`;
  return `@${name} 回复为空`;
}

async function dispatchGroupSequentialInner(opts: {
  groupId: string;
  content: string;
  targets: AccountKey[];
  autoChannels: string[] | null;
  fromName: string;
}): Promise<GroupDispatchResult> {
  const state = snapshot;
  const group = state?.groupChats.find((g) => g.id === opts.groupId);
  const mode = group?.workflowMode ?? "parallel";
  const targets = coord.planSequentialTargets(opts.targets);
  const replies: GroupDispatchReply[] = [];
  const dispatchedNames: string[] = [];
  const nameOf = (k: AccountKey) => (state ? resolveMemberMeta(state, k).alias : k.uuid.slice(0, 6));
  const fail = (failedName: string | null, reason: string, remaining: AccountKey[]): GroupDispatchResult => {
    const rest = remaining.map((k) => `@${nameOf(k)}`).join("、");
    const full = rest
      ? `${reason}，后面 ${rest} 先等着`
      : `${reason}。`;
    groupComposerAlert = full;
    if (failedName) coord.failPendingCalls(opts.groupId, failedName);
    render(); restoreScrollPosition();
    return { ok: false, replies, dispatchedNames, failedName, reason: full };
  };

  // 评审/队长流水线：单次派发后端逐个串行，前端等全部落定+失败重试。
  if ((mode === "review" || mode === "captain") && targets.length >= 2 && !opts.autoChannels?.length) {
    const baseline = new Set(groupMessages(opts.groupId).map((m) => m.id));
    for (const t of targets) dispatchedNames.push(nameOf(t));
    coord.recordCalls(opts.groupId, opts.fromName, dispatchedNames, opts.content);
    groupComposerAlert = `${dispatchedNames.map((n) => `@${n}`).join(" → ")} 依次回复中…`;
    render(); restoreScrollPosition();
    if (!(await sendGroupOnceWithRetry(opts.groupId, opts.content, targets, null, baseline))) {
      return fail(dispatchedNames[0] ?? null, "发送失败，请重试", []);
    }
    const timeoutMs = Math.min(20 * 60_000, Math.max(GROUP_REPLY_WAIT_TIMEOUT_MS, targets.length * 3 * 60_000));
    const deadline = Date.now() + timeoutMs;
    let settledSince = 0;
    for (;;) {
      const fresh = groupMessages(opts.groupId).filter((m) => m.role === "assistant" && !baseline.has(m.id));
      const allSettled = fresh.length >= targets.length && fresh.every((m) => coord.isSettledReplyStatus(m.status));
      if (allSettled) {
        // 队长汇总消息在成员落定后才创建，静默 2.5 秒确认没有新一棒再收尾。
        if (!settledSince) settledSince = Date.now();
        if (Date.now() - settledSince >= 2_500) break;
      } else settledSince = 0;
      if (Date.now() >= deadline) {
        const pending = fresh.find((m) => !coord.isSettledReplyStatus(m.status));
        return fail(pending ? resolveGroupMessageSenderName(snapshot!, pending) : dispatchedNames[0],
          `等待回复超时（${Math.round(timeoutMs / 60_000)} 分钟未全部落定），已落定的回复保留在群里`, []);
      }
      await sleepMs(700);
    }
    let fresh = groupMessages(opts.groupId).filter((m) => m.role === "assistant" && !baseline.has(m.id));
    for (const m of fresh.filter((x) => x.status === "error")) {
      const name = resolveGroupMessageSenderName(snapshot!, m);
      await settleReplyWithAutoRetry(opts.groupId, m, name);
    }
    fresh = groupMessages(opts.groupId).filter((m) => m.role === "assistant" && !baseline.has(m.id));
    for (const m of fresh) {
      if (m.sender) replies.push({ key: m.sender, name: resolveGroupMessageSenderName(snapshot!, m), content: m.content, msgId: m.id });
    }
    const bad = fresh.find((m) => m.status !== "done" || !m.content.trim() || isStatusOnlyReply(m));
    if (bad) {
      const name = resolveGroupMessageSenderName(snapshot!, bad);
      return fail(name, replyFailureReason(name, bad, false), []);
    }
    groupComposerAlert = "";
    render(); restoreScrollPosition();
    return { ok: true, replies, dispatchedNames, failedName: null, reason: "" };
  }

  // 并行/接力/单目标：逐个单派、等回复、带上一位内容给下一位。
  const chainBaseline = new Set(groupMessages(opts.groupId).map((m) => m.id));
  const chainStartedAt = Date.now();
  const usedMsgIds = new Set<string>();
  let prev: GroupDispatchReply | null = null;
  const steps: Array<{ key: AccountKey | null; label: string }> = [
    ...targets.map((key) => ({ key, label: nameOf(key) })),
    ...(opts.autoChannels?.length ? [{ key: null, label: "自动选号成员" }] : []),
  ];
  if (!steps.length) return fail(null, "没有可派发的成员", []);
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const remaining = targets.slice(step.key ? targets.indexOf(step.key) + 1 : targets.length);
    // 接力抢答兜底：该成员已在本链期间回复过（被上一位 @ 带出），
    // 直接获取他的内容继续，不重复派发。
    if (step.key) {
      const early = groupMessages(opts.groupId).find(
        (m) => m.role === "assistant" && !chainBaseline.has(m.id) && !usedMsgIds.has(m.id)
          && m.sender && sameAccountKey(m.sender, step.key!) && m.status === "done" && m.content.trim()
      );
      if (early) {
        usedMsgIds.add(early.id);
        prev = { key: step.key, name: step.label, content: early.content, msgId: early.id };
        replies.push(prev);
        dispatchedNames.push(step.label);
        continue;
      }
    }
    let content = opts.content;
    if (steps.length >= 2 && prev) {
      const neutralize = (s: string) => s.replace(/@/g, "＠");
      const prevBody = isStaleHistoryDump(prev.content)
        ? "（上一位回复抓取异常，已拦截旧历史，请直接按原任务作答）"
        : neutralize(prev.content.trim().slice(0, 1_100));
      content = `@${step.label} 【顺序接力 ${i + 1}/${steps.length}】上一位 @${prev.name} 已回复，你必须基于他的内容继续，不要抢答、不要重复他已做完的部分，也不要 @ 其他成员（下一位等你回复后才派发）。\n【${prev.name} 的回复】${prevBody}\n【原任务】${neutralize(opts.content.trim().slice(0, 1_800))}\n请直接给出你的部分，完成后末尾单独一行 @回派发任务的人。`;
    } else if (steps.length >= 2 && content.length <= 3_800) {
      content = `${content}\n【顺序锁】你是本轮第 ${i + 1}/${steps.length} 位，只回复你自己的部分，不要 @ 或指挥其他成员；下一位会在你回复后才收到任务。`;
    }
    const baseline = new Set(groupMessages(opts.groupId).map((m) => m.id));
    dispatchedNames.push(step.label);
    if (step.key) {
      const r = coord.recordCalls(opts.groupId, opts.fromName, [step.label], opts.content, chainStartedAt);
      if (r.rejected.length) groupComposerAlert = `已拦住循环等待：${r.rejected.join("、")}`;
    }
    if (steps.length >= 2) {
      groupComposerAlert = `@${step.label} 回复中（${i + 1}/${steps.length}）…`;
      render(); restoreScrollPosition();
    }
    const sent = await sendGroupOnceWithRetry(
      opts.groupId, content,
      step.key ? [step.key] : null,
      step.key ? null : opts.autoChannels,
      baseline
    );
    if (!sent) {
      return fail(step.label, `@${step.label} 发送失败，请重试`, remaining);
    }
    const pick = (msgs: GroupChatMessage[]) => msgs
      .filter((m) => m.role === "assistant" && !baseline.has(m.id) && !usedMsgIds.has(m.id)
        && (!step.key || (m.sender && sameAccountKey(m.sender, step.key))))
      .sort((a, b) => a.createdAtMs - b.createdAtMs)[0];
    sequentialSkipRequested = false;
    let msg = await waitForReplyMsg(opts.groupId, pick, GROUP_REPLY_WAIT_TIMEOUT_MS,
      `${step.label}`);
    if (!msg && sequentialSkipRequested) {
      sequentialSkipRequested = false;
      groupComposerAlert = `已跳过 @${step.label}`;
      render(); restoreScrollPosition();
      continue;
    }
    if (!msg) return fail(step.label, replyFailureReason(step.label, null, true), remaining);
    msg = await settleReplyWithAutoRetry(opts.groupId, msg, step.label);
    usedMsgIds.add(msg.id);
    if (msg.status !== "done" || !msg.content.trim() || isStatusOnlyReply(msg)) {
      return fail(step.label, replyFailureReason(step.label, msg, false), remaining);
    }
    prev = { key: msg.sender ?? step.key ?? { providerId: "", uuid: "" }, name: step.label, content: msg.content, msgId: msg.id };
    replies.push(prev);
  }
  groupComposerAlert = "";
  render(); restoreScrollPosition();
  return { ok: true, replies, dispatchedNames, failedName: null, reason: "" };
}

// 全局串行队列：用户发送、质检、项目推进的派发互不插队抢答。
function dispatchGroupSequential(opts: {
  groupId: string;
  content: string;
  targets: AccountKey[];
  autoChannels: string[] | null;
  fromName: string;
}): Promise<GroupDispatchResult> {
  const run = async (): Promise<GroupDispatchResult> => {
    sequentialDispatchActive = true;
    groupSending = true;
    try {
      return await dispatchGroupSequentialInner(opts);
    } catch (err) {
      groupComposerAlert = "发送出错，请重试";
      return { ok: false, replies: [], dispatchedNames: [], failedName: null, reason: groupComposerAlert };
    } finally {
      sequentialDispatchActive = false;
      groupSending = false;
      render(); restoreScrollPosition();
    }
  };
  const result = groupDispatchChain.then(run, run);
  groupDispatchChain = result.then(() => undefined, () => undefined);
  return result;
}

// 把发布说明（Markdown 纯文本）渲染成本次优化内容清单：标题加粗、条目逐条列出。
function renderReleaseNotesHtml(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 40);
  if (!lines.length) return `<div class="update-notes-item">包含稳定性改进与问题修复。</div>`;
  return lines
    .map((line) => {
      const clean = line
        .replace(/^#{1,6}\s*/, "")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1");
      if (/^#{1,6}\s/.test(line) || /[:：]$/.test(clean)) {
        return `<div class="update-notes-head">${escapeHtml(clean)}</div>`;
      }
      const item = clean.replace(/^[-*•]\s*/, "").replace(/^\d+[.、)]\s*/, "");
      return `<div class="update-notes-item">${escapeHtml(item)}</div>`;
    })
    .join("");
}

function renderUpdateModal(): string {
  const res = updateState.result;
  const curVer = res ? res.currentVersion : "...";
  const hasUpdate = Boolean(res?.hasUpdate);
  const title = hasUpdate
    ? `发现新版本 v${escapeHtml(res!.latestVersion)}`
    : "检查更新";

  const versionRow = res
    ? `
      <div class="update-version-row">
        <span class="update-version-pill">当前 v${escapeHtml(curVer)}</span>
        ${
          hasUpdate
            ? `<span>→</span><span class="update-version-pill latest">最新 v${escapeHtml(res.latestVersion)}</span>`
            : ""
        }
        ${res.size ? `<span class="update-size-label">${escapeHtml(formatBytes(res.size))}</span>` : ""}
      </div>
    `
    : `<div class="modal-desc">正在连接私有更新仓库检查版本信息...</div>`;

  let bodyHtml = "";
  if (updateState.checking && !res) {
    bodyHtml = `
      <div class="update-progress-wrap">
        <div class="update-progress-track"><div class="update-progress-fill indeterminate"></div></div>
      </div>
    `;
  } else if (res) {
    const noteText = res.releaseNotes.trim();
    if (hasUpdate) {
      bodyHtml += `<div class="update-notes-title">本次优化内容</div><div class="update-notes">${renderReleaseNotesHtml(noteText)}</div><div class="modal-desc">看完优化内容后，由你选择立即更新或暂不更新；暂不更新不会重复弹窗，点右上角「新版本」可随时再更新。</div>`;
      if (!res.downloadUrl) {
        bodyHtml += `<div class="modal-desc">当前发布尚未包含本平台自动安装包，请点击「发布页」手动下载。</div>`;
      }
    } else {
      bodyHtml += `<div class="modal-desc">${escapeHtml(noteText || "当前已是最新版本。")}</div>`;
    }
  }

  const prog = updateState.progress;
  const showProgress =
    prog &&
    prog.stage !== "error" &&
    (updateState.installing ||
      updateState.outcomeStatus === "restarting" ||
      prog.stage === "ready");
  if (showProgress) {
    lastRenderedUpdateStage = prog.stage;
    const isIndeterminate = prog.percent === null;
    const widthStyle = isIndeterminate ? "" : `style="width:${Math.max(0, Math.min(100, prog.percent!))}%"`;
    bodyHtml += `
      <div class="update-progress-wrap">
        <div class="update-progress-meta">
          <span id="update-progress-text">${escapeHtml(prog.message)}</span>
          <span id="update-progress-pct" class="update-progress-pct">${escapeHtml(formatProgressSummary(prog))}</span>
        </div>
        <div class="update-progress-track">
          <div id="update-progress-bar" class="update-progress-fill ${isIndeterminate ? "indeterminate" : ""}" ${widthStyle}></div>
        </div>
      </div>
    `;
  }

  if (updateState.outcomeMessage) {
    bodyHtml += `<div class="update-outcome-box">${escapeHtml(updateState.outcomeMessage)}</div>`;
  }
  if (updateState.error) {
    bodyHtml += `<div class="update-error-box">${escapeHtml(updateState.error)}</div>`;
  }

  const canInstall = hasUpdate && Boolean(res?.downloadUrl);
  const disablePrimary =
    updateState.checking ||
    updateState.installing ||
    updateState.outcomeStatus === "restarting";
  const primaryBtn = canInstall
    ? `<button id="update-install-btn" class="btn primary" type="button" ${disablePrimary ? "disabled" : ""}>${
        updateState.installing
          ? "更新中..."
          : updateState.outcomeStatus === "needs_permission"
            ? "已授权，继续安装"
            : snapshot?.platform === "ios"
              ? "前往下载安装包"
              : "立即更新"
      }</button>`
    : `<button id="update-recheck-btn" class="btn primary" type="button" ${disablePrimary ? "disabled" : ""}>${
        updateState.checking ? "检查中..." : "重新检查"
      }</button>`;

  const pageBtn = res?.releasePageUrl
    ? `<button id="update-open-page-btn" class="btn" type="button">发布页</button>`
    : "";

  return `
    <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
      <div class="modal-card">
        <div class="modal-title">${title}</div>
        ${versionRow}
        ${bodyHtml}
        <div class="modal-footer">
          <button id="modal-cancel-btn" class="btn" type="button" ${updateState.installing ? "disabled" : ""}>${hasUpdate ? "暂不更新" : "关闭"}</button>
          ${pageBtn}
          ${primaryBtn}
        </div>
      </div>
    </div>
  `;
}

function supportsAccountProxy(platform: ManagerSnapshot["platform"]): boolean {
  return platform === "macos" || platform === "windows" || platform === "ios";
}

function formatGroupPickerHint(
  eligibleCount: number,
  ineligibleCount: number,
  selectedCount: number,
  hasPickerContent: boolean,
  isMobile = false
): string {
  if (eligibleCount === 0 && !hasPickerContent) {
    return isMobile
      ? "暂无可用成员，请先添加 接口成员（移动端群聊暂仅 接口成员可自动回复）。"
      : "暂无可用成员，请先登录网页账号或添加 接口 / 本地命令成员。";
  }
  if (ineligibleCount > 0) {
    // 成员绝不因无额度/额度未识别/登录态异常被清出群聊，这里过滤的只是平台配置不可用的账号。
    return `有 ${ineligibleCount} 个账号平台配置不可用，暂不能加入（已选 ${selectedCount}/30）。`;
  }
  return isMobile
    ? `移动端群聊网页账号与 接口成员均可自动回复，本地命令成员将被跳过（已选 ${selectedCount}/30）。`
    : `支持网页账号与 接口 / 本地命令混合协同（已选 ${selectedCount}/30）。`;
}

type AgentEntry = { name: string; platform: string; status: string; online: boolean; connState: AccountConnState; providerId?: string; uuid?: string; externalId?: string };
function agentDisplayName(state: ManagerSnapshot, a: AccountRecord): string {
  const platform = state.providers.find((p) => canonicalProviderId(p.id) === canonicalProviderId(a.providerId))?.name ?? a.providerId;
  // 已登录就解除“待登录账号”字样：探针还没抓到昵称时先显示平台名，绝不待登录+已登录同框
  if (a.authState === "authenticated" && (a.alias === "待登录账号" || a.alias === "已登录账号")) return platform;
  return a.alias;
}
// 三档列表：已登录在前、检测中其次、连不上最后；检测中不算离线。
function allAgentEntries(state: ManagerSnapshot): AgentEntry[] {
  const web = state.accounts
    .filter((a) => canonicalProviderId(a.providerId) !== "codex")
    .map((a) => {
      const conn = accountConnState(state, a);
      return {
        name: conn.kind === "online" ? agentDisplayName(state, a) : a.alias === "已登录账号" ? "待登录账号" : a.alias,
        platform: state.providers.find((p) => canonicalProviderId(p.id) === canonicalProviderId(a.providerId))?.name ?? a.providerId,
        status: conn.detail && conn.kind === "unreachable" && conn.label === "连不上" ? `连不上 · ${conn.detail}` : conn.label,
        online: conn.kind === "online",
        connState: conn.kind,
        providerId: a.providerId,
        uuid: a.uuid,
      };
    });
  const external = (state.externalAgents ?? [])
    .filter((e) => e.kind === "openai_api" ? Boolean(e.baseUrl && e.apiKey && e.model) : Boolean(e.command))
    .map((e) => ({
      name: e.name,
      platform: e.kind === "openai_api" ? "接口智能体" : "本地智能体",
      status: "已配置",
      online: true,
      connState: "online" as AccountConnState,
      externalId: e.id,
    }));
  const rank = (e: AgentEntry) => (e.connState === "online" ? 0 : e.connState === "checking" ? 1 : 2);
  return [...web, ...external].sort((a, b) => rank(a) - rank(b));
}
function onlineAgentEntries(state: ManagerSnapshot): AgentEntry[] {
  return allAgentEntries(state).filter((e) => e.online);
}

function renderModal(state: ManagerSnapshot, _provider: ProviderInfo): string {
  const platform = state.platform;
  if (modal.kind === "none") return "";
  if (modal.kind === "online-agents") {
    const entries = allAgentEntries(state);
    const onlineCount = entries.filter((e) => e.connState === "online").length;
    const checkingCount = entries.filter((e) => e.connState === "checking").length;
    const unreachableCount = entries.filter((e) => e.connState === "unreachable").length;
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true" aria-label="在线智能体列表">
        <div class="modal-card online-agents-card">
          <div class="modal-title">已登录 ${onlineCount} · 检测中 ${checkingCount} · 连不上 ${unreachableCount}</div>
          <div class="modal-hint">${typeof navigator !== "undefined" && !navigator.onLine ? "网络已断开，状态待恢复，联网后自动重新检测。" : "检测中表示还没确认登录状态，不算离线；确认未登录或页面异常才显示连不上。"}</div>
          <div class="online-agent-list">
            ${entries.length ? entries.map((e) => `
              <button class="online-agent-row online-agent-enter${e.connState === "unreachable" ? " is-offline" : ""}" type="button" ${e.providerId && e.uuid ? `data-online-provider="${escapeHtml(e.providerId)}" data-online-uuid="${escapeHtml(e.uuid)}"` : `data-online-external="${escapeHtml(e.externalId ?? "")}"`} aria-label="进入 ${escapeHtml(e.name)}">
                <span class="online-agent-dot${e.connState === "unreachable" ? " is-offline" : ""}" ${e.connState === "checking" ? `style="background:#f59e0b;box-shadow:0 0 8px #f59e0b"` : ""} aria-hidden="true"></span>
                <span class="online-agent-main"><strong>${escapeHtml(e.name)}</strong><small>${escapeHtml(e.platform)} · 点击进入</small></span>
                <span class="online-agent-status${e.connState === "unreachable" ? " is-offline" : ""}" ${e.connState === "checking" ? `style="color:#d97706"` : ""}>${escapeHtml(e.status)} ›</span>
              </button>`).join("") : `<div class="modal-hint">当前没有账号，请先添加并登录智能体。</div>`}
          </div>
          <div class="modal-footer"><button id="modal-cancel-btn" class="btn primary" type="button">关闭</button></div>
        </div>
      </div>`;
  }
  if (modal.kind === "update") {
    return renderUpdateModal();
  }
  if (modal.kind === "sync") {
    const busyAny = Boolean(
      modal.lanShareBusy ||
        modal.lanPullBusy ||
        modal.lanScanBusy ||
        modal.fileExportBusy ||
        modal.fileImportBusy
    );
    const shareInfo = modal.lanShareInfo;
    const isRelayActive = shareInfo?.mode === "relay";
    const exportRes = modal.fileExportResult;
    const summary = modal.importSummary;
    const allAccounts = state.accounts;
    const selectedKeys = modal.selectedAccountKeys;
    const accountSelectHtml = `
          <div class="sync-section">
            <div class="sync-section-title">同步范围（勾选账号，默认全部）</div>
            <label class="sync-relay-toggle">
              <input id="sync-include-proxy" type="checkbox" ${modal.includeProxy ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>同步代理配置（默认关闭）</span>
            </label>
            <div class="sync-account-select">
              ${allAccounts.map((a) => {
                const key = `${a.providerId}:${a.uuid}`;
                const checked = selectedKeys === null || selectedKeys.includes(key);
                return `<label class="sync-account-item"><input type="checkbox" data-sync-account-key="${escapeHtml(key)}" ${checked ? "checked" : ""} ${busyAny ? "disabled" : ""} /><span>${escapeHtml(a.alias)}</span><span class="sync-account-provider">${escapeHtml(a.providerId)}</span></label>`;
              }).join("") || '<div class="modal-hint">暂无账号</div>'}
            </div>
          </div>`;
    const tabBody =
      modal.tab === "lan"
        ? `
          <div class="sync-section">
            <div class="sync-section-title">作为发送端（生成临时加密共享）</div>
            <label class="sync-relay-toggle">
              <input id="sync-relay-toggle" type="checkbox" ${modal.relayEnabled ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>启用官网 / Cloudflare 加密中转通道（默认关闭，跨网或开代理时可选）</span>
            </label>
            ${
              modal.relayEnabled
                ? `
              <div class="sync-privacy-note">不收集任何用户数据：每次同步均在本地随机生成一次性 256-bit 密钥进行 AES-256-GCM 端到端加密，密钥仅包含在二维码/同步串中，绝不上传服务端；服务端仅临时暂存纯密文，无法解密，3 分钟或拉取完成后立即销毁。</div>
              <div class="sync-inline-row">
                <input id="sync-relay-url" class="modal-input" maxlength="260" placeholder="官网或自建 Cloudflare Worker 地址（https://...）" value="${escapeHtml(modal.relayUrlDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <button id="sync-lan-start-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${modal.lanShareBusy ? "上传密文中..." : isRelayActive ? "重新生成" : "生成随机加密中转码"}</button>
              </div>
            `
                : `
              <div class="modal-hint">默认仅通过本地局域网点对点直连（3 分钟或最多 3 次拉取后自动关闭）。</div>
              <div class="sync-inline-row">
                <input id="sync-lan-share-pass" class="modal-input" maxlength="64" placeholder="同步口令（留空自动生成 6 位数字 PIN）" value="${escapeHtml(modal.lanSharePassDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <button id="sync-lan-start-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${modal.lanShareBusy ? "开启中..." : shareInfo && !isRelayActive ? "重新开启" : "开启共享"}</button>
              </div>
            `
            }
            ${
              shareInfo
                ? `
              <div class="sync-qr-wrap">
                <div class="sync-qr-box">${shareInfo.qrSvg}</div>
                <div class="sync-meta-grid">
                  <span class="sync-meta-label">${isRelayActive ? "中转通道" : "局域网地址"}</span>
                  <span class="sync-meta-val">${escapeHtml(shareInfo.address)}</span>
                  <span class="sync-meta-label">${isRelayActive ? "端到端加密" : "同步口令"}</span>
                  <span class="sync-meta-val">${escapeHtml(shareInfo.passphrase)}</span>
                  <span class="sync-meta-label">打包内容</span>
                  <span>${shareInfo.accountCount} 个账号（含 ${shareInfo.cookieAccountCount} 个登录态）</span>
                  <span class="sync-meta-label">${isRelayActive ? "销毁策略" : "有效期"}</span>
                  <span>约 3 分钟 / 最多 ${shareInfo.maxDownloads} 次拉取${isRelayActive ? "后自动销毁" : ""}</span>
                </div>
                <div class="sync-ops-row">
                  <button id="sync-lan-copy-uri-btn" class="mini-btn" type="button">复制同步串</button>
                  <button id="sync-lan-stop-btn" class="mini-btn danger-btn" type="button">${isRelayActive ? "立即销毁并停止" : "停止共享"}</button>
                </div>
              </div>
            `
                : ""
            }
          </div>
          <div class="sync-section">
            <div class="sync-section-title">作为接收端（扫码或输入同步串拉取）</div>
            ${
              isMobilePlatform(state.platform)
                ? `<button id="sync-lan-scan-btn" class="btn primary sync-scan-btn" type="button" ${busyAny ? "disabled" : ""}>${ICON_QR_SCAN}<span>${modal.lanScanBusy ? "正在识别并同步..." : "扫码直接同步"}</span></button>`
                : ""
            }
            <input id="sync-lan-pull-addr" class="modal-input" maxlength="512" placeholder="输入局域网地址或粘贴 maam-sync:// 同步串（支持局域网与中转码）" value="${escapeHtml(modal.lanPullAddrDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
            <div class="sync-inline-row">
              <input id="sync-lan-pull-pass" class="modal-input" maxlength="128" placeholder="口令或二维码自动填入的端到端密钥片段" value="${escapeHtml(modal.lanPullPassDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
              <button id="sync-lan-pull-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${modal.lanPullBusy ? "拉取中..." : "拉取并合并"}</button>
            </div>
          </div>
        `
        : `
          <div class="sync-section">
            <div class="sync-section-title">导出加密备份（.maam）</div>
            <div class="modal-hint">AES-256-GCM 端到端加密包含所有账号、代理、时区、群聊与 Cookie 登录态。</div>
            <div class="sync-inline-row">
              <input id="sync-file-export-pass" class="modal-input" type="password" maxlength="128" placeholder="设置加密口令（至少 4 位）" value="${escapeHtml(modal.fileExportPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <button id="sync-file-export-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${modal.fileExportBusy ? "导出中..." : "导出备份"}</button>
            </div>
            ${
              exportRes
                ? `
              <div class="modal-hint">已加密 ${exportRes.accountCount} 个账号（${exportRes.cookieAccountCount} 个含 Cookie）。${exportRes.savedPath ? `<br/>已保存：<code>${escapeHtml(exportRes.savedPath)}</code>` : ""}</div>
              <div class="sync-ops-row">
                ${exportRes.downloadId != null ? `<button id="sync-file-reveal-btn" class="mini-btn" type="button">打开文件位置</button>` : ""}
                <button id="sync-file-download-btn" class="mini-btn" type="button">保存 .maam 文件</button>
                <button id="sync-file-copy-btn" class="mini-btn" type="button">复制密文</button>
              </div>
            `
                : ""
            }
          </div>
          <div class="sync-section">
            <div class="sync-section-title">导入并解密备份</div>
            <input id="sync-file-picker" class="sync-file-input" type="file" accept=".maam,.json,application/json,text/plain" ${busyAny ? "disabled" : ""} />
            ${modal.fileImportFileName ? `<div class="modal-hint">已读取文件：${escapeHtml(modal.fileImportFileName)}</div>` : ""}
            <textarea id="sync-file-import-json" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="或直接在此粘贴 .maam 加密备份全文" spellcheck="false" ${busyAny ? "disabled" : ""}>${escapeHtml(modal.fileImportJsonDraft)}</textarea>
            <div class="sync-inline-row">
              <input id="sync-file-import-pass" class="modal-input" type="password" maxlength="128" placeholder="输入备份时的解密口令" value="${escapeHtml(modal.fileImportPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <button id="sync-file-import-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${modal.fileImportBusy ? "导入中..." : "解密并导入"}</button>
            </div>
          </div>
        `;
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card sync-modal-card">
          <div class="modal-title">多端加密同步</div>
          <div class="sync-tabs">
            <button id="sync-tab-lan" class="sync-tab-btn ${modal.tab === "lan" ? "active" : ""}" type="button" ${busyAny ? "disabled" : ""}>扫码 / 局域网</button>
            <button id="sync-tab-file" class="sync-tab-btn ${modal.tab === "file" ? "active" : ""}" type="button" ${busyAny ? "disabled" : ""}>加密备份文件</button>
          </div>
          ${accountSelectHtml}
          ${tabBody}
          ${
            summary
              ? `<div class="sync-summary-box">同步成功：新增 ${summary.addedAccounts} 个账号，更新 ${summary.updatedAccounts} 个账号，写入 ${summary.importedCookieAccounts} 个登录态${summary.mergedGroups > 0 ? `，合并 ${summary.mergedGroups} 个群聊` : ""}${summary.skippedCookieAccounts > 0 ? `（${summary.skippedCookieAccounts} 个 Cookie 写入跳过）` : ""}</div>`
              : ""
          }
          ${modal.copyHint ? `<div class="modal-hint">${escapeHtml(modal.copyHint)}</div>` : ""}
          ${modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(modal.error)}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>关闭</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "settings") {
    const saving = Boolean(modal.saving);
    const shortcutPresets = [
      { label: "默认", val: "CommandOrControl+Shift+M" },
      { label: "Alt+Space", val: "Alt+Space" },
      { label: "Cmd/Ctrl+Alt+A", val: "CommandOrControl+Alt+A" },
      { label: "禁用", val: "" },
    ];
    const statusText = state.globalShortcutActive
      ? "快捷键已生效"
      : state.globalShortcutError
        ? state.globalShortcutError
        : state.settings.globalShortcut
          ? "未激活"
          : "已禁用";
    const intervalPresets = [
      { label: "5 分钟", val: 5 },
      { label: "15 分钟", val: 15 },
      { label: "30 分钟", val: 30 },
      { label: "仅手动", val: 0 },
    ];
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card">
          <div class="modal-title">桌面端设置</div>
          <label class="setting-row" for="modal-tray-checkbox">
            <span class="setting-label">关闭主窗口时最小化到系统托盘</span>
            <input id="modal-tray-checkbox" class="setting-checkbox" type="checkbox" ${modal.minimizeToTray ? "checked" : ""} ${saving ? "disabled" : ""} />
          </label>
          <label class="setting-row" for="modal-auto-approve-checkbox">
            <span class="setting-label">自动审批权限请求（前台与后台保活账号）</span>
            <input id="modal-auto-approve-checkbox" class="setting-checkbox" type="checkbox" ${modal.autoApprove ? "checked" : ""} ${saving ? "disabled" : ""} />
          </label>
          <div class="modal-hint">开启后，已预热保活的工具授权弹窗将自动点击允许，并跳过删除/退出/支付等高危操作。</div>
          <label class="setting-row" for="modal-isolate-proxy-checkbox">
            <span class="setting-label">同代理仅保活当前账号（防多号同 IP 限流）</span>
            <input id="modal-isolate-proxy-checkbox" class="setting-checkbox" type="checkbox" ${modal.isolateSameProxyKeepAlive ? "checked" : ""} ${saving ? "disabled" : ""} />
          </label>
          <div class="modal-hint">开启后，未配独立代理或共用同一代理的同平台账号仅保持当前活跃窗口，切号自动释放旧窗口；关闭则恢复全部后台预热保活。</div>
          <div class="setting-field">
            <div class="setting-field-head">
              <label class="modal-desc" for="modal-sync-interval-input">后台静默保活 / 额度检测间隔（分钟）</label>
            </div>
            <input id="modal-sync-interval-input" class="modal-input" type="number" min="0" max="120" step="1" value="${escapeHtml(String(modal.silentSyncIntervalMins))}" ${saving ? "disabled" : ""} />
            <div class="preset-chips">
              ${intervalPresets
                .map(
                  (p) =>
                    `<button class="preset-chip" data-sync-interval-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
                )
                .join("")}
            </div>
            <div class="modal-hint">探测分级：当前打开平台每 30 秒检查一次、需要确认状态时优先探测；后台全账号探测保持最少间隔 3 分钟、逐个错峰防风控。状态分已登录/检测中/连不上三档，检测中不误报离线。群聊按 @ 顺序逐个派发，前一位回复后下一位才继续。Muse 加强防护：单号探测最少隔 10 分钟、Muse 号之间错峰 45 秒、登录校验 5 分钟一次且只发一个请求、额度 15 分钟一次、群聊 Muse 号发送至少隔 20 秒、异常/限流自动退避不连打。设为 0 则仅手动刷新。</div>
          </div>
          <div class="setting-field">
            <div class="setting-field-head">
              <label class="modal-desc" for="modal-shortcut-input">全局呼出 / 隐藏快捷键</label>
              <span class="shortcut-status-pill ${state.globalShortcutActive ? "ok" : state.globalShortcutError ? "err" : ""}" title="${escapeHtml(statusText)}">${escapeHtml(state.globalShortcutActive ? "已生效" : state.globalShortcutError ? "注册失败" : "未启用")}</span>
            </div>
            <input id="modal-shortcut-input" class="modal-input" maxlength="80" placeholder="CommandOrControl+Shift+M（留空禁用）" value="${escapeHtml(modal.globalShortcut)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
            <div class="preset-chips">
              ${shortcutPresets
                .map(
                  (p) =>
                    `<button class="preset-chip" data-shortcut-preset="${escapeHtml(p.val)}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
                )
                .join("")}
            </div>
            ${state.globalShortcutError && !modal.error ? `<div class="modal-hint error-hint">${escapeHtml(state.globalShortcutError)}</div>` : `<div class="modal-hint">在任意应用中按下快捷键即可显示或隐藏主窗口；托盘菜单可完全退出。</div>`}
          </div>
          <details class="about-license">
            <summary>关于 / 许可</summary>
            <div class="modal-hint">智群 基于开源项目 multi-agent-account-manager（叠号，作者 ldjx7）修改，遵循 Apache License 2.0。原项目归属与许可声明保留如下：</div>
            <pre class="license-text">                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright 2026 ldjx7

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.

</pre>
          </details>
          ${modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(modal.error)}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>取消</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? "保存中..." : "保存"}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "add" || modal.kind === "rename") {
    const creating = modal.kind === "add";
    const saving = Boolean(modal.saving);
    const proxyTesting = Boolean(modal.proxyTesting);
    const supportsProxy = supportsAccountProxy(platform);
    const addPlatformLabel = PLATFORM_PRESETS.find((preset) => preset.id === (modal.kind === "add" ? (modal.platformChoice ?? modal.providerId) : ""))?.label;
    const title = creating ? `添加 ${addPlatformLabel ?? "智能体"} 账号` : "账号设置";
    const aliasPlaceholder = creating
      ? "备注名称（留空则自动获取登录邮箱）"
      : "备注名称（留空保留原备注）";
    const testRes = modal.proxyTestResult;
    const renameAcc = modal.kind === "rename" ? modal.account : null;
    const currentAcc = renameAcc
      ? (state.accounts.find(
          (a) => a.providerId === renameAcc.providerId && a.uuid === renameAcc.uuid
        ) ?? renameAcc)
      : null;
    const cookieInfo = currentAcc ? formatCookieExpiry(currentAcc) : null;
    const addModal = modal.kind === "add" ? modal : null;
    const platformChoice = addModal ? (addModal.platformChoice ?? addModal.providerId) : "";
    const savedProvider = state.providers.find(
      (prov) => canonicalProviderId(prov.id) === canonicalProviderId(platformChoice)
    );
    // 入口为空禁止直接添加账号：必须先填网址；已填过网址的平台不再重复要求填。
    const needsUrlForm =
      platformChoice === "__custom__" ||
      (PLATFORM_PRESETS.some((preset) => preset.id === platformChoice && !preset.entryUrl) &&
        !savedProvider?.entryUrl);
    const isDshChoice = canonicalProviderId(platformChoice) === "deepseek-harness";
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card">
          <div class="modal-title">${title}</div>
          ${creating ? `
            ${needsUrlForm ? `
              ${isDshChoice ? `<div class="modal-hint">DeepSeek Harness（DSH）没有官方托管入口：先在电脑上跑 dsh web，再用隧道（如 Cloudflare Tunnel / frp）把本地服务映射成 https 地址填到这里；不要把 dsh web 直接裸奔公网。</div>` : ""}
              <label class="modal-desc" for="modal-custom-name-input">平台名称</label>
              <input id="modal-custom-name-input" class="modal-input" maxlength="40" placeholder="例如：我的智能体" value="${escapeHtml(addModal?.customNameDraft ?? "")}" ${saving ? "disabled" : ""} />
              ${platformChoice === "__custom__" ? `
              <label class="modal-desc">归国内还是国外</label>
              <div class="preset-chips">
                <button class="preset-chip ${(addModal?.regionDraft ?? "domestic") === "domestic" ? "active" : ""}" data-custom-region="domestic" type="button">国内</button>
                <button class="preset-chip ${addModal?.regionDraft === "foreign" ? "active" : ""}" data-custom-region="foreign" type="button">国外</button>
              </div>` : ""}
              <label class="modal-desc" for="modal-custom-url-input">智能体网址</label>
              <input id="modal-custom-url-input" class="modal-input" maxlength="512" placeholder="https://example.com/chat" value="${escapeHtml(addModal?.customUrlDraft ?? "")}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
            ` : ""}
            <div class="modal-hint">同一平台可添加多个账号，隔离登录，都能进群聊；账号名可随时重命名。</div>
          ` : ""}
          <input id="modal-alias-input" class="modal-input" maxlength="60" placeholder="${aliasPlaceholder}" aria-label="备注名称" value="${escapeHtml(modal.draft)}" ${saving ? "disabled" : ""} />
          ${supportsProxy ? `
            <label class="modal-desc" for="modal-proxy-input">HTTP CONNECT 代理（留空使用系统网络）</label>
            <div class="proxy-input-row">
              <input id="modal-proxy-input" class="modal-input" maxlength="512" placeholder="http://127.0.0.1:7890" value="${escapeHtml(modal.proxyDraft)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
              ${!isMobilePlatform(platform) ? `<button id="proxy-test-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting ? "disabled" : ""}>${proxyTesting ? "测速中..." : "测试连接"}</button>` : ""}
            </div>
            ${testRes ? `<div id="proxy-test-result" class="proxy-test-box ${testRes.ok ? "ok" : "err"}">${escapeHtml(testRes.message)}</div>` : ""}
            <div class="modal-hint">仅作用于内嵌页面；外部浏览器登录与更新检查不走此代理。</div>
          ` : ""}
          <label class="modal-desc" for="modal-timezone-input">自定义时区（留空跟随系统）</label>
          <input id="modal-timezone-input" class="modal-input" maxlength="64" placeholder="IANA 时区（例如 America/New_York、Asia/Tokyo）" value="${escapeHtml(modal.timezoneDraft)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
          <div class="preset-chips">
            ${TIMEZONE_PRESETS.map(
              (p) =>
                `<button class="preset-chip" data-timezone-preset="${escapeHtml(p.value)}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
            ).join("")}
          </div>
          <div class="modal-hint">${platform === "windows" ? "通过网页内核原生接口按账号独立生效，留空则使用系统时区。" : "文档加载前注入该账号独立页面，支持夏令时，留空则使用系统时区。"}</div>
          ${cookieInfo ? `<div class="cookie-detail-box ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${escapeHtml(cookieInfo.detailText)}</span></div>` : ""}
          <div class="cookie-import-section">
            <label class="modal-desc" for="modal-cookie-import-input">${creating ? "导入登录凭证（可选，支持从浏览器登录后粘贴）" : "导入登录凭证（支持从浏览器登录后粘贴）"}</label>
            <textarea id="modal-cookie-import-input" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="粘贴 Cookie 请求头（a=1; b=2）、Netscape cookies.txt 或浏览器导出的 JSON 数组..." ${saving ? "disabled" : ""}>${escapeHtml(modal.cookieDraft ?? "")}</textarea>
            ${creating ? `
              <div class="modal-hint">留空则创建后手动登录；粘贴 Cookie 后点击「创建并打开」将直接导入并登录。</div>
            ` : `
              <div class="cookie-import-actions">
                <span class="modal-hint">适用于 Google OAuth 无法在内置窗口直接登录的场景；导入后自动刷新当前账号。</span>
                <button id="modal-import-cookie-btn" class="btn mini-test-btn" type="button" ${saving || modal.cookieImporting ? "disabled" : ""}>${modal.cookieImporting ? "导入中..." : "导入登录凭证"}</button>
              </div>
            `}
          </div>
          ${modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(modal.error)}</div>` : ""}
          <div class="modal-footer">
            ${!creating ? `<button id="modal-clear-data-btn" class="btn danger-outline left-action" type="button" ${saving ? "disabled" : ""}>${modal.confirmClear ? "确认清空？" : "清空登录缓存"}</button>` : ""}
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>取消</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? (creating ? "创建中..." : "保存中...") : (creating ? "创建并打开" : "保存")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "group") {
    const gModal = modal;
    const editing = Boolean(gModal.group);
    const saving = Boolean(gModal.saving);
    const isMobile = isMobilePlatform(platform);
    // 移动端隐藏本地命令 入口；已选中的 本地命令成员保留在 selectedMembers 中不丢失
    const extAgents = (state.externalAgents ?? []).filter(
      (e) => !isMobile || e.kind !== "local_cli"
    );
    const eligibleCount =
      state.accounts.filter((a) => isAccountGroupEligible(state, a)).length + extAgents.length;
    const ineligibleCount = state.accounts.length + extAgents.length - eligibleCount;

    const providerGroupsHtml = [...state.providers]
      .filter((p) => p.enabled)
      .sort((a, b) => {
        const rank = (id: string) => providerRegion(id) === "domestic" ? 0 : providerRegion(id) === "foreign" ? 1 : 2;
        return rank(a.id) - rank(b.id);
      })
      .map((p) => {
        const accs = state.accounts.filter((a) => {
          if (a.providerId !== p.id) return false;
          if (isAccountGroupEligible(state, a)) return true;
          // 已在群里的成员编辑时必须一直可见，登录态/额度异常也不能藏起来像退群。
          return Boolean(
            editing &&
              gModal.selectedMembers.some((m) => m.providerId === a.providerId && m.uuid === a.uuid)
          );
        });
        if (accs.length === 0) return "";
        return `
          <div class="group-picker-section">
            <div class="group-picker-provider">${renderProviderLogo(p, "group-picker-plogo")}<span>${escapeHtml(p.shortName)}</span>${regionTagHtml(p.id)}</div>
            <div class="group-member-list">
              ${accs
                .map((acc) => {
                  const checked = gModal.selectedMembers.some(
                    (m) => m.providerId === acc.providerId && m.uuid === acc.uuid
                  );
                  const cookieHint = formatCookieExpiry(acc);
                  return `
                    <button
                      class="group-member-option ${checked ? "selected" : ""}"
                      data-toggle-group-member="1"
                      data-member-provider="${escapeHtml(acc.providerId)}"
                      data-member-uuid="${escapeHtml(acc.uuid)}"
                      type="button"
                      ${saving ? "disabled" : ""}
                    >
                      <span class="group-check-box">${checked ? "✓" : ""}</span>
                      ${renderMemberAvatarNode(state, acc, acc.alias, "mini")}
                      <span class="group-option-meta">
                        <span class="group-option-name">${escapeHtml(acc.alias)}</span>
                        ${cookieHint ? `<span class="group-option-sub">${escapeHtml(cookieHint.shortText)}</span>` : ""}
                      </span>
                    </button>
                  `;
                })
                .join("")}
            </div>
          </div>
        `;
      })
      .filter(Boolean)
      .join("");

    const extKindGroups: Array<{ kind: ExternalAgentKind; title: string; pid: "api" | "cli" }> = [
      { kind: "openai_api", title: "接口", pid: "api" },
      ...(isMobile
        ? []
        : [{ kind: "local_cli", title: "本地命令", pid: "cli" } as const]),
    ];
    const externalGroupHtml = extKindGroups
      .map(({ kind, title, pid }) => {
        const list = extAgents.filter((e) => e.kind === kind);
        if (list.length === 0) return "";
        return `
          <div class="group-picker-section">
            <div class="group-picker-provider"><span>${escapeHtml(title)}</span><span class="group-provider-tag">直连</span></div>
            <div class="group-member-list">
              ${list
                .map((ext) => {
                  const checked = gModal.selectedMembers.some(
                    (m) => m.providerId === pid && m.uuid === ext.id
                  );
                  const sub =
                    ext.kind === "openai_api"
                      ? ext.model
                      : ext.command;
                  return `
                    <button
                      class="group-member-option ${checked ? "selected" : ""}"
                      data-toggle-group-member="1"
                      data-member-provider="${pid}"
                      data-member-uuid="${escapeHtml(ext.id)}"
                      type="button"
                      ${saving ? "disabled" : ""}
                    >
                      <span class="group-check-box">${checked ? "✓" : ""}</span>
                      ${renderMemberAvatarNode(state, undefined, ext.name, "mini", ext.kind)}
                      <span class="group-option-meta">
                        <span class="group-option-name">${escapeHtml(ext.name)}</span>
                        <span class="group-option-sub">${escapeHtml(sub)}</span>
                      </span>
                    </button>
                  `;
                })
                .join("")}
            </div>
          </div>
        `;
      })
      .filter(Boolean)
      .join("");

    // 孤儿/失效成员：账号已删除、平台未知、入口为空或移动端隐藏的 CLI，
    // 编辑群时必须可见且可取消，不能藏起来导致成员莫名留在群里。
    const visibleMemberKeys = new Set<string>();
    for (const acc of state.accounts) {
      const prov = state.providers.find((prov) => prov.id === acc.providerId && prov.enabled);
      if (prov && (isAccountGroupEligible(state, acc) || gModal.selectedMembers.some((m) => m.providerId === acc.providerId && m.uuid === acc.uuid))) {
        visibleMemberKeys.add(`${acc.providerId}:${acc.uuid}`);
      }
    }
    for (const ext of extAgents) {
      visibleMemberKeys.add(`${ext.kind === "openai_api" ? "api" : "cli"}:${ext.id}`);
    }
    const orphanMembers = gModal.selectedMembers.filter(
      (m) => !visibleMemberKeys.has(`${m.providerId}:${m.uuid}`)
    );
    const orphanHtml = orphanMembers.length === 0 ? "" : `
      <div class="group-picker-section">
        <div class="group-picker-provider"><span>失效成员（账号已删除/平台未知）</span><span class="group-provider-tag">点选取消</span></div>
        <div class="group-member-list">
          ${orphanMembers.map((m) => {
            const acc = state.accounts.find((a) => a.providerId === m.providerId && a.uuid === m.uuid);
            const label = acc?.alias ?? `${m.providerId} · ${m.uuid.slice(0, 8)}`;
            return `
              <button class="group-member-option selected" data-toggle-group-member="1" data-member-provider="${escapeHtml(m.providerId)}" data-member-uuid="${escapeHtml(m.uuid)}" type="button" ${saving ? "disabled" : ""}>
                <span class="group-check-box">✓</span>
                <span class="group-option-meta">
                  <span class="group-option-name">${escapeHtml(label)}</span>
                  <span class="group-option-sub">已失效，点选可移出群聊</span>
                </span>
              </button>`;
          }).join("")}
        </div>
      </div>`;

    const pickerContent = `${providerGroupsHtml}${externalGroupHtml}${orphanHtml}`;
    const hintText = formatGroupPickerHint(
      eligibleCount,
      ineligibleCount,
      gModal.selectedMembers.length,
      Boolean(pickerContent),
      isMobile
    );

    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-modal-card">
          <div class="modal-title">${editing ? `编辑「${escapeHtml(gModal.group!.name)}」` : "创建群聊"}</div>
          <input id="modal-group-name-input" class="modal-input" maxlength="32" placeholder="群聊名称（如：产品头脑风暴）" aria-label="群聊名称" value="${escapeHtml(gModal.nameDraft)}" ${saving ? "disabled" : ""} />
          <div class="group-picker-head-row">
            <div class="modal-desc">${isMobile ? "选择参与群聊的成员（移动端暂仅 接口成员可自动回复）" : "选择参与群聊的网页账号或 接口 / 本地命令成员"}</div>
            <button id="open-external-agents-from-group-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${isMobile ? "+ 管理 API" : "+ 管理接口/本地命令"}</button>
          </div>
          <div class="group-member-picker">
            ${pickerContent || `<div class="group-picker-empty">${isMobile ? "当前没有可用成员，可点击右上角添加 接口成员" : "当前没有可用成员，可登录网页或点击右上角添加 API / CLI"}</div>`}
          </div>
          <div id="modal-group-hint" class="modal-hint">${escapeHtml(hintText)}</div>
          ${gModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(gModal.error)}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>取消</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving || gModal.selectedMembers.length === 0 ? "disabled" : ""}>${saving ? (editing ? "保存中..." : "创建中...") : (editing ? "保存" : "创建群聊")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "group-knowledge") {
    const kModal = modal;
    const saving = Boolean(kModal.saving);
    const enabledCount = kModal.skillsDraft.filter((s) => s.enabled).length;
    const latestGroup = state.groupChats.find((g) => g.id === kModal.group.id) ?? kModal.group;

    let tabBody = "";
    if (kModal.tab === "context") {
      tabBody = `
        <div class="modal-desc">所有被 @ 唤醒的成员在首次进入或配置变更后自动增量同步此上下文，接口 / 本地命令成员每轮自动携带。</div>
        <textarea
          id="modal-group-context-input"
          class="modal-textarea"
          rows="8"
          maxlength="8000"
          placeholder="例如：项目核心约束是低内存；当前正在排查…"
          ${saving ? "disabled" : ""}
        >${escapeHtml(kModal.contextDraft)}</textarea>
        <div class="modal-hint"><span id="modal-group-context-count">${kModal.contextDraft.length}</span>/8000 字符 · 也可点消息「沉淀上下文」或顶部「沉淀本轮结论」</div>
      `;
    } else if (kModal.tab === "skills") {
      const presetsHtml = GROUP_SKILL_PRESETS.map((p, idx) => {
        const added = kModal.skillsDraft.some((s) => s.name === p.name);
        return `<button class="skill-preset-chip" data-add-skill-preset="${idx}" type="button" ${saving || added ? "disabled" : ""}>${added ? `✓ ${escapeHtml(p.name)}` : `+ ${escapeHtml(p.name)}`}</button>`;
      }).join("");

      const skillsHtml =
        kModal.skillsDraft.length === 0
          ? `<div class="group-picker-empty">暂未添加共享技能，可点击上方预设或下方自定义添加。</div>`
          : kModal.skillsDraft
              .map(
                (s) => `
              <div class="skill-card ${s.enabled ? "" : "disabled"}">
                <div class="skill-card-head">
                  <label class="skill-toggle-label">
                    <input type="checkbox" data-toggle-skill-id="${escapeHtml(s.id)}" ${s.enabled ? "checked" : ""} ${saving ? "disabled" : ""} />
                    <span class="skill-card-name">${escapeHtml(s.name)}</span>
                  </label>
                  <div class="skill-card-ops">
                    <button class="mini-btn" data-edit-skill-id="${escapeHtml(s.id)}" type="button" ${saving ? "disabled" : ""}>编辑</button>
                    <button class="mini-btn danger-text" data-delete-skill-id="${escapeHtml(s.id)}" type="button" ${saving ? "disabled" : ""}>删除</button>
                  </div>
                </div>
                <div class="skill-card-desc">${escapeHtml(s.description || s.content)}</div>
              </div>
            `
              )
              .join("");

      tabBody = `
        <div class="skill-presets-row">
          <span class="skill-presets-label">预设：</span>
          ${presetsHtml}
        </div>
        <div class="skills-list">${skillsHtml}</div>
        <div class="skill-editor-box">
          <div class="skill-editor-title">${kModal.editingSkillId ? "编辑共享技能" : "添加自定义技能"}</div>
          <input id="modal-skill-name-input" class="modal-input" maxlength="48" placeholder="技能名称（如：代码审查规范）" value="${escapeHtml(kModal.skillNameDraft)}" ${saving ? "disabled" : ""} />
          <input id="modal-skill-desc-input" class="modal-input" maxlength="120" placeholder="简短说明（选填）" value="${escapeHtml(kModal.skillDescDraft)}" ${saving ? "disabled" : ""} />
          <textarea id="modal-skill-content-input" class="modal-textarea" rows="3" maxlength="2000" placeholder="输入注入给各 AI 成员的技能指令原文…" ${saving ? "disabled" : ""}>${escapeHtml(kModal.skillContentDraft)}</textarea>
          <div class="skill-editor-actions">
            ${kModal.editingSkillId ? `<button id="modal-skill-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>取消编辑</button>` : ""}
            <button id="modal-skill-save-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${kModal.editingSkillId ? "更新技能" : "+ 添加技能"}</button>
          </div>
        </div>
      `;
    } else if (kModal.tab === "roles") {
      const roleRowsHtml = latestGroup.members
        .map((m) => {
          const meta = resolveMemberMeta(state, m);
          const curRole =
            kModal.rolesDraft.find((r) => sameAccountKey(r.member, m))?.role ?? "";
          const binding = !meta.isExternal
            ? (latestGroup.threadBindings ?? []).find((tb) => sameAccountKey(tb.member, m))
            : undefined;
          let boundShort = "";
          if (binding) {
            try {
              const u = new URL(binding.threadUrl);
              boundShort = `${u.hostname}${u.pathname}`;
            } catch {
              boundShort = binding.threadUrl;
            }
          }
          const bindingHtml = meta.isExternal
            ? `<div class="role-thread-row"><span class="thread-stateless-tag">无状态直连（每轮携带完整上下文）</span></div>`
            : binding
              ? `
                <div class="role-thread-row">
                  <span class="thread-bound-pill" title="${escapeHtml(binding.threadUrl)}">已绑定专属会话 · ${escapeHtml(boundShort)}</span>
                  <button class="mini-btn" data-reset-thread-provider="${escapeHtml(m.providerId)}" data-reset-thread-uuid="${escapeHtml(m.uuid)}" type="button" ${saving ? "disabled" : ""}>重置会话</button>
                </div>
              `
              : `<div class="role-thread-row"><span class="thread-unbound-tag">首次发消息时自动创建专属会话（不污染日常聊天）</span></div>`;

          return `
            <div class="role-row">
              <div class="role-member-meta">
                ${renderMemberAvatarNode(state, meta.acc, meta.alias, "mini", meta.ext?.kind)}
                <span class="role-member-name">${escapeHtml(meta.alias)}</span>
                <span class="group-provider-tag">${escapeHtml(meta.providerShort)}</span>
              </div>
              <input
                class="modal-input role-input"
                maxlength="120"
                data-role-provider="${escapeHtml(m.providerId)}"
                data-role-uuid="${escapeHtml(m.uuid)}"
                placeholder="成员分工（如：前端性能优化与交互评审）"
                value="${escapeHtml(curRole)}"
                ${saving ? "disabled" : ""}
              />
              ${bindingHtml}
            </div>
          `;
        })
        .join("");

      tabBody = `
        <div class="modal-desc">配置各成员专属分工指令，并可查看/重置网页成员绑定的群聊独立会话 URL。</div>
        <div class="role-list">${roleRowsHtml || `<div class="group-picker-empty">暂无成员</div>`}</div>
      `;
    } else {
      const snap = kModal.adaptersSnap;
      const chipsHtml = (snap?.adapters ?? [])
        .map(
          (a) =>
            `<span class="adapter-chip" title="${escapeHtml(a.hostPatterns.join(", "))}">${escapeHtml(a.name)} (${escapeHtml(a.id)})</span>`
        )
        .join("");
      tabBody = `
        <div class="modal-desc">声明式网站适配器（内置 Muse / Hark 规则，可按需热覆盖选择器）与 Fetch/SSE 只读挂钩协同工作。</div>
        <div class="adapter-chip-row">${chipsHtml || `<span class="modal-hint">正在读取规则…</span>`}</div>
        <div class="modal-hint">覆盖规则文件（保存即热生效，无需重编译）：<code>${escapeHtml(snap?.overridePath ?? "site_adapters.json")}</code></div>
        <textarea
          id="modal-adapters-json-input"
          class="modal-textarea code"
          rows="7"
          placeholder='可选：输入 JSON 数组覆盖内置规则，例如 [{"id":"muse","name":"Muse","hostPatterns":["muse.ai"],"composerSelectors":["textarea"]}]'
          ${saving ? "disabled" : ""}
        >${escapeHtml(kModal.adaptersJsonDraft)}</textarea>
        <div class="skill-editor-actions">
          <button id="modal-adapters-reset-btn" class="mini-btn" type="button" ${saving || !snap?.hasOverrides ? "disabled" : ""}>恢复内置默认</button>
        </div>
      `;
    }

    const confirmLabel =
      kModal.tab === "adapters"
        ? saving ? "保存中..." : "保存并热生效"
        : saving ? "保存中..." : "保存配置";

    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">共享上下文 & 技能 · ${escapeHtml(latestGroup.name)}</div>
          <div class="knowledge-tabs">
            <button class="knowledge-tab ${kModal.tab === "context" ? "active" : ""}" data-knowledge-tab="context" type="button" ${saving ? "disabled" : ""}>共享上下文</button>
            <button class="knowledge-tab ${kModal.tab === "skills" ? "active" : ""}" data-knowledge-tab="skills" type="button" ${saving ? "disabled" : ""}>共享技能 (${enabledCount})</button>
            <button class="knowledge-tab ${kModal.tab === "roles" ? "active" : ""}" data-knowledge-tab="roles" type="button" ${saving ? "disabled" : ""}>分工 &amp; 会话</button>
            <button class="knowledge-tab ${kModal.tab === "adapters" ? "active" : ""}" data-knowledge-tab="adapters" type="button" ${saving ? "disabled" : ""}>站点规则${kModal.adaptersSnap?.hasOverrides ? " *" : ""}</button>
          </div>
          ${tabBody}
          ${kModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(kModal.error)}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>取消</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${confirmLabel}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "external-agents") {
    const eModal = modal;
    const saving = Boolean(eModal.saving);
    const isMobile = isMobilePlatform(platform);
    // 移动端隐藏本地命令 入口（预设保留原下标，绑定按下标取预设）
    const agents = (state.externalAgents ?? []).filter(
      (e) => !isMobile || e.kind !== "local_cli"
    );
    const presetsHtml = EXTERNAL_AGENT_PRESETS.map((p, idx) => ({ p, idx }))
      .filter(({ p }) => !isMobile || p.kind !== "local_cli")
      .map(
        ({ p, idx }) =>
          `<button class="skill-preset-chip" data-ext-preset-idx="${idx}" type="button" ${saving ? "disabled" : ""}>+ ${escapeHtml(p.label)}</button>`
      )
      .join("");
    const listHtml =
      agents.length === 0
        ? `<div class="group-picker-empty">${isMobile ? "暂未配置 接口成员，可点击下方预设或手动添加。" : "暂未配置 API 或本地命令成员，可点击下方预设或手动添加。"}</div>`
        : agents
            .map((ext) => {
              const desc =
                ext.kind === "openai_api"
                  ? `${ext.model} · ${ext.baseUrl}`
                  : `${ext.command} ${ext.args.join(" ")}`.trim();
              return `
                <div class="ext-agent-card">
                  <div class="ext-agent-main">
                    ${renderMemberAvatarNode(state, undefined, ext.name, "mini", ext.kind)}
                    <div class="ext-agent-meta">
                      <div class="ext-agent-name">${escapeHtml(ext.name)}</div>
                      <div class="ext-agent-sub">${escapeHtml(desc)}</div>
                    </div>
                  </div>
                  <div class="skill-card-ops">
                    <button class="mini-btn" data-edit-ext-id="${escapeHtml(ext.id)}" type="button" ${saving ? "disabled" : ""}>编辑</button>
                    <button class="mini-btn danger-text" data-delete-ext-id="${escapeHtml(ext.id)}" type="button" ${saving ? "disabled" : ""}>删除</button>
                  </div>
                </div>
              `;
            })
            .join("");

    const fieldsHtml =
      eModal.formKind === "openai_api"
        ? `
          <input id="ext-agent-url-input" class="modal-input" maxlength="260" placeholder="接口地址（例如 https://api.deepseek.com/v1 或 http://127.0.0.1:11434/v1）" value="${escapeHtml(eModal.baseUrlDraft)}" ${saving ? "disabled" : ""} />
          <input id="ext-agent-key-input" class="modal-input" maxlength="512" type="password" placeholder="接口密钥（本机 Ollama 可留空）" value="${escapeHtml(eModal.apiKeyDraft)}" ${saving ? "disabled" : ""} />
          <input id="ext-agent-model-input" class="modal-input" maxlength="120" placeholder="模型名称（例如 gpt-4o / deepseek-chat / qwen2.5:14b）" value="${escapeHtml(eModal.modelDraft)}" ${saving ? "disabled" : ""} />
        `
        : `
          <input id="ext-agent-cmd-input" class="modal-input" maxlength="260" placeholder="命令行（例如 claude / codex / gemini）" value="${escapeHtml(eModal.commandDraft)}" ${saving ? "disabled" : ""} />
          <input id="ext-agent-args-input" class="modal-input" maxlength="400" placeholder="命令参数，空格分隔（例如 -p 或 exec {prompt}；无 {prompt} 时走 stdin）" value="${escapeHtml(eModal.argsDraft)}" ${saving ? "disabled" : ""} />
          <input id="ext-agent-workdir-input" class="modal-input" maxlength="260" placeholder="工作目录（选填，例如 /Users/name/project）" value="${escapeHtml(eModal.workdirDraft)}" ${saving ? "disabled" : ""} />
        `;

    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${isMobile ? "接口直连成员" : "接口 / 本地命令混合成员"}</div>
          <div class="modal-desc">${isMobile ? "配置直连 通用兼容接口，加入群聊后可在移动端自动回复。本地命令成员请在桌面端管理。" : "配置直连通用兼容接口或本地命令，与网页端账号混编入同一个群聊。"}</div>
          <div class="ext-agent-list">${listHtml}</div>
          <div class="skill-presets-row">
            <span class="skill-presets-label">快速填充：</span>
            ${presetsHtml}
          </div>
          <div class="skill-editor-box">
            <div class="ext-form-head">
              <span class="skill-editor-title">${eModal.editingId ? "编辑成员" : "新增直连成员"}</span>
              ${isMobile ? "" : `
              <div class="ext-kind-switch">
                <button class="mini-btn ${eModal.formKind === "openai_api" ? "primary-text" : ""}" data-ext-kind="openai_api" type="button" ${saving ? "disabled" : ""}>接口</button>
                <button class="mini-btn ${eModal.formKind === "local_cli" ? "primary-text" : ""}" data-ext-kind="local_cli" type="button" ${saving ? "disabled" : ""}>本地命令</button>
              </div>`}
            </div>
            <input id="ext-agent-name-input" class="modal-input" maxlength="40" placeholder="群聊显示名称（如：Claude-Code / DeepSeek）" value="${escapeHtml(eModal.nameDraft)}" ${saving ? "disabled" : ""} />
            ${fieldsHtml}
            <div class="skill-editor-actions">
              ${eModal.editingId ? `<button id="ext-agent-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>取消编辑</button>` : ""}
              <button id="ext-agent-save-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${saving ? "保存中..." : eModal.editingId ? "更新成员" : "+ 保存成员"}</button>
            </div>
          </div>
          ${eModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(eModal.error)}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>完成</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "delete-group") {
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card">
          <div class="modal-title">删除群聊「${escapeHtml(modal.group.name)}」</div>
          <div class="modal-desc">将删除该群聊及本地群聊记录。各成员账号与原生网页历史不受影响。</div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button">取消</button>
            <button id="modal-confirm-btn" class="btn danger" type="button">确认删除</button>
          </div>
        </div>
      </div>
    `;
  }
  return `
    <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
      <div class="modal-card">
        <div class="modal-title">移除「${escapeHtml(modal.account.alias)}」</div>
        <div class="modal-desc">将关闭该视图并彻底清除本机独立浏览资料（Cookie 与存储）。云端账号及历史对话仍由官方保留。</div>
        <div class="modal-footer">
          <button id="modal-cancel-btn" class="btn" type="button">取消</button>
          <button id="modal-confirm-btn" class="btn danger" type="button">确认移除</button>
        </div>
      </div>
    </div>
  `;
}

function renderMiddleContent(state: ManagerSnapshot, provider: ProviderInfo): string {
  const providerAccounts = state.accounts.filter((a) => a.providerId === provider.id);
  const switchingKey = effectiveSwitchingKey(state);
  const isMobile = isMobilePlatform(state.platform);
  const supportsProxy = supportsAccountProxy(state.platform);
  const supportsCookieCopy = supportsProxy || isMobile;
  const canReorder = providerAccounts.length > 1 && state.conflicts.length === 0;

  const noticeHtml = state.notice
    ? `
      <div class="notice-bar">
        <span>${escapeHtml(state.notice)}</span>
        <button id="dismiss-notice-btn" class="notice-close" type="button" title="关闭提示">✕</button>
      </div>
    `
    : "";

  const conflictsHtml = state.conflicts
    .map(
      (c) => `
      <div class="conflict-box">
        <div>检测到 UUID 归属冲突（${escapeHtml(c.uuid.slice(0, 8))}…），请选择保留归属服务：</div>
        <div class="conflict-actions">
          ${c.providers
            .map(
              (pid) =>
                `<button class="mini-btn" data-resolve-uuid="${escapeHtml(c.uuid)}" data-resolve-provider="${escapeHtml(pid)}" type="button">归属 ${escapeHtml(pid.toUpperCase())}</button>`
            )
            .join("")}
        </div>
      </div>
    `
    )
    .join("");

  const mobileSyncBtn = isMobile
    ? `<button id="sync-btn" class="ghost-icon-btn" type="button" title="多端加密同步">${ICON_SYNC}</button>`
    : "";
  const mobileThemeBtn = isMobile
    ? `<button id="theme-toggle-btn" class="ghost-icon-btn" type="button" title="主题：${themeLabel(themeMode)}（点击切换）">${themeIcon(themeMode)}</button>`
    : "";
  // 更新入口已移到顶部栏 API 左边（见 mobile-tabs），此处不再放图标按钮，避免重复 id
  const mobileUpdateBtn = "";

  const headerBtnHtml = provider.enabled
    ? `
      ${isMobile ? `<button id="refresh-provider-btn" class="ghost-icon-btn" type="button" title="刷新当前平台账号状态与额度（防风控节流）" aria-label="刷新当前平台账号状态与额度">${ICON_REFRESH}</button>` : ""}
      ${mobileSyncBtn}
      ${mobileThemeBtn}
      ${mobileUpdateBtn}
      ${!isMobile ? `<button id="sync-all-btn" class="ghost-icon-btn" type="button" title="刷新已就绪账号额度">${ICON_REFRESH}</button>` : ""}
      <button id="open-site-btn" class="ghost-icon-btn" type="button" title="在浏览器中打开 ${escapeHtml(provider.shortName)} 官网">${ICON_EXTERNAL}</button>
      <button id="add-account-btn" class="icon-btn primary" type="button">+ 新增</button>
    `
    : `${mobileSyncBtn}${mobileThemeBtn}${mobileUpdateBtn}<button id="open-site-btn" class="icon-btn primary" type="button">打开官网 ${ICON_EXTERNAL}</button>`;

  const listToolbarHtml =
    provider.enabled && providerAccounts.length >= 2 && state.conflicts.length === 0
      ? `
        <div class="list-toolbar">
          <button id="smart-switch-btn" class="toolbar-chip" type="button" title="切换到剩余可用额度最多的账号">
            ${ICON_BOLT}<span>切到余量最多</span>
          </button>
          <button id="sort-quota-btn" class="toolbar-chip" type="button" title="按剩余可用额度从高到低排序">
            ${ICON_SORT}<span>按额度排序</span>
          </button>
        </div>
      `
      : "";

  let listBody = "";
  if (!provider.enabled) {
    listBody = `
      <div class="empty-list">
        <div class="empty-icon-circle">${renderProviderLogo(provider)}</div>
        <div><strong>${escapeHtml(provider.name)}</strong> 暂未开放内嵌会话</div>
        <div>待核验官方网页直登路径与嵌入条款后启用，可点击右上角访问官网。</div>
      </div>
    `;
  } else if (providerAccounts.length === 0) {
    listBody = `
      <div class="empty-list">
        <div class="empty-icon-circle">${ICON_USER_PLUS}</div>
        <div>暂无 ${escapeHtml(provider.shortName)} 账号</div>
        <div>点击右上角「+ 新增」创建独立登录环境</div>
      </div>
    `;
  } else {
    listBody = providerAccounts
      .map((acc, idx) => {
        const switching = isSameKey(switchingKey, acc);
        const active = !switching && isSameKey(state.activeAccount, acc);
        const avatarText = computeAvatarText(acc);
        const isLoggedOut = acc.authState === "logged_out";
        const pageError = isLoggedOut ? null : findAccountPageError(state, acc);
        const hasPageError = Boolean(pageError);
        const hasDetail = !isLoggedOut && !hasPageError && Boolean(acc.quotaDetail);
        const cookieInfo = isLoggedOut || hasPageError ? null : formatCookieExpiry(acc);

        const quotaState =
          isLoggedOut || hasPageError
            ? { status: "normal" as QuotaStatus, label: "", extraDepleted: false }
            : resolveQuotaState(acc);
        const {
          status: alertStatus,
          label: alertLabel,
          extraDepleted,
        } = quotaState;

        const isMac = navigator.userAgent.includes("Mac");
        const shortcutHint =
          !isMobile && idx < 9
            ? `<span class="shortcut-pill" title="快捷切号">${isMac ? "⌘" : "^"}${idx + 1}</span>`
            : "";
        const proxyBadgeHtml =
          supportsProxy && acc.proxyUrl
            ? `<span class="proxy-pill" title="代理：${escapeHtml(acc.proxyUrl)}">代理</span>`
            : "";
        const timezoneBadgeHtml = acc.timezone
          ? `<span class="proxy-pill" title="时区：${escapeHtml(acc.timezone)}">${escapeHtml(acc.timezone)}</span>`
          : "";
        const conn = accountConnState(state, acc);
        const alertBadgeHtml = switching
          ? `<span class="loading-status-badge">加载中…</span>`
          : conn.kind === "checking"
            ? `<span class="loading-status-badge">检测中</span>`
            : conn.kind === "unreachable"
              ? `<span class="auth-status-badge error">${escapeHtml(conn.label)}</span>`
              : alertStatus !== "normal"
                ? `<span class="quota-warning-badge ${alertStatus}">${alertLabel}</span>`
                : `<span class="loading-status-badge" style="background:#dcfce7;color:#15803d;border-color:#bbf7d0">已登录</span>`;

        let compactSubHtml = "";
        if (switching && !hasDetail && !hasPageError) {
          compactSubHtml = `<div class="account-sub loading-text"><span class="quota-label-text">正在加载…</span></div>`;
        } else if (isLoggedOut) {
          const loginHint = active
            ? isMobile
              ? "登录已失效，点击进入重新登录"
              : "登录已失效，请在右侧重新登录"
            : acc.autoAlias
              ? "尚未登录，点击前往登录"
              : "登录已失效，点击重新登录";
          compactSubHtml = `<div class="account-sub auth-logged-out"><span class="auth-dot-inline"></span><span class="quota-label-text">${loginHint}</span><button class="inline-relogin-btn" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">删除失效账号</button></div>`;
        } else if (hasPageError && conn.kind === "checking") {
          compactSubHtml = `<div class="account-sub loading-text"><span class="quota-label-text">检测中，正在重新确认连接…</span></div>`;
        } else if (hasPageError) {
          compactSubHtml = `<div class="account-sub auth-page-error"><span class="auth-dot-inline error"></span><span class="quota-label-text">连不上：${escapeHtml(pageError!)}</span><button class="inline-relogin-btn" data-relogin-uuid="${escapeHtml(acc.uuid)}" type="button">清理重登</button></div>`;
        } else if (!hasDetail) {
          const hasQuotaApi = QUOTA_PROVIDER_IDS.has(acc.providerId);
          const staleSyncText =
            acc.quotaText === "正在同步额度…" || acc.quotaText === "正在同步额度明细…";
          // 旧版存的“无额度数据”是误导文案（有额度只是识别不出来），显示时归一。
          const displayQuotaText =
            acc.quotaText === "已登录（无额度数据）"
              ? "已登录（额度未识别）"
              : acc.quotaText;
          let quotaLabel: string;
          if (!hasQuotaApi) {
            // 无额度接口的平台：同步到此结束，不再转圈
            quotaSyncSince.delete(acc.uuid);
            quotaLabel =
              displayQuotaText && !staleSyncText
                ? displayQuotaText
                : acc.authState === "authenticated"
                  ? "已登录（额度未识别）"
                  : "检测中，正在确认登录状态…";
          } else if (displayQuotaText && !staleSyncText) {
            quotaSyncSince.delete(acc.uuid);
            if (quotaSeenText.get(acc.uuid) !== displayQuotaText) { quotaSeenText.set(acc.uuid, displayQuotaText); quotaSyncedAt.set(acc.uuid, Date.now()); }
            const syncedAt = quotaSyncedAt.get(acc.uuid);
            quotaLabel = syncedAt ? `${displayQuotaText} · 同步 ${new Date(syncedAt).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"})}` : displayQuotaText;
          } else {
            // 有额度接口但迟迟同步不到：30 秒超时兜底，不无限转圈
            const since = quotaSyncSince.get(acc.uuid) ?? Date.now();
            quotaSyncSince.set(acc.uuid, since);
            if (Date.now() - since >= QUOTA_SYNC_TIMEOUT_MS) {
              quotaLabel =
                acc.authState === "authenticated"
                  ? "已登录（额度同步超时）"
                  : "额度同步超时，点击账号查看";
            } else {
              setTimeout(() => rerenderPreservingScroll(), QUOTA_SYNC_TIMEOUT_MS + 500);
              quotaLabel = acc.authState === "unknown" ? "检测中，正在确认登录状态…" : acc.autoAlias ? "登录后自动同步额度" : "正在同步额度明细…";
            }
          }
          const isEmpty =
            acc.quotaPercent === 0 || Boolean(acc.quotaText?.includes("用尽"));
          const isLow =
            !isEmpty &&
            ((typeof acc.quotaPercent === "number" && acc.quotaPercent <= 20) ||
              Boolean(acc.quotaText?.includes("偏低")));
          const subClass = isEmpty
            ? "account-sub quota-empty"
            : isLow
              ? "account-sub quota-low"
              : "account-sub";
          const barHtml =
            typeof acc.quotaPercent === "number"
              ? `<span class="mini-quota-track"><span class="mini-quota-fill ${isEmpty ? "empty" : isLow ? "low" : ""}" style="width:${Math.max(0, Math.min(100, acc.quotaPercent))}%"></span></span>`
              : "";
          compactSubHtml = `<div class="${subClass}">${barHtml}<span class="quota-label-text">${escapeHtml(quotaLabel)}</span></div>`;
        }

        const rowClass = [
          "account-row",
          hasDetail ? "has-detail" : "",
          active ? "active" : "",
          switching ? "switching" : "",
          isLoggedOut ? "logged-out" : "",
          hasPageError ? "has-page-error" : "",
          alertStatus !== "normal" ? `alert-${alertStatus}` : "",
        ]
          .filter(Boolean)
          .join(" ");

        const avatarClass = [
          "avatar",
          acc.autoAlias ? "pending-identity" : acc.providerId,
        ].join(" ");

        const avatarNodeHtml = acc.avatarUrl
          ? `<div class="avatar has-photo"><img loading="lazy" decoding="async" src="${escapeHtml(acc.avatarUrl)}" class="avatar-photo" alt="" draggable="false" /></div>`
          : `<div class="${avatarClass}">${escapeHtml(avatarText)}</div>`;

        const showManualAliasHint =
          !isLoggedOut &&
          !hasPageError &&
          acc.authState === "authenticated" &&
          acc.autoAlias &&
          acc.alias === "已登录账号";

        return `
          <div class="${rowClass}" data-switch-uuid="${escapeHtml(acc.uuid)}" ${!isMobile && canReorder ? `draggable="true"` : ""}>
            <div class="account-header">
              <div class="avatar-wrap">
                ${avatarNodeHtml}
                ${switching ? `<span class="avatar-spinner"></span>` : ""}
                ${active ? `<span class="status-dot ${conn.kind === "checking" ? "offline" : conn.kind === "unreachable" ? "error" : ""}"></span>` : ""}
              </div>
              <div class="account-meta">
                <div class="account-alias-row">
                  <span class="account-alias">${escapeHtml(acc.alias)}</span>${regionTagHtml(acc.providerId)}
                  ${shortcutHint}
                  ${proxyBadgeHtml}
                  ${timezoneBadgeHtml}
                  ${alertBadgeHtml}
                </div>
                ${showManualAliasHint ? `<div class="alias-manual-hint"><span>未获取到邮箱</span><button class="inline-rename-link" data-rename-uuid="${escapeHtml(acc.uuid)}" type="button">手动改名</button></div>` : ""}
                ${compactSubHtml}
                ${!hasDetail && !isLoggedOut && !hasPageError && !switching && cookieInfo ? `<div class="cookie-expiry-line inline ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${escapeHtml(cookieInfo.shortText)}</span></div>` : ""}
              </div>
              <div class="row-ops">
                ${canReorder ? `
                  <div class="reorder-stack">
                    <button class="reorder-btn" data-move-uuid="${escapeHtml(acc.uuid)}" data-move-dir="up" title="上移" aria-label="上移" type="button" ${idx === 0 ? "disabled" : ""}>▲</button>
                    <button class="reorder-btn" data-move-uuid="${escapeHtml(acc.uuid)}" data-move-dir="down" title="下移" aria-label="下移" type="button" ${idx === providerAccounts.length - 1 ? "disabled" : ""}>▼</button>
                  </div>
                ` : ""}
                ${!isMobile ? `
                  <button class="action-icon-btn ${switching ? "spinning" : ""}" data-reload-uuid="${escapeHtml(acc.uuid)}" title="强制刷新页面" type="button" ${switching ? "disabled" : ""}>${ICON_REFRESH}</button>
                ` : ""}
                ${supportsCookieCopy ? `
                  <button class="action-icon-btn copy-cookie-btn" data-copy-cookie-uuid="${escapeHtml(acc.uuid)}" data-copy-label="复制登录凭证" aria-label="复制登录凭证" type="button">
                    <span class="copy-cookie-icon" aria-hidden="true"></span>
                  </button>
                ` : ""}
                <button class="action-icon-btn" data-rename-uuid="${escapeHtml(acc.uuid)}" title="账号设置" type="button">${ICON_EDIT}</button>
                <button class="action-icon-btn danger" data-remove-uuid="${escapeHtml(acc.uuid)}" title="从本机移除" type="button">${ICON_TRASH}</button>
              </div>
            </div>
            ${!isLoggedOut && !hasPageError && acc.quotaDetail ? renderQuotaDetailPanel(acc.quotaDetail, alertStatus, extraDepleted) : ""}
            ${hasDetail && cookieInfo ? `<div class="cookie-expiry-line ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${escapeHtml(cookieInfo.shortText)}</span></div>` : ""}
          </div>
        `;
      })
      .join("");
  }

  return `
    <div class="column-header">
      <div class="provider-title-wrap">
        <span class="provider-title">${escapeHtml(provider.name)}</span>${regionTagHtml(provider.id)}
        ${
          !provider.enabled
            ? `<span class="status-pill">${escapeHtml(provider.statusText)}</span>`
            : providerAccounts.length > 0
              ? `<span class="count-badge">${providerAccounts.length}</span>`
              : ""
        }
      </div>
      <div class="header-actions">${headerBtnHtml}</div>
    </div>
    ${renderRegionFilter()}
    ${listToolbarHtml}
    ${noticeHtml}
    ${conflictsHtml}
    <div class="account-list">${listBody}</div>
    ${renderDownloadToast()}
    ${renderModal(state, provider)}
  `;
}

function renderDownloadToast(): string {
  if (!downloadToast) return "";
  const isStarted = downloadToast.status === "started";
  const isDone = downloadToast.status === "completed";
  const isFail = downloadToast.status === "failed";
  const label = isStarted
    ? `正在下载：${downloadToast.filename}`
    : isDone
      ? `下载完成：${downloadToast.filename}`
      : `下载失败：${downloadToast.filename}${downloadToast.error ? `（${downloadToast.error}）` : ""}`;
  return `
    <div id="download-toast" class="download-toast ${isFail ? "error" : isDone ? "success" : ""}" role="status" aria-live="polite">
      <span class="download-toast-text" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
      ${isDone ? `<button id="download-reveal-btn" class="download-toast-action" data-download-id="${downloadToast.id}" type="button">在文件夹中显示</button>` : ""}
      <button id="download-close-btn" class="download-toast-close" type="button" aria-label="关闭下载提示">✕</button>
    </div>
  `;
}

function renderRightStage(state: ManagerSnapshot, provider: ProviderInfo): string {
  const switchingKey = effectiveSwitchingKey(state);
  const switchingAcc = switchingKey
    ? state.accounts.find(
        (a) => a.providerId === switchingKey.providerId && a.uuid === switchingKey.uuid
      )
    : undefined;

  if (switchingKey) {
    const targetName = switchingAcc?.alias ?? provider.shortName;
    return `
      <main class="right-placeholder">
        <div class="stage-card">
          <div class="stage-logo-orbit">
            <span class="stage-orbit-ring"></span>
            <div class="stage-logo-tile">${renderProviderLogo(provider)}</div>
          </div>
          <div class="placeholder-title">正在加载「${escapeHtml(targetName)}」</div>
          <div class="placeholder-desc">首次打开正在渲染 ${escapeHtml(provider.shortName)} 页面，加载完成后再次切换将瞬间直达…</div>
          <div class="progress-track"><div class="progress-bar"></div></div>
        </div>
      </main>
    `;
  }

  if (!provider.enabled) {
    return `
      <main class="right-placeholder">
        <div class="stage-card">
          <div class="stage-logo-tile">${renderProviderLogo(provider)}</div>
          <div class="placeholder-title">${escapeHtml(provider.name)} · 待接入</div>
          <div class="placeholder-desc">首版暂未启用应用内嵌会话。访问官网不会覆盖上次已打开的账号记录。</div>
          <button id="stage-open-site-btn" class="btn primary" type="button">打开 ${escapeHtml(provider.shortName)} 官网</button>
        </div>
      </main>
    `;
  }

  return `
    <main class="right-placeholder">
      <div class="stage-card">
        <div class="stage-logo-tile">${renderProviderLogo(provider)}</div>
        <div class="placeholder-title">${escapeHtml(provider.name)}</div>
        <div class="placeholder-desc">从左侧选择一个账号进入对话，或新建账号开启独立隔离登录。</div>
        <button id="stage-add-btn" class="btn primary" type="button">+ 新增 ${escapeHtml(provider.shortName)} 账号</button>
      </div>
    </main>
  `;
}

async function openCreateGroupModal(state: ManagerSnapshot): Promise<void> {
  await setModal({
    kind: "group",
    nameDraft: `群聊 ${state.groupChats.length + 1}`,
    selectedMembers: [],
  });
}

async function openEditGroupModal(group: GroupChatRecord): Promise<void> {
  await setModal({
    kind: "group",
    group,
    nameDraft: group.name,
    selectedMembers: group.members.map((m) => ({ providerId: m.providerId, uuid: m.uuid })),
  });
}

async function openGroupKnowledgeModal(
  group: GroupChatRecord,
  tab: "context" | "skills" | "roles" | "adapters" = "context"
): Promise<void> {
  await setModal({
    kind: "group-knowledge",
    group,
    tab,
    contextDraft: group.sharedContext ?? "",
    skillsDraft: (group.sharedSkills ?? []).map((s) => ({ ...s })),
    rolesDraft: (group.memberRoles ?? []).map((r) => ({
      member: { ...r.member },
      role: r.role,
    })),
    skillNameDraft: "",
    skillDescDraft: "",
    skillContentDraft: "",
    editingSkillId: null,
    adaptersSnap: null,
    adaptersJsonDraft: "",
    adaptersLoaded: false,
  });
}

async function openExternalAgentsModal(editAgent?: ExternalAgentRecord): Promise<void> {
  const isMobile = isMobilePlatform(snapshot?.platform);
  // 移动端不编辑本地命令成员，避免把 本地命令成员误改写成 接口成员
  if (isMobile && editAgent?.kind === "local_cli") return;
  await setModal({
    kind: "external-agents",
    editingId: editAgent?.id ?? null,
    formKind: isMobile ? "openai_api" : (editAgent?.kind ?? "openai_api"),
    nameDraft: editAgent?.name ?? "",
    baseUrlDraft: editAgent?.baseUrl ?? "",
    apiKeyDraft: editAgent?.apiKey ?? "",
    modelDraft: editAgent?.model ?? "",
    commandDraft: editAgent?.command ?? "",
    argsDraft: editAgent ? editAgent.args.join(" ") : "",
    workdirDraft: editAgent?.workdir ?? "",
  });
}

function isAsciiWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /^[A-Za-z0-9_]$/.test(ch));
}

const ALL_MENTION_KEYWORDS = ["全体成员", "所有人", "全体", "all"];

function scanTextMentions<T extends { alias: string }>(
  text: string,
  members: T[]
): Array<{ start: number; end: number; isAll: boolean; member?: T }> {
  const sorted = [...members]
    .filter((m) => m.alias.trim().length > 0)
    .sort((a, b) => b.alias.length - a.alias.length);
  const hits: Array<{ start: number; end: number; isAll: boolean; member?: T }> = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "@" || (i > 0 && isAsciiWordChar(text[i - 1]))) {
      i += 1;
      continue;
    }
    const rest = text.slice(i + 1);
    const restLower = rest.toLowerCase();
    let matched = false;
    for (const kw of ALL_MENTION_KEYWORDS) {
      if (restLower.startsWith(kw)) {
        const after = rest[kw.length];
        if (!isAsciiWordChar(after)) {
          hits.push({ start: i, end: i + 1 + kw.length, isAll: true });
          i += 1 + kw.length;
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;
    for (const m of sorted) {
      const alias = m.alias;
      if (restLower.startsWith(alias.toLowerCase())) {
        const after = rest[alias.length];
        const lastAliasChar = alias[alias.length - 1];
        if (!(isAsciiWordChar(lastAliasChar) && isAsciiWordChar(after))) {
          hits.push({ start: i, end: i + 1 + alias.length, isAll: false, member: m });
          i += 1 + alias.length;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      i += 1;
    }
  }
  return hits;
}

function extractComposerAtMentions(
  text: string,
  members: Array<{ key: AccountKey; alias: string }>
): { hasMention: boolean; isAll: boolean; targets: AccountKey[]; labels: string[] } {
  const hits = scanTextMentions(text, members);
  if (hits.length === 0) {
    return { hasMention: false, isAll: false, targets: [], labels: [] };
  }
  if (hits.some((h) => h.isAll)) {
    return { hasMention: true, isAll: true, targets: [], labels: ["全体成员"] };
  }
  const targets: AccountKey[] = [];
  const labels: string[] = [];
  for (const h of hits) {
    if (h.member && !targets.some((t) => sameAccountKey(t, h.member!.key))) {
      targets.push(h.member.key);
      labels.push(h.member.alias);
    }
  }
  return { hasMention: targets.length > 0, isAll: false, targets, labels };
}

function renderMessageTextWithMentions(content: string, memberAliases: string[]): string {
  const hits = scanTextMentions(
    content,
    memberAliases.map((alias) => ({ alias }))
  );
  if (hits.length === 0) {
    return escapeHtml(content);
  }
  let out = "";
  let cursor = 0;
  for (const hit of hits) {
    if (hit.start > cursor) {
      out += escapeHtml(content.slice(cursor, hit.start));
    }
    out += `<span class="group-mention-tag">${escapeHtml(content.slice(hit.start, hit.end))}</span>`;
    cursor = hit.end;
  }
  if (cursor < content.length) {
    out += escapeHtml(content.slice(cursor));
  }
  return out;
}

function formatReviewStageChain(labels: string[]): string {
  if (labels.length < 2) return "";
  return labels
    .map((label, idx) => {
      const stage =
        idx === 0
          ? "初稿"
          : idx === labels.length - 1 && labels.length >= 3
            ? "综合定稿"
            : "交叉评审";
      return `${label}（${stage}）`;
    })
    .join(" → ");
}

function formatComposerHintText(
  draft: string,
  selectedTargets: AccountKey[],
  members: Array<{ key: AccountKey; alias: string; categoryId: string }>,
  workflowMode: GroupWorkflowMode = "parallel",
  maxRelayHops = 2,
  selectedAutoChannels: Array<{ id: string; label: string }> = [],
  allSelected = false
): string {
  const inline = extractComposerAtMentions(draft, members);
  const modeSuffix =
    workflowMode === "review"
      ? " · 评审流（初稿 → 评审 → 定稿）"
      : workflowMode === "a2a_relay"
        ? ` · 智能体接力（最多 ${maxRelayHops} 跳）`
        : "";
  if (inline.hasMention) {
    if (inline.isAll) {
      return `喊所有人：全体按顺序逐个回复，前一位回复后下一位才收到他的内容继续${modeSuffix}`;
    }
    if (workflowMode === "review" && inline.labels.length >= 2) {
      const reviewLabels = inline.labels.map((l) => `@${l}`);
      return `检测到正文 @，评审流顺序：${formatReviewStageChain(reviewLabels)}`;
    }
    return `只喊 @${inline.labels.join("、@")}：按 @ 顺序逐个回复，前一位回复后下一位才基于他的内容继续，其他人不回${modeSuffix}`;
  }
  const hasExplicit = selectedTargets.length > 0;
  const hasAuto = selectedAutoChannels.length > 0;
  if (hasExplicit || hasAuto) {
    const parts: string[] = [];
    for (const t of selectedTargets) {
      parts.push(
        `@${members.find((m) => sameAccountKey(m.key, t))?.alias ?? t.uuid.slice(0, 6)}`
      );
    }
    for (const ac of selectedAutoChannels) {
      parts.push(`${ac.label}(自动按额度选号)`);
    }
    if (workflowMode === "review" && parts.length >= 2) {
      return `评审流顺序：${formatReviewStageChain(parts)}`;
    }
    return `仅向 ${parts.join("、")} 发送${modeSuffix}`;
  }
  if (allSelected) {
    return `已明确选择全体成员：全体按顺序逐个回复，不抢答${modeSuffix}（再点一次「全体成员」取消）`;
  }
  if (workflowMode === "review") {
    return "喊谁谁回：评审流请按顺序 @点名，或明确点选成员/全体成员；没喊的不回";
  }
  if (workflowMode === "a2a_relay") {
    return "喊谁谁回：先 @点名，成员回答后 @对应成员、对方再 @回去循环（上限6跳）；没喊的不回";
  }
  if (workflowMode === "captain") {
    return "喊谁谁回：队长分发请 @全体成员，或 @队长及参与成员；没喊的不回";
  }
  return "喊谁谁回：@谁谁回答，回答后 @对应成员会继续循环讨论（上限6跳）；@所有人全体响应，没喊的不回";
}

function renderGroupMiddleContent(state: ManagerSnapshot, provider: ProviderInfo): string {
  const isMobile = isMobilePlatform(state.platform);
  const noticeHtml = state.notice
    ? `
      <div class="notice-bar">
        <span>${escapeHtml(state.notice)}</span>
        <button id="dismiss-notice-btn" class="notice-close" type="button" title="关闭提示">✕</button>
      </div>
    `
    : "";

  const extCount = (state.externalAgents ?? []).filter(
    (e) => !isMobile || e.kind !== "local_cli"
  ).length;

  const listBody =
    state.groupChats.length === 0
      ? `
        <div class="empty-list">
          <div class="empty-icon-circle">${ICON_GROUP}</div>
          <div>暂无群聊</div>
          <div>${isMobile ? "点击右上角「+ 创建群聊」，添加 接口成员即可在移动端群聊（网页账号 / 本地命令成员暂不可自动回复）" : "点击右上角「+ 创建群聊」，可混编网页账号与 接口 / 本地命令成员协同对话"}</div>
        </div>
      `
      : state.groupChats
          .map((g) => {
            const active = state.activeGroupId === g.id;
            const hasNeedsAuth = groupHasNeedsAuth(g);
            const isStreaming = g.messages.some(
              (m) => m.status === "queued" || m.status === "sending" || m.status === "streaming"
            );
            const lastMsg = g.messages[g.messages.length - 1];
            const lastSenderName = lastMsg
              ? resolveGroupMessageSenderName(state, lastMsg)
              : "";
            const preview = lastMsg
              ? lastMsg.status === "needs_auth"
                ? `[待授权] ${lastSenderName}`
                : lastMsg.role === "user"
                  ? `我: ${lastMsg.content}`
                  : lastMsg.status === "queued"
                    ? `${lastSenderName}: 排队等待回复…`
                    : lastMsg.content
                      ? `${lastSenderName}: ${lastMsg.content}`
                      : `${lastSenderName} 正在回复…`
              : `${g.members.length} 位成员 · 点击开始群聊`;

            const avatarStack = g.members
              .slice(0, 3)
              .map((m) => {
                const meta = resolveMemberMeta(state, m);
                return renderMemberAvatarNode(
                  state,
                  meta.acc,
                  meta.alias || "成员",
                  "group-mini-avatar",
                  meta.ext?.kind
                );
              })
              .join("");

            return `
              <div class="group-row ${active ? "active" : ""}" data-select-group-id="${escapeHtml(g.id)}">
                <div class="group-avatar-stack">
                  ${avatarStack || `<div class="avatar custom group-mini-avatar">群</div>`}
                </div>
                <div class="group-row-meta">
                  <div class="group-row-top">
                    <span class="account-alias">${escapeHtml(g.name)}</span>
                    <span class="group-count-pill">${g.members.length}人</span>
                    ${hasNeedsAuth ? `<span class="quota-warning-badge low">待授权</span>` : isStreaming ? `<span class="loading-status-badge">回复中</span>` : ""}
                  </div>
                  <div class="group-row-preview">${escapeHtml(preview)}</div>
                </div>
                <div class="row-ops">
                  <button class="action-icon-btn" data-edit-group-id="${escapeHtml(g.id)}" title="编辑群成员与名称" type="button">${ICON_EDIT}</button>
                  <button class="action-icon-btn danger" data-delete-group-id="${escapeHtml(g.id)}" title="删除群聊" type="button">${ICON_TRASH}</button>
                </div>
              </div>
            `;
          })
          .join("");

  return `
    <div class="column-header">
      <div class="provider-title-wrap">
        <span class="provider-title">多账号群聊</span>
        ${state.groupChats.length > 0 ? `<span class="count-badge">${state.groupChats.length}</span>` : ""}
      </div>
      <div class="header-actions">
        <button id="manage-external-agents-btn" class="icon-btn ext-header-btn" type="button" title="${isMobile ? "管理直连接口成员" : "管理直连接口与本地命令成员"}">${isMobile ? "接口" : "接口/本地"}${extCount > 0 ? ` (${extCount})` : ""}</button>
        <button id="create-group-btn" class="icon-btn primary" type="button">+ 创建群聊</button>
      </div>
    </div>
    ${noticeHtml}
    <div class="account-list">${listBody}</div>
    ${renderDownloadToast()}
    ${renderModal(state, provider)}
  `;
}

// 顺序锁拆单后一轮有多个 user 消息（首派+接力），整链回复要一起收集：
// 从后往前按成员去重收集 done 回复，遇到自动推进/整合汇报/质检的起始
// 消息停下，避免把上一阶段的回复混进来。
function collectSequentialRoundReplies(group: GroupChatRecord): GroupChatMessage[] {
  const out: GroupChatMessage[] = [];
  const seenSenders = new Set<string>();
  for (let i = group.messages.length - 1; i >= 0 && out.length < Math.max(1, group.members.length); i -= 1) {
    const m = group.messages[i];
    if (m.role === "user" && /【自动推进】|【整合汇报】|【提交质检】|【复检】|【整改】/.test(m.content) && out.length) break;
    if (m.role !== "assistant" || m.status !== "done" || !m.content.trim() || !m.sender) continue;
    const k = `${m.sender.providerId}:${m.sender.uuid}`;
    if (seenSenders.has(k)) continue;
    seenSenders.add(k);
    out.unshift(m);
  }
  return out;
}

function getLatestRoundCompletedReplies(
  state: ManagerSnapshot,
  group: GroupChatRecord
): { userText: string; replies: Array<{ speaker: string; text: string }> } | null {
  let lastUserIdx = -1;
  for (let i = group.messages.length - 1; i >= 0; i -= 1) {
    if (group.messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return null;
  const replies = collectSequentialRoundReplies(group)
    .map((m) => ({
      speaker: resolveGroupMessageSenderName(state, m),
      text: m.content.trim(),
    }));
  if (replies.length === 0) return null;
  return { userText: group.messages[lastUserIdx].content.trim(), replies };
}

// 项目自动推进：成员做完当前阶段（本轮回复全部落定）后，不等手动验收，
// 自动进入下一阶段并派发给本轮成员执行；最后一阶段做完自动结项。
// 用「群+用户消息+阶段」做一次性 claim，防重复渲染重复派发/死循环。
const goalAutoTimers = new Set<string>();
function scheduleGoalAutoAdvance(state: ManagerSnapshot, group: GroupChatRecord) {
  if (sequentialDispatchActive) return; // 顺序链没派完不提前推进阶段
  if ((group.workflowMode ?? "parallel") !== "parallel") return;
  const goal = coord.getGoal(group.id);
  if (!goal || goal.done) return;
  const msgs = group.messages;
  let lastUserIdx = -1;
  for (let i = msgs.length - 1; i >= 0; i -= 1) if (msgs[i].role === "user") { lastUserIdx = i; break; }
  if (lastUserIdx < 0) return;
  const round = msgs.slice(lastUserIdx + 1).filter((m) => m.role === "assistant");
  if (round.length === 0) return;
  if (round.some((m) => m.status === "queued" || m.status === "sending" || m.status === "streaming")) return;
  if (!round.some((m) => m.status === "done" && m.content.trim())) return;
  // 质检门：本轮质检不通过不自动推进，先打回补做，避免带着坏结果进下一步。
  const qf=coord.getQcFlow(group.id); if(qf&&qf.stage!=="passed") return; const chainReplies=collectSequentialRoundReplies(group); const qc = coord.qcRound((chainReplies.length?chainReplies:round).map((m)=>({sender:resolveGroupMessageSenderName(state,m),content:m.content,status:m.status})));
  qcReportByGroup[group.id]=qc;
  if (qc.verdict==="不通过") { groupComposerAlert=`质检不通过（${qc.score}分）：${qc.issues[0]?.sender??""} ${qc.issues[0]?.text??""}，已暂停自动推进，点协调→质检打回`; return; }
  const userMsg = msgs[lastUserIdx];
  const claimKey = `${group.id}:${userMsg.id}:${goal.current}`;
  if (goalAutoTimers.has(claimKey) || coord.hasAutoClaim(claimKey)) return;
  goalAutoTimers.add(claimKey);
  window.setTimeout(async () => {
    goalAutoTimers.delete(claimKey);
    if (!coord.claimAutoAdvance(claimKey)) return;
    const cur = coord.getGoal(group.id);
    if (!cur || cur.done) return;
    // 对应对象接收整合再汇报：先整合本轮各成员结果，再@对应对象带整合内容推进/汇报
    const integrated = collectSequentialRoundReplies(group)
      .map((m) => `【${resolveGroupMessageSenderName(state, m)}】${m.content.trim().slice(0, 400)}`).join("\n");
    const targets = userMsg.targets.length > 0 ? userMsg.targets : group.members;
    coord.advanceGoal(group.id, "accept");
    const next = coord.getGoal(group.id);
    if (!next || next.done) {
      groupComposerAlert = "全部完成，整合汇报中";
      render();
      const reporter = targets[0];
      if (reporter) await dispatchGroupSequential({
        groupId: group.id,
        content: `@${resolveMemberMeta(state, reporter).alias} 【整合汇报】项目「${cur.title}」全部阶段已完成。以下是各成员结果整合，请你接收整合后向我汇报最终结论、关键证据、风险与未完成项，不要只转发原文；汇报末尾单独一行 @回派发任务的人，把最终结果交回给他：\n${integrated}`,
        targets: [reporter],
        autoChannels: null,
        fromName: "我",
      });
      render(); restoreScrollPosition(); return;
    }
    const stage = next.stages[next.current];
    groupComposerAlert = `第${next.current + 1}阶段「${stage.title}」执行中`;
    render();
    const dispatched = await dispatchGroupSequential({
      groupId: group.id,
      content: `${targets.map((t) => `@${resolveMemberMeta(state, t).alias}`).join(" ")} 【自动推进】项目「${next.title}」第${next.current + 1}阶段「${stage.title}」：${stage.criteria}。上一步整合如下，请接收整合后直接执行这一步，完成后整合汇报结果并在末尾 @回派发任务的人，不要等确认、不要只说计划：\n${integrated}`,
      targets,
      autoChannels: null,
      fromName: "我",
    });
    if (!dispatched.ok && !groupComposerAlert) groupComposerAlert = "推进失败，去协调里手动处理";
    render(); restoreScrollPosition();
  }, 900);
}

// 质检流程：完成先提交质检，有问题@完成人整改再@质检复检，没问题@队长。
const qcTimers = new Set<string>();
function scheduleQcFlow(state: ManagerSnapshot, group: GroupChatRecord) {
  if (sequentialDispatchActive) return; // 等整条顺序链落定再走质检闭环
  if ((group.workflowMode ?? "parallel") !== "captain" && !coord.getGoal(group.id)) return;
  const msgs = group.messages; let li=-1;
  for (let i=msgs.length-1;i>=0;i--) if (msgs[i].role==="user"){li=i;break;}
  if (li<0) return;
  const userMsg=msgs[li]; const round=msgs.slice(li+1).filter(m=>m.role==="assistant");
  if (!round.length || round.some(m=>["queued","sending","streaming"].includes(m.status))) return;
  const done=round.filter(m=>m.status==="done"&&m.content.trim()&&!coord.isPass(m.content)&&!coord.isFailureReply(m.content));
  // 上游失败绝不质检通过/整合：停下报错，保留气泡上的重试/同步/前往查看。
  const failed=round.filter(m=>m.status==="error"||m.status==="needs_auth"||coord.isFailureReply(m.content));
  if (failed.length) {
    const claim0=`qc:${group.id}:${userMsg.id}:failed-stop`;
    if (!coord.hasAutoClaim(claim0) && coord.claimAutoAdvance(claim0)) {
      coord.setQcFlow(group.id,{stage:"failed",completer:resolveGroupMessageSenderName(state,failed[0]),qc:"",captain:"",round:0});
      groupComposerAlert=`@${resolveGroupMessageSenderName(state,failed[0])} ${shortFailureText(failed[0])}，已停下，不走质检整合`;
      render(); restoreScrollPosition();
    }
    return;
  }
  if (!done.length) return;
  const captainKey=group.captain??group.members[0]; if(!captainKey) return;
  const captainName=resolveMemberMeta(state,captainKey).alias;
  const completerKey=done[0].sender??userMsg.targets[0]??captainKey;
  const marker0=userMsg.content.includes("【提交质检】")||userMsg.content.includes("【复检】")?"qc":userMsg.content.includes("【整改】")?"rework":"submit"; const prevFlow=coord.getQcFlow(group.id); const completerName=(marker0==="qc"&&prevFlow?.completer)?prevFlow.completer:resolveGroupMessageSenderName(state,done[0]);
  const qcKey=group.members.find(m=>!sameAccountKey(m,completerKey)&&!sameAccountKey(m,captainKey))??group.members.find(m=>!sameAccountKey(m,completerKey))??captainKey;
  const qcName=resolveMemberMeta(state,qcKey).alias;
  const marker=userMsg.content.includes("【提交质检】")||userMsg.content.includes("【复检】")?"qc":userMsg.content.includes("【整改】")?"rework":userMsg.content.includes("【质检通过】")||userMsg.content.includes("【整合汇报】")?"done":"submit";
  if (marker==="done") return;
  const claim=`qc:${group.id}:${userMsg.id}:${marker}`;
  if (qcTimers.has(claim)||coord.hasAutoClaim(claim)) return;
  const reworkCount=msgs.filter(m=>m.role==="user"&&m.content.includes("【整改】")).length;
  if(marker==="submit") coord.setQcFlow(group.id,{stage:"qc",completer:completerName,qc:qcName,captain:captainName,round:reworkCount+1}); qcTimers.add(claim);
  window.setTimeout(async()=>{
    qcTimers.delete(claim); if(!coord.claimAutoAdvance(claim)) return;
    const integrated=done.map(m=>`【${resolveGroupMessageSenderName(state,m)}】${m.content.trim().slice(0,500)}`).join("\n");
    const send=async(key:AccountKey,content:string)=>{ await dispatchGroupSequential({groupId:group.id,content,targets:[key],autoChannels:null,fromName:captainName}); };
    if (marker==="submit") {
      const local=coord.qcRound(round.map(m=>({sender:resolveGroupMessageSenderName(state,m),content:m.content,status:m.status})));
      coord.setQcFlow(group.id,{stage:"qc",completer:completerName,qc:qcName,captain:captainName,round:reworkCount+1});
      groupComposerAlert=`已提交质检：@${qcName} 检查 ${completerName} 的完成结果`;
      await send(qcKey,`@${qcName} 【提交质检】${completerName} 已完成，请你质检下面结果：查完整性、证据、结论、与任务是否对齐。没问题回复开头写【质检通过】并 @${captainName}；有问题回复开头写【质检不通过】列明问题并 @${completerName} 整改。本地预检：${local.verdict} ${local.score}分${local.issues.length?"，"+local.issues.map(i=>i.text).join("；"):""}。\n${integrated}`);
    } else if (marker==="qc") {
      const verdict=coord.parseQcVerdict(done.map(m=>m.content).join("\n"));
      if (!verdict) {
        coord.setQcFlow(group.id,{stage:"failed",completer:completerName,qc:qcName,captain:captainName,round:reworkCount+1});
        groupComposerAlert="质检没给明确结论，已停下，点重试或换人质检";
        render(); restoreScrollPosition();
        return;
      }
      if (verdict==="fail") {
        if (reworkCount>=10){ coord.setQcFlow(group.id,{stage:"failed",completer:completerName,qc:qcName,captain:captainName,round:reworkCount}); groupComposerAlert="质检整改已达10轮仍不通过，已停下等你处理，避免无限烧额度"; render(); return; }
        coord.setQcFlow(group.id,{stage:"rework",completer:completerName,qc:qcName,captain:captainName,round:reworkCount+1});
        groupComposerAlert=`质检不通过，已@${completerName} 整改（第${reworkCount+1}轮，整改完再@质检复检，循环到通过）`;
        const target=group.members.find(m=>resolveMemberMeta(state,m).alias===coord.getQcFlow(group.id)?.completer)??completerKey;
        await send(target,`@${resolveMemberMeta(state,target).alias} 【整改】质检发现问题，请按下面质检意见整改补做，不要只解释；整改完成后末尾 @${qcName} 提交复检：\n${integrated}`);
      } else {
        coord.setQcFlow(group.id,{stage:"passed",completer:completerName,qc:qcName,captain:captainName,round:reworkCount+1});
        groupComposerAlert=`质检通过，已@${captainName} 队长整合汇报`;
        await send(captainKey,`@${captainName} 【质检通过】质检没问题，请你接收整合后向我汇报最终结论、关键证据、风险与未完成项，末尾 @回派发任务的人：\n${integrated}`);
      }
    } else if (marker==="rework") {
      coord.setQcFlow(group.id,{stage:"qc",completer:completerName,qc:qcName,captain:captainName,round:reworkCount+1});
      groupComposerAlert=`整改完成，已@${qcName} 复检`;
      await send(qcKey,`@${qcName} 【复检】${completerName} 已整改，请复检下面结果：没问题回复开头写【质检通过】并 @${captainName}；仍有问题回复开头写【质检不通过】列明问题并 @${completerName} 继续整改。\n${integrated}`);
    }
    render(); restoreScrollPosition();
  },900);
}

function renderGroupRightStage(state: ManagerSnapshot): string {
  const isMobile = isMobilePlatform(state.platform);
  const activeGroup = state.activeGroupId
    ? state.groupChats.find((g) => g.id === state.activeGroupId)
    : undefined;

  if (!activeGroup) {
    return `
      <main class="right-placeholder">
        <div class="stage-card">
          <div class="stage-logo-tile group-stage-icon">${ICON_GROUP}</div>
          <div class="placeholder-title">创建你的跨服务 AI 群聊</div>
          <div class="placeholder-desc">${isMobile ? "移动端群聊暂支持 OpenAI 接口成员自动回复，内置并行、评审流与 智能体接力；网页账号 / 本地命令成员将被跳过。" : "支持 Muse / Hark 网页账号与 接口 / 本地命令 混编入群，内置并行、评审流、智能体接力与独立会话绑定。"}</div>
          <div class="stage-card-actions">
            <button id="stage-create-group-btn" class="btn primary" type="button">+ 创建群聊</button>
          </div>
        </div>
      </main>
    `;
  }

  // 只处理最近80条且每条只处理一次：旧写法每次渲染对全部已完成消息逐条
  // load() 解析localStorage，长群一渲染就卡死无响应。
  for (const m of activeGroup.messages.slice(-80)) {
    if (m.role!=="assistant"||m.status!=="done") continue;
    const key=`${activeGroup.id}:${m.id}:${m.content.length}`;
    if (processedCoordMsgKeys.has(key)) continue;
    processedCoordMsgKeys.add(key);
    const senderName=resolveGroupMessageSenderName(state,m);
    coord.settleByReply(activeGroup.id, senderName, m.content);
    coord.remember(activeGroup.id,m.id,senderName,m.content);
  }
  if (markedReadCounts[activeGroup.id] !== activeGroup.messages.length) {
    markedReadCounts[activeGroup.id]=activeGroup.messages.length;
    coord.markRead(activeGroup.id, activeGroup.messages.length);
  }
  scheduleQcFlow(state, activeGroup);
  scheduleGoalAutoAdvance(state, activeGroup);
  const workflowMode: GroupWorkflowMode = activeGroup.workflowMode ?? "parallel";
  const maxRelayHops = activeGroup.maxRelayHops ?? 2;
  const draftVal = groupDrafts[activeGroup.id] ?? "";
  const selectedTargets = (groupTargets[activeGroup.id] ?? []).filter((t) =>
    activeGroup.members.some((m) => sameAccountKey(m, t))
  );
  const needsAuthKeys = new Set<string>();
  const busyKeys = new Set<string>();
  for (const msg of activeGroup.messages) {
    if (!msg.sender) continue;
    const k=`${msg.sender.providerId}:${msg.sender.uuid}`;
    if (msg.status==="needs_auth") needsAuthKeys.add(k);
    if (msg.status==="queued"||msg.status==="sending"||msg.status==="streaming") busyKeys.add(k);
  }
  const memberEntries = activeGroup.members.map((m) => {
    const meta = resolveMemberMeta(state, m);
    const memberKey=`${m.providerId}:${m.uuid}`;
    const isNeedsAuth = needsAuthKeys.has(memberKey);
    const isBusy = busyKeys.has(memberKey);
    const hasBinding = !meta.isExternal && Boolean(
      (activeGroup.threadBindings ?? []).some((tb) => sameAccountKey(tb.member, m))
    );
    return {
      key: m,
      isExternal: meta.isExternal,
      acc: meta.acc,
      ext: meta.ext,
      providerShort: meta.providerShort,
      alias: meta.alias,
      displayAlias: meta.alias,
      loggedOut: meta.loggedOut,
      warm: meta.warm,
      online: meta.online,
      connState: meta.connState,
      connLabel: meta.connLabel,
      isNeedsAuth,
      isBusy,
      hasBinding,
    };
  });

  // @渠道消同名歧义：同名成员显示 @名字（平台）
  borrow.disambiguateLabels(memberEntries.map((m) => ({ alias: m.alias, providerLabel: m.providerShort })))
    .forEach((label, i) => { memberEntries[i].displayAlias = label; });
  const targetCategories = groupByMemberCategory(
    state,
    memberEntries.filter((m) => !m.loggedOut)
  );
  const explicitTargetCats = new Set(
    selectedTargets.map((t) => resolveMemberCategory(state, t).id)
  );
  const selectedAutoIds = (groupAutoChannels[activeGroup.id] ?? []).filter(
    (catId) =>
      !explicitTargetCats.has(catId) &&
      targetCategories.some((c) => c.id === catId && c.items.length >= 2)
  );
  if ((groupAutoChannels[activeGroup.id] ?? []).length !== selectedAutoIds.length) {
    groupAutoChannels[activeGroup.id] = selectedAutoIds;
  }
  const selectedAutoChannels = selectedAutoIds
    .map((id) => {
      const cat = targetCategories.find((c) => c.id === id);
      return cat ? { id: cat.id, label: cat.label } : null;
    })
    .filter((x): x is { id: string; label: string } => Boolean(x));

  const memberAliases = memberEntries.map((m) => m.alias);
  const composerMembers = memberEntries.map((m) => ({
    key: m.key,
    alias: m.alias,
    categoryId: resolveMemberCategory(state, m.key).id,
  }));
  const allSelected =
    Boolean(groupAllSelected[activeGroup.id]) &&
    selectedTargets.length === 0 &&
    selectedAutoIds.length === 0;
  const targetHint = formatComposerHintText(
    draftVal,
    selectedTargets,
    composerMembers,
    workflowMode,
    maxRelayHops,
    selectedAutoChannels,
    allSelected
  );
  const knowledgeCount =
    (activeGroup.sharedContext?.trim() ? 1 : 0) +
    (activeGroup.sharedSkills ?? []).filter((s) => s.enabled).length;
  const canPinRound = Boolean(getLatestRoundCompletedReplies(state, activeGroup));
  const targetMenuLabel = allSelected
    ? "点名"
    : selectedTargets.length > 0 || selectedAutoChannels.length > 0
      ? [
          ...selectedAutoChannels.map((c) => `${c.label}·自动`),
          ...selectedTargets.map((t) => `@${resolveMemberMeta(state, t).alias}`),
        ].join(" ")
      : "点名";

  // 排队位置：@排队时显示第几位，用户看得见没丢、不用误以为没反应
  const queuedMsgIds = activeGroup.messages
    .filter((m) => m.status === "queued")
    .map((m) => m.id);
  const msgsHtml =
    activeGroup.messages.length === 0
      ? `
        <div class="group-empty-chat">
          <div class="group-empty-title">群聊已就绪</div>
          <div class="group-empty-desc">${isMobile ? "可在下方切换「并行」「评审流」或「智能体接力」协作模式；输入 @ 可模糊点名。移动端暂仅 接口成员可自动回复。" : "可在下方切换「并行」「评审流」或「智能体接力」协作模式；输入 @ 可模糊点名，网页成员将自动绑定独立专属会话。"}</div>
        </div>
      `
      : (()=>{ const vis=activeGroup.messages.filter((m)=>!(m.role==="assistant"&&coord.isPass(m.content))); const lim=groupVisibleCount[activeGroup.id]??GROUP_MSG_PAGE; const hidden=Math.max(0,vis.length-lim); return (hidden>0?`<button id="group-load-earlier-btn" class="btn group-load-earlier" type="button">查看更早消息（还有 ${hidden} 条）</button>`:"") + vis.slice(-lim)
          .map((msg: GroupChatMessage) => {
            if (msg.role === "user") {
              const targetSummary =
                msg.targets.length > 0 && msg.targets.length < activeGroup.members.length
                  ? `<div class="group-msg-targets">@${msg.targets
                      .map((t) => {
                        const meta = resolveMemberMeta(state, t);
                        return meta.alias;
                      })
                      .map(escapeHtml)
                      .join(" · @")}</div>`
                  : "";
              return `
                <div class="group-msg user">
                  <div class="group-bubble user">
                    ${targetSummary}
                    ${msg.imageDataUrl && /^data:image\/(jpeg|png|webp|gif);base64,/.test(msg.imageDataUrl) ? `<img class="group-msg-image" src="${msg.imageDataUrl}" alt="上传的图片" loading="lazy" />` : ""}
                    <div class="group-msg-text">${renderMessageTextWithMentions(msg.content, memberAliases)}</div>
                    <div class="group-msg-foot">${formatShortTime(msg.createdAtMs)} · 已转发</div>
                    <div class="group-save-ctx-wrap">
                      <button class="group-pin-icon-btn" data-pin-msg-id="${escapeHtml(msg.id)}" data-tooltip="沉淀到共享上下文" aria-label="沉淀到共享上下文" type="button">${ICON_PIN}</button>
                    </div>
                  </div>
                </div>
              `;
            }

            const senderKey = msg.sender;
            const meta = senderKey ? resolveMemberMeta(state, senderKey) : null;
            const senderDisplayName = resolveGroupMessageSenderName(state, msg);
            const jumpAttrs = senderKey
              ? meta?.isExternal
                ? isMobile && meta.ext?.kind === "local_cli"
                  ? ""
                  : `data-open-ext-agent-id="${escapeHtml(senderKey.uuid)}"`
                : `data-jump-provider="${escapeHtml(senderKey.providerId)}" data-jump-uuid="${escapeHtml(senderKey.uuid)}"`
              : "";
            const queuePos = queuedMsgIds.indexOf(msg.id) + 1;
            const statusPill =
              msg.status === "queued"
                ? `<span class="group-status-pill queued">排队中${queuePos > 0 ? `·第${queuePos}位` : "…"}</span>`
                : msg.status === "sending"
                  ? `<span class="group-status-pill sending">投递中…</span>`
                  : msg.status === "streaming"
                    ? `<span class="group-status-pill streaming">回复中…</span>`
                    : msg.status === "needs_auth"
                      ? `<span class="group-status-pill warn">待授权确认</span>`
                      : msg.status === "error"
                        ? `<span class="group-status-pill err">未完成</span>`
                        : "";
            const stagePill = msg.stageLabel
              ? `<span class="group-stage-pill">${escapeHtml(msg.stageLabel)}</span>`
              : "";

            const bodyContent = msg.content.trim()
              ? `<div class="group-msg-text">${renderMessageTextWithMentions(msg.content, memberAliases)}</div>`
              : msg.status === "queued"
                ? `<div class="group-msg-pending">等待前序阶段或槽位释放后唤醒…</div>`
                : msg.status === "sending" || msg.status === "streaming"
                  ? `<div class="group-msg-pending">${meta?.isExternal ? "正在直连执行并流式接收回复…" : "正在该账号原生对话中生成回复…"}</div>`
                  : "";

            const canSyncReply = Boolean(
              !isMobile &&
                senderKey &&
                !meta?.isExternal &&
                msg.status !== "queued" &&
                msg.status !== "sending" &&
                msg.status !== "streaming"
            );
            const isSyncing = syncingMsgIds.has(msg.id);
            const syncBtnHtml = canSyncReply
              ? `<button class="group-pin-icon-btn ${isSyncing ? "is-spinning" : ""}" data-sync-msg-id="${escapeHtml(msg.id)}" data-tooltip="同步最新回复（不重发）" aria-label="同步最新回复" type="button" ${isSyncing ? "disabled" : ""}>${ICON_REFRESH}</button>`
              : "";
            const pinBtnHtml = msg.content.trim()
              ? `<button class="group-pin-icon-btn" data-pin-msg-id="${escapeHtml(msg.id)}" data-tooltip="沉淀到共享上下文" aria-label="沉淀到共享上下文" type="button">${ICON_PIN}</button>`
              : "";
            const pinHoverAction =
              syncBtnHtml || pinBtnHtml
                ? `<div class="group-save-ctx-wrap ${isSyncing ? "is-active" : ""}">${syncBtnHtml}${pinBtnHtml}</div>`
                : "";

            const authCard =
              msg.status === "needs_auth"
                ? `
                  <div class="group-auth-card">
                    <span>需授权，点开确认</span>
                    <div class="group-error-ops">
                      <button class="mini-btn primary-text" data-retry-msg-id="${escapeHtml(msg.id)}" type="button">重试</button>
                      ${canSyncReply ? `<button class="mini-btn" data-sync-msg-id="${escapeHtml(msg.id)}" type="button" ${isSyncing ? "disabled" : ""}>${isSyncing ? "同步中…" : "同步回复"}</button>` : ""}
                      ${senderKey ? `<button class="mini-btn warn-btn" type="button" ${jumpAttrs}>前往该账号授权 →</button>` : ""}
                    </div>
                  </div>
                `
                : msg.status === "error"
                  ? `
                    <div class="group-error-box">
                      <span>${escapeHtml(shortFailureText(msg))}</span>
                      <div class="group-error-ops">
                        <button class="mini-btn primary-text" data-retry-msg-id="${escapeHtml(msg.id)}" type="button">重试</button>
                        ${canSyncReply ? `<button class="mini-btn" data-sync-msg-id="${escapeHtml(msg.id)}" type="button" ${isSyncing ? "disabled" : ""}>${isSyncing ? "同步中…" : "同步回复"}</button>` : ""}
                        ${senderKey ? `<button class="mini-btn" type="button" ${jumpAttrs}>${meta?.isExternal ? "检查配置" : "前往查看"}</button>` : ""}
                      </div>
                    </div>
                  `
                : msg.status === "done" && !msg.content.trim()
                  ? `
                    <div class="group-error-box">
                      <span>回复为空，重新 @ 他</span>
                      <div class="group-error-ops">
                        ${canSyncReply ? `<button class="mini-btn" data-sync-msg-id="${escapeHtml(msg.id)}" type="button" ${isSyncing ? "disabled" : ""}>${isSyncing ? "同步中…" : "同步回复"}</button>` : ""}
                        ${senderKey ? `<button class="mini-btn" type="button" ${jumpAttrs}>${meta?.isExternal ? "检查配置" : "前往查看"}</button>` : ""}
                      </div>
                    </div>
                  `
                  : "";

            return `
              <div class="group-msg assistant">
                <button class="group-msg-avatar-btn" type="button" title="长按 @ 他 · ${meta?.isExternal ? `点击编辑「${escapeHtml(senderDisplayName)}」配置` : `点击切换到「${escapeHtml(senderDisplayName)}」原生会话页`}" ${senderKey ? `data-longpress-mention-provider="${escapeHtml(senderKey.providerId)}" data-longpress-mention-uuid="${escapeHtml(senderKey.uuid)}" data-longpress-mention-name="${escapeHtml(meta?.alias || senderDisplayName)}"` : ""} ${jumpAttrs}>
                  ${renderMemberAvatarNode(state, meta?.acc, senderDisplayName, "group-msg-avatar", meta?.ext?.kind, senderKey?.providerId)}
                </button>
                <div class="group-msg-col">
                  <div class="group-msg-head">
                    <span class="group-msg-name" title="长按 @ 他" ${senderKey ? `data-longpress-mention-provider="${escapeHtml(senderKey.providerId)}" data-longpress-mention-uuid="${escapeHtml(senderKey.uuid)}" data-longpress-mention-name="${escapeHtml(meta?.alias || senderDisplayName)}"` : ""}>${escapeHtml(senderDisplayName)}</span>
                    ${meta ? `<span class="group-provider-tag">${escapeHtml(meta.providerShort)}</span>` : ""}
                    ${msg.autoRoutedChannel ? `<span class="group-auto-pill" title="由渠道按剩余额度自动选号">自动选号</span>` : ""}
                    ${stagePill}
                    <span class="group-msg-time">${formatShortTime(msg.createdAtMs)}</span>
                    ${statusPill}
                  </div>
                  <div class="group-bubble assistant bubble-${bubbleColorIndex(senderKey ? `${senderKey.providerId}:${senderKey.uuid}` : senderDisplayName)} ${msg.status === "needs_auth" ? "needs-auth" : msg.status === "error" ? "has-error" : ""}">
                    ${bodyContent}
                    ${authCard}
                    ${pinHoverAction}
                  </div>
                </div>
              </div>
            `;
          })
          .join(""); })();

  return `
    <main class="group-chat-stage">
      <div class="group-chat-header">
          <div class="group-header-title-row">
            ${isMobile ? `<button id="mobile-group-back-btn" class="btn mobile-group-back-btn" type="button">‹ 群聊列表</button>` : ""}
            <h2 class="group-chat-title">${escapeHtml(activeGroup.name)}</h2>
            <div class="group-dropdown-wrap group-members-wrap">
            <button id="group-members-toggle-btn" class="count-badge group-members-badge ${groupMembersOpen ? "active" : ""}" type="button" aria-expanded="${groupMembersOpen}" aria-haspopup="true" title="点击展开本群成员">${activeGroup.members.length} 位成员 ${groupMembersOpen ? "▴" : "▾"}</button>
          ${groupMembersOpen ? `<div class="group-dropdown-panel group-members-panel" role="menu"><div class="group-member-bar">
            ${(["domestic", "foreign", null] as Array<ProviderRegion | null>).map((region) => {
              const regionEntries = memberEntries.filter((m) => providerRegion(m.key.providerId) === region);
              if (!regionEntries.length) return "";
              return `<div class="member-region-group"><div class="member-region-label ${region ?? "custom"}">${region ? `${regionLabel(region)}成员` : "其他成员"}</div>` +
                groupByMemberCategory(state, regionEntries)
              .map(
                (cat) => `
                  <div class="member-category-group">
                    <span class="member-category-badge" title="${escapeHtml(cat.label)}" aria-label="${escapeHtml(cat.label)}">${renderCategoryIcon(state, cat)}</span>
                    ${cat.items
                      .map((m) => {
                        const chipAttrs = m.isExternal
                          ? isMobile && m.ext?.kind === "local_cli"
                            ? ""
                            : `data-open-ext-agent-id="${escapeHtml(m.key.uuid)}"`
                          : `data-jump-provider="${escapeHtml(m.key.providerId)}" data-jump-uuid="${escapeHtml(m.key.uuid)}"`;
                        const chipTitle = m.isExternal
                          ? isMobile && m.ext?.kind === "local_cli"
                            ? `「${escapeHtml(m.alias)}」是本地命令成员，移动端暂不可用`
                            : `点击编辑「${escapeHtml(m.alias)}」直连配置`
                          : m.hasBinding
                            ? `已绑定群专属会话 · 点击进入「${escapeHtml(m.alias)}」(${escapeHtml(cat.label)}) 页面`
                            : `点击进入「${escapeHtml(m.alias)}」(${escapeHtml(cat.label)}) 原生会话页`;
                        return `
                          <button
                            class="group-member-chip ${m.isNeedsAuth ? "warn" : m.isBusy ? "busy" : m.connState === "unreachable" ? "offline" : m.connState === "checking" ? "warn" : "warm"}"
                            ${chipAttrs}
                            title="${escapeHtml(m.connLabel)} · ${chipTitle}"
                            type="button"
                          >
                            <span class="group-chip-dot"></span>
                            <span>${escapeHtml(m.alias)}</span>
                            ${m.hasBinding ? `<span class="group-chip-provider">会话</span>` : ""}
                          </button>
                        `;
                      })
                      .join("")}
                  </div>
                `
              )
              .join("") + `</div>`;
            }).join("")}
          </div></div>` : ""}
            </div>
            <div class="group-dropdown-wrap group-edit-wrap">
        <button id="group-edit-toggle-btn" class="btn group-header-toggle ${groupEditOpen || newTopicConfirmGroupId === activeGroup.id ? "active" : ""}" type="button" aria-expanded="${groupEditOpen}" aria-haspopup="true">编辑群聊 ${groupEditOpen ? "▴" : "▾"}</button>
        ${groupEditOpen || newTopicConfirmGroupId === activeGroup.id ? `<div class="group-dropdown-panel group-edit-panel" role="menu"><div class="group-header-actions">
          ${newTopicConfirmGroupId === activeGroup.id
            ? `
              <div class="new-topic-confirm">
                <span class="new-topic-confirm-label">开启新话题：</span>
                <button id="group-new-topic-keep-btn" class="btn primary" type="button" title="清空记录并让网页成员各自新开对话，保留共享上下文与技能">保留共享上下文</button>
                <button id="group-new-topic-clean-btn" class="btn" type="button" title="清空记录、共享上下文，网页成员各自新开对话（技能与角色保留）">全部清空</button>
                <button id="group-new-topic-cancel-btn" class="btn" type="button">取消</button>
              </div>
            `
            : `
          <button id="group-new-topic-btn" class="btn" type="button" title="清空记录并让所有网页成员新开原生对话，开始一个干净的话题">新话题</button>
          ${canPinRound ? `<button id="group-pin-round-btn" class="btn knowledge-btn" type="button" title="将最近一轮各成员完成回复浓缩追加至共享上下文">${ICON_PIN}<span>沉淀本轮结论</span></button>` : ""}
          <button id="group-knowledge-btn" class="btn knowledge-btn" type="button">共享上下文 &amp; 技能${knowledgeCount > 0 ? `<span class="count-badge">${knowledgeCount}</span>` : ""}</button>
          <button id="group-edit-members-btn" class="btn" type="button">编辑成员</button>
          <button id="group-clear-msgs-btn" class="btn" type="button" ${activeGroup.messages.length === 0 ? "disabled" : ""}>清空记录</button>
            `}
        </div></div>` : ""}
            </div>
          </div>
      </div>
      ${groupAlertVisible() || sequentialDispatchActive ? `<div class="group-top-alert-wrap">${groupAlertVisible() ? `<div class="group-composer-alert group-top-alert" role="alert"><span>${escapeHtml(groupComposerAlert)}</span>${sequentialDispatchActive ? `<button id="group-sequential-skip" type="button" title="手动跳过当前等待的成员">跳过他</button>` : ""}<button id="group-composer-alert-close" type="button" title="关闭提示" aria-label="关闭提示">✕</button></div>` : `<div class="group-skip-row"><button id="group-sequential-skip" type="button" title="手动跳过当前等待的成员">跳过他</button></div>`}</div>` : ""}
      <div class="group-messages">${msgsHtml}</div>
      <div class="group-composer">
        <div class="group-workflow-bar">
          <div class="workflow-mode-group">
            <span class="workflow-label">模式</span>
            <button class="workflow-mode-btn ${workflowMode === "parallel" ? "active" : ""}" data-workflow-mode="parallel" type="button">并行</button>
            <button class="workflow-mode-btn ${workflowMode === "review" ? "active" : ""}" data-workflow-mode="review" type="button">评审流</button>
            <button class="workflow-mode-btn ${workflowMode === "a2a_relay" ? "active" : ""}" data-workflow-mode="a2a_relay" type="button">智能体接力</button>
            <button class="workflow-mode-btn ${workflowMode === "captain" ? "active" : ""}" data-workflow-mode="captain" type="button">队长分发</button>
            <button id="coord-open" class="workflow-mode-btn coord-entry-btn" type="button" title="协调">协调</button>
          </div>
        </div>
        <div class="group-composer-meta">
          ${workflowMode === "a2a_relay" ? `
            <div class="workflow-hops-group">
              <span class="workflow-label">接力上限</span>
              <button class="workflow-hop-btn ${maxRelayHops === 1 ? "active" : ""}" data-relay-hops="1" type="button">1跳</button>
              <button class="workflow-hop-btn ${maxRelayHops === 2 ? "active" : ""}" data-relay-hops="2" type="button">2跳</button>
              <button class="workflow-hop-btn ${maxRelayHops === 3 ? "active" : ""}" data-relay-hops="3" type="button">3跳</button>
            </div>
          ` : ""}
          ${workflowMode === "captain" ? `
            <div class="workflow-hops-group captain-wrap">
              <span class="workflow-label">队长</span>
              <button id="captain-menu-btn" class="workflow-mode-btn captain-menu-btn" type="button">${escapeHtml((()=>{ const c=activeGroup.captain; if(!c) return "默认第一位成员"; const acc=state.accounts.find((a)=>a.providerId===c.providerId&&a.uuid===c.uuid); const ext=(state.externalAgents??[]).find((e)=>e.id===c.uuid); return acc?.alias??ext?.name??c.uuid.slice(0,6); })())} ▾</button>
              ${captainMenuOpen ? `<div class="captain-menu">
                <button class="captain-option ${!activeGroup.captain?"active":""}" data-captain-value="" type="button">默认第一位成员</button>
                ${activeGroup.members.map((m) => {
                  const acc = state.accounts.find((a) => a.providerId === m.providerId && a.uuid === m.uuid);
                  const ext = (state.externalAgents ?? []).find((e) => e.id === m.uuid);
                  const label = acc?.alias ?? ext?.name ?? m.uuid.slice(0, 6);
                  const selected = activeGroup.captain && sameAccountKey(activeGroup.captain, m);
                  return `<button class="captain-option ${selected?"active":""}" data-captain-value="${escapeHtml(m.providerId)}:${escapeHtml(m.uuid)}" type="button">${escapeHtml(label)}</button>`;
                }).join("")}
              </div>` : ""}
            </div>
          ` : ""}
          <div id="group-target-hint" class="group-composer-hint">${escapeHtml(targetHint)}</div>
          <button id="group-doc-btn" class="btn group-doc-btn" type="button" title="上传文档或图片，选好直接发进对话并跟随消息输出给成员">上传</button>
          <input id="group-doc-file" type="file" accept=".txt,.md,.markdown,.csv,.json,.log,.html,.htm,.xml,image/jpeg,image/png,image/webp,image/gif" hidden />
        </div>
        ${coordPopupOpen ? `<div class="coord-popup-backdrop" id="coord-popup-backdrop"><div class="coord-popup" role="dialog" aria-label="协调">
          <div class="coord-popup-head"><span class="coord-title">协调</span><button id="coord-close" type="button" title="关闭" aria-label="关闭">✕</button></div>
          ${(()=>{ const g=coord.getGoal(activeGroup.id); const led=coord.getLedger(activeGroup.id); const mc=coord.memoryCounts(activeGroup.id); const unread=coord.unreadCount(activeGroup.id, activeGroup.messages.length); coord.watchdog(activeGroup.id);
            const qcF=coord.getQcFlow(activeGroup.id); const qcR=qcReportByGroup[activeGroup.id]; const qcHtml=`<button id="coord-qc" type="button">质检本轮</button>${qcR?`<span class="coord-qc">质检 ${qcR.verdict} ${qcR.score}分（查${qcR.checked}条）${qcR.issues.length?`：${qcR.issues.map(i=>`${escapeHtml(i.sender)} ${escapeHtml(i.text)}`).join("；")}`:"，无问题"}</span>${qcR.verdict!=="通过"?`<button id="coord-qc-rework" type="button">质检打回</button>`:""}`:""}`; const goalBtns = !g ? `<button id="coord-goal-new" type="button">新建项目</button>`
              : g.done ? `<button id="coord-goal-new" type="button">新建项目</button><button id="coord-goal-restart" type="button">重新开始</button><button id="coord-goal-clear" type="button">结束清除</button>`
              : `<button id="coord-accept" type="button">验收推进</button><button id="coord-rework" type="button">打回</button><button id="coord-verify" type="button">验证沉淀</button><button id="coord-goal-restart" type="button">重新开始</button><button id="coord-goal-clear" type="button">结束项目</button>`;
            return `<div class="coord-row"><span>顺序锁：@谁谁先回，后一位等前一位回复后才派发${workflowMode==="captain"?"（队长模式）":""}</span><span>未读增量 ${unread}</span><span>记忆 成员${mc.member}/群${mc.group}/团队${mc.team}</span>
            ${qcF?`<span class="coord-qc">质检流程：${{qc:`@${escapeHtml(qcF.qc)} 质检中`,rework:`@${escapeHtml(qcF.completer)} 整改中（第${qcF.round}轮）`,passed:`已通过，@${escapeHtml(qcF.captain)} 队长汇报`,failed:"整改10轮不通过，已停下"}[qcF.stage]}</span>`:""}${qcHtml}${g?`<span class="coord-goal">项目：${escapeHtml(g.title)} · ${g.done?"已完成 ✅":`阶段${g.current+1}/${g.stages.length} ${escapeHtml(g.stages[g.current]?.title??"")}`}</span>`:""}${goalBtns}
            </div>${led.length?`<div class="coord-ledger">${led.map(e=>`<span>${escapeHtml(e.from)}→${escapeHtml(e.to)} ${{pending:"等待中",done:"已完成",pass:"已静默",failed:"已超时"}[e.status]}</span>`).join("")}</div>`:""}`; })()}
        </div></div>` : ""}
        <div class="group-input-wrap">
          <div id="group-mention-menu" class="group-mention-menu" hidden></div>
          <div class="group-input-row">
          <div class="group-target-wrap">
          <button id="group-target-menu-btn" class="group-target-menu-btn ${allSelected || selectedTargets.length > 0 || selectedAutoChannels.length > 0 ? "active" : ""}" type="button" aria-expanded="${groupTargetMenuOpen}" title="点击展开选择点名对象">${escapeHtml(targetMenuLabel)} <span class="target-arrow">${groupTargetMenuOpen ? "▴" : "▾"}</span></button>
          ${groupTargetMenuOpen ? `<div class="group-target-menu">
          <div class="group-target-chips grouped">
          <button class="group-target-chip ${allSelected ? "active" : ""}" data-group-target="all" type="button" title="明确点选后全体按顺序逐个回复；再点一次取消">全体成员</button>
          ${(["domestic", "foreign"] as ProviderRegion[]).map((r) => {
            const regionMembers = memberEntries.filter((m) => !m.loggedOut && providerRegion(m.key.providerId) === r);
            if (!regionMembers.length) return "";
            const regionAllSelected = regionMembers.every((m) => selectedTargets.some((t) => sameAccountKey(t, m.key)));
            return `<button class="group-target-chip region-chip ${r} ${regionAllSelected ? "active" : ""}" data-group-target-region="${r}" type="button" title="只喊${regionLabel(r)}成员，按顺序逐个回复，没回不许抢答；再点一次取消">@${regionLabel(r)}全体</button>`;
          }).join("")}
          ${targetCategories
            .map((cat) => {
              const allCatSelected =
                cat.items.length > 0 &&
                cat.items.every((m) => selectedTargets.some((t) => sameAccountKey(t, m.key)));
              const isAutoActive = selectedAutoIds.includes(cat.id);
              const autoBtnHtml =
                cat.items.length >= 2
                  ? `<button
                      class="group-target-chip target-auto-chip ${isAutoActive ? "active" : ""}"
                      data-group-target-auto="${escapeHtml(cat.id)}"
                      title="${escapeHtml(cat.label)} 按剩余额度自动轮换选号（与该类具体 @ 互斥）"
                      type="button"
                    >自动</button>`
                  : "";
              return `
                <div class="target-category-group">
                  <button
                    class="target-category-badge ${allCatSelected || isAutoActive ? "active" : ""}"
                    data-group-target-cat="${escapeHtml(cat.id)}"
                    title="${escapeHtml(cat.label)} · 点击全选或取消该类全部成员"
                    aria-label="${escapeHtml(cat.label)}"
                    type="button"
                  >${renderCategoryIcon(state, cat)}</button>
                  <div class="target-category-items">
                    ${autoBtnHtml}
                    ${cat.items
                      .map((m) => {
                        const selectedIdx = selectedTargets.findIndex((t) =>
                          sameAccountKey(t, m.key)
                        );
                        const activeTarget = selectedIdx >= 0;
                        const orderPrefix =
                          workflowMode === "review" && activeTarget
                            ? `${selectedIdx + 1}·`
                            : "";
                        return `
                          <button
                            class="group-target-chip ${activeTarget ? "active" : ""}"
                            data-group-target-provider="${escapeHtml(m.key.providerId)}"
                            data-group-target-uuid="${escapeHtml(m.key.uuid)}"
                            type="button"
                          >${orderPrefix}@${escapeHtml(m.displayAlias ?? m.alias)}</button>
                        `;
                      })
                      .join("")}
                  </div>
                </div>
              `;
            })
            .join("")}
          </div>
          </div>` : ""}
          </div>
            <textarea
              id="group-chat-input"
              class="group-chat-input"
              rows="1"
              maxlength="4000"
              placeholder="喊谁谁回：@所有人全体按顺序逐个响应，@名字按顺序逐个回复"
            >${escapeHtml(draftVal)}</textarea>
            <button id="group-send-btn" class="btn primary group-send-btn" type="button" ${groupSending ? "disabled" : ""}>${groupSending ? "发送中…" : "发送"}</button>
          </div>
        </div>
      </div>
    </main>
  `;
}

// 键盘只在用户自己点输入框时弹：浏览消息时全量重建不得把焦点抢回输入框，
// 否则用户收起键盘后，下一次状态刷新又会把键盘顶出来。
let lastInputTapAt = 0;
document.addEventListener("pointerdown", (ev) => {
  const t = ev.target as HTMLElement | null;
  if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT")) lastInputTapAt = Date.now();
}, true);
function softKeyboardOpen(): boolean {
  const vv = window.visualViewport;
  if (!vv) return false;
  return window.innerHeight - vv.height > 120;
}
function mayRestoreInputFocus(): boolean {
  // 桌面端没有软键盘，照常恢复焦点；手机端只有键盘正开着、
  // 或用户刚点过输入框（键盘还在弹起途中）才恢复，其余一律不抢焦点。
  if (!window.matchMedia("(pointer: coarse)").matches) return true;
  return softKeyboardOpen() || Date.now() - lastInputTapAt < 1500;
}

function render(): void {
  const root = document.querySelector<HTMLElement>("#app");
  if (!root || !snapshot) return;
  // 全量重建前先记下群聊滚动位置，重建后统一恢复到底部/原位，
  // 免得每个调用点各自记得 restore、漏一个就跳顶部。
  saveGroupScrollPosition();

  const focusedInput = document.activeElement;
  const preservedInputIds = new Set([
    "modal-alias-input",
    "modal-custom-name-input",
    "modal-custom-url-input",
    "modal-proxy-input",
    "modal-timezone-input",
    "modal-shortcut-input",
    "modal-group-name-input",
    "modal-group-context-input",
    "modal-skill-name-input",
    "modal-skill-desc-input",
    "modal-skill-content-input",
    "modal-adapters-json-input",
    "ext-agent-name-input",
    "ext-agent-url-input",
    "ext-agent-key-input",
    "ext-agent-model-input",
    "ext-agent-cmd-input",
    "ext-agent-args-input",
    "ext-agent-workdir-input",
    "group-chat-input",
  ]);
  const accountInputSelection =
    (focusedInput instanceof HTMLInputElement || focusedInput instanceof HTMLTextAreaElement) &&
    preservedInputIds.has(focusedInput.id)
      ? {
          id: focusedInput.id,
          start: focusedInput.selectionStart,
          end: focusedInput.selectionEnd,
          direction: focusedInput.selectionDirection,
        }
      : null;

  const provider = currentProvider(snapshot);
  const isMobile = isMobilePlatform(snapshot.platform);
  const isGroupsView = viewMode === "groups";
  const anyGroupNeedsAuth = snapshot.groupChats.some(groupHasNeedsAuth);

  if (isMobile) {
    const showMobileGroupChat =
      isGroupsView && mobileGroupPane === "chat" && Boolean(snapshot.activeGroupId);
    root.innerHTML = `
      <div class="mobile-shell">
        <div class="mobile-tabs">
          <div class="mobile-provider-picker">
            <button id="mobile-provider-btn" class="mobile-provider-select" type="button" aria-label="选择智能体平台" aria-haspopup="listbox" aria-expanded="${mobileProviderMenuOpen}">${escapeHtml(topProviderOptions(snapshot).find((o) => o.id === provider.id)?.label ?? provider.name)}<span class="mobile-provider-caret">▾</span></button>
            <select id="mobile-provider-select" hidden aria-hidden="true" tabindex="-1">
              ${topProviderOptions(snapshot)
                .map(
                  (opt) => `<option value="${escapeHtml(opt.id)}" ${!isGroupsView && opt.id === provider.id ? "selected" : ""}>${escapeHtml(opt.label)}</option>`
                )
                .join("")}
            </select>
            ${mobileProviderMenuOpen ? `<div class="mobile-provider-backdrop" data-close-provider-menu="1"></div><div class="mobile-provider-menu" role="listbox">${(["domestic", "foreign", null] as Array<ProviderRegion | null>)
              .filter((r) => regionFilter === "all" || r === regionFilter)
              .map((r) => {
                const opts = topProviderOptions(snapshot!).filter((o) => o.region === r);
                if (!opts.length) return "";
                return `<div class="mobile-provider-group-label ${r ?? "custom"}">${r ? `${regionLabel(r)}智能体` : "自定义"}</div>` +
                  opts.map((opt) => `<button class="mobile-provider-item ${opt.id === provider.id ? "active" : ""}" data-mobile-provider="${escapeHtml(opt.id)}" type="button">${escapeHtml(opt.label)}${regionTagHtml(opt.id)}</button>`).join("");
              }).join("")}</div>` : ""}
          </div>
          <button id="mobile-online-agents-btn" class="mobile-top-btn mobile-online-btn" type="button" aria-label="查看在线智能体列表"><span class="online-agent-dot" aria-hidden="true"></span>全体在线 ${onlineAgentEntries(snapshot).length}</button>
          <div class="mobile-tabs-right">
            <button id="check-update-btn" class="mobile-top-btn mobile-update-btn update-trigger-btn ${updateState.result?.hasUpdate ? "has-update" : ""}" type="button" title="${updateState.result?.hasUpdate ? `发现新版本 v${escapeHtml(updateState.result.latestVersion)}` : "检查更新"}">${updateState.result?.hasUpdate ? "新版本" : "更新"}${updateState.result?.hasUpdate ? `<span class="update-dot"></span>` : ""}</button>
            <button id="mobile-api-btn" class="mobile-top-btn" type="button">接口</button>
            <button id="mobile-group-tab-btn" class="mobile-top-btn ${isGroupsView ? "active" : ""}" type="button">群聊${anyGroupNeedsAuth ? "•" : ""}</button>
          </div>
        </div>
        ${showMobileGroupChat
          ? `<div class="mobile-group-chat-pane">${renderGroupRightStage(snapshot)}${renderModal(snapshot, provider)}</div>`
          : `<div class="middle-column" style="width:100%;min-width:0;flex:1;border-right:none;">
              ${isGroupsView ? renderGroupMiddleContent(snapshot, provider) : renderMiddleContent(snapshot, provider)}
            </div>`}
      </div>
    `;
  } else {
    root.innerHTML = `
      <div class="desktop-shell">
        <aside class="service-rail">
          <div class="rail-brand" title="智群 · 多智能体群聊协作">
            <img src="/logos/app-logo.png" alt="智群" class="rail-brand-img" draggable="false" />
          </div>
          <div class="rail-divider"></div>
          <div class="rail-providers">
            <button id="group-chat-rail-btn" class="rail-btn ${isGroupsView ? "active" : ""}" title="多账号群聊" type="button">
              <div class="rail-logo-box rail-group-icon">${ICON_GROUP}${anyGroupNeedsAuth ? `<span class="warn-dot" aria-hidden="true"></span>` : ""}</div>
              <span class="rail-label">群聊</span>
            </button>
            <div class="rail-divider"></div>
            ${(["domestic", "foreign", null] as Array<ProviderRegion | null>)
              .filter((r) => regionFilter === "all" || r === regionFilter)
              .map((r) => {
                const ps = snapshot!.providers.filter((p) => providerRegion(p.id) === r);
                if (!ps.length) return "";
                return `<div class="rail-region-label ${r ?? "custom"}">${regionLabel(r)}</div>` + ps.map((p) => `
                <button class="rail-btn ${!isGroupsView && p.id === provider.id ? "active" : ""} ${!p.enabled ? "disabled" : ""}" data-provider="${escapeHtml(p.id)}" title="${escapeHtml(p.name)}（${regionLabel(providerRegion(p.id))}）" type="button">
                  <div class="rail-logo-box">${renderProviderLogo(p, "rail-logo-img")}</div>
                  <span class="rail-label">${escapeHtml(p.shortName)}</span>
                  ${!p.enabled ? `<span class="rail-pending-tag">待接入</span>` : ""}
                </button>`).join("");
              }).join("")}
          </div>
          <div class="rail-footer">
            <button
              id="sync-btn"
              class="rail-util-btn"
              title="跨设备多端加密同步"
              type="button"
            >
              ${ICON_SYNC}
              <span class="rail-util-label">同步</span>
            </button>
            <button
              id="settings-btn"
              class="rail-util-btn ${snapshot.globalShortcutError ? "has-warn" : ""}"
              title="${snapshot.globalShortcutError ? escapeHtml(snapshot.globalShortcutError) : "托盘常驻与全局快捷键设置"}"
              type="button"
            >
              ${ICON_SETTINGS}
              <span class="rail-util-label">设置</span>
              ${snapshot.globalShortcutError ? `<span class="warn-dot" aria-hidden="true"></span>` : ""}
            </button>
            <button
              id="theme-toggle-btn"
              class="rail-util-btn"
              title="外观主题：${themeLabel(themeMode)}（点击切换）"
              type="button"
            >
              ${themeIcon(themeMode)}
              <span class="rail-util-label">${themeLabel(themeMode)}</span>
            </button>
            <button
              id="check-update-btn"
              class="rail-util-btn ${updateState.result?.hasUpdate ? "has-update" : ""}"
              title="${updateState.result?.hasUpdate ? `发现新版本 v${escapeHtml(updateState.result.latestVersion)}（点击更新）` : "检查更新"}"
              type="button"
            >
              ${ICON_UPDATE}
              <span class="rail-util-label">${updateState.result?.hasUpdate ? "新版本" : "更新"}</span>
              ${updateState.result?.hasUpdate ? `<span class="update-dot" aria-hidden="true"></span>` : ""}
            </button>
          </div>
        </aside>
        <section class="middle-column">
          ${isGroupsView ? renderGroupMiddleContent(snapshot, provider) : renderMiddleContent(snapshot, provider)}
        </section>
        ${isGroupsView ? renderGroupRightStage(snapshot) : renderRightStage(snapshot, provider)}
      </div>
    `;
  }

  if (paletteOpen) root.insertAdjacentHTML("beforeend", paletteHtml());
  bindEvents(snapshot, provider);
  scheduleGroupAlertAutoDismiss();
  restoreGroupScrollPosition();
  renderedGroupId = document.querySelector(".group-messages") ? snapshot.activeGroupId : null;
  if (accountInputSelection && mayRestoreInputFocus()) {
    const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `#${accountInputSelection.id}`
    );
    input?.focus({ preventScroll: true });
    input?.setSelectionRange(
      accountInputSelection.start,
      accountInputSelection.end,
      accountInputSelection.direction ?? undefined
    );
  }
  shouldAnimateModal = false;
}

function bindEvents(state: ManagerSnapshot, provider: ProviderInfo): void {
  document
    .querySelector("#group-chat-rail-btn, #mobile-group-tab-btn")
    ?.addEventListener("click", async () => {
      if (viewMode === "groups") {
        if (mobileGroupPane === "chat") {
          mobileGroupPane = "list";
          rerenderPreservingScroll();
        }
        return;
      }
      if (modal.kind !== "none") {
        await setModal({ kind: "none" });
      }
      viewMode = "groups";
      mobileGroupPane = "list";
      const targetId = state.activeGroupId ?? state.groupChats[0]?.id ?? null;
      await callCommand("select_group_chat", { groupId: targetId });
    });

  document.querySelector("#mobile-online-agents-btn")?.addEventListener("click", async () => {
    await setModal({ kind: "online-agents" });
    // 打开全体在线立即探测一轮（后端 3 分钟节流仍生效），状态随探针结果调整
    requestAllProbe(true);
  });

  document.querySelectorAll<HTMLElement>("[data-online-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.onlineProvider;
      const uuid = btn.dataset.onlineUuid;
      if (!pid || !uuid) return;
      await setModal({ kind: "none" });
      viewMode = "provider";
      mobileGroupPane = "list";
      const alreadyWarm = state.warmAccounts.some((k) => k.providerId === pid && k.uuid === uuid);
      await callCommand("switch_account", { providerId: pid, uuid }, alreadyWarm ? null : { providerId: pid, uuid });
    });
  });
  document.querySelectorAll<HTMLElement>("[data-online-external]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ext = (state.externalAgents ?? []).find((a) => a.id === btn.dataset.onlineExternal);
      if (ext) await openExternalAgentsModal(ext);
    });
  });

  document.querySelector("#mobile-provider-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    mobileProviderMenuOpen = !mobileProviderMenuOpen;
    if (mobileProviderMenuOpen) closeAllDropdowns("provider");
    render(); restoreScrollPosition();
  });
  document.querySelector("[data-close-provider-menu]")?.addEventListener("click", () => {
    mobileProviderMenuOpen = false;
    render(); restoreScrollPosition();
  });
  document.querySelectorAll<HTMLElement>("[data-mobile-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      mobileProviderMenuOpen = false;
      const sel = document.querySelector<HTMLSelectElement>("#mobile-provider-select");
      if (sel) { sel.value = btn.dataset.mobileProvider ?? ""; sel.dispatchEvent(new Event("change", { bubbles: true })); }
    });
  });
  document
    .querySelector<HTMLSelectElement>("#mobile-provider-select")
    ?.addEventListener("change", async (ev) => {
      const value = (ev.target as HTMLSelectElement).value;
      if (value === "__groups__") {
        if (viewMode === "groups") return;
        if (modal.kind !== "none") await setModal({ kind: "none" });
        viewMode = "groups";
        mobileGroupPane = "list";
        const targetId = state.activeGroupId ?? state.groupChats[0]?.id ?? null;
        await callCommand("select_group_chat", { groupId: targetId });
        return;
      }
      const nextId = value as ProviderId;
      if (!nextId) return;
      // 预设占位（DSH/DeepSeek Harness 没填网址）不算已添加，点选打开添加弹窗。
      const isAdded = state.providers.some(
        (p) =>
          canonicalProviderId(p.id) === canonicalProviderId(nextId) &&
          (p.entryUrl ||
            state.accounts.some((a) => canonicalProviderId(a.providerId) === canonicalProviderId(nextId)))
      );
      if (!isAdded) {
        // 未添加的平台（星辰/DSH/WorkBuddy/DeepSeek Harness/自定义网址等）：打开添加弹窗并预选该平台
        const preset = PLATFORM_PRESETS.find((preset) => preset.id === value);
        viewMode = "provider";
        mobileGroupPane = "list";
        await setModal({
          kind: "add",
          providerId: value === "__custom__" ? state.selectedProviderId : nextId,
          platformChoice: value,
          customNameDraft: preset && !preset.entryUrl && value !== "__custom__" ? preset.label : "",
          customUrlDraft: "",
          draft: "",
          proxyDraft: "",
          timezoneDraft: "",
          cookieDraft: "",
        });
        return;
      }
      if (viewMode === "provider" && nextId === state.selectedProviderId) return;
      if (modal.kind !== "none") await setModal({ kind: "none" });
      viewMode = "provider";
      mobileGroupPane = "list";
      await callCommand("select_provider", { providerId: nextId });
      maybeFastProbeCurrentProvider(true);
    });

  document.querySelectorAll<HTMLElement>("[data-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextId = btn.dataset.provider as ProviderId;
      if (!nextId || (viewMode === "provider" && nextId === state.selectedProviderId)) return;
      if (modal.kind !== "none") {
        await setModal({ kind: "none" });
      }
      viewMode = "provider";
      mobileGroupPane = "list";
      await callCommand("select_provider", { providerId: nextId });
      maybeFastProbeCurrentProvider(true);
    });
  });

  const handleOpenCreateGroup = async () => {
    await openCreateGroupModal(state);
  };
  document.querySelector("#create-group-btn")?.addEventListener("click", handleOpenCreateGroup);
  document.querySelector("#stage-create-group-btn")?.addEventListener("click", handleOpenCreateGroup);

  const handleOpenExternalAgents = async () => {
    await openExternalAgentsModal();
  };
  document
    .querySelector("#manage-external-agents-btn, #mobile-api-btn")
    ?.addEventListener("click", handleOpenExternalAgents);
  document
    .querySelector("#open-external-agents-from-group-btn")
    ?.addEventListener("click", handleOpenExternalAgents);

  document.querySelectorAll<HTMLElement>("[data-open-ext-agent-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none") return;
      const eid = btn.dataset.openExtAgentId;
      const ext = (state.externalAgents ?? []).find((a) => a.id === eid);
      if (ext) {
        await openExternalAgentsModal(ext);
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-edit-group-id]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const gid = btn.dataset.editGroupId;
      const g = state.groupChats.find((x) => x.id === gid);
      if (g) {
        await openEditGroupModal(g);
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-delete-group-id]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const gid = btn.dataset.deleteGroupId;
      const g = state.groupChats.find((x) => x.id === gid);
      if (g) {
        await setModal({ kind: "delete-group", group: g });
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-select-group-id]").forEach((row) => {
    row.addEventListener("click", async () => {
      if (modal.kind !== "none") return;
      const gid = row.dataset.selectGroupId;
      if (!gid) return;
      mobileGroupPane = "chat";
      // 进群一律落到最新消息（底部），不管上次翻到哪。
      forceGroupScrollBottom = true;
      if (gid === state.activeGroupId) {
        rerenderPreservingScroll();
        return;
      }
      await callCommand("select_group_chat", { groupId: gid });
    });
  });

  document.querySelector("#mobile-group-back-btn")?.addEventListener("click", () => {
    mobileGroupPane = "list";
    rerenderPreservingScroll();
  });

  document.querySelector("#group-knowledge-btn")?.addEventListener("click", async () => {
    const activeGroup = state.activeGroupId
      ? state.groupChats.find((g) => g.id === state.activeGroupId)
      : undefined;
    if (activeGroup) {
      await openGroupKnowledgeModal(activeGroup);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-pin-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none" || !state.activeGroupId) return;
      const msgId = btn.dataset.pinMsgId;
      const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
      const msg = activeGroup?.messages.find((m) => m.id === msgId);
      if (!msg || !msg.content.trim()) return;
      const prefix =
        msg.role === "user"
          ? "[用户]"
          : `[${resolveGroupMessageSenderName(state, msg)}]`;
      await callCommand("append_group_shared_context", {
        groupId: state.activeGroupId,
        snippet: `${prefix}: ${msg.content.trim()}`,
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-retry-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none" || !state.activeGroupId) return;
      const msgId = btn.dataset.retryMsgId;
      if (!msgId) return;
      await callCommand("retry_group_message", {
        groupId: state.activeGroupId,
        msgId,
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-sync-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none" || !state.activeGroupId || busy) return;
      const msgId = btn.dataset.syncMsgId;
      if (!msgId || syncingMsgIds.has(msgId)) return;
      syncingMsgIds.add(msgId);
      rerenderPreservingScroll();
      try {
        await callCommand("sync_group_message_reply", {
          groupId: state.activeGroupId,
          msgId,
        });
      } finally {
        syncingMsgIds.delete(msgId);
        rerenderPreservingScroll();
      }
    });
  });

  document.querySelector("#group-edit-members-btn")?.addEventListener("click", async () => {
    const activeGroup = state.activeGroupId
      ? state.groupChats.find((g) => g.id === state.activeGroupId)
      : undefined;
    if (activeGroup) {
      await openEditGroupModal(activeGroup);
    }
  });

  document.querySelector("#group-clear-msgs-btn")?.addEventListener("click", async () => {
    if (!state.activeGroupId) return;
    await callCommand("clear_group_messages", { groupId: state.activeGroupId });
  });

  document.querySelector("#group-new-topic-btn")?.addEventListener("click", () => {
    if (modal.kind !== "none" || !state.activeGroupId) return;
    newTopicConfirmGroupId = state.activeGroupId;
    rerenderPreservingScroll();
  });

  document.querySelector("#group-new-topic-cancel-btn")?.addEventListener("click", () => {
    newTopicConfirmGroupId = null;
    rerenderPreservingScroll();
  });

  const startNewTopic = async (keepSharedContext: boolean) => {
    const gid = state.activeGroupId;
    newTopicConfirmGroupId = null;
    if (!gid) return;
    groupDrafts[gid] = "";
    groupTargets[gid] = [];
    groupAutoChannels[gid] = [];
    groupAllSelected[gid] = false;
    await callCommand("start_group_new_topic", { groupId: gid, keepSharedContext });
  };

  document.querySelector("#group-new-topic-keep-btn")?.addEventListener("click", () => {
    void startNewTopic(true);
  });

  document.querySelector("#group-new-topic-clean-btn")?.addEventListener("click", () => {
    void startNewTopic(false);
  });

  document.querySelector("#group-pin-round-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "none" || !state.activeGroupId) return;
    const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
    if (!activeGroup) return;
    const round = getLatestRoundCompletedReplies(state, activeGroup);
    if (!round) return;
    const head = round.userText
      ? `已有结论（议题：${round.userText.replace(/\s+/g, " ").slice(0, 80)}）`
      : "已有结论";
    const lines = round.replies.map(
      (r, i) => `- 观点${i + 1}: ${r.text.replace(/\s+/g, " ").slice(0, 280)}`
    );
    const snippet = `${head}\n${lines.join("\n")}`.slice(0, 1800);
    await callCommand("append_group_shared_context", {
      groupId: state.activeGroupId,
      snippet,
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-workflow-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none" || !state.activeGroupId) return;
      const mode = btn.dataset.workflowMode as GroupWorkflowMode | undefined;
      const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
      if (!mode || !activeGroup || (activeGroup.workflowMode ?? "parallel") === mode) return;
      await callCommand("update_group_workflow", {
        groupId: activeGroup.id,
        workflowMode: mode,
        maxRelayHops: activeGroup.maxRelayHops ?? 2,
      });
    });
  });

  document.querySelector("#captain-menu-btn")?.addEventListener("click", () => { captainMenuOpen = !captainMenuOpen; if (captainMenuOpen) closeAllDropdowns("captain"); render(); });
  document.querySelectorAll<HTMLButtonElement>("[data-captain-value]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.activeGroupId) return;
      const value = btn.dataset.captainValue ?? "";
      captainMenuOpen = false;
      const captain = value ? { providerId: value.split(":")[0], uuid: value.split(":").slice(1).join(":") } : null;
      await callCommand("set_group_captain", { groupId: state.activeGroupId, captain });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-relay-hops]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none" || !state.activeGroupId) return;
      const hops = Number(btn.dataset.relayHops ?? "2");
      const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
      if (!activeGroup || !Number.isFinite(hops) || (activeGroup.maxRelayHops ?? 2) === hops) {
        return;
      }
      await callCommand("update_group_workflow", {
        groupId: activeGroup.id,
        workflowMode: activeGroup.workflowMode ?? "a2a_relay",
        maxRelayHops: hops,
      });
    });
  });

  document.querySelectorAll<HTMLElement>("[data-jump-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none") return;
      const pid = btn.dataset.jumpProvider;
      const uuid = btn.dataset.jumpUuid;
      if (!pid || !uuid) return;
      viewMode = "provider";
      mobileGroupPane = "list";
      const alreadyWarm = state.warmAccounts.some(
        (k) => k.providerId === pid && k.uuid === uuid
      );
      await callCommand(
        "switch_account",
        { providerId: pid, uuid },
        alreadyWarm ? null : { providerId: pid, uuid }
      );
    });
  });

  document.querySelector("#group-members-toggle-btn")?.addEventListener("click", () => {
    groupMembersOpen = !groupMembersOpen;
    if (groupMembersOpen) closeAllDropdowns("members");
    rerenderPreservingScroll();
  });
  document.querySelector("#group-edit-toggle-btn")?.addEventListener("click", () => {
    groupEditOpen = !groupEditOpen;
    if (groupEditOpen) closeAllDropdowns("edit");
    rerenderPreservingScroll();
  });
  document.querySelector("#group-target-menu-btn")?.addEventListener("click", () => {
    groupTargetMenuOpen = !groupTargetMenuOpen;
    if (groupTargetMenuOpen) closeAllDropdowns("target");
    rerenderPreservingScroll();
  });

  document.querySelectorAll<HTMLElement>("[data-region-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const v = btn.dataset.regionFilter;
      regionFilter = v === "domestic" || v === "foreign" ? v : "all";
      try { localStorage.setItem("zhiqun_region_filter", regionFilter); } catch { /* 忽略 */ }
      rerenderPreservingScroll();
    });
  });
  document.querySelectorAll<HTMLElement>("[data-custom-region]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "add") return;
      modal.regionDraft = btn.dataset.customRegion === "foreign" ? "foreign" : "domestic";
      render();
    });
  });
  document.querySelectorAll<HTMLElement>("[data-group-target-region]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = state.activeGroupId;
      const region = btn.dataset.groupTargetRegion;
      if (!gid || (region !== "domestic" && region !== "foreign")) return;
      const activeGroup = state.groupChats.find((g) => g.id === gid);
      if (!activeGroup) return;
      // 只喊一边：按成员顺序锁定该区成员，顺序锁不变，没回不许抢答。
      const regionMembers = activeGroup.members.filter((m) =>
        !resolveMemberMeta(state, m).loggedOut && providerRegion(m.providerId) === region);
      if (!regionMembers.length) return;
      const current = [...(groupTargets[gid] ?? [])];
      const allIn = regionMembers.every((cm) => current.some((cur) => sameAccountKey(cur, cm)));
      groupTargets[gid] = allIn
        ? current.filter((cur) => !regionMembers.some((cm) => sameAccountKey(cur, cm)))
        : [...current.filter((cur) => !regionMembers.some((cm) => sameAccountKey(cur, cm))),
           ...regionMembers.map((cm) => ({ providerId: cm.providerId, uuid: cm.uuid }))];
      if ((groupTargets[gid] ?? []).length > 0) groupAllSelected[gid] = false;
      groupTargetMenuOpen = false;
      rerenderPreservingScroll();
    });
  });
  document.querySelector('[data-group-target="all"]')?.addEventListener("click", () => {
    if (!state.activeGroupId) return;
    const gid = state.activeGroupId;
    const turningOn = !groupAllSelected[gid];
    groupAllSelected[gid] = turningOn;
    if (turningOn) {
      groupTargets[gid] = [];
      groupAutoChannels[gid] = [];
    }
    groupTargetMenuOpen = false;
    rerenderPreservingScroll();
  });

  document.querySelectorAll<HTMLElement>("[data-group-target-auto]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = state.activeGroupId;
      const catId = btn.dataset.groupTargetAuto;
      if (!gid || !catId) return;
      const currentAuto = [...(groupAutoChannels[gid] ?? [])];
      const idx = currentAuto.indexOf(catId);
      if (idx >= 0) {
        currentAuto.splice(idx, 1);
      } else {
        currentAuto.push(catId);
        // Same-channel mutual exclusion: enabling channel auto clears any @account in that channel
        groupTargets[gid] = (groupTargets[gid] ?? []).filter(
          (t) => resolveMemberCategory(state, t).id !== catId
        );
      }
      groupAutoChannels[gid] = currentAuto;
      if (currentAuto.length > 0) groupAllSelected[gid] = false;
      groupTargetMenuOpen = false;
      rerenderPreservingScroll();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-group-target-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = state.activeGroupId;
      const catId = btn.dataset.groupTargetCat;
      if (!gid || !catId) return;
      const activeGroup = state.groupChats.find((g) => g.id === gid);
      if (!activeGroup) return;
      const catMembers = activeGroup.members.filter((m) => {
        const meta = resolveMemberMeta(state, m);
        return !meta.loggedOut && resolveMemberCategory(state, m).id === catId;
      });
      if (catMembers.length === 0) return;
      const current = [...(groupTargets[gid] ?? [])];
      const allSelected = catMembers.every((cm) =>
        current.some((cur) => sameAccountKey(cur, cm))
      );
      if (allSelected) {
        groupTargets[gid] = current.filter(
          (cur) => !catMembers.some((cm) => sameAccountKey(cur, cm))
        );
      } else {
        for (const cm of catMembers) {
          if (!current.some((cur) => sameAccountKey(cur, cm))) {
            current.push({ providerId: cm.providerId, uuid: cm.uuid });
          }
        }
        groupTargets[gid] = current;
        groupAutoChannels[gid] = (groupAutoChannels[gid] ?? []).filter((c) => c !== catId);
      }
      if ((groupTargets[gid] ?? []).length > 0) groupAllSelected[gid] = false;
      groupTargetMenuOpen = false;
      rerenderPreservingScroll();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-group-target-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = state.activeGroupId;
      const pid = btn.dataset.groupTargetProvider;
      const uuid = btn.dataset.groupTargetUuid;
      if (!gid || !pid || !uuid) return;
      const current = [...(groupTargets[gid] ?? [])];
      const idx = current.findIndex((k) => k.providerId === pid && k.uuid === uuid);
      if (idx >= 0) {
        current.splice(idx, 1);
      } else {
        current.push({ providerId: pid, uuid });
        const catId = resolveMemberCategory(state, { providerId: pid, uuid }).id;
        groupAutoChannels[gid] = (groupAutoChannels[gid] ?? []).filter((c) => c !== catId);
      }
      groupTargets[gid] = current;
      if (current.length > 0) groupAllSelected[gid] = false;
      groupTargetMenuOpen = false;
      rerenderPreservingScroll();
    });
  });

  // 长按 Agent 名字/头像：直接在输入框 @他，并锁定点名对象（只有他响应）
  document.querySelectorAll<HTMLElement>("[data-longpress-mention-provider]").forEach((el) => {
    let timer: number | undefined;
    let fired = false;
    const cancel = () => { if (timer) { window.clearTimeout(timer); timer = undefined; } };
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("pointerdown", (e) => {
      fired = false;
      const sx = e.clientX, sy = e.clientY;
      const move = (ev: PointerEvent) => { if (Math.abs(ev.clientX - sx) > 10 || Math.abs(ev.clientY - sy) > 10) { cancel(); cleanup(); } };
      const cleanup = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", cleanup); window.removeEventListener("pointercancel", cleanup); cancel(); };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", cleanup);
      window.addEventListener("pointercancel", cleanup);
      timer = window.setTimeout(() => {
        fired = true;
        const gid = state.activeGroupId;
        const pid = el.dataset.longpressMentionProvider;
        const uuid = el.dataset.longpressMentionUuid;
        const name = el.dataset.longpressMentionName;
        if (!gid || !pid || !uuid || !name) return;
        const current = [...(groupTargets[gid] ?? [])];
        if (!current.some((k) => k.providerId === pid && k.uuid === uuid)) current.push({ providerId: pid, uuid });
        groupTargets[gid] = current;
        groupAllSelected[gid] = false;
        const catId = resolveMemberCategory(state, { providerId: pid, uuid }).id;
        groupAutoChannels[gid] = (groupAutoChannels[gid] ?? []).filter((c) => c !== catId);
        const input = document.querySelector<HTMLTextAreaElement>("#group-chat-input");
        const mention = `@${name} `;
        const base = input?.value ?? groupDrafts[gid] ?? "";
        if (!base.includes(`@${name}`)) groupDrafts[gid] = mention + base;
        else groupDrafts[gid] = base;
        if (navigator.vibrate) navigator.vibrate(30);
        rerenderPreservingScroll();
        // 长按 @ 只把名字填进输入框，不抢焦点弹键盘，用户点输入框再打字。
      }, 500);
    });
    el.addEventListener("click", (e) => { if (fired) { e.preventDefault(); e.stopPropagation(); fired = false; } }, true);
  });

  const workflowModeName = (st: ManagerSnapshot, gid: string) => { const g=st.groupChats.find(x=>x.id===gid); return g?.workflowMode==="captain" ? "队长" : "我"; };
  document.querySelector("#coord-goal-new")?.addEventListener("click",()=>{ const t=(groupDrafts[state.activeGroupId??""]||"").trim()||"群聊目标"; if(state.activeGroupId){coord.createGoal(state.activeGroupId,t); render();} });
  document.querySelector("#coord-accept")?.addEventListener("click",()=>{ if(state.activeGroupId){coord.advanceGoal(state.activeGroupId,"accept"); render();} });
  document.querySelector("#coord-rework")?.addEventListener("click",()=>{ if(state.activeGroupId){coord.advanceGoal(state.activeGroupId,"rework"); render();} });
  document.querySelector("#coord-verify")?.addEventListener("click",()=>{ if(state.activeGroupId){groupComposerAlert=coord.verifyAndPromote(state.activeGroupId); render();} });
  document.querySelector("#coord-goal-restart")?.addEventListener("click",()=>{ if(state.activeGroupId){coord.restartGoal(state.activeGroupId); groupComposerAlert="项目已重新开始，从阶段1对齐目标"; render();} });
  document.querySelector("#coord-goal-clear")?.addEventListener("click",()=>{ if(state.activeGroupId){coord.clearGoal(state.activeGroupId); groupComposerAlert="项目已结束清除，可新建下一个"; render();} });
  document.querySelector("#coord-qc")?.addEventListener("click",()=>{ const g=state.groupChats.find((x)=>x.id===state.activeGroupId); if(!g) return; let li=-1; for(let i=g.messages.length-1;i>=0;i--) if(g.messages[i].role==="user"){li=i;break;} const round=g.messages.slice(li+1).filter((m)=>m.role==="assistant"); qcReportByGroup[g.id]=coord.qcRound(round.map((m)=>({sender:resolveGroupMessageSenderName(state,m),content:m.content,status:m.status}))); render(); });
  document.querySelector("#coord-qc-rework")?.addEventListener("click",async()=>{ const g=state.groupChats.find((x)=>x.id===state.activeGroupId); if(!g) return; const r=qcReportByGroup[g.id]; if(!r) return; let li=-1; for(let i=g.messages.length-1;i>=0;i--) if(g.messages[i].role==="user"){li=i;break;} const targets=(li>=0&&g.messages[li].targets.length?g.messages[li].targets:g.members); coordPopupOpen=false; await dispatchGroupSequential({groupId:g.id,content:`${targets.map((x)=>`@${resolveMemberMeta(state,x).alias}`).join(" ")} ${coord.qcFixPrompt(r)}`,targets,autoChannels:null,fromName:workflowModeName(state,g.id)}); render(); });
  document.querySelector("#coord-close")?.addEventListener("click",()=>{ coordPopupOpen=false; render(); });
  const closeGroupAlert = (e: Event) => { e.preventDefault(); e.stopPropagation(); groupAlertDismissedKey = groupAlertKey(groupComposerAlert); groupComposerAlert=""; document.querySelector(".group-composer-alert")?.remove(); render(); };
  document.querySelector("#group-composer-alert-close")?.addEventListener("pointerdown", closeGroupAlert);
  document.querySelector("#group-composer-alert-close")?.addEventListener("click", closeGroupAlert);
  document.querySelector("#group-sequential-skip")?.addEventListener("click",()=>{ sequentialSkipRequested = true; groupComposerAlert = "跳过中…"; render(); });
  document.querySelector("#coord-popup-backdrop")?.addEventListener("click",(e)=>{ if(e.target===e.currentTarget){ coordPopupOpen=false; render(); } });
  document.querySelector("#coord-open")?.addEventListener("click",()=>{ coordPopupOpen=true; closeAllDropdowns("coord"); render(); });
  const submitGroupMessage = async () => {
    const gid = state.activeGroupId;
    if (!gid) { groupComposerAlert = "先选群聊"; render(); return; }
    if (groupSending || sequentialDispatchActive) { groupComposerAlert = "等回复中，稍后再发"; render(); restoreScrollPosition(); return; }
    const domVal = document.querySelector<HTMLTextAreaElement>("#group-chat-input")?.value ?? "";
    if (domVal) groupDrafts[gid] = domVal;
    const raw = (groupDrafts[gid] ?? "").trim();
    if (!raw) {
      groupComposerAlert = "先输入内容";
      render(); restoreScrollPosition();
      return;
    }
    groupComposerAlert = ""; groupAlertDismissedKey = "";
    const group = state.groupChats.find((g) => g.id === gid);
    const chosen = (groupTargets[gid] ?? []).filter((t) =>
      group?.members.some((m) => sameAccountKey(m, t))
    );
    const membersForMention = (group?.members ?? []).map((m) => ({
      key: m,
      alias: resolveMemberMeta(state, m).alias,
    }));
    const inline = extractComposerAtMentions(raw, membersForMention);
    let chosenAutoChannels: string[] = [];
    // 正文喊了谁就只有谁回：@单个名字不叠加自动，@所有人全体回
    if (!inline.hasMention) {
      const explicitForConflict = inline.hasMention ? inline.targets : chosen;
      const conflictCats = new Set(
        explicitForConflict.map((t) => resolveMemberCategory(state, t).id)
      );
      chosenAutoChannels = (groupAutoChannels[gid] ?? []).filter(
        (catId) =>
          !conflictCats.has(catId) &&
          (group?.members ?? []).some((m) => {
            const meta = resolveMemberMeta(state, m);
            return !meta.loggedOut && resolveMemberCategory(state, m).id === catId;
          })
      );
      groupAutoChannels[gid] = chosenAutoChannels;
    }
    const explicitAll =
      !inline.hasMention &&
      Boolean(groupAllSelected[gid]) &&
      chosen.length === 0 &&
      chosenAutoChannels.length === 0;
    if (!inline.hasMention && chosen.length === 0 && chosenAutoChannels.length === 0 && !explicitAll) {
      groupComposerAlert = "先 @点名再发";
      if (!raw.startsWith("@")) groupDrafts[gid] = "@" + raw;
      render();
      restoreScrollPosition();
      const el = document.querySelector<HTMLTextAreaElement>("#group-chat-input");
      if (el) { el.dispatchEvent(new Event("input", { bubbles: true })); }
      return;
    }
    // 正文 @ 必须进派发名单：以前只传点选名单，正文@时 targetMembers=null，
    // 后端靠别名再猜，猜不中就没反应。现在前端解析结果直接派发。
    let effectiveTargets = inline.isAll || explicitAll
      ? (group?.members ?? []).map((m) => ({ providerId: m.providerId, uuid: m.uuid }))
      : inline.targets.length > 0
        ? inline.targets.map((m) => ({ providerId: m.providerId, uuid: m.uuid }))
        : chosen;
    // 队长模式喊全体：队长先回复派单，后面按顺序逐个执行，不抢答。
    if ((inline.isAll || explicitAll) && group?.workflowMode === "captain" && group.captain) {
      const cap = group.captain;
      effectiveTargets = [
        ...effectiveTargets.filter((t) => sameAccountKey(t, cap)),
        ...effectiveTargets.filter((t) => !sameAccountKey(t, cap)),
      ];
    }
    // 失败冷却切号：冷却中的成员自动换同平台没冷却的成员，没得换保留并提示
    {
      const swapped: string[] = [];
      effectiveTargets = effectiveTargets.map((t) => {
        if (borrow.accountCooldownLeftSec(t.providerId, t.uuid) === 0) return t;
        const alt = borrow.pickNonCooldown((group?.members ?? []).filter((m) =>
          m.providerId === t.providerId && !sameAccountKey(m, t) &&
          !effectiveTargets.some((x) => sameAccountKey(x, m)) &&
          !resolveMemberMeta(state, m).loggedOut));
        if (!alt) return t;
        swapped.push(`@${resolveMemberMeta(state, t).alias} 冷却中，已切到 @${resolveMemberMeta(state, alt).alias}`);
        return { providerId: alt.providerId, uuid: alt.uuid };
      });
      if (swapped.length) groupComposerAlert = swapped.join("；");
    }
    if (!coord.budgetCheck(gid)) { groupComposerAlert = "发太快了，等一分钟"; render(); return; }
    // 台账由顺序派发层逐个记录（派到谁记谁），不在这里一次性全记。
    groupSending = true;
    forceGroupScrollBottom = true;
    groupDrafts[gid] = "";
    render();
    restoreScrollPosition();
    try {
      const dispatchContent = inline.hasMention || effectiveTargets.length === 0
        ? raw
        : `${effectiveTargets.map((t) => `@${resolveMemberMeta(state, t).alias}`).join(" ")} ${raw}`;
      const result = await dispatchGroupSequential({
        groupId: gid,
        content: dispatchContent,
        targets: effectiveTargets,
        autoChannels: chosenAutoChannels.length > 0 ? chosenAutoChannels : null,
        fromName: workflowModeName(state, gid),
      });
      if (!result.ok && result.dispatchedNames.length === 0 && !groupDrafts[gid]) {
        groupDrafts[gid] = raw;
      }
    } finally {
      groupSending = false;
      render();
      restoreScrollPosition();
    }
  };

  const groupInputEl = document.querySelector<HTMLTextAreaElement>("#group-chat-input");
  if (groupInputEl && state.activeGroupId) {
    const autoResizeGroupInput = () => {
      groupInputEl.style.height = "auto";
      const maxH = 160;
      // Muse式伸缩：空时单行44px，输入多行自动撑开，发送清空缩回
      const minH = 44;
      const nextH = Math.min(Math.max(groupInputEl.scrollHeight, minH), maxH);
      if (groupInputEl.style.height !== `${nextH}px`) groupInputEl.style.height = `${nextH}px`;
      groupInputEl.style.overflowY = groupInputEl.scrollHeight > maxH ? "auto" : "hidden";
    };
    autoResizeGroupInput();
    const activeGid = state.activeGroupId;
    const activeGroup = state.groupChats.find((g) => g.id === activeGid);
    const mentionMenuEl = document.querySelector<HTMLElement>("#group-mention-menu");
    const targetHintEl = document.querySelector<HTMLElement>("#group-target-hint");

    type MentionCandidate = { label: string; sub: string; insert: string; groupLabel?: string };
    const composerMembers = (activeGroup?.members ?? []).map((m) => ({
      key: m,
      alias: resolveMemberMeta(state, m).alias,
      categoryId: resolveMemberCategory(state, m).id,
    }));
    const activeWorkflowMode: GroupWorkflowMode = activeGroup?.workflowMode ?? "parallel";
    const activeRelayHops = activeGroup?.maxRelayHops ?? 2;
    const composerCategories = activeGroup
      ? groupByMemberCategory(
          state,
          activeGroup.members
            .filter((m) => !resolveMemberMeta(state, m).loggedOut)
            .map((m) => ({ key: m }))
        )
      : [];
    const mentionCandidates: MentionCandidate[] = activeGroup
      ? [
          {
            label: "所有人",
            sub: "全体按顺序逐个回复，不抢答",
            insert: "所有人",
          },
          ...groupByMemberCategory(
            state,
            activeGroup.members.map((m) => ({ key: m }))
          ).flatMap((cat) =>
            cat.items.map(({ key: m }) => {
              const meta = resolveMemberMeta(state, m);
              const roleText = (activeGroup.memberRoles ?? []).find((r) =>
                sameAccountKey(r.member, m)
              )?.role;
              return {
                label: meta.alias,
                sub: meta.connState !== "online"
                  ? `${cat.label} · ${meta.connLabel}`
                    : roleText
                      ? `${cat.label} · ${roleText}`
                      : cat.label,
                insert: meta.alias,
                groupLabel: cat.label,
              };
            })
          ),
        ]
      : [];

    let filteredMentions: MentionCandidate[] = [];
    let activeMentionStart = -1;
    let activeMentionIdx = 0;

    const findActiveAtQuery = (
      val: string,
      cursor: number
    ): { start: number; query: string } | null => {
      const before = val.slice(0, cursor);
      for (let i = before.length - 1; i >= 0; i -= 1) {
        const ch = before[i];
        if (/\s/.test(ch)) return null;
        if (ch === "@") {
          if (i > 0 && isAsciiWordChar(before[i - 1])) return null;
          return { start: i, query: before.slice(i + 1) };
        }
      }
      return null;
    };

    const syncInlineMentionAutoExclusion = () => {
      if (!activeGroup) return;
      const inline = extractComposerAtMentions(groupInputEl.value, composerMembers);
      if (!inline.hasMention) return;
      const prevAuto = groupAutoChannels[activeGid] ?? [];
      if (prevAuto.length === 0) return;

      let nextAuto = prevAuto;
      if (inline.isAll) {
        nextAuto = [];
      } else {
        const conflictCats = new Set(
          inline.targets.map((t) => resolveMemberCategory(state, t).id)
        );
        nextAuto = prevAuto.filter((catId) => !conflictCats.has(catId));
      }

      if (nextAuto.length !== prevAuto.length) {
        groupAutoChannels[activeGid] = nextAuto;
        const removed = prevAuto.filter((c) => !nextAuto.includes(c));
        for (const catId of removed) {
          document
            .querySelector(`[data-group-target-auto="${CSS.escape(catId)}"]`)
            ?.classList.remove("active");
          const catInfo = composerCategories.find((c) => c.id === catId);
          const allSelected = Boolean(
            catInfo &&
              catInfo.items.length > 0 &&
              catInfo.items.every((m) =>
                (groupTargets[activeGid] ?? []).some((t) => sameAccountKey(t, m.key))
              )
          );
          if (!allSelected) {
            document
              .querySelector(`[data-group-target-cat="${CSS.escape(catId)}"]`)
              ?.classList.remove("active");
          }
        }
        const validSelected = (groupTargets[activeGid] ?? []).filter((t) =>
          activeGroup.members.some((m) => sameAccountKey(m, t))
        );
        void validSelected;
      }
    };

    const updateComposerHint = () => {
      if (!targetHintEl || !activeGroup) return;
      const validSelected = (groupTargets[activeGid] ?? []).filter((t) =>
        activeGroup.members.some((m) => sameAccountKey(m, t))
      );
      const validAutoLabels = (groupAutoChannels[activeGid] ?? [])
        .map((id) => {
          const cat = composerCategories.find((c) => c.id === id);
          return cat ? { id: cat.id, label: cat.label } : null;
        })
        .filter((x): x is { id: string; label: string } => Boolean(x));
      targetHintEl.textContent = formatComposerHintText(
        groupInputEl.value,
        validSelected,
        composerMembers,
        activeWorkflowMode,
        activeRelayHops,
        validAutoLabels,
        Boolean(groupAllSelected[activeGid]) &&
          validSelected.length === 0 &&
          validAutoLabels.length === 0
      );
    };

    const hideMentionMenu = () => {
      filteredMentions = [];
      activeMentionStart = -1;
      activeMentionIdx = 0;
      if (mentionMenuEl) {
        mentionMenuEl.hidden = true;
        mentionMenuEl.innerHTML = "";
      }
    };

    const applyMentionCandidate = (idx: number) => {
      const picked = filteredMentions[idx];
      if (!picked || activeMentionStart < 0) return;
      const cursor = groupInputEl.selectionStart ?? groupInputEl.value.length;
      const val = groupInputEl.value;
      const inserted = `@${picked.insert} `;
      const nextVal = val.slice(0, activeMentionStart) + inserted + val.slice(cursor);
      groupInputEl.value = nextVal;
      autoResizeGroupInput();
      groupDrafts[activeGid] = nextVal;
      const nextCursor = activeMentionStart + inserted.length;
      groupInputEl.setSelectionRange(nextCursor, nextCursor);
      hideMentionMenu();
      syncInlineMentionAutoExclusion();
      updateComposerHint();
    };

    const renderMentionMenu = () => {
      if (!mentionMenuEl || filteredMentions.length === 0) {
        hideMentionMenu();
        return;
      }
      if (activeMentionIdx >= filteredMentions.length) activeMentionIdx = 0;
      if (activeMentionIdx < 0) activeMentionIdx = filteredMentions.length - 1;
      let prevGroup = "";
      mentionMenuEl.innerHTML = filteredMentions
        .map((c, i) => {
          let headerHtml = "";
          if (c.groupLabel && c.groupLabel !== prevGroup) {
            prevGroup = c.groupLabel;
            headerHtml = `<div class="group-mention-group-title">${escapeHtml(c.groupLabel)}</div>`;
          }
          return `
            ${headerHtml}
            <button
              class="group-mention-item ${i === activeMentionIdx ? "active" : ""}"
              data-mention-idx="${i}"
              type="button"
            >
              <span class="group-mention-item-label">@${escapeHtml(c.label)}</span>
              <span class="group-mention-item-sub">${escapeHtml(c.sub)}</span>
            </button>
          `;
        })
        .join("");
      mentionMenuEl.hidden = false;
      mentionMenuEl.querySelectorAll<HTMLButtonElement>("[data-mention-idx]").forEach((btn) => {
        btn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          const idx = Number(btn.dataset.mentionIdx ?? "-1");
          if (idx >= 0) applyMentionCandidate(idx);
        });
      });
      mentionMenuEl
        .querySelector<HTMLElement>(".group-mention-item.active")
        ?.scrollIntoView({ block: "nearest" });
    };

    const syncMentionMenu = () => {
      if (!mentionMenuEl || mentionCandidates.length === 0) {
        hideMentionMenu();
        return;
      }
      const cursor = groupInputEl.selectionStart ?? groupInputEl.value.length;
      const activeAt = findActiveAtQuery(groupInputEl.value, cursor);
      if (!activeAt) {
        hideMentionMenu();
        return;
      }
      const q = activeAt.query.trim().toLowerCase();
      const matched = mentionCandidates.filter(
        (c) =>
          !q ||
          c.label.toLowerCase().includes(q) ||
          c.sub.toLowerCase().includes(q)
      );
      if (matched.length === 0) {
        hideMentionMenu();
        return;
      }
      activeMentionStart = activeAt.start;
      filteredMentions = matched;
      activeMentionIdx = 0;
      renderMentionMenu();
    };

    let inputRaf = 0;
    groupInputEl.addEventListener("input", () => {
      groupDrafts[activeGid] = groupInputEl.value;
      if (inputRaf) return; // 同一帧多次输入合并，防抖防卡
      inputRaf = requestAnimationFrame(() => {
        inputRaf = 0;
        autoResizeGroupInput();
        if (groupComposerAlert && groupInputEl.value.includes("@")) { groupComposerAlert = ""; document.querySelector(".group-composer-alert")?.remove(); }
        syncInlineMentionAutoExclusion();
        updateComposerHint();
        syncMentionMenu();
      });
    });
    groupInputEl.addEventListener("click", () => {
      syncMentionMenu();
    });
    groupInputEl.addEventListener("blur", () => {
      window.setTimeout(hideMentionMenu, 120);
    });
    groupInputEl.addEventListener("keydown", (ev) => {
      if (mentionMenuEl && !mentionMenuEl.hidden && filteredMentions.length > 0) {
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          activeMentionIdx = (activeMentionIdx + 1) % filteredMentions.length;
          renderMentionMenu();
          return;
        }
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          activeMentionIdx =
            (activeMentionIdx - 1 + filteredMentions.length) % filteredMentions.length;
          renderMentionMenu();
          return;
        }
        if ((ev.key === "Enter" && !ev.isComposing) || ev.key === "Tab") {
          ev.preventDefault();
          applyMentionCandidate(activeMentionIdx);
          return;
        }
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          hideMentionMenu();
          return;
        }
      }
      if (ev.key === "Enter" && !ev.isComposing && (!ev.shiftKey || ev.metaKey || ev.ctrlKey)) {
        ev.preventDefault();
        void submitGroupMessage();
      }
    });
  }

  document.querySelector("#group-load-earlier-btn")?.addEventListener("click", () => {
    const gid = state.activeGroupId; if (!gid) return;
    const el = document.querySelector<HTMLElement>(".group-messages");
    const prevH = el?.scrollHeight ?? 0; const prevTop = el?.scrollTop ?? 0;
    groupVisibleCount[gid] = (groupVisibleCount[gid] ?? GROUP_MSG_PAGE) + GROUP_MSG_PAGE;
    render();
    const next = document.querySelector<HTMLElement>(".group-messages");
    if (next) next.scrollTop = prevTop + (next.scrollHeight - prevH);
  });
  let mergeTimer: number | undefined;
  document.querySelector("#group-send-btn")?.addEventListener("click", () => {
    // 连发合并：800ms 内补充的内容合并成一次发送
    if (mergeTimer) window.clearTimeout(mergeTimer);
    mergeTimer = window.setTimeout(() => { void submitGroupMessage(); }, 800);
  });

  document.querySelector("#theme-toggle-btn")?.addEventListener("click", () => {
    cycleThemeMode();
  });

  document.querySelector("#settings-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "none") return;
    await setModal({
      kind: "settings",
      minimizeToTray: state.settings.minimizeToTray,
      globalShortcut: state.settings.globalShortcut,
      autoApprove: Boolean(state.settings.autoApprove),
      isolateSameProxyKeepAlive: state.settings.isolateSameProxyKeepAlive ?? true,
      silentSyncIntervalMins: state.settings.silentSyncIntervalMins ?? 15,
    });
  });

  document.querySelector("#sync-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "none") return;
    let savedRelay = "";
    try {
      savedRelay = localStorage.getItem("maam_sync_relay_url") || "";
    } catch {
    }
    await setModal({
      kind: "sync",
      tab: "lan",
      relayEnabled: false,
      relayUrlDraft: savedRelay || snapshot?.officialRelayUrl || "",
      lanSharePassDraft: "",
      lanShareInfo: null,
      lanPullAddrDraft: "",
      lanPullPassDraft: "",
      fileExportPassDraft: "",
      fileExportResult: null,
      fileImportJsonDraft: "",
      fileImportPassDraft: "",
      importSummary: null,
      includeProxy: false,
      selectedAccountKeys: null,
    });
  });

  document.querySelector<HTMLInputElement>("#sync-relay-toggle")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    modal.relayEnabled = Boolean((ev.currentTarget as HTMLInputElement).checked);
    modal.error = undefined;
    modal.copyHint = undefined;
    render();
  });

  document.querySelector<HTMLInputElement>("#sync-include-proxy")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    modal.includeProxy = Boolean((ev.currentTarget as HTMLInputElement).checked);
    render();
  });
  document.querySelectorAll<HTMLInputElement>("[data-sync-account-key]").forEach((el) => {
    el.addEventListener("change", () => {
      if (modal.kind !== "sync") return;
      const all = (snapshot?.accounts || []).map((a) => `${a.providerId}:${a.uuid}`);
      const cur = modal.selectedAccountKeys === null ? [...all] : [...modal.selectedAccountKeys];
      const key = el.dataset.syncAccountKey || "";
      modal.selectedAccountKeys = el.checked ? Array.from(new Set([...cur, key])) : cur.filter((k) => k !== key);
      if (modal.selectedAccountKeys.length === all.length) modal.selectedAccountKeys = null;
      render();
    });
  });
  document.querySelector<HTMLInputElement>("#sync-relay-url")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    const val = (ev.currentTarget as HTMLInputElement).value;
    modal.relayUrlDraft = val;
    try {
      const trimmed = val.trim();
      if (trimmed) {
        localStorage.setItem("maam_sync_relay_url", trimmed);
      } else {
        localStorage.removeItem("maam_sync_relay_url");
      }
    } catch {
    }
    modal.error = undefined;
  });

  document.querySelector("#sync-tab-lan")?.addEventListener("click", () => {
    if (modal.kind !== "sync") return;
    modal.tab = "lan";
    modal.error = undefined;
    modal.copyHint = undefined;
    render();
  });

  document.querySelector("#sync-tab-file")?.addEventListener("click", () => {
    if (modal.kind !== "sync") return;
    modal.tab = "file";
    modal.error = undefined;
    modal.copyHint = undefined;
    render();
  });

  document.querySelector<HTMLInputElement>("#sync-lan-share-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.lanSharePassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-lan-pull-addr")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    const val = (ev.currentTarget as HTMLInputElement).value;
    modal.lanPullAddrDraft = val;
    const hashIdx = val.indexOf("#");
    if (val.trim().startsWith("maam-sync://") && hashIdx > 0) {
      const addrPart = val.slice(0, hashIdx).trim();
      const frag = val.slice(hashIdx + 1).trim();
      if (frag) {
        try {
          modal.lanPullAddrDraft = addrPart;
          modal.lanPullPassDraft = decodeURIComponent(frag);
          (ev.currentTarget as HTMLInputElement).value = modal.lanPullAddrDraft;
          const passEl = document.querySelector<HTMLInputElement>("#sync-lan-pull-pass");
          if (passEl) passEl.value = modal.lanPullPassDraft;
        } catch {
        }
      }
    }
    modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-lan-pull-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.lanPullPassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-file-export-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.fileExportPassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-file-import-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.fileImportPassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  });

  document.querySelector<HTMLTextAreaElement>("#sync-file-import-json")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.fileImportJsonDraft = (ev.currentTarget as HTMLTextAreaElement).value;
    modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-file-picker")?.addEventListener("change", async (ev) => {
    const cur = modal;
    if (cur.kind !== "sync") return;
    const inputEl = ev.currentTarget as HTMLInputElement;
    const file = inputEl.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (modal !== cur) return;
      cur.fileImportFileName = file.name;
      cur.fileImportJsonDraft = text;
      cur.error = undefined;
      render();
    } catch (err) {
      if (modal !== cur) return;
      cur.error = `读取备份文件失败: ${String(err)}`;
      render();
    }
  });

  document.querySelector("#sync-lan-start-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.lanShareBusy) return;
    cur.lanShareBusy = true;
    cur.error = undefined;
    cur.copyHint = undefined;
    render();
    try {
      const info = cur.relayEnabled
        ? await invoke<LanSyncShareInfo>("start_relay_sync_share", {
            relayUrl: cur.relayUrlDraft.trim() || null,
            includeProxy: cur.includeProxy,
            selectedAccounts: cur.selectedAccountKeys,
          })
        : await invoke<LanSyncShareInfo>("start_lan_sync_share", {
            passphrase: cur.lanSharePassDraft.trim() || null,
            includeProxy: cur.includeProxy,
            selectedAccounts: cur.selectedAccountKeys,
          });
      if (modal === cur) {
        cur.lanShareInfo = info;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.lanShareBusy = false;
        render();
      }
    }
  });

  document.querySelector("#sync-lan-stop-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync") return;
    await invoke("stop_lan_sync_share").catch(() => {});
    if (modal === cur) {
      cur.lanShareInfo = null;
      cur.copyHint = undefined;
      render();
    }
  });

  document.querySelector("#sync-lan-copy-uri-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || !cur.lanShareInfo) return;
    try {
      await navigator.clipboard.writeText(cur.lanShareInfo.syncUri);
      cur.copyHint = "已复制同步串（可在另一台设备地址栏直接粘贴）";
    } catch {
      cur.copyHint = "复制失败，请手动抄录地址与口令";
    }
    render();
  });

  document.querySelector("#sync-lan-scan-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.lanScanBusy || cur.lanPullBusy) return;
    cur.lanScanBusy = true;
    cur.error = undefined;
    cur.copyHint = undefined;
    cur.importSummary = null;
    render();
    try {
      const scanned = await invoke<ScanQrResult>("scan_sync_qr_code");
      if (modal !== cur || scanned.cancelled) return;
      const raw = (scanned.content || "").trim();
      if (!raw) {
        cur.error = "未识别到有效的同步二维码内容";
        return;
      }
      let parsedAddr = raw;
      let parsedPass = cur.lanPullPassDraft.trim();
      const hashIdx = raw.indexOf("#");
      if (hashIdx > 0) {
        parsedAddr = raw.slice(0, hashIdx).trim();
        const frag = raw.slice(hashIdx + 1).trim();
        if (frag) {
          try {
            parsedPass = decodeURIComponent(frag);
          } catch {
            parsedPass = frag;
          }
        }
      }
      cur.lanPullAddrDraft = parsedAddr;
      if (parsedPass) {
        cur.lanPullPassDraft = parsedPass;
      }
      if (!parsedPass) {
        cur.copyHint = "已识别同步地址，请补充输入口令后点击「拉取并合并」";
        return;
      }
      cur.lanPullBusy = true;
      render();
      const res = await invoke<ImportSyncBundleResponse>("pull_lan_sync_share", {
        address: parsedAddr,
        passphrase: parsedPass,
        includeProxy: modal.kind === "sync" ? modal.includeProxy : false,
      });
      snapshot = res.snapshot;
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.lanScanBusy = false;
        cur.lanPullBusy = false;
        render();
      }
    }
  });

  document.querySelector("#sync-lan-pull-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.lanPullBusy) return;
    cur.lanPullBusy = true;
    cur.error = undefined;
    cur.importSummary = null;
    render();
    try {
      const res = await invoke<ImportSyncBundleResponse>("pull_lan_sync_share", {
        address: cur.lanPullAddrDraft.trim(),
        passphrase: cur.lanPullPassDraft.trim(),
        includeProxy: cur.includeProxy,
      });
      snapshot = res.snapshot;
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.lanPullBusy = false;
        render();
      }
    }
  });

  document.querySelector("#sync-file-export-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.fileExportBusy) return;
    cur.fileExportBusy = true;
    cur.error = undefined;
    cur.copyHint = undefined;
    render();
    try {
      const res = await invoke<ExportSyncBundleResponse>("export_sync_bundle", {
        passphrase: cur.fileExportPassDraft,
        includeProxy: cur.includeProxy,
        selectedAccounts: cur.selectedAccountKeys,
      });
      if (modal === cur) {
        cur.fileExportResult = res;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.fileExportBusy = false;
        render();
      }
    }
  });

  document.querySelector("#sync-file-reveal-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "sync" || modal.fileExportResult?.downloadId == null) return;
    await invoke("reveal_downloaded_file", {
      downloadId: modal.fileExportResult.downloadId,
    }).catch(() => {});
  });

  document.querySelector("#sync-file-download-btn")?.addEventListener("click", () => {
    if (modal.kind !== "sync" || !modal.fileExportResult) return;
    const res = modal.fileExportResult;
    const blob = new Blob([res.bundleJson], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  document.querySelector("#sync-file-copy-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || !cur.fileExportResult) return;
    try {
      await navigator.clipboard.writeText(cur.fileExportResult.bundleJson);
      cur.copyHint = "已复制密文备份内容";
    } catch {
      cur.copyHint = "复制失败，请点击保存备份文件";
    }
    render();
  });

  document.querySelector("#sync-file-import-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.fileImportBusy) return;
    cur.fileImportBusy = true;
    cur.error = undefined;
    cur.importSummary = null;
    render();
    try {
      const res = await invoke<ImportSyncBundleResponse>("import_sync_bundle", {
        bundleJson: cur.fileImportJsonDraft,
        passphrase: cur.fileImportPassDraft,
        includeProxy: cur.includeProxy,
      });
      snapshot = res.snapshot;
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.fileImportBusy = false;
        render();
      }
    }
  });

  document.querySelector("#smart-switch-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "none" || state.conflicts.length > 0) return;
    const candidates = state.accounts.filter((a) => a.providerId === provider.id);
    if (candidates.length === 0) return;
    const ranked = [...candidates]
      .filter((a) => scoreAccountAvailability(a, findAccountPageError(state, a)).available)
      .sort((a, b) => compareAccountAvailability(a, b, state));
    const best = ranked[0];
    if (!best) {
      if (snapshot) {
        snapshot = { ...snapshot, notice: "暂无可用在线账号，请先登录或等待同步" };
        rerenderPreservingScroll();
      }
      return;
    }
    if (isSameKey(state.activeAccount, best)) {
      if (snapshot) {
        snapshot = {
          ...snapshot,
          notice: "当前账号已是可用余量最多的账号",
        };
        rerenderPreservingScroll();
      }
      return;
    }
    const alreadyWarm = state.warmAccounts.some(
      (k) => k.providerId === best.providerId && k.uuid === best.uuid
    );
    await callCommand(
      "switch_account",
      { providerId: best.providerId, uuid: best.uuid },
      alreadyWarm ? null : { providerId: best.providerId, uuid: best.uuid }
    );
  });

  document.querySelector("#sort-quota-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "none" || state.conflicts.length > 0) return;
    const candidates = state.accounts.filter((a) => a.providerId === provider.id);
    if (candidates.length <= 1) return;
    const sorted = [...candidates].sort((a, b) => compareAccountAvailability(a, b, state));
    const orderedUuids = sorted.map((a) => a.uuid);
    const changed = orderedUuids.some((u, idx) => u !== candidates[idx].uuid);
    if (!changed) {
      if (snapshot) {
        snapshot = {
          ...snapshot,
          notice: "当前已是按可用余量降序排列",
        };
        rerenderPreservingScroll();
      }
      return;
    }
    await callCommand("reorder_accounts", {
      providerId: provider.id,
      orderedUuids,
    });
  });

  const openOfficial = async () => {
    await callCommand("open_official_site", { providerId: provider.id });
  };
  document.querySelector("#open-site-btn")?.addEventListener("click", openOfficial);
  document.querySelector("#stage-open-site-btn")?.addEventListener("click", openOfficial);

  document.querySelector("#sync-all-btn")?.addEventListener("click", async () => {
    const btn = document.querySelector("#sync-all-btn");
    btn?.classList.add("spinning");
    lastAllProbeRequestAt = Date.now();
    try {
      await callCommand("trigger_quota_sync");
      markProbeInFlight(null, state.accounts.length);
    } finally {
      setTimeout(() => btn?.classList.remove("spinning"), 650);
    }
  });

  // 标题行刷新按钮：只刷新当前平台账号的状态与额度，后端按防风控节流错峰逐个探测
  // （Muse 冷却 5 分钟、其他平台 60 秒），连点不会连打。
  document.querySelector("#refresh-provider-btn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    if (btn.disabled) return;
    btn.disabled = true;
    btn.classList.add("spinning");
    suppressedProbeNotices.clear();
    lastProviderProbeRequestAt.set(canonicalProviderId(provider.id), Date.now());
    try {
      await callCommand("trigger_provider_quota_sync", { providerId: provider.id });
      if (snapshot?.notice?.startsWith("已开始刷新")) {
        markProbeInFlight(provider.id, state.accounts.filter((a) => canonicalProviderId(a.providerId) === canonicalProviderId(provider.id)).length);
        render(); restoreScrollPosition();
      }
    } finally {
      setTimeout(() => {
        btn.classList.remove("spinning");
        btn.disabled = false;
      }, 650);
    }
  });

  const openAddModal = async () => {
    const choiceId = canonicalProviderId(provider.id);
    const preset = PLATFORM_PRESETS.find((p) => p.id === choiceId);
    await setModal({
      kind: "add",
      providerId: choiceId as ProviderId,
      platformChoice: choiceId,
      customNameDraft: preset && !preset.entryUrl ? preset.label : "",
      customUrlDraft: "",
      draft: "",
      proxyDraft: "",
      timezoneDraft: "",
      cookieDraft: "",
    });
  };
  document.querySelector("#add-account-btn")?.addEventListener("click", openAddModal);
  document.querySelector("#stage-add-btn")?.addEventListener("click", openAddModal);

  document.querySelector("#dismiss-notice-btn")?.addEventListener("click", async () => {
    await callCommand("dismiss_notice");
  });

  const toastEl = document.querySelector("#download-toast");
  if (toastEl) {
    toastEl.addEventListener("mouseenter", () => {
      clearDownloadToastTimer();
    });
    toastEl.addEventListener("mouseleave", () => {
      scheduleDownloadToastDismiss();
    });
  }
  document.querySelector<HTMLButtonElement>("#download-reveal-btn")?.addEventListener("click", async (ev) => {
    const rawId = (ev.currentTarget as HTMLButtonElement).dataset.downloadId;
    const downloadId = rawId ? Number(rawId) : NaN;
    if (!Number.isFinite(downloadId)) return;
    try {
      await invoke<void>("reveal_downloaded_file", { downloadId });
    } catch (err) {
      if (snapshot) {
        snapshot = { ...snapshot, notice: friendlyError(err) };
        rerenderPreservingScroll();
      }
    }
  });
  document.querySelector("#download-close-btn")?.addEventListener("click", () => {
    clearDownloadToastTimer();
    downloadToast = null;
    rerenderPreservingScroll();
  });

  document.querySelector("#check-update-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "none") return;
    await setModal({ kind: "update" });
    const stale =
      !updateState.result ||
      (!updateState.result.hasUpdate && Date.now() - updateState.lastCheckedAt > 5 * 60 * 1000);
    if (stale && !updateState.checking && !updateState.installing) {
      await runCheckForUpdates(false);
    }
  });

  document.querySelector("#update-recheck-btn")?.addEventListener("click", async () => {
    await runCheckForUpdates(false);
  });

  document.querySelector("#update-install-btn")?.addEventListener("click", async () => {
    await runDownloadAndInstall();
  });

  document.querySelector("#update-open-page-btn")?.addEventListener("click", async () => {
    const pageUrl = updateState.result?.releasePageUrl;
    if (!pageUrl) return;
    try {
      await invoke("open_external_url", { url: pageUrl });
    } catch (err) {
      updateState.error = String(err);
      rerenderPreservingScroll();
    }
  });

  document.querySelectorAll<HTMLElement>("[data-resolve-uuid]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const uuid = btn.dataset.resolveUuid;
      const keepProviderId = btn.dataset.resolveProvider;
      if (uuid && keepProviderId) {
        await callCommand("resolve_uuid_conflict", { keepProviderId, uuid });
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-copy-cookie-uuid]").forEach((button) => {
    let feedbackTimer: number | undefined;
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      const uuid = button.dataset.copyCookieUuid;
      if (!uuid) return;
      const copyKey = `${provider.id}:${uuid}`;
      if (copyingCookies.has(copyKey)) return;
      copyingCookies.add(copyKey);
      window.clearTimeout(feedbackTimer);
      button.classList.remove("copied");
      button.dataset.copyLabel = "复制中…";
      try {
        await invoke<void>("copy_account_cookie", { providerId: provider.id, uuid });
        button.dataset.copyLabel = "已复制登录凭证";
        button.classList.add("copied");
        feedbackTimer = window.setTimeout(() => {
          button.classList.remove("copied");
          button.dataset.copyLabel = "复制登录凭证";
        }, 1800);
      } catch (err) {
        button.dataset.copyLabel = "复制登录凭证";
        if (snapshot?.selectedProviderId === provider.id) {
          snapshot = { ...snapshot, notice: friendlyError(err) };
          rerenderPreservingScroll();
        }
      } finally {
        copyingCookies.delete(copyKey);
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-reload-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.reloadUuid;
      if (!uuid) return;
      const isActive =
        snapshot?.activeAccount?.providerId === provider.id &&
        snapshot?.activeAccount?.uuid === uuid;
      const optimistic = isActive ? { providerId: provider.id, uuid } : null;
      await callCommand("reload_account", { providerId: provider.id, uuid }, optimistic);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-relogin-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.reloginUuid;
      if (!uuid) return;
      await callCommand(
        "clear_account_data",
        { providerId: provider.id, uuid },
        { providerId: provider.id, uuid }
      );
    });
  });

  document.querySelectorAll<HTMLElement>("[data-rename-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.renameUuid;
      const acc = state.accounts.find((a) => a.providerId === provider.id && a.uuid === uuid);
      if (acc) {
        await setModal({
          kind: "rename",
          account: acc,
          draft: acc.autoAlias ? "" : acc.alias,
          proxyDraft: acc.proxyUrl ?? "",
          timezoneDraft: acc.timezone ?? "",
          cookieDraft: "",
        });
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-remove-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.removeUuid;
      const acc = state.accounts.find((a) => a.providerId === provider.id && a.uuid === uuid);
      if (acc) {
        await setModal({ kind: "remove", account: acc });
      }
    });
  });

  document.querySelectorAll<HTMLElement>(".row-ops").forEach((ops) => {
    ops.addEventListener("click", (ev) => {
      ev.stopPropagation();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-move-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (modal.kind !== "none" || state.conflicts.length > 0) return;
      const uuid = btn.dataset.moveUuid;
      const dir = btn.dataset.moveDir;
      if (!uuid || (dir !== "up" && dir !== "down")) return;
      const ordered = state.accounts
        .filter((a) => a.providerId === provider.id)
        .map((a) => a.uuid);
      const idx = ordered.indexOf(uuid);
      if (idx === -1) return;
      const targetIdx = dir === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= ordered.length) return;
      [ordered[idx], ordered[targetIdx]] = [ordered[targetIdx], ordered[idx]];
      await callCommand("reorder_accounts", {
        providerId: provider.id,
        orderedUuids: ordered,
      });
    });
  });

  document.querySelectorAll<HTMLElement>("[data-switch-uuid]").forEach((row) => {
    row.addEventListener("dragstart", (ev) => {
      if (isMobilePlatform(state.platform) || modal.kind !== "none" || state.conflicts.length > 0 || busy) {
        ev.preventDefault();
        return;
      }
      const uuid = row.dataset.switchUuid;
      if (!uuid) {
        ev.preventDefault();
        return;
      }
      draggingAccountUuid = uuid;
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", uuid);
      }
      requestAnimationFrame(() => row.classList.add("dragging"));
    });

    row.addEventListener("dragover", (ev) => {
      if (!draggingAccountUuid) return;
      const targetUuid = row.dataset.switchUuid;
      if (!targetUuid || targetUuid === draggingAccountUuid) return;
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = "move";
      }
      const rect = row.getBoundingClientRect();
      const insertBefore = ev.clientY < rect.top + rect.height / 2;
      row.classList.toggle("drag-over-top", insertBefore);
      row.classList.toggle("drag-over-bottom", !insertBefore);
    });

    row.addEventListener("dragleave", (ev) => {
      if (row.contains(ev.relatedTarget as Node | null)) return;
      row.classList.remove("drag-over-top", "drag-over-bottom");
    });

    row.addEventListener("drop", async (ev) => {
      if (!draggingAccountUuid) return;
      ev.preventDefault();
      ev.stopPropagation();
      const srcUuid = draggingAccountUuid;
      const targetUuid = row.dataset.switchUuid;
      const insertBefore = row.classList.contains("drag-over-top");
      row.classList.remove("drag-over-top", "drag-over-bottom");
      if (!targetUuid || targetUuid === srcUuid) return;
      const ordered = state.accounts
        .filter((a) => a.providerId === provider.id)
        .map((a) => a.uuid);
      const fromIdx = ordered.indexOf(srcUuid);
      if (fromIdx === -1) return;
      ordered.splice(fromIdx, 1);
      const toIdx = ordered.indexOf(targetUuid);
      if (toIdx === -1) return;
      ordered.splice(insertBefore ? toIdx : toIdx + 1, 0, srcUuid);
      draggingAccountUuid = null;
      await callCommand("reorder_accounts", {
        providerId: provider.id,
        orderedUuids: ordered,
      });
    });

    row.addEventListener("dragend", () => {
      draggingAccountUuid = null;
      document
        .querySelectorAll<HTMLElement>(".account-row.dragging, .account-row.drag-over-top, .account-row.drag-over-bottom")
        .forEach((el) => {
          el.classList.remove("dragging", "drag-over-top", "drag-over-bottom");
        });
    });

    row.addEventListener("click", async () => {
      if (modal.kind !== "none" || state.conflicts.length > 0) return;
      const uuid = row.dataset.switchUuid;
      if (!uuid) return;
      if (
        state.activeAccount?.providerId === provider.id &&
        state.activeAccount?.uuid === uuid &&
        !isMobilePlatform(state.platform)
      ) {
        return;
      }
      const alreadyWarm = state.warmAccounts.some(
        (k) => k.providerId === provider.id && k.uuid === uuid
      );
      await callCommand(
        "switch_account",
        { providerId: provider.id, uuid },
        alreadyWarm ? null : { providerId: provider.id, uuid }
      );
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-shortcut-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || modal.saving) return;
      modal.globalShortcut = btn.dataset.shortcutPreset ?? "";
      modal.error = undefined;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-timezone-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if ((modal.kind !== "add" && modal.kind !== "rename") || modal.saving) return;
      modal.timezoneDraft = btn.dataset.timezonePreset ?? "";
      modal.error = undefined;
      render();
    });
  });

  document.querySelector("#proxy-test-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "add" && currentModal.kind !== "rename") return;
    if (currentModal.saving || currentModal.proxyTesting) return;
    const pid =
      currentModal.kind === "add" ? currentModal.providerId : currentModal.account.providerId;
    currentModal.proxyTesting = true;
    currentModal.proxyTestResult = null;
    currentModal.error = undefined;
    render();
    try {
      const res = await invoke<ProxyTestResult>("test_account_proxy", {
        providerId: pid,
        proxyUrl: currentModal.proxyDraft.trim(),
      });
      if (modal === currentModal) {
        currentModal.proxyTestResult = res;
      }
    } catch (err) {
      if (modal === currentModal) {
        currentModal.error = String(err);
      }
    } finally {
      currentModal.proxyTesting = false;
      if (modal === currentModal) {
        render();
      }
    }
  });

  document.querySelector("#modal-clear-data-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "rename" || currentModal.saving) return;
    if (!currentModal.confirmClear) {
      currentModal.confirmClear = true;
      render();
      return;
    }
    currentModal.error = undefined;
    currentModal.saving = true;
    render();
    let cleared = false;
    try {
      cleared = await callCommand("clear_account_data", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
      });
    } finally {
      currentModal.saving = false;
      if (modal === currentModal && !cleared) {
        currentModal.confirmClear = false;
        render();
      }
    }
    if (cleared && modal === currentModal) {
      await setModal({ kind: "none" });
    }
  });

  document.querySelector<HTMLInputElement>("#modal-tray-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.minimizeToTray = (ev.currentTarget as HTMLInputElement).checked;
    }
  });

  document.querySelector<HTMLInputElement>("#modal-auto-approve-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.autoApprove = (ev.currentTarget as HTMLInputElement).checked;
    }
  });

  document.querySelector<HTMLInputElement>("#modal-isolate-proxy-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.isolateSameProxyKeepAlive = (ev.currentTarget as HTMLInputElement).checked;
    }
  });

  document.querySelector<HTMLInputElement>("#modal-sync-interval-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      modal.silentSyncIntervalMins = Number.isFinite(parsed)
        ? Math.min(120, Math.max(0, parsed))
        : 0;
    }
  });

  document.querySelectorAll<HTMLElement>("[data-sync-interval-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || modal.saving) return;
      const parsed = Number.parseInt(btn.dataset.syncIntervalPreset ?? "15", 10);
      modal.silentSyncIntervalMins = Number.isFinite(parsed)
        ? Math.min(120, Math.max(0, parsed))
        : 15;
      const input = document.querySelector<HTMLInputElement>("#modal-sync-interval-input");
      if (input) input.value = String(modal.silentSyncIntervalMins);
    });
  });

  document.querySelector<HTMLTextAreaElement>("#modal-cookie-import-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "add" || modal.kind === "rename") {
      modal.cookieDraft = (ev.currentTarget as HTMLTextAreaElement).value;
      if (modal.error) {
        modal.error = undefined;
        document.querySelector("#modal-error-box")?.remove();
      }
    }
  });

  document.querySelector("#modal-import-cookie-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "rename" || currentModal.saving || currentModal.cookieImporting) return;
    const raw = (currentModal.cookieDraft ?? "").trim();
    if (!raw) {
      currentModal.error = "请先粘贴要导入的登录凭证内容";
      render();
      return;
    }
    currentModal.error = undefined;
    currentModal.saving = true;
    currentModal.cookieImporting = true;
    render();
    let imported = false;
    try {
      imported = await callCommand("import_account_cookies", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
        rawCookies: raw,
      });
    } finally {
      currentModal.saving = false;
      currentModal.cookieImporting = false;
      if (modal === currentModal && !imported) {
        render();
      }
    }
    if (imported && modal === currentModal) {
      await setModal({ kind: "none" });
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-group-member]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "group" || modal.saving) return;
      const pid = btn.dataset.memberProvider;
      const uuid = btn.dataset.memberUuid;
      if (!pid || !uuid) return;
      const idx = modal.selectedMembers.findIndex(
        (m) => m.providerId === pid && m.uuid === uuid
      );
      let nowChecked = false;
      if (idx >= 0) {
        modal.selectedMembers.splice(idx, 1);
        nowChecked = false;
      } else {
        if (modal.selectedMembers.length >= 30) {
          modal.error = "单个群聊最多支持 30 个成员";
          rerenderPreservingScroll();
          return;
        }
        modal.selectedMembers.push({ providerId: pid, uuid });
        nowChecked = true;
      }
      modal.error = undefined;
      btn.classList.toggle("selected", nowChecked);
      const checkBoxEl = btn.querySelector<HTMLElement>(".group-check-box");
      if (checkBoxEl) {
        checkBoxEl.textContent = nowChecked ? "✓" : "";
      }
      const hintEl = document.querySelector<HTMLElement>("#modal-group-hint");
      if (hintEl) {
        const isMobile = isMobilePlatform(state.platform);
        const extCount = (state.externalAgents ?? []).filter(
          (e) => !isMobile || e.kind !== "local_cli"
        ).length;
        const eligibleCount =
          state.accounts.filter((a) => isAccountGroupEligible(state, a)).length + extCount;
        const ineligibleCount = state.accounts.length + extCount - eligibleCount;
        hintEl.textContent = formatGroupPickerHint(
          eligibleCount,
          ineligibleCount,
          modal.selectedMembers.length,
          true,
          isMobile
        );
      }
      const confirmBtn = document.querySelector<HTMLButtonElement>("#modal-confirm-btn");
      if (confirmBtn) {
        confirmBtn.disabled = modal.selectedMembers.length === 0;
      }
      document.querySelector("#modal-error-box")?.remove();
    });
  });

  const commitKnowledgeSkillDraft = (
    kModal: Extract<ModalMode, { kind: "group-knowledge" }>
  ): boolean => {
    const name = kModal.skillNameDraft.trim();
    const desc = kModal.skillDescDraft.trim();
    const content = kModal.skillContentDraft.trim();
    if (!name || !content) {
      kModal.error = !name ? "请填写技能名称" : "请填写技能指令内容";
      return false;
    }
    if (kModal.editingSkillId) {
      const idx = kModal.skillsDraft.findIndex((s) => s.id === kModal.editingSkillId);
      if (idx >= 0) {
        kModal.skillsDraft[idx] = {
          ...kModal.skillsDraft[idx],
          name,
          description: desc,
          content,
        };
      }
    } else {
      if (kModal.skillsDraft.length >= 30) {
        kModal.error = "单个群聊最多支持 30 个共享技能";
        return false;
      }
      kModal.skillsDraft.push({
        id: `skill_${Date.now()}_${kModal.skillsDraft.length}`,
        name,
        description: desc,
        content,
        enabled: true,
      });
    }
    kModal.skillNameDraft = "";
    kModal.skillDescDraft = "";
    kModal.skillContentDraft = "";
    kModal.editingSkillId = null;
    kModal.error = undefined;
    return true;
  };

  document.querySelectorAll<HTMLButtonElement>("[data-knowledge-tab]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "group-knowledge" || modal.saving) return;
      const nextTab = btn.dataset.knowledgeTab as
        | "context"
        | "skills"
        | "roles"
        | "adapters"
        | undefined;
      if (nextTab && modal.tab !== nextTab) {
        modal.tab = nextTab;
        modal.error = undefined;
        render();
        if (nextTab === "adapters" && !modal.adaptersLoaded) {
          const currentModal = modal;
          try {
            const snap = await invoke<SiteAdaptersSnapshot>("get_site_adapters");
            if (modal === currentModal) {
              currentModal.adaptersSnap = snap;
              currentModal.adaptersJsonDraft = snap.overrideJson ?? "";
              currentModal.adaptersLoaded = true;
              render();
            }
          } catch (err) {
            if (modal === currentModal) {
              currentModal.error = String(err);
              currentModal.adaptersLoaded = true;
              render();
            }
          }
        }
      }
    });
  });

  const contextInputEl = document.querySelector<HTMLTextAreaElement>("#modal-group-context-input");
  contextInputEl?.addEventListener("input", () => {
    if (modal.kind !== "group-knowledge") return;
    modal.contextDraft = contextInputEl.value;
    const countEl = document.querySelector<HTMLElement>("#modal-group-context-count");
    if (countEl) {
      countEl.textContent = String(contextInputEl.value.length);
    }
    if (modal.error) {
      modal.error = undefined;
      document.querySelector("#modal-error-box")?.remove();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-add-skill-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "group-knowledge" || modal.saving) return;
      const idx = Number(btn.dataset.addSkillPreset ?? "-1");
      const preset = GROUP_SKILL_PRESETS[idx];
      if (!preset) return;
      if (modal.skillsDraft.some((s) => s.name === preset.name)) return;
      if (modal.skillsDraft.length >= 30) {
        modal.error = "单个群聊最多支持 30 个共享技能";
        render();
        return;
      }
      modal.skillsDraft.push({
        id: `skill_${Date.now()}_${idx}`,
        name: preset.name,
        description: preset.description,
        content: preset.content,
        enabled: true,
      });
      modal.error = undefined;
      render();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-toggle-skill-id]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (modal.kind !== "group-knowledge" || modal.saving) return;
      const sid = cb.dataset.toggleSkillId;
      const target = modal.skillsDraft.find((s) => s.id === sid);
      if (target) {
        target.enabled = cb.checked;
        modal.error = undefined;
        render();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-edit-skill-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "group-knowledge" || modal.saving) return;
      const sid = btn.dataset.editSkillId;
      const target = modal.skillsDraft.find((s) => s.id === sid);
      if (!target) return;
      modal.editingSkillId = target.id;
      modal.skillNameDraft = target.name;
      modal.skillDescDraft = target.description;
      modal.skillContentDraft = target.content;
      modal.error = undefined;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-delete-skill-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "group-knowledge" || modal.saving) return;
      const sid = btn.dataset.deleteSkillId;
      modal.skillsDraft = modal.skillsDraft.filter((s) => s.id !== sid);
      if (modal.editingSkillId === sid) {
        modal.editingSkillId = null;
        modal.skillNameDraft = "";
        modal.skillDescDraft = "";
        modal.skillContentDraft = "";
      }
      modal.error = undefined;
      render();
    });
  });

  document
    .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      "#modal-skill-name-input, #modal-skill-desc-input, #modal-skill-content-input"
    )
    .forEach((el) => {
      el.addEventListener("input", () => {
        if (modal.kind !== "group-knowledge") return;
        if (el.id === "modal-skill-name-input") modal.skillNameDraft = el.value;
        else if (el.id === "modal-skill-desc-input") modal.skillDescDraft = el.value;
        else modal.skillContentDraft = el.value;
        if (modal.error) {
          modal.error = undefined;
          document.querySelector("#modal-error-box")?.remove();
        }
      });
    });

  document.querySelector("#modal-skill-save-btn")?.addEventListener("click", () => {
    if (modal.kind !== "group-knowledge" || modal.saving) return;
    commitKnowledgeSkillDraft(modal);
    render();
  });

  document.querySelector("#modal-skill-cancel-edit-btn")?.addEventListener("click", () => {
    if (modal.kind !== "group-knowledge" || modal.saving) return;
    modal.editingSkillId = null;
    modal.skillNameDraft = "";
    modal.skillDescDraft = "";
    modal.skillContentDraft = "";
    modal.error = undefined;
    render();
  });

  document.querySelectorAll<HTMLInputElement>("[data-role-provider]").forEach((input) => {
    input.addEventListener("input", () => {
      if (modal.kind !== "group-knowledge") return;
      const pid = input.dataset.roleProvider;
      const uuid = input.dataset.roleUuid;
      if (!pid || !uuid) return;
      const key: AccountKey = { providerId: pid, uuid };
      const existing = modal.rolesDraft.find((r) => sameAccountKey(r.member, key));
      if (existing) {
        existing.role = input.value;
      } else {
        modal.rolesDraft.push({ member: key, role: input.value });
      }
      if (modal.error) {
        modal.error = undefined;
        document.querySelector("#modal-error-box")?.remove();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-reset-thread-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "group-knowledge" || modal.saving) return;
      const providerId = btn.dataset.resetThreadProvider;
      const uuid = btn.dataset.resetThreadUuid;
      if (!providerId || !uuid) return;
      const currentModal = modal;
      currentModal.saving = true;
      currentModal.error = undefined;
      render();
      try {
        await callCommand("reset_group_thread_binding", {
          groupId: currentModal.group.id,
          member: { providerId, uuid },
        });
      } finally {
        currentModal.saving = false;
        render();
      }
    });
  });

  const adaptersJsonEl = document.querySelector<HTMLTextAreaElement>("#modal-adapters-json-input");
  adaptersJsonEl?.addEventListener("input", () => {
    if (modal.kind !== "group-knowledge") return;
    modal.adaptersJsonDraft = adaptersJsonEl.value;
    if (modal.error) {
      modal.error = undefined;
      document.querySelector("#modal-error-box")?.remove();
    }
  });

  document.querySelector("#modal-adapters-reset-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "group-knowledge" || modal.saving) return;
    const currentModal = modal;
    currentModal.saving = true;
    currentModal.error = undefined;
    render();
    try {
      const snap = await invoke<SiteAdaptersSnapshot>("reset_site_adapter_overrides");
      if (modal === currentModal) {
        currentModal.adaptersSnap = snap;
        currentModal.adaptersJsonDraft = snap.overrideJson ?? "";
      }
    } catch (err) {
      if (modal === currentModal) {
        currentModal.error = String(err);
      }
    } finally {
      currentModal.saving = false;
      render();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-ext-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "external-agents" || modal.saving) return;
      const nextKind = btn.dataset.extKind as ExternalAgentKind | undefined;
      if (nextKind && modal.formKind !== nextKind) {
        modal.formKind = nextKind;
        modal.error = undefined;
        render();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-ext-preset-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "external-agents" || modal.saving) return;
      const idx = Number(btn.dataset.extPresetIdx ?? "-1");
      const preset = EXTERNAL_AGENT_PRESETS[idx];
      if (!preset) return;
      modal.formKind = preset.kind;
      modal.nameDraft = preset.name;
      modal.baseUrlDraft = preset.baseUrl ?? "";
      modal.modelDraft = preset.model ?? "";
      modal.commandDraft = preset.command ?? "";
      modal.argsDraft = preset.args ?? "";
      modal.error = undefined;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-edit-ext-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "external-agents" || modal.saving) return;
      const eid = btn.dataset.editExtId;
      const ext = (state.externalAgents ?? []).find((a) => a.id === eid);
      if (!ext) return;
      modal.editingId = ext.id;
      modal.formKind = ext.kind;
      modal.nameDraft = ext.name;
      modal.baseUrlDraft = ext.baseUrl;
      modal.apiKeyDraft = ext.apiKey;
      modal.modelDraft = ext.model;
      modal.commandDraft = ext.command;
      modal.argsDraft = ext.args.join(" ");
      modal.workdirDraft = ext.workdir ?? "";
      modal.error = undefined;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-delete-ext-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "external-agents" || modal.saving) return;
      const eid = btn.dataset.deleteExtId;
      if (!eid) return;
      const currentModal = modal;
      currentModal.saving = true;
      currentModal.error = undefined;
      render();
      try {
        const deleted = await callCommand("delete_external_agent", { id: eid });
        if (deleted && modal === currentModal && currentModal.editingId === eid) {
          currentModal.editingId = null;
          currentModal.nameDraft = "";
          currentModal.baseUrlDraft = "";
          currentModal.apiKeyDraft = "";
          currentModal.modelDraft = "";
          currentModal.commandDraft = "";
          currentModal.argsDraft = "";
          currentModal.workdirDraft = "";
        }
      } finally {
        currentModal.saving = false;
        render();
      }
    });
  });

  document.querySelector("#ext-agent-cancel-edit-btn")?.addEventListener("click", () => {
    if (modal.kind !== "external-agents" || modal.saving) return;
    modal.editingId = null;
    modal.nameDraft = "";
    modal.baseUrlDraft = "";
    modal.apiKeyDraft = "";
    modal.modelDraft = "";
    modal.commandDraft = "";
    modal.argsDraft = "";
    modal.workdirDraft = "";
    modal.error = undefined;
    render();
  });

  document
    .querySelectorAll<HTMLInputElement>(
      "#ext-agent-name-input, #ext-agent-url-input, #ext-agent-key-input, #ext-agent-model-input, #ext-agent-cmd-input, #ext-agent-args-input, #ext-agent-workdir-input"
    )
    .forEach((input) => {
      input.addEventListener("input", () => {
        if (modal.kind !== "external-agents") return;
        if (input.id === "ext-agent-name-input") modal.nameDraft = input.value;
        else if (input.id === "ext-agent-url-input") modal.baseUrlDraft = input.value;
        else if (input.id === "ext-agent-key-input") modal.apiKeyDraft = input.value;
        else if (input.id === "ext-agent-model-input") modal.modelDraft = input.value;
        else if (input.id === "ext-agent-cmd-input") modal.commandDraft = input.value;
        else if (input.id === "ext-agent-args-input") modal.argsDraft = input.value;
        else if (input.id === "ext-agent-workdir-input") modal.workdirDraft = input.value;
        if (modal.error) {
          modal.error = undefined;
          document.querySelector("#modal-error-box")?.remove();
        }
      });
    });

  document.querySelector("#ext-agent-save-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "external-agents" || modal.saving) return;
    const currentModal = modal;
    currentModal.saving = true;
    currentModal.error = undefined;
    render();
    try {
      const args = currentModal.argsDraft.trim()
        ? currentModal.argsDraft.trim().split(/\s+/)
        : [];
      const saved = await callCommand("upsert_external_agent", {
        id: currentModal.editingId,
        kind: currentModal.formKind,
        name: currentModal.nameDraft.trim(),
        baseUrl: currentModal.baseUrlDraft.trim(),
        apiKey: currentModal.apiKeyDraft.trim(),
        model: currentModal.modelDraft.trim(),
        command: currentModal.commandDraft.trim(),
        args,
        workdir: currentModal.workdirDraft.trim() || null,
      });
      if (saved && modal === currentModal) {
        currentModal.editingId = null;
        currentModal.nameDraft = "";
        currentModal.baseUrlDraft = "";
        currentModal.apiKeyDraft = "";
        currentModal.modelDraft = "";
        currentModal.commandDraft = "";
        currentModal.argsDraft = "";
        currentModal.workdirDraft = "";
      }
    } finally {
      currentModal.saving = false;
      render();
    }
  });

  document
    .querySelectorAll<HTMLInputElement>(
      "#modal-alias-input, #modal-proxy-input, #modal-timezone-input, #modal-shortcut-input, #modal-group-name-input, #modal-custom-name-input, #modal-custom-url-input"
    )
    .forEach((input) => {
      input.addEventListener("input", () => {
        if (modal.kind === "add" || modal.kind === "rename") {
          if (input.id === "modal-proxy-input") {
            modal.proxyDraft = input.value;
            modal.proxyTestResult = null;
            document.querySelector("#proxy-test-result")?.remove();
          } else if (input.id === "modal-timezone-input") {
            modal.timezoneDraft = input.value;
          } else if (input.id === "modal-custom-name-input" && modal.kind === "add") {
            modal.customNameDraft = input.value;
          } else if (input.id === "modal-custom-url-input" && modal.kind === "add") {
            modal.customUrlDraft = input.value;
          } else {
            modal.draft = input.value;
          }
          if (modal.error) {
            modal.error = undefined;
            document.querySelector("#modal-error-box")?.remove();
          }
        } else if (modal.kind === "group") {
          modal.nameDraft = input.value;
          if (modal.error) {
            modal.error = undefined;
            document.querySelector("#modal-error-box")?.remove();
          }
        } else if (modal.kind === "settings") {
          modal.globalShortcut = input.value;
          if (modal.error) {
            modal.error = undefined;
            document.querySelector("#modal-error-box")?.remove();
          }
        }
      });
      input.addEventListener("keydown", async (ev) => {
        if (ev.key === "Enter" && !ev.isComposing) {
          ev.preventDefault();
          document.querySelector<HTMLButtonElement>("#modal-confirm-btn")?.click();
        } else if (ev.key === "Escape") {
          if (
            (modal.kind === "add" ||
              modal.kind === "rename" ||
              modal.kind === "group" ||
              modal.kind === "settings") &&
            modal.saving
          ) {
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          await setModal({ kind: "none" });
        }
      });
    });


  document.querySelector("#modal-cancel-btn")?.addEventListener("click", async () => {
    if (modal.kind === "update" && updateState.installing) return;
    // 暂不更新：记住这个版本，静默检查不再重复弹窗；手动点「新版本」仍可更新。
    if (modal.kind === "update" && updateState.result?.hasUpdate) {
      updateState.notifiedVersion = updateState.result.latestVersion;
      try {
        localStorage.setItem(
          "zhiqun_update_dismissed_version",
          updateState.result.latestVersion
        );
      } catch {}
    }
    if (
      modal.kind === "sync" &&
      (modal.lanShareBusy ||
        modal.lanPullBusy ||
        modal.lanScanBusy ||
        modal.fileExportBusy ||
        modal.fileImportBusy)
    ) {
      return;
    }
    if (
      (modal.kind === "add" ||
        modal.kind === "rename" ||
        modal.kind === "group" ||
        modal.kind === "group-knowledge" ||
        modal.kind === "external-agents" ||
        modal.kind === "settings") &&
      modal.saving
    ) {
      return;
    }
    await setModal({ kind: "none" });
  });

  document.querySelector("#modal-confirm-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind === "add" || currentModal.kind === "rename") {
      if (currentModal.saving) return;
      const supportsProxy = supportsAccountProxy(state.platform);
      // 直接读输入框现值：安卓输入法/自动填充时 input 事件可能没同步到 draft，
      // 只读 draft 会把已填内容当空，像点了没反应。
      const domVal = (id: string) =>
        document.querySelector<HTMLInputElement>(id)?.value;
      if (currentModal.kind === "add") {
        const cn = domVal("#modal-custom-name-input");
        const cu = domVal("#modal-custom-url-input");
        if (cn !== undefined) currentModal.customNameDraft = cn;
        if (cu !== undefined) currentModal.customUrlDraft = cu;
      }
      const domAlias = domVal("#modal-alias-input");
      if (domAlias !== undefined) currentModal.draft = domAlias;
      const alias = currentModal.draft.trim();
      const proxyUrl = supportsProxy ? currentModal.proxyDraft.trim() : undefined;
      const timezone = currentModal.timezoneDraft.trim();
      currentModal.error = undefined;
      currentModal.saving = true;
      render();
      let saved = false;
      try {
        const rawCookies = (currentModal.cookieDraft ?? "").trim();
        if (currentModal.kind === "add") {
          const choice = currentModal.platformChoice ?? currentModal.providerId;
          const preset = PLATFORM_PRESETS.find((preset) => preset.id === choice);
          const savedEntry = state.providers.find(
            (prov) => canonicalProviderId(prov.id) === canonicalProviderId(choice)
          )?.entryUrl;
          // 入口为空禁止直接添加账号，必须走填网址流程；已填过则直接加账号。
          const needsCustom =
            choice === "__custom__" || (preset !== undefined && !preset.entryUrl && !savedEntry);
          if (needsCustom) {
            const customName = (currentModal.customNameDraft ?? "").trim();
            let customUrl = (currentModal.customUrlDraft ?? "").trim();
            // 没写协议头自动补 https://，别让用户填了域名还被拒像没反应。
            if (customUrl && !/^[a-z][a-z0-9+.-]*:\/\//i.test(customUrl)) {
              customUrl = `https://${customUrl}`;
              currentModal.customUrlDraft = customUrl;
            }
            if (!customName || !customUrl) {
              currentModal.error = !customName
                ? "请填写平台名称（例如：我的智能体）"
                : "请填写 Agent 网址（例如：https://example.com/chat）";
              saved = false;
              currentModal.saving = false;
              render();
              document
                .querySelector("#modal-error-box")
                ?.scrollIntoView({ block: "center", behavior: "smooth" });
              return;
            }
            if (!customUrl.startsWith("https://")) {
              currentModal.error = "网址必须以 https:// 开头，请改成 https 地址";
              saved = false;
              currentModal.saving = false;
              render();
              document.querySelector("#modal-error-box")?.scrollIntoView({ block: "center", behavior: "smooth" });
              return;
            }
            if (canonicalProviderId(choice) === "deepseek-harness" && !customUrl.startsWith("https://")) {
              currentModal.error = "DSH 请填隧道映射的 https 地址，不要把 dsh web 裸奔公网";
              saved = false;
              currentModal.saving = false;
              render();
              return;
            }
            const slug = choice === "__custom__"
              ? customName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || `agent-${Date.now().toString(36)}`
              : canonicalProviderId(choice);
            // slug 冲突禁止覆盖内置/预设平台，提示换名（DSH 自部署同 id 补入口除外）。
            const reservedSlugs = new Set([
              ...PLATFORM_PRESETS.filter((preset) => preset.entryUrl).map((preset) => preset.id),
              "api",
              "cli",
              "generic",
            ]);
            if (choice === "__custom__" && reservedSlugs.has(slug)) {
              currentModal.error = `平台名称「${customName}」与内置平台冲突，不能覆盖预设，请换一个名称`;
              saved = false;
              currentModal.saving = false;
              render();
              return;
            }
            const okCustom = await callCommand("upsert_custom_provider", {
              id: slug,
              name: customName,
              entryUrl: customUrl,
            });
            if (!okCustom) {
              currentModal.saving = false;
              render();
              return;
            }
            if (choice === "__custom__") {
              try {
                const map = customProviderRegions();
                map[slug] = currentModal.regionDraft ?? "domestic";
                localStorage.setItem(CUSTOM_REGION_KEY, JSON.stringify(map));
              } catch { /* 忽略 */ }
            }
            currentModal.providerId = slug;
          } else if (preset) {
            currentModal.providerId = preset.id;
          }
        }
        saved = currentModal.kind === "add"
          ? await callCommand("add_account", {
            providerId: currentModal.providerId,
            alias,
            proxyUrl,
            timezone,
            rawCookies: rawCookies || undefined,
          })
          : await callCommand("rename_account", {
            providerId: currentModal.account.providerId,
            uuid: currentModal.account.uuid,
            alias,
            proxyUrl,
            timezone,
          });
      } finally {
        currentModal.saving = false;
        if (modal === currentModal && !saved) {
          render();
        }
      }
      if (saved && modal === currentModal) {
        await setModal({ kind: "none" });
      }
    } else if (currentModal.kind === "settings") {
      if (currentModal.saving) return;
      currentModal.error = undefined;
      currentModal.saving = true;
      render();
      let saved = false;
      try {
        saved = await callCommand("update_app_settings", {
          minimizeToTray: currentModal.minimizeToTray,
          globalShortcut: currentModal.globalShortcut.trim(),
          autoApprove: currentModal.autoApprove,
          isolateSameProxyKeepAlive: currentModal.isolateSameProxyKeepAlive,
          silentSyncIntervalMins: currentModal.silentSyncIntervalMins,
        });
      } finally {
        currentModal.saving = false;
        if (modal === currentModal && !saved) {
          render();
        }
      }
      if (saved && modal === currentModal) {
        await setModal({ kind: "none" });
      }
    } else if (currentModal.kind === "group") {
      if (currentModal.saving) return;
      currentModal.error = undefined;
      currentModal.saving = true;
      render();
      let saved = false;
      try {
        if (currentModal.group) {
          saved = await callCommand("update_group_chat", {
            groupId: currentModal.group.id,
            name: currentModal.nameDraft.trim(),
            members: currentModal.selectedMembers,
          });
        } else {
          viewMode = "groups";
          mobileGroupPane = "chat";
          forceGroupScrollBottom = true;
          saved = await callCommand("create_group_chat", {
            name: currentModal.nameDraft.trim(),
            members: currentModal.selectedMembers,
          });
        }
      } finally {
        currentModal.saving = false;
        if (modal === currentModal && !saved) {
          render();
        }
      }
      if (saved && modal === currentModal) {
        await setModal({ kind: "none" });
      }
    } else if (currentModal.kind === "group-knowledge") {
      if (currentModal.saving) return;
      if (currentModal.tab === "adapters") {
        currentModal.saving = true;
        currentModal.error = undefined;
        render();
        let saved = false;
        try {
          const snap = await invoke<SiteAdaptersSnapshot>("save_site_adapter_overrides", {
            rawJson: currentModal.adaptersJsonDraft,
          });
          if (modal === currentModal) {
            currentModal.adaptersSnap = snap;
            currentModal.adaptersJsonDraft = snap.overrideJson ?? "";
            saved = true;
          }
        } catch (err) {
          if (modal === currentModal) {
            currentModal.error = String(err);
          }
        } finally {
          currentModal.saving = false;
          if (modal === currentModal && !saved) {
            render();
          }
        }
        if (saved && modal === currentModal) {
          await setModal({ kind: "none" });
        }
        return;
      }
      if (currentModal.skillNameDraft.trim() || currentModal.skillContentDraft.trim()) {
        if (!commitKnowledgeSkillDraft(currentModal)) {
          render();
          return;
        }
      }
      currentModal.saving = true;
      currentModal.error = undefined;
      render();
      let saved = false;
      try {
        saved = await callCommand("update_group_knowledge", {
          groupId: currentModal.group.id,
          sharedContext: currentModal.contextDraft.trim(),
          sharedSkills: currentModal.skillsDraft,
          memberRoles: currentModal.rolesDraft
            .map((r) => ({ member: r.member, role: r.role.trim() }))
            .filter((r) => r.role.length > 0),
        });
      } finally {
        currentModal.saving = false;
        if (modal === currentModal && !saved) {
          render();
        }
      }
      if (saved && modal === currentModal) {
        await setModal({ kind: "none" });
      }
    } else if (currentModal.kind === "delete-group") {
      await setModal({ kind: "none" });
      await callCommand("delete_group_chat", { groupId: currentModal.group.id });
    } else if (currentModal.kind === "remove") {
      await setModal({ kind: "none" });
      await callCommand("remove_account", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
      });
    }
  });
}

function groupModalVisualSignature(s: ManagerSnapshot): string {
  return JSON.stringify({
    selectedProviderId: s.selectedProviderId,
    activeGroupId: s.activeGroupId,
    notice: s.notice,
    conflicts: s.conflicts,
    providers: s.providers.map((p) => [p.id, p.enabled, p.shortName]),
    accounts: s.accounts.map((a) => [
      a.providerId,
      a.uuid,
      a.alias,
      a.authState,
      a.avatarUrl,
      a.cookieExpiresAtMs,
      a.cookieSessionOnly,
    ]),
    accountErrors: s.accountErrors,
    externalAgents: (s.externalAgents ?? []).map((e) => [
      e.id,
      e.kind,
      e.name,
      e.model,
      e.command,
    ]),
    groupChats: s.groupChats.map((g) => {
      const lastMsg = g.messages[g.messages.length - 1];
      return [
        g.id,
        g.name,
        g.members.length,
        g.messages.length,
        lastMsg ? [lastMsg.id, lastMsg.status, lastMsg.content.length] : null,
      ];
    }),
  });
}

let lastGroupViewSignature = "";
function groupViewSignature(s: ManagerSnapshot): string {
  const g = s.groupChats.find((x) => x.id === s.activeGroupId);
  return JSON.stringify([
    s.notice, s.activeGroupId, s.switchingAccount, s.modalActive,
    s.accounts.map((a) => [a.providerId, a.uuid, a.alias, a.authState]),
    (s.accountErrors ?? []).map((e) => [e.providerId, e.uuid, e.message]),
    s.groupChats.map((x) => [x.id, x.name, x.members.length]),
    Date.now() < allProbeInFlightUntil,
    [...probeInFlightUntilByProvider.entries()].filter(([,until])=>Date.now()<until).map(([id])=>id).sort(),
    g ? [g.name, g.workflowMode, g.captain, g.members, (g.threadBindings ?? []).length,
      g.messages.slice(-35).map((m) => [m.id, m.status, m.content.length, m.stageLabel ?? "", m.content.slice(-24)])] : null,
  ]);
}
let lastSnapshotRenderAt = 0;
let snapshotRenderTimer: number | null = null;
async function bootstrap(): Promise<void> {
  await listen<ManagerSnapshot>("manager-state-changed", (event) => {
    const prevSnapshot = snapshot;
    noteCompatNotice(event.payload);
    const nextSnapshot = suppressProbeNotice(event.payload);
    if (
      modal.kind === "group" &&
      !modal.saving &&
      prevSnapshot &&
      groupModalVisualSignature(prevSnapshot) === groupModalVisualSignature(nextSnapshot)
    ) {
      snapshot = nextSnapshot;
      syncViewModeFromSnapshot(snapshot);
      if (snapshot.activeAccount || !snapshot.switchingAccount) {
        optimisticSwitching = null;
      }
      return;
    }
    snapshot = nextSnapshot;
    syncViewModeFromSnapshot(snapshot);
    if (snapshot.activeAccount || !snapshot.switchingAccount) {
      optimisticSwitching = null;
    }
    // 状态探测会反复推内容没变的快照：群聊页先比签名，没变不重建整页，
    // 免得每推一次就全量 innerHTML 重建、消息区跳顶+主线程卡死无响应。
    if (viewMode === "groups" && modal.kind === "none") {
      const sig = groupViewSignature(nextSnapshot);
      if (sig === lastGroupViewSignature) return;
      lastGroupViewSignature = sig;
    }
    // 群聊流式更新高频全量重渲染会卡死：群聊页合并到 350ms 一帧。
    const now = Date.now();
    const minGap = viewMode === "groups" ? 350 : compatModeOn() ? 200 : 80;
    if (now - lastSnapshotRenderAt >= minGap) {
      lastSnapshotRenderAt = now;
      saveScrollPosition();
      render();
      restoreScrollPosition();
    } else if (!snapshotRenderTimer) {
      snapshotRenderTimer = window.setTimeout(() => {
        snapshotRenderTimer = null;
        lastSnapshotRenderAt = Date.now();
        saveScrollPosition();
        render();
        restoreScrollPosition();
      }, minGap);
    }
  });

  await listen<DownloadNoticeEvent>("download-event", (event) => {
    downloadToast = event.payload;
    clearDownloadToastTimer();
    rerenderPreservingScroll();
    scheduleDownloadToastDismiss();
  });

  await listen<UpdateProgressEvent>("update-progress", (event) => {
    const evt = event.payload;
    updateState.progress = evt;
    if (evt.stage === "error") {
      updateState.error = evt.message;
    }
    if (modal.kind !== "update") {
      return;
    }
    const barEl = document.querySelector<HTMLElement>("#update-progress-bar");
    const textEl = document.querySelector<HTMLElement>("#update-progress-text");
    const pctEl = document.querySelector<HTMLElement>("#update-progress-pct");
    if (barEl && textEl && pctEl && lastRenderedUpdateStage === evt.stage && evt.stage !== "error") {
      textEl.textContent = evt.message;
      pctEl.textContent = formatProgressSummary(evt);
      if (evt.percent === null) {
        barEl.classList.add("indeterminate");
        barEl.style.width = "";
      } else {
        barEl.classList.remove("indeterminate");
        barEl.style.width = `${Math.max(0, Math.min(100, evt.percent))}%`;
      }
      return;
    }
    lastRenderedUpdateStage = evt.stage;
    rerenderPreservingScroll();
  });

  window.addEventListener("keydown", async (ev) => {
    if (modal.kind !== "none") {
      if (
        ev.key === "Escape" &&
        !(modal.kind === "add" && modal.saving) &&
        !(modal.kind === "rename" && modal.saving) &&
        !(modal.kind === "group" && modal.saving) &&
        !(modal.kind === "group-knowledge" && modal.saving) &&
        !(modal.kind === "external-agents" && modal.saving) &&
        !(modal.kind === "settings" && modal.saving) &&
        !(
          modal.kind === "sync" &&
          (modal.lanShareBusy ||
            modal.lanPullBusy ||
            modal.lanScanBusy ||
            modal.fileExportBusy ||
            modal.fileImportBusy)
        ) &&
        !(modal.kind === "update" && updateState.installing)
      ) {
        ev.preventDefault();
        await setModal({ kind: "none" });
      }
      return;
    }
    const target = ev.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable)
    ) {
      return;
    }
    if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey) {
      const digit = parseInt(ev.key, 10);
      if (!isNaN(digit) && digit >= 1 && digit <= 9) {
        ev.preventDefault();
        if (!snapshot) return;
        const providerAccounts = snapshot.accounts.filter(
          (a) => a.providerId === snapshot!.selectedProviderId
        );
        const targetAcc = providerAccounts[digit - 1];
        if (targetAcc && !isSameKey(snapshot.activeAccount, targetAcc)) {
          const alreadyWarm = snapshot.warmAccounts.some(
            (k) =>
              k.providerId === targetAcc.providerId && k.uuid === targetAcc.uuid
          );
          await callCommand(
            "switch_account",
            { providerId: targetAcc.providerId, uuid: targetAcc.uuid },
            alreadyWarm ? null : { providerId: targetAcc.providerId, uuid: targetAcc.uuid }
          );
        }
        return;
      }
      if (
        ev.key === "ArrowUp" ||
        ev.key === "ArrowDown" ||
        ev.key === "[" ||
        ev.key === "]"
      ) {
        ev.preventDefault();
        if (!snapshot) return;
        const providerAccounts = snapshot.accounts.filter(
          (a) => a.providerId === snapshot!.selectedProviderId
        );
        if (providerAccounts.length <= 1) return;
        const curIdx = providerAccounts.findIndex((a) =>
          isSameKey(snapshot!.activeAccount, a)
        );
        const delta = ev.key === "ArrowUp" || ev.key === "[" ? -1 : 1;
        const nextIdx =
          (curIdx + delta + providerAccounts.length) % providerAccounts.length;
        const targetAcc = providerAccounts[nextIdx];
        if (targetAcc && !isSameKey(snapshot.activeAccount, targetAcc)) {
          const alreadyWarm = snapshot.warmAccounts.some(
            (k) =>
              k.providerId === targetAcc.providerId && k.uuid === targetAcc.uuid
          );
          await callCommand(
            "switch_account",
            { providerId: targetAcc.providerId, uuid: targetAcc.uuid },
            alreadyWarm ? null : { providerId: targetAcc.providerId, uuid: targetAcc.uuid }
          );
        }
      }
    }
  });

  snapshot = await invoke<ManagerSnapshot>("get_manager_state");
  syncViewModeFromSnapshot(snapshot);
  render();
  setTimeout(() => {
    void runCheckForUpdates(true);
  }, 3000);
  window.setInterval(() => {
    void maybeAutoCheckForUpdates();
  }, 30 * 60 * 1000);
  // 探测分级：每 30 秒检查一次——在线列表打开时走全账号探测（3 分钟
  // 节流不放宽），平时只快探当前打开平台（Muse 请求间隔不低于 5 分钟）。
  window.setInterval(() => {
    if (document.visibilityState !== "visible") return;
    if (modal.kind === "online-agents") requestAllProbe();
    else maybeFastProbeCurrentProvider();
  }, PROBE_FAST_CHECK_MS);
  maybeFastProbeCurrentProvider(true);
  window.addEventListener("focus", () => {
    void maybeAutoCheckForUpdates();
    requestAllProbe();
    maybeFastProbeCurrentProvider(true);
  });
  window.addEventListener("online", () => {
    void maybeAutoCheckForUpdates();
    lastAllProbeRequestAt = 0;
    lastProviderProbeRequestAt.clear();
    requestAllProbe();
    maybeFastProbeCurrentProvider(true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void maybeAutoCheckForUpdates();
      requestAllProbe();
      maybeFastProbeCurrentProvider(true);
    }
  });
}

// —— 借原版5项：命令面板/性能模式/文档提取（委托监听，render 重建不丢）——
borrow.setPerfMode(borrow.perfModeOn());
if (compatModeOn()) document.documentElement.dataset.perf = "1";
function paletteItems(): borrow.PaletteItem[] {
  if (!snapshot) return [];
  const items: borrow.PaletteItem[] = [];
  for (const g of snapshot.groupChats) items.push({ kind: "group", label: g.name, sub: `群聊 · ${g.members.length} 位成员`, groupId: g.id });
  for (const a of snapshot.accounts) {
    const prov = snapshot.providers.find((x) => x.id === a.providerId);
    items.push({ kind: "account", label: a.alias, sub: `账号 · ${prov?.name ?? a.providerId}`, providerId: a.providerId, uuid: a.uuid });
  }
  for (const pr of snapshot.providers) items.push({ kind: "provider", label: pr.name, sub: "平台", providerId: pr.id });
  return items;
}
function paletteHtml(): string {
  if (!paletteOpen) return "";
  const rows = borrow.paletteSearch(paletteItems(), paletteQuery)
    .map((i, idx) => `<button class="palette-item" data-palette-idx="${idx}" type="button"><span>${escapeHtml(i.label)}</span><small>${escapeHtml(i.sub)}</small></button>`).join("");
  return `<div class="palette-backdrop" id="palette-backdrop"><div class="palette-box" role="dialog" aria-label="命令面板">
    <input id="palette-input" class="palette-input" placeholder="搜索账号 / 群聊 / 平台…" value="${escapeHtml(paletteQuery)}" autocomplete="off" />
    <div class="palette-list">${rows || `<div class="palette-empty">没找到</div>`}</div>
    <div class="palette-foot"><button id="perf-toggle-btn" type="button">性能模式：${borrow.perfModeOn() ? "开（关毛玻璃动画）" : "关"}，点此切换</button><span>Ctrl+K 打开 · Esc 关闭</span></div>
  </div></div>`;
}
document.addEventListener("keydown", (ev) => {
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
    ev.preventDefault(); paletteOpen = !paletteOpen; paletteQuery = ""; render();
    document.querySelector<HTMLInputElement>("#palette-input")?.focus();
  } else if (ev.key === "Escape" && paletteOpen) { paletteOpen = false; render(); }
});
document.addEventListener("input", (ev) => {
  const t = ev.target as HTMLElement;
  if (t.id === "palette-input") {
    paletteQuery = (t as HTMLInputElement).value;
    const list = document.querySelector(".palette-list");
    if (list) list.innerHTML = borrow.paletteSearch(paletteItems(), paletteQuery)
      .map((i, idx) => `<button class="palette-item" data-palette-idx="${idx}" type="button"><span>${escapeHtml(i.label)}</span><small>${escapeHtml(i.sub)}</small></button>`).join("") || `<div class="palette-empty">没找到</div>`;
  }
});
document.addEventListener("click", async (ev) => {
  const t = ev.target as HTMLElement;
  if (t.id === "palette-backdrop") { paletteOpen = false; render(); return; }
  if (t.id === "perf-toggle-btn") { borrow.setPerfMode(!borrow.perfModeOn()); render(); return; }
  if (t.id === "group-doc-btn") { document.querySelector<HTMLInputElement>("#group-doc-file")?.click(); return; }
  const itemBtn = t.closest<HTMLElement>("[data-palette-idx]");
  if (itemBtn) {
    const item = borrow.paletteSearch(paletteItems(), paletteQuery)[Number(itemBtn.dataset.paletteIdx)];
    paletteOpen = false;
    if (!item) { render(); return; }
    if (item.kind === "group" && item.groupId) { viewMode = "groups"; await callCommand("select_group_chat", { groupId: item.groupId }); }
    else if (item.kind === "account" && item.providerId && item.uuid) { viewMode = "provider"; await callCommand("switch_account", { providerId: item.providerId, uuid: item.uuid }); }
    else if (item.kind === "provider" && item.providerId) { viewMode = "provider"; await callCommand("select_provider", { providerId: item.providerId }); }
    render();
  }
});
document.addEventListener("change", async (ev) => {
  const t = ev.target as HTMLInputElement;
  if (t.id !== "group-doc-file" || !t.files?.length) return;
  const file = t.files[0];
  t.value = ""; // 同一个文件下次还能再选
  const state = snapshot;
  const gid = state?.activeGroupId;
  if (!gid || !state) { groupComposerAlert = "先选群聊"; render(); return; }
  if (groupSending || sequentialDispatchActive) { groupComposerAlert = "等回复中，稍后再传"; render(); return; }
  const isImage = /^image\/(jpeg|png|webp|gif)$/.test(file.type) || /\.(jpe?g|png|webp|gif)$/i.test(file.name);
  if (!isImage && !borrow.isSupportedDoc(file.name)) { groupComposerAlert = "只支持文档和图片"; render(); return; }
  if (file.size > (isImage ? 10 : 2) * 1024 * 1024) { groupComposerAlert = isImage ? "图片太大，换小点的" : "文档太大，换小点的"; render(); return; }
  // 上传完成直接发进对话并显示，发送时跟随消息一起输出给成员：
  // 沿用当前点名对象走正常发送派发（顺序锁/@谁谁回不变），
  // 输入框里已打的指令会跟上传内容一起发，不进输入框堆文字。
  const group = state.groupChats.find((g) => g.id === gid);
  const cur = (document.querySelector<HTMLTextAreaElement>("#group-chat-input")?.value ?? groupDrafts[gid] ?? "").trim();
  const inline = extractComposerAtMentions(cur, (group?.members ?? []).map((m) => ({
    key: m,
    alias: resolveMemberMeta(state, m).alias,
  })));
  const hasRecipient = inline.hasMention
    || (groupTargets[gid] ?? []).some((x) => group?.members.some((m) => sameAccountKey(m, x)))
    || Boolean(groupAllSelected[gid])
    || (groupAutoChannels[gid] ?? []).length > 0;
  if (!hasRecipient) {
    groupComposerAlert = "先 @点名再上传";
    render(); restoreScrollPosition();
    return;
  }
  if (isImage) {
    // 压缩到最长边1024的JPEG再存进消息，防原图撑爆存储/同步
    const dataUrl = await new Promise<string | null>((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) { resolve(null); return; }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.8));
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
    if (!dataUrl || dataUrl.length > 600_000) { groupComposerAlert = "图片太大，换小点的"; render(); return; }
    pendingGroupImageDataUrl = dataUrl;
    groupDrafts[gid] = (cur ? cur + "\n" : "") + `【图片：${file.name}】请结合上面图片回复`;
    groupComposerAlert = "图片已发送";
  } else {
    const text = borrow.extractDocText(file.name, await file.text());
    if (!text) { groupComposerAlert = "文档没文字"; render(); return; }
    groupDrafts[gid] = (cur ? cur + "\n" : "") + borrow.docContextBlock(file.name, text);
    groupComposerAlert = "文档已发送";
  }
  forceGroupScrollBottom = true;
  render(); restoreScrollPosition();
  document.querySelector<HTMLButtonElement>("#group-send-btn")?.click();
});

// 点空白自动收回：点在弹窗/下拉内部或其入口按钮上不收，点外面全收。
// 用冒泡 click（入口/选项自己的处理先跑），不抢底层按钮和输入框的点击与焦点；
// 已被 render 换掉的旧节点（选项已处理）直接跳过。保存/同步/安装中大弹窗
// 走原取消按钮的守卫，不误关；更新弹窗点空白等同「暂不更新」记住版本。
document.addEventListener("click", (ev) => {
  const t = ev.target as HTMLElement | null;
  if (!t || !t.isConnected) return;
  const inside = t.closest(
    ".modal-card, .coord-popup, .palette-box, .group-members-panel, .group-edit-panel, " +
    ".captain-menu, .group-target-menu, .mobile-provider-menu, #group-mention-menu, " +
    "#group-members-toggle-btn, #group-edit-toggle-btn, #captain-menu-btn, " +
    "#group-target-menu-btn, #mobile-provider-btn, #coord-open, #group-chat-input"
  );
  if (inside) {
    // 点回输入框打字：收掉点名等下拉，但保留刚唤起的 @ 菜单
    if (t.closest("#group-chat-input") && closeAllDropdowns(undefined, true)) {
      rerenderPreservingScroll();
      const input = document.querySelector<HTMLTextAreaElement>("#group-chat-input");
      input?.focus();
      input?.click(); // 重新唤起 @ 菜单（若光标处有 @ 查询）
    }
    return;
  }
  const changed = closeAllDropdowns();
  if (modal.kind !== "none") {
    document.querySelector<HTMLButtonElement>("#modal-cancel-btn")?.click();
  }
  if (changed) rerenderPreservingScroll();
});

void bootstrap();
