/**
 * 루틴 저장소의 계산 — 파일·화면·Electron에 기대지 않는다. 도구(planner-tool)·main·화면이 같은 것을 쓴다.
 */
import type { WorklogAnchor } from '../planner/types';
import type { AskInput, RoutineAsk, RoutineInfo, RoutineKind, RoutineOp, RoutineRun, RoutineState, RunStatus } from './types';

/** 입력이 틀렸다 — 저장소는 바뀌지 않는다 */
export class RoutineError extends Error {}

/** 루틴마다 남기는 실행 수 */
const RUN_KEEP = 40;
/** 닫은 물음을 남기는 수 */
const CLOSED_KEEP = 200;
/** 닫은 물음을 이 기간 안에는 다시 올리지 않는다 */
export const ASK_QUIET_DAYS = 14;
export const MAX = { headline: 200, report: 30_000, title: 160, detail: 600, name: 80, key: 200, asks: 20, files: 5 } as const;
/** 시작만 있고 이만큼 지나도 끝이 없으면 멈춘 것으로 본다 */
export const STUCK_MIN = 60;
/** 예약 시각에서 이만큼은 기다린다 — Claude 앱은 정해진 시각보다 몇 분 늦게 시작한다 */
export const GRACE_MIN = 20;

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const KINDS: readonly RoutineKind[] = ['briefing', 'worklog', 'weekly', 'other'];
const STATUSES: readonly RunStatus[] = ['running', 'ok', 'partial', 'failed'];

export function emptyRoutines(): RoutineState {
  return { version: 1, rev: 0, routines: [], runs: [], asks: [] };
}

// ── 읽은 값 다듬기 ────────────────────────────────────────────────────────

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const iso = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);

function cleanAnchor(v: unknown): WorklogAnchor | null {
  const a = v as Partial<WorklogAnchor> | null;
  if (!a || typeof a !== 'object' || typeof a.name !== 'string' || typeof a.caseKey !== 'string' || typeof a.date !== 'string') return null;
  return {
    folder: text(a.folder, 200),
    name: a.name,
    date: a.date,
    caseKey: a.caseKey,
    nth: Number.isInteger(a.nth) ? (a.nth as number) : 0,
    line: Number.isInteger(a.line) ? (a.line as number) : 1,
    title: text(a.title, 400),
    source: text(a.source, 400),
    ...(typeof a.client === 'string' && a.client ? { client: a.client } : {}),
  };
}

function cleanInfo(r: Record<string, unknown>): RoutineInfo | null {
  const id = text(r.id, MAX.name);
  if (!id) return null;
  return {
    id,
    name: text(r.name, MAX.name) || id,
    kind: KINDS.includes(r.kind as RoutineKind) ? (r.kind as RoutineKind) : 'other',
    cron: text(r.cron, 60),
    enabled: r.enabled !== false,
    from: r.from === 'claude' ? 'claude' : 'guide',
    guide: text(r.guide, 500),
    since: iso(r.since) ?? new Date(0).toISOString(),
  };
}

function cleanRun(r: Record<string, unknown>): RoutineRun | null {
  const id = text(r.id, 60);
  const startedAt = iso(r.startedAt);
  if (!id || !startedAt) return null;
  const finishedAt = iso(r.finishedAt);
  const status = STATUSES.includes(r.status as RunStatus) ? (r.status as RunStatus) : 'running';
  return {
    id,
    routine: text(r.routine, MAX.name),
    startedAt,
    finishedAt,
    status: finishedAt ? (status === 'running' ? 'partial' : status) : 'running',
    headline: text(r.headline, MAX.headline),
    report: text(r.report, MAX.report),
    files: Array.isArray(r.files) ? r.files.filter((f): f is string => typeof f === 'string').slice(0, MAX.files) : [],
    seenAt: iso(r.seenAt),
  };
}

function cleanAsk(r: Record<string, unknown>): RoutineAsk | null {
  const id = text(r.id, 60);
  const title = text(r.title, MAX.title);
  const at = iso(r.at);
  if (!id || !title || !at) return null;
  const c = r.closed as { at?: unknown; how?: unknown; taskId?: unknown } | null | undefined;
  const closedAt = c && typeof c === 'object' ? iso(c.at) : null;
  return {
    id,
    routine: text(r.routine, MAX.name),
    run: text(r.run, 60),
    key: text(r.key, MAX.key),
    title,
    detail: text(r.detail, MAX.detail),
    client: text(r.client, MAX.name),
    who: text(r.who, MAX.name),
    task: text(r.task, MAX.title),
    anchor: cleanAnchor(r.anchor),
    at,
    closed: closedAt
      ? { at: closedAt, how: c?.how === 'task' || c?.how === 'settled' ? c.how : 'ignore', ...(typeof c?.taskId === 'string' ? { taskId: c.taskId } : {}) }
      : null,
  };
}

/** 저장 파일의 JSON → 상태. 모양이 아예 다르면 던진다 */
export function normalizeRoutines(raw: unknown): RoutineState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new RoutineError('루틴 저장 파일의 모양이 다릅니다.');
  const r = raw as Record<string, unknown>;
  const some = <T>(x: T | null): x is T => x !== null;
  return {
    version: 1,
    rev: Number.isInteger(r.rev) && (r.rev as number) >= 0 ? (r.rev as number) : 0,
    routines: list(r.routines).map(cleanInfo).filter(some),
    runs: list(r.runs).map(cleanRun).filter(some),
    asks: list(r.asks).map(cleanAsk).filter(some),
  };
}

// ── 실행 기록 ─────────────────────────────────────────────────────────────

function trim(state: RoutineState): RoutineState {
  const count = new Map<string, number>();
  const runs = [...state.runs]
    .reverse()
    .filter((r) => {
      const n = (count.get(r.routine) ?? 0) + 1;
      count.set(r.routine, n);
      return n <= RUN_KEEP;
    })
    .reverse();
  const extra = state.asks.filter((a) => a.closed).length - CLOSED_KEEP;
  let drop = Math.max(0, extra);
  const asks = drop ? state.asks.filter((a) => !(a.closed && drop-- > 0)) : state.asks;
  return { ...state, runs, asks, rev: state.rev + 1 };
}

export function startRun(state: RoutineState, input: { id: string; routine: string }, now: Date): RoutineState {
  if (!state.routines.some((r) => r.id === input.routine)) {
    throw new RoutineError(`모르는 루틴입니다: ${input.routine} (있는 루틴: ${state.routines.map((r) => r.id).join(', ') || '없음'})`);
  }
  const run: RoutineRun = { id: input.id, routine: input.routine, startedAt: now.toISOString(), finishedAt: null, status: 'running', headline: '', report: '', files: [], seenAt: null };
  return trim({ ...state, runs: [...state.runs, run] });
}

export interface FinishInput {
  run: string;
  status: Exclude<RunStatus, 'running'>;
  headline: string;
  report: string;
  files?: string[];
  asks?: AskInput[];
  /** 전에 물었는데 이번에 보니 풀린 물음의 id */
  settled?: string[];
}

export interface FinishResult {
  state: RoutineState;
  added: RoutineAsk[];
  /** 이미 열려 있는 물음이라 글만 새로 했다 */
  merged: RoutineAsk[];
  /** 최근에 닫은 물음이라 올리지 않았다 */
  skipped: Array<{ title: string; how: string; closedAt: string }>;
}

const flat = (s: string): string => s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

function sameAsk(a: RoutineAsk, q: AskInput): boolean {
  if (a.key && q.key) return a.key === q.key;
  return flat(a.title) === flat(q.title) && flat(a.client) === flat(q.client ?? '');
}

export function finishRun(state: RoutineState, input: FinishInput, now: Date, newId: () => string): FinishResult {
  const run = state.runs.find((r) => r.id === input.run);
  if (!run) throw new RoutineError(`그 실행을 찾지 못했습니다(${input.run}) — planner_routine_start가 돌려준 run을 그대로 넘기세요.`);
  const at = now.toISOString();
  const settled = new Set(input.settled ?? []);
  let asks = state.asks.map((a) => (settled.has(a.id) && !a.closed ? { ...a, closed: { at, how: 'settled' as const } } : a));
  const added: RoutineAsk[] = [];
  const merged: RoutineAsk[] = [];
  const skipped: FinishResult['skipped'] = [];
  for (const q of (input.asks ?? []).slice(0, MAX.asks)) {
    const title = q.title.trim().slice(0, MAX.title);
    if (!title) throw new RoutineError('물음마다 title이 필요합니다.');
    const fields = {
      routine: run.routine,
      run: run.id,
      key: text(q.key, MAX.key),
      title,
      detail: text(q.detail?.trim(), MAX.detail),
      client: text(q.client?.trim(), MAX.name),
      who: text(q.who?.trim(), MAX.name),
      task: text(q.task?.trim(), MAX.title),
      anchor: q.anchor ?? null,
    };
    const open = asks.find((a) => !a.closed && sameAsk(a, q));
    if (open) {
      const next = { ...open, ...fields, key: fields.key || open.key, anchor: fields.anchor ?? open.anchor };
      asks = asks.map((a) => (a === open ? next : a));
      if (!added.some((a) => a.id === next.id)) merged.push(next);
      continue;
    }
    const quiet = q.again ? undefined : [...asks].reverse().find((a) => a.closed && sameAsk(a, q) && now.getTime() - Date.parse(a.closed.at) < ASK_QUIET_DAYS * DAY);
    if (quiet?.closed) {
      skipped.push({ title, how: quiet.closed.how, closedAt: quiet.closed.at });
      continue;
    }
    const ask: RoutineAsk = { id: newId(), ...fields, at, closed: null };
    asks = [...asks, ask];
    added.push(ask);
  }
  const done: RoutineRun = {
    ...run,
    finishedAt: at,
    status: input.status,
    headline: input.headline.trim().slice(0, MAX.headline),
    report: input.report.trim().slice(0, MAX.report),
    files: (input.files ?? []).slice(0, MAX.files),
    seenAt: null,
  };
  return { state: trim({ ...state, runs: state.runs.map((r) => (r === run ? done : r)), asks }), added, merged, skipped };
}

/** 앱 화면의 동작 */
export function applyRoutineOp(state: RoutineState, op: RoutineOp, now: Date): RoutineState {
  const at = now.toISOString();
  switch (op?.type) {
    case 'ask.close': {
      if (op.how !== 'task' && op.how !== 'ignore') throw new RoutineError('모르는 처리입니다.');
      if (!state.asks.some((a) => a.id === op.id)) throw new RoutineError('그 물음을 찾지 못했습니다.');
      const closed = { at, how: op.how, ...(op.taskId ? { taskId: op.taskId } : {}) };
      return trim({ ...state, asks: state.asks.map((a) => (a.id === op.id ? { ...a, closed } : a)) });
    }
    case 'ask.reopen':
      if (!state.asks.some((a) => a.id === op.id)) throw new RoutineError('그 물음을 찾지 못했습니다.');
      return trim({ ...state, asks: state.asks.map((a) => (a.id === op.id ? { ...a, closed: null } : a)) });
    case 'run.seen':
      if (!state.runs.some((r) => r.id === op.id)) throw new RoutineError('그 실행 기록을 찾지 못했습니다.');
      return trim({ ...state, runs: state.runs.map((r) => (r.id === op.id ? { ...r, seenAt: op.seen ? at : null } : r)) });
    default:
      throw new RoutineError('모르는 동작입니다.');
  }
}

// ── 루틴 목록 맞추기 ──────────────────────────────────────────────────────

/** 지침 목록(routines.json)의 한 줄 */
export interface RoutineDef {
  id: string;
  name: string;
  kind: RoutineKind;
  cron: string;
  guide: string;
}

/** Claude 앱의 예약 목록에서 읽은 것 — 목록을 읽지 못했으면 null */
export type ClaudeSchedule = ReadonlyMap<string, { cron: string; enabled: boolean }> | null;

/** 지침 목록과 Claude 앱의 예약 시각을 합친다. 바뀐 것이 없으면 받은 상태를 그대로 돌려준다 */
export function syncRoutines(state: RoutineState, defs: readonly RoutineDef[], claude: ClaudeSchedule, now: Date): RoutineState {
  const routines = defs.map((d): RoutineInfo => {
    const old = state.routines.find((r) => r.id === d.id);
    const live = claude?.get(d.id);
    // 이번에 예약 목록을 읽지 못했으면 전에 읽어 둔 것을 지킨다
    const keep = !claude && old?.from === 'claude' ? old : null;
    return {
      id: d.id,
      name: d.name,
      kind: d.kind,
      cron: live?.cron ?? keep?.cron ?? d.cron,
      // 목록은 읽었는데 그 루틴이 없으면 Claude 앱에서 지운 것이다
      enabled: claude ? !!live?.enabled : (keep?.enabled ?? true),
      from: claude || keep ? 'claude' : 'guide',
      guide: d.guide,
      since: old?.since ?? now.toISOString(),
    };
  });
  return JSON.stringify(routines) === JSON.stringify(state.routines) ? state : { ...state, routines, rev: state.rev + 1 };
}

// ── 예약 시각과 상태 ──────────────────────────────────────────────────────

export interface Cron {
  minute: number;
  hour: number;
  /** 0 = 일요일 */
  days: number[];
}

/** `분 시 * * 요일`만 읽는다 — 다른 모양이면 null(제때 돌았는지 판정하지 않는다) */
export function parseCron(expr: string): Cron | null {
  const m = /^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+([\d,*-]+)$/.exec(expr.trim());
  if (!m) return null;
  const minute = Number(m[1]);
  const hour = Number(m[2]);
  if (minute > 59 || hour > 23) return null;
  const days = new Set<number>();
  for (const part of m[3].split(',')) {
    const r = /^(\d)(?:-(\d))?$/.exec(part);
    if (part === '*') for (let d = 0; d < 7; d++) days.add(d);
    else if (!r || Number(r[1]) > 7 || Number(r[2] ?? 0) > 7) return null;
    else for (let d = Number(r[1]); d <= Number(r[2] ?? r[1]); d++) days.add(d % 7);
  }
  return days.size ? { minute, hour, days: [...days].sort() } : null;
}

function dueFrom(cron: Cron, now: Date, step: 1 | -1): Date | null {
  for (let i = 0; i <= 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i * step, cron.hour, cron.minute);
    if (cron.days.includes(d.getDay()) && (step > 0 ? d > now : d <= now)) return d;
  }
  return null;
}
export const lastDue = (cron: Cron, now: Date): Date | null => dueFrom(cron, now, -1);
export const nextDue = (cron: Cron, now: Date): Date | null => dueFrom(cron, now, 1);

/** off = 꺼 둠, stopped = 시작하고 끝을 남기지 못함, missed = 예약 시각이 지났는데 돌지 않음, none = 아직 기록 없음 */
export type Health = 'off' | 'none' | 'running' | 'stopped' | 'missed' | 'ok' | 'partial' | 'failed';

export interface RoutineView {
  info: RoutineInfo;
  health: Health;
  last: RoutineRun | null;
  /** 돌지 않은 예약 시각 — health가 missed일 때만 */
  missed: Date | null;
  next: Date | null;
}

/** 이 실행이 시작만 하고 멈췄는가 */
export const isStuck = (r: RoutineRun, now: Date): boolean => !r.finishedAt && now.getTime() - Date.parse(r.startedAt) > STUCK_MIN * MIN;

export function viewOf(info: RoutineInfo, runs: readonly RoutineRun[], now: Date): RoutineView {
  const last = runs.filter((r) => r.routine === info.id).reduce<RoutineRun | null>((a, b) => (!a || Date.parse(b.startedAt) >= Date.parse(a.startedAt) ? b : a), null);
  const cron = parseCron(info.cron);
  const next = cron && info.enabled ? nextDue(cron, now) : null;
  const due = cron ? lastDue(cron, now) : null;
  const base = { info, last, missed: null, next };
  if (!info.enabled) return { ...base, health: 'off' };
  if (last && !last.finishedAt) return { ...base, health: isStuck(last, now) ? 'stopped' : 'running' };
  const waited = due ? now.getTime() - due.getTime() : 0;
  if (due && waited > GRACE_MIN * MIN && due.getTime() >= Date.parse(info.since) && (!last || Date.parse(last.startedAt) < due.getTime())) {
    return { ...base, health: 'missed', missed: due };
  }
  if (!last) return { ...base, health: 'none' };
  return { ...base, health: last.status === 'running' ? 'running' : last.status };
}

const DOW = ['일', '월', '화', '수', '목', '금', '토'];

/** `평일 09:00` · `월 09:00` — 읽지 못하는 모양이면 받은 글 그대로 */
export function cronLabel(expr: string): string {
  const c = parseCron(expr);
  if (!c) return expr;
  const key = c.days.join('');
  const days = key === '12345' ? '평일' : key === '0123456' ? '매일' : key === '06' ? '주말' : c.days.map((d) => DOW[d]).join('·');
  return `${days} ${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`;
}
