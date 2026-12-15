// 群聊协调层：借鉴 yuyu-bot（Fei2411/DS-Bot，Apache-2.0）的架构思想自研实现。
// 三路协议 visible/invite/call、PASS 静默、委托台账+等待环、Goal 分阶段、三层记忆轻量版。
export type RouteKind = "visible" | "invite" | "call";
export interface LedgerEntry { id: string; groupId: string; from: string; to: string; kind: RouteKind; status: "pending"|"done"|"pass"|"failed"; text: string; at: number; }
export interface GoalStage { title: string; criteria: string; status: "todo"|"doing"|"accepted"|"rework"; }
export interface GroupGoal { title: string; stages: GoalStage[]; current: number; done: boolean; }
export interface MemoryEntry { id: string; layer: "member"|"group"|"team"; owner: string; text: string; at: number; }
const KEY = "zhiqun_coord_v1";
interface Store { ledger: LedgerEntry[]; goals: Record<string, GroupGoal>; memory: MemoryEntry[]; seen: string[]; }
function load(): Store { try { return JSON.parse(localStorage.getItem(KEY) || "") as Store; } catch { return { ledger: [], goals: {}, memory: [], seen: [] }; } }
function save(s: Store) { s.ledger = s.ledger.slice(-200); s.memory = s.memory.slice(-600); s.seen = s.seen.slice(-1000); try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }
export const isPass = (t: string) => /^\[PASS\][。.!！\s]*$/i.test(t.trim());
export function wouldCycle(ledger: LedgerEntry[], from: string, to: string): boolean {
  // 等待环：to 正在等 from（pending call to->...->from）时拒绝 from->to
  const edges = ledger.filter(e => e.kind === "call" && e.status === "pending");
  const stack = [to]; const seen = new Set<string>();
  while (stack.length) { const cur = stack.pop()!; if (cur === from) return true; if (seen.has(cur)) continue; seen.add(cur);
    for (const e of edges) if (e.from === cur) stack.push(e.to); }
  return false;
}
export function recordCalls(groupId: string, from: string, tos: string[], text: string): { ok: string[]; rejected: string[] } {
  const s = load(); const ok: string[] = []; const rejected: string[] = [];
  for (const to of tos) {
    if (wouldCycle(s.ledger, from, to)) { rejected.push(to); continue; }
    s.ledger.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2,7)}`, groupId, from, to, kind: "call", status: "pending", text: text.slice(0,120), at: Date.now() });
    ok.push(to);
  }
  save(s); return { ok, rejected };
}
export function settleByReply(groupId: string, toName: string, content: string) {
  const s = load(); let changed = false;
  for (const e of s.ledger) if (e.groupId === groupId && e.to === toName && e.status === "pending") { e.status = isPass(content) ? "pass" : "done"; changed = true; }
  if (changed) save(s);
}
export function getLedger(groupId: string) { return load().ledger.filter(e => e.groupId === groupId).slice(-8).reverse(); }
export function getGoal(groupId: string) { return load().goals[groupId] ?? null; }
export function createGoal(groupId: string, title: string) {
  const s = load();
  s.goals[groupId] = { title, current: 0, done: false, stages: [
    { title: "对齐目标与分工", criteria: "目标、成员分工明确", status: "doing" },
    { title: "执行与产出", criteria: "各成员交付产出", status: "todo" },
    { title: "验收与定稿", criteria: "证据齐全、队长验收通过", status: "todo" } ] };
  save(s);
}
export function advanceGoal(groupId: string, action: "accept"|"rework") {
  const s = load(); const g = s.goals[groupId]; if (!g || g.done) return;
  const st = g.stages[g.current]; if (!st) return;
  if (action === "rework") { st.status = "rework"; }
  else { st.status = "accepted"; g.current += 1; if (g.current >= g.stages.length) g.done = true; else g.stages[g.current].status = "doing"; }
  save(s);
}
export function clearGoal(groupId: string) { const s = load(); delete s.goals[groupId]; save(s); }
export function restartGoal(groupId: string) { const g = getGoal(groupId); if (g) createGoal(groupId, g.title); }
// 协调面板折叠状态（按群记住，关掉后只留小入口可再打开）
const panelKey = (g: string) => `zhiqun_coord_open_${g}`;
export function isPanelOpen(groupId: string): boolean { return localStorage.getItem(panelKey(groupId)) !== "0"; }
export function setPanelOpen(groupId: string, open: boolean) { try { localStorage.setItem(panelKey(groupId), open ? "1" : "0"); } catch {} }
export function remember(groupId: string, msgId: string, sender: string, text: string) {
  if (!text.trim() || isPass(text)) return;
  const s = load(); if (s.seen.includes(msgId)) return; s.seen.push(msgId);
  const snip = text.trim().slice(0, 160);
  s.memory.push({ id: msgId+"-m", layer: "member", owner: sender, text: snip, at: Date.now() });
  s.memory.push({ id: msgId+"-g", layer: "group", owner: groupId, text: `${sender}：${snip}`, at: Date.now() });
  save(s);
}
export function promoteTeam(groupId: string) {
  const s = load(); const latest = [...s.memory].reverse().find(m => m.layer === "group" && m.owner === groupId);
  if (latest) { s.memory.push({ id: `team-${Date.now()}`, layer: "team", owner: "team", text: latest.text, at: Date.now() }); save(s); }
}
export function memoryCounts(groupId: string) {
  const m = load().memory;
  return { member: m.filter(x=>x.layer==="member").length, group: m.filter(x=>x.layer==="group"&&x.owner===groupId).length, team: m.filter(x=>x.layer==="team").length };
}
// —— 补充：看门狗/预算/未读/验证沉淀 ——
export function watchdog(groupId: string, timeoutMs = 180000) {
  const s = load(); const now = Date.now(); let n = 0;
  for (const e of s.ledger) if (e.groupId===groupId && e.status==="pending" && now-e.at>timeoutMs) { e.status="failed"; n++; }
  if (n) save(s); return n;
}
export function budgetCheck(groupId: string, maxPerMinute = 20): boolean {
  // 按「发送轮次」限流，不按成员数：@所有人一轮记十几条台账，
  // 以前按条数算，一轮全体就把额度吃光，下一条@直接被限流没反应。
  const s = load(); const now = Date.now();
  const rounds = new Set(s.ledger.filter(e=>e.groupId===groupId && now-e.at<60000).map(e=>Math.floor(e.at/1000)));
  return rounds.size < maxPerMinute;
}
// 自动推进一次性 claim（防重复派发）
const claimKeyStore = "zhiqun_auto_claims";
export function hasAutoClaim(k: string): boolean { try { return (JSON.parse(localStorage.getItem(claimKeyStore)||"[]") as string[]).includes(k); } catch { return false; } }
export function claimAutoAdvance(k: string): boolean {
  if (hasAutoClaim(k)) return false;
  try { const a = JSON.parse(localStorage.getItem(claimKeyStore)||"[]") as string[]; a.push(k); localStorage.setItem(claimKeyStore, JSON.stringify(a.slice(-200))); } catch {}
  return true;
}
const seenKey = (g:string)=>`zhiqun_seen_${g}`;
export function unreadCount(groupId: string, total: number) {
  const seen = Number(localStorage.getItem(seenKey(groupId))||0);
  return Math.max(0, total-seen);
}
export function markRead(groupId: string, total: number) { try{localStorage.setItem(seenKey(groupId),String(total));}catch{} }
export function verifyAndPromote(groupId: string): string {
  const s = load(); const done = s.ledger.filter(e=>e.groupId===groupId&&e.status==="done");
  const pending = s.ledger.filter(e=>e.groupId===groupId&&e.status==="pending");
  if (pending.length) return `还有 ${pending.length} 个委托未完成，不能验收`;
  if (!done.length) return "暂无已完成委托";
  promoteTeam(groupId); return `验证通过：${done.length} 个委托完成，结论已沉淀到团队记忆`;
}
