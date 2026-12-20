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
/** 失败占位不是回复：执行失败/无回复/回复失败绝不能进质检、整合。 */
export const isFailureReply = (t: string) =>
  /(执行失败或无回复|（执行失败|回复失败|无回复|没抓到回复|等待回复超时)/.test(t.trim());
export function wouldCycle(ledger: LedgerEntry[], from: string, to: string): boolean {
  // 等待环：to 正在等 from（pending call to->...->from）时拒绝 from->to
  const edges = ledger.filter(e => e.kind === "call" && e.status === "pending");
  const stack = [to]; const seen = new Set<string>();
  while (stack.length) { const cur = stack.pop()!; if (cur === from) return true; if (seen.has(cur)) continue; seen.add(cur);
    for (const e of edges) if (e.from === cur) stack.push(e.to); }
  return false;
}
export function recordCalls(groupId: string, from: string, tos: string[], text: string, at = Date.now()): { ok: string[]; rejected: string[] } {
  const s = load(); const ok: string[] = []; const rejected: string[] = [];
  for (const to of tos) {
    if (wouldCycle(s.ledger, from, to)) { rejected.push(to); continue; }
    s.ledger.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2,7)}`, groupId, from, to, kind: "call", status: "pending", text: text.slice(0,120), at });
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
export function watchdog(groupId: string, timeoutMs = 360000) {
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

// —— 群聊质检：本轮回复落定后查完整性/状态行冒充正文/重复/无结论/未回派发人 ——
export interface QcIssue { sender: string; level: "error"|"warn"; text: string; }
export interface QcReport { score: number; verdict: "通过"|"警告"|"不通过"; issues: QcIssue[]; checked: number; at: number; }
const STATUS_ONLY = /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?|.*已处理\s*\d+\s*s|共消耗.*积分.*|思考中|正在思考|生成中|正在生成|处理中|执行中|Working|Thinking)[。.!！\s]*$/i;
export function qcRound(replies: Array<{sender:string;content:string;status:string}>): QcReport {
  const issues: QcIssue[] = []; let score = 100;
  const done = replies.filter(r=>r.status==="done");
  if (!replies.length) return { score: 0, verdict: "不通过", issues: [{sender:"系统",level:"error",text:"本轮还没有成员回复"}], checked: 0, at: Date.now() };
  for (const r of replies) {
    const t = r.content.trim();
    if (r.status==="error"||r.status==="needs_auth") { issues.push({sender:r.sender,level:"error",text:r.status==="needs_auth"?"未登录/待授权，没产出":"回复失败，没产出"}); score-=25; continue; }
    if (r.status!=="done") { issues.push({sender:r.sender,level:"warn",text:"还在回复中，未落定"}); score-=10; continue; }
    if (isPass(t)) continue;
    if (isFailureReply(t)) { issues.push({sender:r.sender,level:"error",text:"执行失败或无回复，没产出"}); score-=30; continue; }
    if (!t || STATUS_ONLY.test(t)) { issues.push({sender:r.sender,level:"error",text:"只有状态行/时间/计费，没有正文"}); score-=30; continue; }
    if (t.length < 20) { issues.push({sender:r.sender,level:"warn",text:`回复太短（${t.length}字），可能没做完`}); score-=10; }
    if (!/(结论|结果|完成|建议|方案|已|是|：|:|。)/.test(t)) { issues.push({sender:r.sender,level:"warn",text:"看不出结论"}); score-=8; }
    if (/(作为AI|我是AI|无法完成|不能完成|抱歉.*做不到)/.test(t)) { issues.push({sender:r.sender,level:"warn",text:"疑似推脱/拒答"}); score-=12; }
  }
  const texts = done.filter(r=>!isPass(r.content)).map(r=>r.content.trim().slice(0,120));
  for (let i=0;i<texts.length;i++) for (let j=i+1;j<texts.length;j++)
    if (texts[i] && texts[i]===texts[j]) { issues.push({sender:done[j].sender,level:"warn",text:"与另一成员回复重复"}); score-=10; }
  score = Math.max(0, Math.min(100, score));
  const verdict = issues.some(i=>i.level==="error") || score<60 ? "不通过" : score<85 || issues.length ? "警告" : "通过";
  return { score, verdict, issues, checked: replies.length, at: Date.now() };
}
export function qcFixPrompt(report: QcReport): string {
  const lines = report.issues.map(i=>`- ${i.sender}：${i.text}`).join("\n");
  return `【质检打回】本轮质检${report.verdict}（${report.score}分），问题如下：\n${lines}\n请针对问题补做/重做，给出完整正文和明确结论，不要只回状态行；做完末尾单独一行 @回派发任务的人 交回结果。`;
}

// —— 质检流程：完成→提交质检→有问题@完成人整改→整改完@质检复检→没问题@队长 ——
export interface QcFlow { stage: "qc"|"rework"|"passed"|"failed"; completer: string; qc: string; captain: string; round: number; }
export function parseQcVerdict(text: string): "pass"|"fail"|null {
  if (isFailureReply(text)) return "fail";
  if (/【质检不通过】|质检不通过|需要整改/.test(text)) return "fail";
  if (/【质检通过】|质检通过/.test(text)) return "pass";
  return null;
}
const qcFlowKey = (g:string)=>`zhiqun_qc_flow_${g}`;
export function getQcFlow(groupId:string): QcFlow|null { try{return JSON.parse(localStorage.getItem(qcFlowKey(groupId))||"null");}catch{return null;} }
export function setQcFlow(groupId:string, f:QcFlow|null){ try{ f?localStorage.setItem(qcFlowKey(groupId),JSON.stringify(f)):localStorage.removeItem(qcFlowKey(groupId)); }catch{} }

// —— 顺序锁（2026-12-19 爹爹新规矩）：讨论项目时 @ 的那一位必须先回复，
// 下面才能获取他的内容继续；另一个没回复不许抢答。派发层按 @ 顺序逐个
// 派发并等待回复落定，前一位失败/超时就停下报错，不跳过、不抢答。 ——
/** 回复是否已落定（不再排队/投递/生成中）。 */
export function isSettledReplyStatus(status: string): boolean {
  return status === "done" || status === "error" || status === "needs_auth";
}
/** 按 @ 出现顺序去重，顺序即派发顺序，不重排。 */
export function planSequentialTargets<T extends { providerId: string; uuid: string }>(targets: T[]): T[] {
  const seen = new Set<string>(); const out: T[] = [];
  for (const t of targets) { const k = `${t.providerId}:${t.uuid}`; if (!seen.has(k)) { seen.add(k); out.push(t); } }
  return out;
}
/** 失败自动重试只给真正的回复失败（error）一次；待授权需人工处理，不自动重试撞授权弹窗。 */
export function shouldAutoRetryReply(status: string, alreadyRetried: boolean): boolean {
  return status === "error" && !alreadyRetried;
}
/** 顺序锁停下时把该成员的等待台账标失败，协调面板显示已超时而不是永远等待中。 */
export function failPendingCalls(groupId: string, toName: string) {
  const s = load(); let changed = false;
  for (const e of s.ledger) if (e.groupId === groupId && e.to === toName && e.status === "pending") { e.status = "failed"; changed = true; }
  if (changed) save(s);
}
