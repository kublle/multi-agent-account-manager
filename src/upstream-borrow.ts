// 借鉴原版 multi-agent-account-manager（叠号，作者 ldjx7，Apache License 2.0）
// v0.8.0-v0.9.4 的机制思路，智群自研实现，未整包合并上游代码：
// 1 文档提取进群聊上下文 2 存储防覆盖（后端 storage.rs）
// 3 群聊失败冷却切号 + @渠道消同名歧义 4 性能模式 5 命令面板。
// 许可声明见应用内「关于 / 许可」与仓库 LICENSE。

export const DOC_EXTRACT_MAX_CHARS = 3000;
const DOC_EXTS = ["txt", "md", "markdown", "csv", "json", "log", "html", "htm", "xml"];

export function isSupportedDoc(name: string): boolean {
const ext = name.split(".").pop()?.toLowerCase() ?? "";
return DOC_EXTS.includes(ext);
}

/** 提取文档纯文本：HTML/XML 去标签，JSON 美化截断，统一限长进群聊上下文。 */
export function extractDocText(_name: string, raw: string): string {
const ext = _name.split(".").pop()?.toLowerCase()?? "";
let text = raw;
if (ext === "html" || ext === "htm" || ext === "xml") {
text = raw
.replace(/<script[\s\S]*?<\/script>/gi, " ")
.replace(/<style[\s\S]*?<\/style>/gi, " ")
.replace(/<[^>]+>/g, " ")
.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
.replace(/&lt;/g, "<").replace(/&gt;/g, ">");
} else if (ext === "json") {
try { text = JSON.stringify(JSON.parse(raw), null, 1);} catch { /* 原样 */}
}
text = text.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
if (text.length > DOC_EXTRACT_MAX_CHARS) {
text = text.slice(0, DOC_EXTRACT_MAX_CHARS) + `\n…（文档过长，已截取前 ${DOC_EXTRACT_MAX_CHARS} 字）`;
}
return text;
}

export function docContextBlock(name: string, text: string): string {
return "文档开始：" + name + "\n" + text + "\n文档结束，请结合上面文档回复";
}

// —— 失败冷却切号：同平台某账号群聊失败后冷却，自动轮换避开它 ——
export const ACCOUNT_COOLDOWN_MS = 3 * 60_000;
const cooldownUntil = new Map<string, number>();
const keyOf = (providerId: string, uuid: string) => `${providerId}:${uuid}`;

export function markAccountCooldown(providerId: string, uuid: string, now = Date.now()): void {
cooldownUntil.set(keyOf(providerId, uuid), now + ACCOUNT_COOLDOWN_MS);
}
export function accountCooldownLeftSec(providerId: string, uuid: string, now = Date.now()): number {
return Math.max(0, Math.ceil(((cooldownUntil.get(keyOf(providerId, uuid))?? 0) - now) / 1000));
}
/** 同平台候选里挑没冷却的；全冷却返回 null（不硬派，顺序锁停下报错）。 */
export function pickNonCooldown<T extends { providerId: string; uuid: string}>(
candidates: T[], now = Date.now()
): T | null {
return candidates.find((c) => accountCooldownLeftSec(c.providerId, c.uuid, now) === 0)?? null;
}

// —— @渠道消同名歧义：同名成员带平台后缀，如 @小明（豆包） ——
export function disambiguateLabels<T extends { alias: string; providerLabel: string}>(items: T[]): string[] {
const counts = new Map<string, number>();
for (const i of items) counts.set(i.alias, (counts.get(i.alias)?? 0) + 1);
return items.map((i) => ((counts.get(i.alias)?? 0) > 1? `${i.alias}（${i.providerLabel}）`: i.alias));
}

// —— 性能模式：关毛玻璃/动画，多开不卡；选择存本机 ——
const PERF_KEY = "zhiqun-perf-mode";
export function perfModeOn(): boolean {
try { return localStorage.getItem(PERF_KEY) === "1";} catch { return false;}
}
export function setPerfMode(on: boolean): void {
try { localStorage.setItem(PERF_KEY, on? "1": "0");} catch { /* ignore */}
document.documentElement.dataset.perf = on? "1": "";
}

// —— 命令面板搜索：账号/群聊/平台模糊匹配 ——
export interface PaletteItem { kind: "account" | "group" | "provider"; label: string; sub: string; providerId?: string; uuid?: string; groupId?: string}
export function paletteSearch(items: PaletteItem[], query: string, limit = 12): PaletteItem[] {
const q = query.trim().toLowerCase();
if (!q) return items.slice(0, limit);
return items
.filter((i) => i.label.toLowerCase().includes(q) || i.sub.toLowerCase().includes(q))
.slice(0, limit);
}
