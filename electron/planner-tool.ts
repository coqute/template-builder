/**
 * 플래너 도구 — 앱 밖(명령줄·MCP 서버)에서 홈의 할 일 저장소와 작업일지 사안을 다룬다. 설계: docs/home-schedule-design.md §10
 *
 * - 저장소를 고치는 길은 앱과 같다: `applyToStore`(동작 하나) — 잠금·백업·기록이 그대로 남고, 고친 쪽이 `claude`로 적힌다.
 *   앱은 3초마다 저장 파일의 시각을 보고 다시 읽어 "바뀜"으로 알린다.
 * - 작업일지는 읽기와 "그날 일지 끝에 사안 덧붙이기"(없으면 새로 만들기)만 한다. 이미 적힌 줄과 파일 이름은 고치지 않는다.
 * - 일지·주간보고·할 일의 규칙은 src/rules에 있다. 여기서는 그 글을 내주고(planner_rules) 쓰기 전에 검사한다.
 * - 달력 일정 자체는 다루지 않는다(옮기고 새로 잡는 일은 달력 쪽 도구가 한다). 일정 ID를 할 일·사안에 잇는 것만 한다.
 * - 확인 절차(매뉴얼 폴더의 .md)는 읽기만 한다. 문의에 가까운 유형을 찾아 주고(planner_manual_find), 고른 유형을 사안에 잇는다(planner_manual_link).
 * - 예약 루틴의 시작과 끝을 남긴다(planner_routine_start·planner_routine_finish) — 앱의 홈과 루틴 화면이 그것을 보인다. 저장은 routine-store.ts.
 * - Electron에 기대지 않는다. `scripts/planner-tool.mjs`가 한 파일로 묶어 돌린다.
 */
import path from 'node:path';
import { isDir } from './util';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createInterface } from 'node:readline';
import { version as APP_VERSION } from '../package.json';
import { writeFileAtomic } from './atomic';
import { manualFolder, readManualFolder } from './manual-core';
import { applyToStore, plannerDir, readAppInfo, readLog, readStore } from './planner-store';
import { changeRoutines, claudeSessionsDir, newRoutineId, refreshRoutines } from './routine-store';
import { renamedAnchorFiles, storeAnchors } from './worklog-anchors';
import { decodeWorklog, encodeWorklog } from './worklog-codec';
import { WORKLOG_NAME_RE, type WorklogFileText } from './worklog-types';
import { knownCustomer } from '../src/core/customer';
import { isRealIsoDate } from '../src/core/types';
import { findProc, pickProc, procTypes, rankProcs, type ProcQuery, type ProcType } from '../src/manual/match';
import { parseManual } from '../src/manual/parse';
import { anchorGroupKey, anchorOf, appendedAnchor, blockTextAt, caseGroupKey, findAnchor, placeBlock, placedAnchor, type Placed } from '../src/planner/anchor';
import { detectClient } from '../src/planner/classify';
import { addDays, todayIso } from '../src/planner/dates';
import { bucketOf, BUCKETS, closedInWorklog, groupTasks, visibleCandidates } from '../src/planner/model';
import { undoOps } from '../src/planner/ops';
import { blockStatus, scanWorklogs, type Candidate } from '../src/planner/sources/worklog';
import type { CaseRef, EventRef, PlannerLogEntry, PlannerOp, PlannerState, Task, TaskPatch, WorklogAnchor } from '../src/planner/types';
import { checkDraft, EXAMPLE_DRAFTS, exampleWeek, FILE_TITLE_MAX, renderCase, renderRules, RULES, rulesVersion, type CaseDraft, type Finding } from '../src/rules';
import { checkWeekly } from '../src/rules/weeklyCheck';
import { stripFollowTail } from '../src/rules/words';
import { ASK_QUIET_DAYS, finishRun, MAX as ROUTINE_MAX, startRun, type FinishResult } from '../src/routines/model';
import type { AskInput } from '../src/routines/types';
import { applyCustomerSettings, caseClient, caseTag, customerNames, folderDefaultClient, isCustomerFolder } from '../src/worklog/customers';
import { caseKey, newWorklogText, parseWorklog, type WlBlock } from '../src/worklog/format';
import { newTitle, untitledCases, withClient, withSummary } from '../src/worklog/titleSummary';

export const SERVER_NAME = 'tb-planner';
/** 알고 있는 MCP 규격 날짜 — 최신 것부터. 모르는 날짜를 요청받으면 맨 앞 것으로 답한다 */
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** 후보·닫힘을 볼 때 읽는 일지 기간(일) — 홈 화면과 같다 */
const SCAN_DAYS = 365;
const WORKLOG_BACKUP_DIR = 'worklog-backup';
const WORKLOG_BACKUP_KEEP = 30;
/** 한 번에 적을 수 있는 양 — 본문 줄 수, 한 줄의 글자 수, 전달물 원문의 글자 수 */
const DRAFT_MAX_LINES = 60;
const DRAFT_MAX_CHARS = 500;
const RAW_MAX_CHARS = 20_000;
/** 며칠 전 일지까지 쓸 수 있는가 — 밀린 날을 채우는 만큼만 */
const WRITE_BACK_DAYS = 14;
/** 도구가 만든 일지의 기록 — 사용자가 지우거나 옮긴 일지를 되살리지 않게 한다 */
const CREATED_LOG = 'worklog-created.json';
const CREATED_KEEP = 300;

/** 입력이 틀렸거나 할 수 없는 일 — 도구 결과의 오류 문구가 된다 */
export class ToolError extends Error {}

export interface ToolEnv {
  /** 플래너 저장 폴더 */
  dir: string;
  /** 작업일지 폴더 — 주지 않으면 환경 변수 TB_WORKLOG_ROOT, 앱이 적어 둔 app.json 순으로 찾는다 */
  worklogRoot?: string;
  /** 확인 절차(매뉴얼) 폴더 — 주지 않으면 환경 변수 TB_MANUAL_DIR, 앱에서 고른 폴더, 기본 폴더 순으로 찾는다 */
  manualDir?: string;
  /** 루틴 지침 폴더 — 주지 않으면 환경 변수 TB_ROUTINES_DIR(실행기가 저장소의 routines/로 넣는다) */
  routinesDir?: string;
  /** Claude 앱이 예약 목록을 두는 폴더 — 주지 않으면 앱 데이터 폴더에서 찾는다 */
  claudeSessionsDir?: string;
  /** 고친 쪽 — 기록에 남는다 */
  by: 'app' | 'claude';
  /** 실행기가 전하는 말(옛 묶음으로 돌고 있음 등) — 모든 결과에 싣는다 */
  notice?: string;
  now(): Date;
}

export function defaultEnv(by: 'app' | 'claude' = 'claude'): ToolEnv {
  return { dir: plannerDir(), by, now: () => new Date() };
}

type Args = Record<string, unknown>;
type Schema = Record<string, unknown>;

interface ToolDef {
  name: string;
  description: string;
  inputSchema: Schema;
  /** 아무것도 고치지 않는다 */
  readOnly: boolean;
  run(env: ToolEnv, args: Args): Promise<unknown>;
}

// ── 인자 ────────────────────────────────────────────────────────────────────

function only(args: Args, allowed: readonly string[]): void {
  const extra = Object.keys(args).filter((k) => !allowed.includes(k));
  if (extra.length) throw new ToolError(`모르는 인자: ${extra.join(', ')} (쓸 수 있는 인자: ${allowed.join(', ') || '없음'})`);
}

function str(args: Args, key: string): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new ToolError(`${key}는 글자여야 합니다.`);
  return v;
}

function need(args: Args, key: string): string {
  const v = str(args, key)?.trim();
  if (!v) throw new ToolError(`${key}가 필요합니다.`);
  return v;
}

function bool(args: Args, key: string): boolean | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw new ToolError(`${key}는 true·false여야 합니다.`);
  return v;
}

function int(args: Args, key: string, def: number, min: number, max: number): number {
  const v = args[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ToolError(`${key}는 숫자여야 합니다.`);
  return Math.min(max, Math.max(min, Math.round(v)));
}

/** 날짜 인자 — 안 줬으면 undefined, 비우기는 null */
function date(args: Args, key: string): string | null | undefined {
  const v = args[key];
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !isRealIsoDate(v)) throw new ToolError(`${key}는 날짜(YYYY-MM-DD)여야 합니다.`);
  return v;
}

function oneOf<T extends string>(args: Args, key: string, values: readonly T[]): T | undefined {
  const v = str(args, key);
  if (v === undefined) return undefined;
  if (!values.includes(v as T)) throw new ToolError(`${key}는 ${values.join('·')} 중 하나여야 합니다.`);
  return v as T;
}

function checkFolder(folder: unknown): string {
  const f = typeof folder === 'string' ? folder : '';
  if (f === '.' || f === '..' || /[\\/]/.test(f)) throw new ToolError('허용되지 않는 폴더입니다.');
  return f;
}

/** `planner_worklog_find_case`가 돌려준 case — 모양만 본다(실제 사안인지는 resolveCase가 파일을 읽어 확인한다) */
function caseArg(args: Args, key = 'case'): WorklogAnchor | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw new ToolError(`${key}는 planner_worklog_find_case가 돌려준 case 그대로여야 합니다.`);
  const c = v as Record<string, unknown>;
  const name = typeof c.name === 'string' ? c.name : '';
  const m = WORKLOG_NAME_RE.exec(name);
  if (!m || /[\\/]/.test(name)) throw new ToolError(`${key}.name이 작업일지 파일명([YYYY-MM-DD] 제목.txt)이 아닙니다.`);
  const key2 = typeof c.caseKey === 'string' ? c.caseKey : '';
  if (!key2) throw new ToolError(`${key}.caseKey가 없습니다 — planner_worklog_find_case가 돌려준 case를 그대로 넘기세요.`);
  return {
    folder: checkFolder(c.folder),
    name,
    date: m[1],
    caseKey: key2,
    nth: Number.isInteger(c.nth) && (c.nth as number) >= 0 ? (c.nth as number) : 0,
    line: Number.isInteger(c.line) && (c.line as number) > 0 ? (c.line as number) : 1,
    title: typeof c.title === 'string' ? c.title : '',
    source: typeof c.source === 'string' ? c.source : '',
    // 사안 줄의 고객사 표지 — 같은 제목이라도 고객사가 다르면 다른 사안이다
    ...(typeof c.client === 'string' && c.client.trim() ? { client: c.client.trim() } : {}),
  };
}

// ── 저장소 ──────────────────────────────────────────────────────────────────

async function load(env: ToolEnv): Promise<{ state: PlannerState; path: string; warning?: string }> {
  const r = await readStore(env.dir);
  if (!r.ok) throw new ToolError(`플래너 저장소를 읽지 못했습니다: ${r.error}`);
  return r;
}

async function apply(env: ToolEnv, op: PlannerOp): Promise<PlannerState> {
  const r = await applyToStore(env.dir, op, env.by);
  if (!r.ok) throw new ToolError(r.error);
  return r.state;
}

function findTask(state: PlannerState, id: string): Task {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) throw new ToolError(`그 할 일을 찾지 못했습니다(id ${id}) — planner_task_list로 id를 확인하세요.`);
  return t;
}

function taskView(t: Task, today: string) {
  return {
    id: t.id,
    title: t.title,
    state: t.doneAt ? 'done' : t.state,
    group: t.doneAt ? 'done' : t.state === 'waiting' ? 'waiting' : bucketOf(t, today),
    due: t.due,
    client: t.client || undefined,
    who: t.who || undefined,
    waiting_on: t.waitingOn || undefined,
    waiting_since: t.waitingSince ?? undefined,
    note: t.note || undefined,
    case: t.origin.kind === 'worklog' ? t.origin.anchor : undefined,
    event: t.event ?? undefined,
    done_at: t.doneAt ?? undefined,
    updated_at: t.updatedAt,
    by: t.by,
  };
}

function candidateView(c: Candidate) {
  return {
    title: c.title,
    client: c.client || undefined,
    who: c.who || undefined,
    status: c.cls,
    phrase: c.phrase,
    waiting_on: c.waitingOn || undefined,
    date: c.date,
    due: c.due ?? undefined,
    case: c.anchor,
  };
}

// ── 작업일지 읽기 ────────────────────────────────────────────────────────────

/** 폴더의 고객사 — 고객사 일지 폴더면 기본 고객사, 그 밖에는 폴더 이름에 든 고객사 */
function folderClient(folder: string): string {
  return folderDefaultClient(folder) || detectClient(folder);
}

async function worklogRoot(env: ToolEnv): Promise<string> {
  const info = await readAppInfo(env.dir);
  // 앱이 적어 둔 고객사 설정(등록한 고객사·기본 고객사·고객사 일지 폴더) — 일지를 읽기 전에 넣어야 사안 줄의 표지를 알아본다
  applyCustomerSettings({ names: info.customers ?? [], defaultCustomer: info.defaultCustomer ?? '', folder: info.customerFolder ?? null });
  const root = env.worklogRoot ?? (process.env.TB_WORKLOG_ROOT?.trim() || info.worklogRoot || '');
  if (!root) {
    throw new ToolError('작업일지 폴더를 모릅니다 — 앱에서 작업일지 화면을 한 번 열거나, 환경 변수 TB_WORKLOG_ROOT에 폴더 경로를 넣으세요.');
  }
  if (!(await isDir(root))) throw new ToolError(`작업일지 폴더가 없습니다: ${root}`);
  return root;
}

interface Dated {
  name: string;
  date: string;
  title: string;
}

async function datedFiles(dir: string): Promise<Dated[]> {
  let names: string[];
  try {
    names = (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return []; // 읽을 수 없는 폴더는 건너뛴다
  }
  const out: Dated[] = [];
  for (const name of names) {
    const m = WORKLOG_NAME_RE.exec(name);
    if (m) out.push({ name, date: m[1], title: m[2].trim() });
  }
  return out;
}

/** 날짜 파일을 읽는다 — 작업일지 폴더 자체와 바로 아래 하위 폴더, `from` 이후 것만 */
async function readWorklogs(root: string, from: string, onlyFolder?: string): Promise<WorklogFileText[]> {
  let folders: string[];
  if (onlyFolder !== undefined) folders = [onlyFolder];
  else {
    const top = await fs.readdir(root, { withFileTypes: true });
    folders = ['', ...top.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name)];
  }
  const out: WorklogFileText[] = [];
  for (const folder of folders) {
    for (const f of await datedFiles(path.join(root, folder))) {
      if (f.date < from) continue;
      const file = path.join(root, folder, f.name);
      try {
        const st = await fs.stat(file);
        if (st.size > MAX_FILE_BYTES) continue;
        const d = decodeWorklog(await fs.readFile(file));
        out.push({ folder, name: f.name, date: f.date, title: f.title, size: st.size, mtimeMs: st.mtimeMs, text: d.text });
      } catch {
        // 읽는 사이 사라졌거나 잠긴 파일
      }
    }
  }
  return out;
}

/** 작업일지 폴더 안의 실제 경로 — 밖으로 나가는 경로는 거부 */
function worklogFile(root: string, folder: string, name: string): string {
  const file = path.join(root, checkFolder(folder), name);
  const rel = path.relative(root, file);
  if (!WORKLOG_NAME_RE.test(name) || /[\\/]/.test(name) || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new ToolError('작업일지 폴더 밖의 파일입니다.');
  }
  return file;
}

/** 넘겨받은 case가 지금 일지에 실제로 있는 사안인지 확인하고, 줄 번호를 지금 것으로 맞춘 닻을 돌려준다 */
async function locateCase(env: ToolEnv, given: WorklogAnchor): Promise<{ anchor: WorklogAnchor; block: WlBlock; text: string }> {
  const root = await worklogRoot(env);
  // 일지 파일의 이름이 바뀌었으면 같은 폴더의 같은 날짜 파일로 따라간다 — 앱의 이음 바로잡기와 같은 규칙 (v0.34.5)
  const [moved] = await renamedAnchorFiles(root, [{ ...given, folder: checkFolder(given.folder) }]);
  const a = moved ? { ...given, name: moved.to } : given;
  const file = worklogFile(root, a.folder, a.name);
  let text: string;
  try {
    text = decodeWorklog(await fs.readFile(file)).text;
  } catch {
    throw new ToolError(`그 일지 파일을 읽지 못했습니다: ${a.folder ? `${a.folder}/` : ''}${a.name} — planner_worklog_find_case로 다시 찾으세요.`);
  }
  const doc = parseWorklog(text);
  const block = findAnchor(doc, a);
  // 키가 사라져 줄 번호로 걸린 다른 사안에 잇지 않는다
  if (!block || caseKey(block) !== a.caseKey) {
    throw new ToolError('그 일지에서 사안을 찾지 못했습니다(제목이 바뀌었을 수 있습니다) — planner_worklog_find_case로 다시 찾으세요.');
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return { anchor: anchorOf({ folder: a.folder, name: a.name, date: a.date }, doc, block), block, text: lines.slice(block.startLine - 1, block.endLine).join('\n') };
}

const resolveCase = async (env: ToolEnv, given: WorklogAnchor): Promise<WorklogAnchor> => (await locateCase(env, given)).anchor;

// ── 도구: 읽기 ──────────────────────────────────────────────────────────────

async function overview(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, []);
  const { state, path: store, warning } = await load(env);
  const today = todayIso(env.now());
  const groups = groupTasks(state.tasks, today);
  const open = [...BUCKETS.flatMap((b) => groups.buckets[b.id]), ...groups.waiting];
  const counts: Record<string, number> = { waiting: groups.waiting.length, done: groups.done.length };
  for (const b of BUCKETS) counts[b.id] = groups.buckets[b.id].length;

  let worklog: unknown;
  try {
    const root = await worklogRoot(env);
    const files = await readWorklogs(root, addDays(today, -SCAN_DAYS));
    const scan = scanWorklogs(files, { today, lookbackDays: state.settings.lookbackDays, clientOf: folderClient });
    const closed = closedInWorklog(state.tasks, scan);
    worklog = {
      ready: true,
      lookback_days: state.settings.lookbackDays,
      // 아직 할 일로 올리지 않은 열린 사안 — 홈의 "후보"와 같다
      candidates: visibleCandidates(scan.candidates, state).slice(0, 30).map(candidateView),
      older_open_cases: scan.older,
      // 일지에서는 닫혔는데 할 일은 열려 있는 것
      closed_in_worklog: [...closed].map(([id, on]) => ({ id, title: state.tasks.find((t) => t.id === id)?.title ?? '', closed_on: on })),
    };
  } catch (err) {
    worklog = { ready: false, error: err instanceof Error ? err.message : String(err) };
  }
  return {
    today,
    store,
    rev: state.rev,
    counts,
    open_tasks: open.slice(0, 60).map((t) => taskView(t, today)),
    ...(open.length > 60 ? { more_open_tasks: open.length - 60 } : {}),
    worklog,
    event_links: state.links.length,
    ...(warning ? { warning } : {}),
  };
}

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();

async function taskList(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['state', 'client', 'query', 'due_to', 'limit']);
  const want = oneOf(args, 'state', ['open', 'todo', 'waiting', 'done', 'all'] as const) ?? 'open';
  const client = norm(str(args, 'client') ?? '');
  const query = norm(str(args, 'query') ?? '');
  const dueTo = date(args, 'due_to');
  const limit = int(args, 'limit', 50, 1, 200);
  const { state } = await load(env);
  const today = todayIso(env.now());
  const groups = groupTasks(state.tasks, today);
  const todo = BUCKETS.flatMap((b) => groups.buckets[b.id]);
  const pool =
    want === 'todo' ? todo : want === 'waiting' ? groups.waiting : want === 'done' ? groups.done : want === 'all' ? [...todo, ...groups.waiting, ...groups.done] : [...todo, ...groups.waiting];
  const hit = pool.filter(
    (t) => (!client || norm(t.client).includes(client)) && (!query || norm(`${t.title} ${t.note} ${t.who}`).includes(query)) && (!dueTo || (t.due !== null && t.due <= dueTo)),
  );
  return { today, total: hit.length, tasks: hit.slice(0, limit).map((t) => taskView(t, today)) };
}

async function findCase(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['query', 'days', 'folder', 'open_only', 'limit']);
  const tokens = (str(args, 'query') ?? '').split(/\s+/).map(norm).filter(Boolean);
  const { state } = await load(env);
  const days = int(args, 'days', state.settings.lookbackDays, 1, SCAN_DAYS);
  const folder = args.folder === undefined || args.folder === null ? undefined : checkFolder(args.folder);
  const openOnly = bool(args, 'open_only') ?? false;
  const limit = int(args, 'limit', 20, 1, 50);
  const today = todayIso(env.now());
  const root = await worklogRoot(env);
  const files = (await readWorklogs(root, addDays(today, -days), folder)).filter((f) => f.date <= today).sort((a, b) => a.date.localeCompare(b.date));

  interface Hit {
    case: WorklogAnchor;
    /** 사안의 고객사 — 사안 줄의 표지, 없으면 폴더의 기본값 */
    client: string;
    status: { cls: string; phrase: string } | null;
    first_date: string;
    occurrences: number;
    matched: boolean;
    /** 지난 회의 기록(`(캘린더 일정)` 블록)인가 — 홈의 후보에는 오르지 않지만 달력 일정을 잇는 데 쓴다 */
    meeting: boolean;
  }
  // 같은 사안(폴더 + 사안 키 + 고객사 표지)은 하나로 — 가장 최근 기록을 가리킨다. 상태는 그 사안에서 마지막으로 나온 상태 줄
  const groups = new Map<string, Hit>();
  for (const f of files) {
    const doc = parseWorklog(f.text);
    for (const b of doc.blocks) {
      if (b.kind !== 'case' || !b.title.trim()) continue;
      const key = caseGroupKey(f.folder, caseKey(b), caseTag(f.folder, b.client));
      const st = blockStatus(b);
      const client = caseClient(f.folder, b) || detectClient(f.folder);
      const hay = norm(`${b.title} ${b.source?.raw ?? ''} ${client} ${f.folder} ${f.title}`);
      const prev = groups.get(key);
      groups.set(key, {
        case: anchorOf(f, doc, b),
        client,
        status: st ? { cls: st.status.cls, phrase: st.text.trim() } : (prev?.status ?? null),
        first_date: prev?.first_date ?? f.date,
        occurrences: (prev?.occurrences ?? 0) + 1,
        matched: (prev?.matched ?? false) || tokens.every((t) => hay.includes(t)),
        meeting: b.calendar,
      });
    }
  }
  const taken = new Map<string, string[]>();
  for (const t of state.tasks) {
    if (t.doneAt || t.origin.kind !== 'worklog') continue;
    const k = anchorGroupKey(t.origin.anchor);
    taken.set(k, [...(taken.get(k) ?? []), t.id]);
  }
  const hits = [...groups.values()]
    .filter((h) => h.matched && (!openOnly || (h.status !== null && h.status.cls !== 'done')))
    .sort((a, b) => b.case.date.localeCompare(a.case.date) || a.case.title.localeCompare(b.case.title));
  return {
    today,
    days,
    files: files.length,
    total: hits.length,
    cases: hits.slice(0, limit).map((h) => ({
      case: h.case,
      ...(h.client ? { client: h.client } : {}),
      status: h.status,
      first_date: h.first_date,
      occurrences: h.occurrences,
      ...(h.meeting ? { meeting: true } : {}),
      // 이 사안에서 이미 올린 열린 할 일
      tasks: taken.get(anchorGroupKey(h.case)) ?? [],
    })),
  };
}

// ── 도구: 할 일 ─────────────────────────────────────────────────────────────

async function taskAdd(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['title', 'client', 'who', 'due', 'state', 'waiting_on', 'note', 'case', 'allow_duplicate']);
  const title = need(args, 'title');
  const due = date(args, 'due');
  const waitingOn = str(args, 'waiting_on');
  const state = oneOf(args, 'state', ['todo', 'waiting'] as const) ?? (waitingOn ? 'waiting' : 'todo');
  const picked = caseArg(args);
  const anchor = picked ? await resolveCase(env, picked) : undefined;
  const cur = (await load(env)).state;
  const open = cur.tasks.filter((t) => !t.doneAt);
  const dup = anchor
    ? open.find((t) => t.origin.kind === 'worklog' && anchorGroupKey(t.origin.anchor) === anchorGroupKey(anchor))
    : open.find((t) => norm(t.title) === norm(title));
  if (dup && !bool(args, 'allow_duplicate')) {
    throw new ToolError(
      `같은 ${anchor ? '사안에서 올린' : '제목의'} 열린 할 일이 이미 있습니다(id ${dup.id}, "${dup.title}") — 고치려면 planner_task_update, 그래도 따로 더하려면 allow_duplicate: true.`,
    );
  }
  const before = new Set(cur.tasks.map((t) => t.id));
  const next = await apply(env, {
    type: 'task.add',
    draft: {
      title,
      // 사안에서 올리면 그 사안의 고객사(표지, 없으면 폴더의 기본값)·요청자를 기본으로 채운다
      client: str(args, 'client') ?? (anchor ? anchor.client || folderClient(anchor.folder) : ''),
      who: str(args, 'who') ?? (anchor ? anchor.source.split('/')[0].trim() : ''),
      due: due ?? null,
      state,
      waitingOn: waitingOn ?? '',
      note: str(args, 'note') ?? '',
      origin: anchor ? { kind: 'worklog', anchor } : { kind: 'manual' },
    },
  });
  const task = next.tasks.find((t) => !before.has(t.id));
  if (!task) throw new ToolError('할 일을 더했지만 다시 읽지 못했습니다 — planner_task_list로 확인하세요.');
  return { rev: next.rev, task: taskView(task, todayIso(env.now())) };
}

async function taskUpdate(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['id', 'title', 'client', 'who', 'due', 'state', 'waiting_on', 'note', 'done']);
  const id = need(args, 'id');
  const cur = findTask((await load(env)).state, id);
  const patch: TaskPatch = {};
  const title = str(args, 'title');
  if (title !== undefined) patch.title = title;
  const client = str(args, 'client');
  if (client !== undefined) patch.client = client;
  const who = str(args, 'who');
  if (who !== undefined) patch.who = who;
  const note = str(args, 'note');
  if (note !== undefined) patch.note = note;
  const due = date(args, 'due');
  if (due !== undefined) patch.due = due;
  const waitingOn = str(args, 'waiting_on');
  // 기다리는 대상을 주면 "기다리는 중"으로 본다(state를 따로 주면 그것을 따른다)
  const state = oneOf(args, 'state', ['todo', 'waiting'] as const) ?? (waitingOn ? 'waiting' : undefined);
  if (state !== undefined) patch.state = state;
  if (waitingOn !== undefined) patch.waitingOn = waitingOn;
  const done = bool(args, 'done');
  const flip = done !== undefined && !!cur.doneAt !== done;
  if (Object.keys(patch).length === 0 && !flip) {
    throw new ToolError(done === undefined ? '바꿀 것이 없습니다 — title·client·who·due·state·waiting_on·note·done 중 하나를 주세요.' : `이미 ${done ? '끝낸' : '열린'} 할 일입니다.`);
  }
  const revs: number[] = [];
  let next: PlannerState | null = null;
  if (Object.keys(patch).length > 0) {
    next = await apply(env, { type: 'task.update', id, patch });
    revs.push(next.rev);
  }
  if (flip) {
    next = await apply(env, { type: 'task.done', id, done: !!done });
    revs.push(next.rev);
  }
  return { revs, task: taskView(findTask(next as PlannerState, id), todayIso(env.now())) };
}

async function eventLink(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['calendar_id', 'event_id', 'task_id', 'case', 'unlink']);
  const ref: EventRef = { calendarId: need(args, 'calendar_id'), eventId: need(args, 'event_id') };
  const taskId = str(args, 'task_id')?.trim();
  const picked = caseArg(args);
  const state = (await load(env)).state;
  const revs: number[] = [];
  const key = `${ref.calendarId}/${ref.eventId}`;
  if (bool(args, 'unlink')) {
    if (picked) throw new ToolError('끊을 때는 case를 주지 않습니다 — 일정에 이어진 사안은 하나뿐입니다.');
    if (taskId) {
      const t = findTask(state, taskId);
      if (!t.event || `${t.event.calendarId}/${t.event.eventId}` !== key) throw new ToolError('그 할 일은 이 일정에 이어져 있지 않습니다.');
      revs.push((await apply(env, { type: 'task.update', id: taskId, patch: { event: null } })).rev);
    } else {
      if (!state.links.some((l) => `${l.calendarId}/${l.eventId}` === key)) throw new ToolError('그 일정에 이어진 일지 사안이 없습니다.');
      revs.push((await apply(env, { type: 'link.remove', ref })).rev);
    }
    return { revs, unlinked: taskId ? { task_id: taskId } : { case: true } };
  }
  if (!taskId && !picked) throw new ToolError('task_id(할 일에 잇기)나 case(일지 사안에 잇기) 중 하나가 필요합니다.');
  const anchor = picked ? await resolveCase(env, picked) : undefined;
  if (taskId) findTask(state, taskId);
  if (anchor) revs.push((await apply(env, { type: 'link.set', link: { ...ref, anchor } })).rev);
  if (taskId) revs.push((await apply(env, { type: 'task.update', id: taskId, patch: { event: ref } })).rev);
  return { revs, linked: { ...(anchor ? { case: anchor } : {}), ...(taskId ? { task_id: taskId } : {}) } };
}

// ── 도구: 작업일지에 덧붙이기 ────────────────────────────────────────────────

/** 한 줄짜리 글 — 줄바꿈·제어 문자가 들면 한 줄이 아니다 */
function oneLine(v: unknown, where: string): string {
  if (typeof v !== 'string') throw new ToolError(`${where}는 글자여야 합니다.`);
  const line = v.trim();
  if (/[\u0000-\u001f\u007f]/.test(line)) throw new ToolError(`${where}에 줄바꿈·제어 문자가 있습니다 — 한 줄에 하나씩 나눠 주세요.`);
  if (line.length > DRAFT_MAX_CHARS) throw new ToolError(`${where}가 너무 깁니다(${DRAFT_MAX_CHARS}자까지).`);
  return line;
}

function list(v: unknown, where: string): unknown[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new ToolError(`${where}는 배열이어야 합니다.`);
  return v;
}

function part(v: unknown, where: string, keys: readonly string[]): Args {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ToolError(`${where}는 ${keys.join('·')}을 담은 객체여야 합니다.`);
  const extra = Object.keys(v).filter((k) => !keys.includes(k));
  if (extra.length) throw new ToolError(`${where}의 모르는 칸: ${extra.join(', ')} (쓸 수 있는 칸: ${keys.join(', ')})`);
  return v as Args;
}

const strings = (v: unknown, where: string): string[] => list(v, where).map((x, i) => oneLine(x, `${where}[${i}]`)).filter(Boolean);

/** 본문 인자 → 초안. 부연이 없는 사실은 글자 하나로 줘도 된다 */
function draftBody(args: Args): Pick<CaseDraft, 'notes' | 'acts' | 'deliverables'> {
  const acts = list(args.acts, 'acts').map((x, i) => {
    const a = part(x, `acts[${i}]`, ['text', 'facts']);
    const facts = list(a.facts, `acts[${i}].facts`).map((y, j) => {
      const at = `acts[${i}].facts[${j}]`;
      if (typeof y === 'string') return { text: oneLine(y, at), details: [] };
      const f = part(y, at, ['text', 'details']);
      return { text: oneLine(f.text, `${at}.text`), details: strings(f.details, `${at}.details`) };
    });
    const text = oneLine(a.text, `acts[${i}].text`);
    if (!text) throw new ToolError(`acts[${i}].text가 비어 있습니다 — 한 일을 쓰세요. 사실만 둘 수는 없습니다.`);
    return { text, facts: facts.filter((f) => f.text) };
  });
  const deliverables = list(args.deliverables, 'deliverables').map((x, i) => {
    const d = part(x, `deliverables[${i}]`, ['name', 'raw']);
    const raw = typeof d.raw === 'string' ? d.raw.replace(/\r\n/g, '\n') : '';
    if (!raw.trim()) throw new ToolError(`deliverables[${i}].raw가 비어 있습니다 — 보낸 원문을 그대로 넣으세요.`);
    if (raw.length > RAW_MAX_CHARS) throw new ToolError(`deliverables[${i}].raw가 너무 깁니다(${RAW_MAX_CHARS}자까지).`);
    const name = oneLine(d.name, `deliverables[${i}].name`);
    if (!name) throw new ToolError(`deliverables[${i}].name이 비어 있습니다.`);
    return { name, raw };
  });
  const notes = strings(args.notes, 'notes');
  const lines = notes.length + acts.reduce((n, a) => n + 1 + a.facts.reduce((m, f) => m + 1 + f.details.length, 0), 0);
  if (lines > DRAFT_MAX_LINES) throw new ToolError(`본문이 ${lines}줄입니다 — ${DRAFT_MAX_LINES}줄까지입니다.`);
  // 전달물은 ▶ 묶음 뒤에 온다 — ▶가 없으면 일지를 읽는 쪽이 전달물을 배경 줄로 읽는다
  if (deliverables.length && !acts.length) throw new ToolError('전달물만 적을 수는 없습니다 — acts에 무엇을 작성·전달했는지 쓰세요.');
  return { notes, acts, deliverables };
}

const ruleLine = (f: Finding): string => `[${f.rule}] "${f.line}" — ${f.why}`;

function stamp(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${p(d.getMilliseconds(), 3)}`;
}

/** 덧붙이기 전 원본을 플래너 저장 폴더에 남긴다 — 파일별 최근 30개 */
async function backupWorklog(env: ToolEnv, folder: string, name: string, date: string, buf: Buffer): Promise<string> {
  const dir = path.join(env.dir, WORKLOG_BACKUP_DIR);
  await fs.mkdir(dir, { recursive: true });
  const key = `${date}_${createHash('sha1').update(`${folder}/${name}`).digest('hex').slice(0, 8)}_`;
  const target = path.join(dir, `${key}${stamp(env.now())}.txt`);
  await fs.writeFile(target, buf);
  try {
    const mine = (await fs.readdir(dir)).filter((n) => n.startsWith(key)).sort();
    for (const old of mine.slice(0, Math.max(0, mine.length - WORKLOG_BACKUP_KEEP))) await fs.rm(path.join(dir, old), { force: true });
  } catch {
    // 옛 백업 정리는 다음에 다시 한다
  }
  return target;
}

interface CreatedRow {
  folder: string;
  date: string;
  name: string;
  at: string;
}

async function createdRows(env: ToolEnv): Promise<CreatedRow[]> {
  try {
    const v = JSON.parse(await fs.readFile(path.join(env.dir, CREATED_LOG), 'utf8')) as unknown;
    return Array.isArray(v) ? (v as CreatedRow[]).filter((r) => r && typeof r.folder === 'string' && typeof r.date === 'string') : [];
  } catch {
    return [];
  }
}

async function writeCreated(env: ToolEnv, rows: CreatedRow[]): Promise<void> {
  try {
    await fs.mkdir(env.dir, { recursive: true });
    await writeFileAtomic(path.join(env.dir, CREATED_LOG), Buffer.from(JSON.stringify(rows.slice(-CREATED_KEEP), null, 1), 'utf8'));
  } catch {
    // 기록하지 못해도 일지는 이미 쓰였다
  }
}

/**
 * 일지 파일의 이름을 바꾸고, 그 이름을 가리키던 홈의 이음과 "도구가 만든 일지" 기록도 새 이름으로 옮긴다 — 지금 이름을 돌려준다.
 * 내용은 이미 쓴 뒤라 바꾸지 못해도 되돌리지 않고 알린다.
 */
async function renameLog(env: ToolEnv, dir: string, folder: string, from: string, to: string, notices: string[]): Promise<string> {
  if (from === to) return from;
  try {
    const clash = (await fs.readdir(dir)).some((n) => n.toLowerCase() === to.toLowerCase() && n !== from);
    if (clash) throw new Error('같은 이름의 파일이 이미 있습니다.');
    await fs.rename(path.join(dir, from), path.join(dir, to));
  } catch (err) {
    notices.push(`내용과 첫 줄 제목은 적었지만 파일 이름은 바꾸지 못했습니다(${err instanceof Error ? err.message : String(err)}) — 다른 프로그램에서 열어 두었으면 닫고 앱의 작업일지에서 맞추세요.`);
    return from;
  }
  // 옮기지 못한 이음은 앱과 도구가 다음에 같은 날짜의 파일로 찾아간다
  const store = await readStore(env.dir);
  if (store.ok && storeAnchors(store.state).some((a) => a.folder === folder && a.name === from)) await applyToStore(env.dir, { type: 'worklog.file', folder, from, to }, env.by);
  const rows = await createdRows(env);
  if (rows.some((r) => r.folder === folder && r.name === from)) await writeCreated(env, rows.map((r) => (r.folder === folder && r.name === from ? { ...r, name: to } : r)));
  return to;
}

/** 제목에 요약이 없는 사안 — 손으로 적었거나 다른 길로 들어온 것. 있을 때만 결과에 싣는다 */
function untitledNote(text: string): { untitled?: string[]; untitled_hint?: string } {
  const left = untitledCases(text).map((b) => b.title);
  return left.length ? { untitled: left, untitled_hint: '이 사안들은 일지의 제목에 요약이 없습니다 — planner_worklog_title의 items로 요약을 더하세요.' } : {};
}

async function topFolders(root: string): Promise<string[]> {
  return (await fs.readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
}

/** 쓸 폴더 — 준 이름, 없으면 이어지는 사안의 폴더, 그것도 없으면 고객사 일지 폴더 */
async function writeFolder(root: string, args: Args, anchor: WorklogAnchor | undefined): Promise<string> {
  const folders = await topFolders(root);
  if (args.folder !== undefined && args.folder !== null) {
    const f = checkFolder(args.folder);
    if (f && !folders.includes(f)) throw new ToolError(`그런 일지 폴더가 없습니다: ${f} (있는 폴더: ${folders.join(', ')})`);
    return f;
  }
  if (anchor) return anchor.folder;
  const hit = folders.find(isCustomerFolder);
  if (hit === undefined) throw new ToolError(`고객사 일지 폴더를 찾지 못했습니다 — folder로 골라 주세요(있는 폴더: ${folders.join(', ') || '없음'}).`);
  return hit;
}

function writeDate(env: ToolEnv, args: Args): string {
  const today = todayIso(env.now());
  const d = date(args, 'date') ?? today;
  if (d > today) throw new ToolError(`아직 오지 않은 날(${d})의 일지는 쓰지 않습니다 — 앞으로 할 일은 planner_task_add로 올리세요.`);
  if (d < addDays(today, -WRITE_BACK_DAYS)) throw new ToolError(`${WRITE_BACK_DAYS}일보다 오래된 일지(${d})에는 쓰지 않습니다.`);
  return d;
}

/**
 * 일지에 사안 하나를 적는다 — 이어지는 사안(case)이든 새 사안(title)이든 같은 검사(src/rules)를 거쳐 같은 모양으로 쓴다.
 * 그날 일지가 있으면 덧붙이고(백업 → 다시 읽기 → 확인), 없으면 새로 만든다. 그 작업의 요약은 첫 줄 제목과 파일 이름에 더한다.
 * 덧붙이는 자리는 placeBlock이 정한다 (v0.40.1) — 그날 일지에 같은 사안의 ■ 블록이 있으면 그 블록 안, 없으면 일지 끝.
 * 전에는 늘 끝에 새 ■ 블록을 붙여 같은 날 같은 사안이 두 블록으로 나뉘었고, 쓰는 쪽이 파일을 직접 고쳐 합쳐야 했다.
 */
async function worklogAdd(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['case', 'title', 'who', 'channel', 'client', 'calendar', 'notes', 'acts', 'deliverables', 'summary', 'date', 'folder', 'dry_run', 'recreate']);
  const picked = caseArg(args);
  const title = oneLine(args.title ?? '', 'title');
  if (picked && title) throw new ToolError('case(이어지는 사안)와 title(새 사안)은 하나만 줍니다 — 이어지는 사안은 지난 제목을 그대로 씁니다.');
  if (!picked && !title) throw new ToolError('title(새 사안)이나 case(planner_worklog_find_case가 돌려준 이어지는 사안)가 필요합니다.');
  if (picked && (args.who !== undefined || args.channel !== undefined || args.client !== undefined || args.calendar !== undefined)) {
    throw new ToolError('case를 주면 who·channel·client·calendar는 주지 않습니다 — 지난 사안의 것을 그대로 씁니다.');
  }
  if (typeof args.summary !== 'string') {
    throw new ToolError('summary가 필요합니다 — 이 작업의 핵심 요약 한 구로, 일지의 첫 줄 제목과 파일 이름에 더합니다(예: "IT 인프라 수집 서버 v3.1.13 패치"). 그날 일지의 제목에 이미 들어 있는 작업이면 ""을 주세요.');
  }
  const body = { ...draftBody(args), summary: oneLine(args.summary, 'summary') };
  const day = writeDate(env, args);
  const dry = bool(args, 'dry_run') ?? false;
  const root = await worklogRoot(env);
  const found = picked ? await locateCase(env, picked) : undefined;
  const anchor = found?.anchor;
  const folder = await writeFolder(root, args, anchor);
  const notices: string[] = [];

  const clientArg = oneLine(args.client ?? '', 'client').replace(/^\[|\]$/g, '').trim();
  const known = clientArg ? knownCustomer(clientArg) : '';
  if (clientArg && !known) {
    throw new ToolError(
      `'${clientArg}'는 등록한 고객사가 아닙니다(등록한 이름: ${customerNames().join(', ') || '없음'}) — 같은 고객사의 다른 표기면 등록한 이름으로 주세요. 처음 나온 고객사면 client 없이 사안 제목에 이름을 넣어 기타 일지 폴더(folder)에 적고, 앱의 작업일지에서 고객사로 등록하라고 사용자에게 알리세요.`,
    );
  }
  const who = typeof args.who === 'string' ? [oneLine(args.who, 'who')] : strings(args.who, 'who');
  const { draft, findings } = checkDraft(
    anchor
      ? { case: anchor, calendar: found?.block.calendar ?? false, ...body }
      : { title, who, channel: oneLine(args.channel ?? '', 'channel'), client: caseTag(folder, known), calendar: bool(args, 'calendar') ?? false, ...body },
  );
  const rejected = findings.filter((f) => f.action === 'reject');
  if (rejected.length) {
    throw new ToolError(`규칙에 어긋난 줄이 있어 쓰지 않았습니다 — 고쳐서 다시 내세요.\n${rejected.map((f) => `- ${ruleLine(f)}`).join('\n')}\n(규칙 ${rulesVersion()} — 전체는 planner_rules)`);
  }
  for (const f of findings) if (f.action === 'tell') notices.push(ruleLine(f));
  if (draft.deliverables.some((d) => /^(?:■|▶|※)/m.test(d.raw))) notices.push('전달물 원문에 ■·▶·※로 시작하는 줄이 있습니다 — 일지를 읽을 때 새 사안이나 한 일로 읽힐 수 있습니다.');
  const block = renderCase(draft);
  const summary = withClient(draft.summary ?? '', anchor ? (anchor.client ?? '') : caseTag(folder, known));
  const fixed = findings.filter((f) => f.action === 'fixed').map((f) => ({ rule: f.rule, before: f.line, after: f.now || '(줄을 뺐습니다)' }));

  const dir = path.join(root, folder);
  const all = await datedFiles(dir);
  const sameDay = all.filter((f) => f.date === day);
  if (sameDay.length > 1) throw new ToolError(`${day} 일지가 ${sameDay.length}개라 어디에 붙일지 고를 수 없습니다 — 하나로 합친 뒤 다시 하세요.`);
  const done = (file: { name: string; created: boolean; text: string; backup?: string; from?: string }, placed?: Placed) => ({
    ...(dry ? { dry_run: true } : {}),
    date: day,
    folder,
    file: file.name,
    path: path.join(dir, file.name),
    created: file.created,
    title_line: file.text.split('\n', 1)[0],
    ...(file.from && file.from !== file.name ? { renamed_from: file.from } : {}),
    // 같은 날 그 사안의 블록에 덧붙였으면 block은 합쳐진 블록 전체, added는 이번에 넣은 줄이다
    block: placed?.merged ? blockTextAt(file.text, placed.line) : block,
    ...(placed?.merged ? { merged: true, merged_line: placed.line, added: placed.added } : {}),
    ...(dry ? {} : { case: placed ? placedAnchor({ folder, name: file.name, date: day }, file.text, placed, block) : appendedAnchor({ folder, name: file.name, date: day }, file.text, block) }),
    ...(fixed.length ? { fixed } : {}),
    ...(notices.length ? { notices } : {}),
    ...(file.backup ? { backup: file.backup } : {}),
    ...untitledNote(file.text),
    rules: rulesVersion(),
  });

  if (sameDay.length === 0) {
    const before = (await createdRows(env)).find((r) => r.folder === folder && r.date === day);
    if (before && !(bool(args, 'recreate') ?? false)) {
      throw new ToolError(`${day} 일지는 전에 도구가 만들었는데 지금 없습니다(${before.name}) — 사용자가 지웠거나 옮긴 것으로 보고 다시 만들지 않습니다. 사용자가 다시 만들라고 했을 때만 recreate: true.`);
    }
    const fileTitle = newTitle(summary, draft.case?.title ?? draft.title ?? '');
    const name = `[${day}] ${fileTitle}.txt`;
    const text = newWorklogText(day, fileTitle, block);
    if (dry) return done({ name, created: true, text });
    try {
      await fs.writeFile(worklogFile(root, folder, name), encodeWorklog(text, false, false), { flag: 'wx' });
    } catch (err) {
      throw new ToolError(`${day} 일지를 만들지 못했습니다: ${err instanceof Error ? err.message : String(err)}`);
    }
    await writeCreated(env, [...(await createdRows(env)), { folder, date: day, name, at: env.now().toISOString() }]);
    return done({ name, created: true, text });
  }

  const name = sameDay[0].name;
  const file = worklogFile(root, folder, name);
  for (let attempt = 0; attempt < 3; attempt++) {
    const buf = await fs.readFile(file);
    if (buf.length > MAX_FILE_BYTES) throw new ToolError(`${day} 일지가 너무 큽니다(2MB 초과).`);
    const d = decodeWorklog(buf);
    if (d.legacyEncoding) throw new ToolError(`${day} 일지가 UTF-8이 아닙니다 — 앱에서 열어 저장한 뒤 다시 하세요.`);
    if (d.text.includes(block)) throw new ToolError(`${day} 일지에 같은 블록이 이미 있습니다 — 쓰지 않았습니다.`);
    const titled = withSummary(d.text, name, summary);
    const head = titled.text.replace(/\s+$/, '');
    // 같은 날 그 사안의 블록이 이미 있으면 ■ 줄을 다시 쓰지 않고 그 블록 안에 덧붙인다(사안 하나는 ■ 하나). 넘겨받은 case가 이 파일의 것이면 그 블록에
    const here = anchor && anchor.folder === folder && anchor.date === day ? { nth: anchor.nth } : undefined;
    const placed = placeBlock(titled.text, block, folder, here);
    if (placed.duplicate) throw new ToolError(`${day} 일지의 그 사안에 같은 줄이 이미 있습니다(■ 줄 ${placed.line}행) — 쓰지 않았습니다.`);
    const text = placed.text;
    if (attempt === 0) {
      if (placed.merged) notices.push(`${day} 일지에 같은 사안이 이미 있어 그 블록 안에 덧붙였습니다(■ 줄 ${placed.line}행 · ■ 줄은 다시 쓰지 않음) — 거기에 적힌 내용을 되풀이하지 않았는지 보세요.`);
      if (titled.skipped.includes('title')) notices.push('[worklog.file-title] 일지의 첫 줄에 "[날짜] 제목"이 없어 요약을 파일 이름에만 더했습니다.');
      if (titled.skipped.includes('name')) notices.push(`[worklog.file-title] 파일 이름의 제목이 ${FILE_TITLE_MAX}자를 넘게 되어 요약을 첫 줄 제목에만 더했습니다.`);
    }
    if (dry) return done({ name: titled.name, created: false, text, from: name }, placed);
    const backup = await backupWorklog(env, folder, name, day, buf);
    // 읽은 뒤 바뀌었으면(루틴이 덧붙였거나 앱·메모장에서 고침) 바뀐 내용 뒤에 다시 붙인다
    if (!(await fs.readFile(file)).equals(buf)) continue;
    await writeFileAtomic(file, encodeWorklog(text, d.bom, d.crlf), { prefix: '.tb-worklog-', fallbackDirect: true });
    const after = decodeWorklog(await fs.readFile(file)).text;
    if (placed.merged ? after !== text : !after.startsWith(head) || !after.endsWith(`${block}\n`)) {
      // 쓴 결과가 "원래 내용(제목에 요약을 더한 것) + 블록"(합쳤으면 넣으려던 글 그대로)이 아니다 — 원본으로 되돌린다
      await fs.writeFile(file, buf);
      throw new ToolError('일지에 쓴 결과를 확인하지 못해 원래 내용으로 되돌렸습니다.');
    }
    return done({ name: await renameLog(env, dir, folder, name, titled.name, notices), created: false, text: after, backup, from: name }, placed);
  }
  throw new ToolError('일지가 계속 바뀌고 있어 쓰지 못했습니다 — 잠시 뒤 다시 하세요.');
}

// ── 도구: 규칙 · 주간보고 검사 ───────────────────────────────────────────────

const RULE_SCOPES = ['worklog', 'weekly', 'task'] as const;

async function rules(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['scope']);
  const scope = oneOf(args, 'scope', RULE_SCOPES);
  if (!scope) throw new ToolError(`scope가 필요합니다 — ${RULE_SCOPES.join('·')} 중 하나.`);
  // 고객사 설정을 읽어 넣는다 — 일지 폴더를 찾지 못해도 규칙은 내준다
  await worklogRoot(env).catch(() => '');
  return {
    version: rulesVersion(),
    scope,
    rules: renderRules(scope),
    ...(scope === 'worklog'
      ? {
          // 어긋나면 어떻게 되는지 — 고쳐 씀 · 돌려보냄 · 알리기만 함
          on_write: {
            fixed: RULES.filter((r) => r.scope === 'worklog' && r.fix).map((r) => r.id),
            rejected: RULES.filter((r) => r.scope === 'worklog' && r.check && r.onTool === 'reject').map((r) => r.id),
            noticed: RULES.filter((r) => r.scope === 'worklog' && r.check && r.onTool === 'tell').map((r) => r.id),
          },
          examples: EXAMPLE_DRAFTS.map((d) => ({ args: d, block: renderCase(d) })),
          customers: customerNames(),
        }
      : {}),
    ...(scope === 'weekly' ? { example: exampleWeek() } : {}),
  };
}

async function weeklyCheck(_env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['file']);
  const file = need(args, 'file');
  if (!path.isAbsolute(file) || !/\.md$/i.test(file)) throw new ToolError('file은 주간보고 .md 파일의 전체 경로여야 합니다.');
  let buf: Buffer;
  try {
    buf = await fs.readFile(file);
  } catch (err) {
    throw new ToolError(`주간보고 파일을 읽지 못했습니다: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (buf.length > MAX_FILE_BYTES) throw new ToolError('주간보고 파일이 너무 큽니다(2MB 초과).');
  return { ...checkWeekly(buf.toString('utf8')), rules: rulesVersion() };
}

// ── 도구: 바뀐 기록 · 되돌리기 ───────────────────────────────────────────────

function logView(e: PlannerLogEntry, by: ToolEnv['by']) {
  const after = (e.after ?? {}) as { title?: string };
  const before = (e.before ?? {}) as { title?: string };
  return {
    rev: e.rev,
    at: e.at,
    by: e.by,
    op: e.op,
    id: e.id,
    title: after.title ?? before.title,
    // 도구는 자기가 고친 것만 되돌린다
    undoable: e.by === by && undoOps(e) !== null,
  };
}

async function changes(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['limit', 'by']);
  const limit = int(args, 'limit', 20, 1, 100);
  const by = oneOf(args, 'by', ['app', 'claude'] as const);
  const entries = (await readLog(env.dir, 500)).filter((e) => !by || e.by === by);
  return { total: entries.length, changes: entries.slice(0, limit).map((e) => logView(e, env.by)) };
}

async function undo(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['rev']);
  if (typeof args.rev !== 'number' || !Number.isInteger(args.rev)) throw new ToolError('rev(되돌릴 기록의 번호)가 필요합니다 — planner_changes로 확인하세요.');
  const entry = (await readLog(env.dir, 500)).find((e) => e.rev === args.rev);
  if (!entry) throw new ToolError(`기록 ${args.rev}번을 찾지 못했습니다(최근 500줄만 남습니다).`);
  if (entry.by !== env.by) throw new ToolError('앱에서 사용자가 고친 기록입니다 — 도구는 자기가 고친 것만 되돌립니다. 앱 홈 머리 줄의 [바뀐 기록]에서 되돌리세요.');
  const ops = undoOps(entry);
  if (!ops) throw new ToolError('되돌릴 수 없는 기록입니다.');
  // 그 뒤에 다시 바뀐 할 일은 되돌리지 않는다 — 나중에 고친 것까지 함께 돌아가기 때문이다
  const state = (await load(env)).state;
  if (entry.id) {
    const now = state.tasks.find((t) => t.id === entry.id);
    const after = entry.after as Task | undefined;
    if (entry.op === 'task.remove') {
      if (now) throw new ToolError('그 할 일은 이미 되살아나 있습니다.');
    } else if (!now) throw new ToolError('그 할 일은 이미 없습니다.');
    else if (after && now.updatedAt !== after.updatedAt) throw new ToolError('그 뒤에 다시 바뀐 할 일입니다 — 되돌리지 않았습니다. planner_task_update로 고치세요.');
  }
  const revs: number[] = [];
  for (const op of ops) revs.push((await apply(env, op)).rev);
  return { undone: logView(entry, env.by), revs };
}

// ── 도구: 확인 절차 ─────────────────────────────────────────────────────────

async function manualTypes(env: ToolEnv): Promise<ProcType[]> {
  const folder = env.manualDir ?? (process.env.TB_MANUAL_DIR?.trim() || (await manualFolder(env.dir)).folder);
  let types: ProcType[];
  try {
    types = procTypes((await readManualFolder(folder)).map((f) => parseManual(f.name, f.text)));
  } catch {
    throw new ToolError(`확인 절차 폴더를 읽지 못했습니다: ${folder} — 앱의 확인 절차 화면에서 폴더를 고르세요.`);
  }
  if (!types.length) throw new ToolError(`확인 절차 폴더에 문의 유형이 적힌 파일이 없습니다: ${folder}`);
  return types;
}

/** 유형 하나 — 회신 전에 볼 다섯 줄. file·type은 planner_manual_link에 그대로 넘긴다 */
const procView = (t: ProcType) => ({ file: t.file, type: t.type, solution: t.solution, look: t.core.look, ask: t.core.ask, branches: t.core.branches, cause: t.core.cause, say: t.core.say });

/** 사안을 가리키는 열쇠 — 앱의 한 건 모아 보기와 같은 모양 */
const caseRef = (a: WorklogAnchor): CaseRef => ({ folder: a.folder, caseKey: a.caseKey, title: stripFollowTail(a.title), ...(a.client ? { client: a.client } : {}) });

function procLinkView(state: PlannerState, types: readonly ProcType[], a: WorklogAnchor): unknown {
  const key = anchorGroupKey(a);
  const link = state.procs.find((p) => anchorGroupKey(p) === key);
  if (!link) return null;
  const by = link.by ? { by: link.by } : {};
  if (!link.file) return { none: true, ...by };
  const t = findProc(types, link);
  return t ? { ...procView(t), ...by } : { file: link.file, type: link.type, missing: true, ...by };
}

const MANUAL_NOTE =
  'score는 낱말이 겹친 정도일 뿐이다 — 문의의 증상·묻는 것이 유형의 제목·look·cause와 맞는지 읽고 고른다. 후보에 맞는 것이 없으면 all: true로 전체 유형을 본다. 문의가 아닌 작업(설치·패치·회의)이거나 맞는 유형이 없으면 잇지 않거나 planner_manual_link {none: true}로 남긴다.';

async function manualFind(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['case', 'text', 'limit', 'all']);
  const given = caseArg(args);
  const text = (str(args, 'text') ?? '').trim().slice(0, RAW_MAX_CHARS);
  const all = bool(args, 'all') ?? false;
  if (!given && !text && !all) throw new ToolError('case나 text가 필요합니다 — 일지 사안이면 planner_worklog_find_case가 돌려준 case, 아니면 문의의 글(text).');
  const limit = int(args, 'limit', 5, 1, 10);
  const types = await manualTypes(env);
  let q: ProcQuery | null = null;
  let found: { case: WorklogAnchor; linked: unknown } | null = null;
  if (given) {
    const hit = await locateCase(env, given);
    // 사안 줄은 제목으로, 그 아래 줄과 덧붙인 글은 본문으로 본다
    q = { title: hit.anchor.title, body: [hit.text.split('\n').slice(1).join(' '), text].filter(Boolean).join(' ') };
    found = { case: hit.anchor, linked: procLinkView((await load(env)).state, types, hit.anchor) };
  } else if (text) {
    const [first, ...rest] = text.split(/\r?\n/);
    q = { title: first, body: rest.join(' ') };
  }
  const hits = q ? rankProcs(q, types) : [];
  return {
    types: types.length,
    ...(found ?? {}),
    // 1위가 낱말로 뚜렷이 앞서는가 — 뚜렷해도 읽고 확인한다
    clear: !!pickProc(hits).top,
    candidates: hits.slice(0, limit).map((h) => ({ ...procView(h.proc), score: Math.round(h.score) })),
    ...(all ? { all: types.map((t) => ({ file: t.file, type: t.type, solution: t.solution, look: t.core.look })) } : {}),
    note: MANUAL_NOTE,
  };
}

async function manualLink(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['case', 'file', 'type', 'none', 'unlink']);
  const given = caseArg(args);
  if (!given) throw new ToolError('case가 필요합니다 — planner_worklog_find_case가 돌려준 case를 그대로 넘기세요.');
  const file = str(args, 'file')?.trim() ?? '';
  const type = str(args, 'type')?.trim() ?? '';
  const none = bool(args, 'none') ?? false;
  const unlink = bool(args, 'unlink') ?? false;
  if ([!!(file || type), none, unlink].filter(Boolean).length !== 1) throw new ToolError('file·type(잇기), none: true(맞는 절차 없음), unlink: true(이음 거두기) 가운데 하나만 줍니다.');
  const anchor = await resolveCase(env, given);
  const ref = caseRef(anchor);
  // 채팅·루틴이 고른 것은 사람이 고른 것과 가른다 — 앱이 "AI가 고름"으로 보인다
  const by = env.by === 'claude' ? { by: 'ai' as const } : {};
  if (unlink) {
    const state = await apply(env, { type: 'proc.link', proc: ref, to: 'auto' });
    return { case: anchor, linked: null, rev: state.rev };
  }
  if (none) {
    const state = await apply(env, { type: 'proc.link', proc: { ...ref, ...by }, to: 'none' });
    return { case: anchor, linked: { none: true, ...by }, rev: state.rev };
  }
  if (!file || !type) throw new ToolError('file과 type을 함께 줍니다 — planner_manual_find가 돌려준 값 그대로.');
  const t = findProc(await manualTypes(env), { file, type });
  if (!t) throw new ToolError(`그 유형을 확인 절차에서 찾지 못했습니다: ${file} 「${type}」 — planner_manual_find가 돌려준 file·type을 그대로 넘기세요.`);
  const state = await apply(env, { type: 'proc.link', proc: { ...ref, file: t.file, type: t.type, ...by }, to: 'on' });
  return { case: anchor, linked: { ...procView(t), ...by }, rev: state.rev, hint: '앱의 한 건 모아 보기(그 사안의 ■ 줄 표지) 맨 위에 이 절차가 펴져 보인다.' };
}

// ── 도구: 예약 루틴 ───────────────────────────────────────────────────────

const RUN_STATUS = ['ok', 'partial', 'failed'] as const;

function guidesDir(env: ToolEnv): string {
  const dir = env.routinesDir ?? process.env.TB_ROUTINES_DIR?.trim();
  if (!dir) throw new ToolError('루틴 지침 폴더를 모릅니다 — scripts/planner-tool.mjs로 실행하거나 환경 변수 TB_ROUTINES_DIR을 넣으세요.');
  return dir;
}

/** 저장소의 시각(UTC)을 이 컴퓨터의 `YYYY-MM-DD HH:MM`으로 */
const localStamp = (at: string | Date): string => {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

async function routineStart(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['routine']);
  const routine = need(args, 'routine');
  const now = env.now();
  await refreshRoutines(env.dir, guidesDir(env), env.claudeSessionsDir ?? claudeSessionsDir(), now);
  const run = newRoutineId('r');
  const state = await changeRoutines(env.dir, (s) => startRun(s, { id: run, routine }, now));
  const info = state.routines.find((r) => r.id === routine)!;
  const before = state.runs.filter((r) => r.routine === routine && r.id !== run).at(-1);
  const quiet = now.getTime() - ASK_QUIET_DAYS * 24 * 60 * 60 * 1000;
  return {
    run,
    name: info.name,
    now: localStamp(now),
    guide: info.guide,
    open_asks: state.asks
      .filter((a) => !a.closed)
      .map((a) => ({ id: a.id, title: a.title, detail: a.detail || undefined, client: a.client || undefined, who: a.who || undefined, key: a.key || undefined, asked_at: localStamp(a.at) })),
    closed_asks: state.asks
      .filter((a) => a.closed && Date.parse(a.closed.at) >= quiet)
      .map((a) => ({ title: a.title, client: a.client || undefined, key: a.key || undefined, how: a.closed!.how, closed_at: localStamp(a.closed!.at) })),
    last_run: before ? { started_at: localStamp(before.startedAt), status: before.finishedAt ? before.status : 'stopped', headline: before.headline || undefined } : undefined,
    next: 'guide 파일을 끝까지 읽고 그대로 한다. 끝나면(중간에 그만두더라도) planner_routine_finish로 결과를 남긴다.',
  };
}

function askArgs(args: Args): AskInput[] {
  if (args.asks === undefined || args.asks === null) return [];
  if (!Array.isArray(args.asks)) throw new ToolError('asks는 [{title, detail, …}] 배열입니다.');
  if (args.asks.length > ROUTINE_MAX.asks) throw new ToolError(`asks는 ${ROUTINE_MAX.asks}개까지입니다.`);
  return args.asks.map((v) => {
    const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Args;
    only(o, ['title', 'detail', 'client', 'who', 'task', 'key', 'case', 'again']);
    return { title: need(o, 'title'), detail: str(o, 'detail'), client: str(o, 'client'), who: str(o, 'who'), task: str(o, 'task'), key: str(o, 'key'), anchor: caseArg(o), again: bool(o, 'again') };
  });
}

function stringList(args: Args, key: string): string[] {
  const v = args[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new ToolError(`${key}는 글자 배열입니다.`);
  return v as string[];
}

async function routineFinish(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['run', 'status', 'headline', 'report', 'files', 'asks', 'settled']);
  const run = need(args, 'run');
  const status = oneOf(args, 'status', RUN_STATUS) ?? 'ok';
  const headline = need(args, 'headline').replace(/\s+/g, ' ');
  const report = need(args, 'report');
  const files = stringList(args, 'files');
  for (const f of files) if (!path.isAbsolute(f)) throw new ToolError(`files는 전체 경로입니다: ${f}`);
  const asks = askArgs(args);
  const settled = stringList(args, 'settled');
  const now = env.now();
  let done: FinishResult | null = null;
  await changeRoutines(env.dir, (s) => {
    done = finishRun(s, { run, status, headline, report, files, asks, settled }, now, () => newRoutineId('q'));
    return done.state;
  });
  const r = done as unknown as FinishResult;
  return {
    saved: true,
    status,
    asks_added: r.added.map((a) => a.title),
    asks_updated: r.merged.length ? r.merged.map((a) => a.title) : undefined,
    asks_skipped: r.skipped.length ? r.skipped.map((x) => ({ title: x.title, why: `${localStamp(x.closedAt)}에 ${x.how === 'task' ? '할 일로 올린' : x.how === 'ignore' ? '무시한' : '풀린'} 물음` })) : undefined,
    ...(report.length > ROUTINE_MAX.report ? { cut: `report가 길어 앞 ${ROUTINE_MAX.report}자만 남겼습니다.` } : {}),
  };
}

// ── 도구 목록 ───────────────────────────────────────────────────────────────

const CASE_SCHEMA: Schema = {
  type: 'object',
  description: 'planner_worklog_find_case(또는 planner_overview의 후보·할 일)가 돌려준 case를 그대로 넘긴다.',
  properties: {
    folder: { type: 'string' },
    name: { type: 'string' },
    date: { type: 'string' },
    caseKey: { type: 'string' },
    nth: { type: 'integer' },
    line: { type: 'integer' },
    title: { type: 'string' },
    source: { type: 'string' },
    client: { type: 'string', description: '사안 줄의 고객사 표지 — 기본 고객사가 아닌 고객사의 사안일 때만 있다' },
  },
  required: ['folder', 'name', 'caseKey'],
};

const obj = (properties: Schema, required: string[] = []): Schema => ({ type: 'object', properties, required, additionalProperties: false });

/**
 * 이미 적힌 사안의 요약을 그날 일지의 첫 줄 제목과 파일 이름에 더한다 — 본문은 건드리지 않는다.
 * items 없이 부르면 제목에 없는 사안만 알려 준다(쓰지 않는다).
 */
async function worklogTitle(env: ToolEnv, args: Args): Promise<unknown> {
  only(args, ['date', 'folder', 'items', 'dry_run']);
  const day = writeDate(env, args);
  const root = await worklogRoot(env);
  const folder = await writeFolder(root, args, undefined);
  const dir = path.join(root, folder);
  const sameDay = (await datedFiles(dir)).filter((f) => f.date === day);
  if (sameDay.length !== 1) throw new ToolError(sameDay.length ? `${day} 일지가 ${sameDay.length}개라 고를 수 없습니다 — 하나로 합친 뒤 다시 하세요.` : `${day} 일지가 없습니다(${folder}).`);
  const name = sameDay[0].name;
  const file = worklogFile(root, folder, name);
  if (args.items !== undefined && !Array.isArray(args.items)) throw new ToolError('items는 [{title, summary}] 배열입니다.');
  const items = ((args.items as unknown[] | undefined) ?? []).map((v) => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const title = oneLine(o.title ?? '', 'items.title');
    const summary = oneLine(o.summary ?? '', 'items.summary');
    if (!title || !summary) throw new ToolError('items의 칸마다 title(일지에 적힌 사안 제목)과 summary(더할 요약)가 필요합니다.');
    return { title, summary };
  });
  const notices: string[] = [];

  for (let attempt = 0; attempt < 3; attempt++) {
    const buf = await fs.readFile(file);
    const d = decodeWorklog(buf);
    if (d.legacyEncoding) throw new ToolError(`${day} 일지가 UTF-8이 아닙니다 — 앱에서 열어 저장한 뒤 다시 하세요.`);
    const blocks = parseWorklog(d.text).blocks.filter((b) => b.kind === 'case');
    const result = (text: string, now: string, more: object = {}) => ({ date: day, folder, file: now, title_line: text.split('\n', 1)[0], ...more, ...untitledNote(text), ...(notices.length ? { notices } : {}), rules: rulesVersion() });
    if (!items.length) return result(d.text, name);

    let next = { text: d.text, name };
    for (const it of items) {
      const b = blocks.find((x) => caseKey(x) === caseKey({ title: it.title }));
      if (!b) throw new ToolError(`그 일지에 없는 사안입니다: ${it.title} (있는 사안: ${blocks.map((x) => x.title).join(' / ')})`);
      const { draft, findings } = checkDraft({ title: b.title, summary: it.summary, notes: [], acts: [], deliverables: [] });
      const bad = findings.filter((f) => f.rule === 'worklog.summary' && f.action !== 'fixed');
      if (attempt === 0) notices.push(...bad.map(ruleLine));
      const r = withSummary(next.text, next.name, withClient(draft.summary ?? it.summary, caseTag(folder, b.client)));
      if (r.skipped.includes('title')) throw new ToolError('일지의 첫 줄에 "[날짜] 제목"이 없어 요약을 더할 수 없습니다.');
      if (r.skipped.includes('name') && attempt === 0) notices.push(`[worklog.file-title] 파일 이름의 제목이 ${FILE_TITLE_MAX}자를 넘게 되어 요약을 첫 줄 제목에만 더했습니다.`);
      next = { text: r.text, name: r.name };
    }
    if (next.text === d.text && next.name === name) return result(d.text, name, { unchanged: true });
    if (bool(args, 'dry_run') ?? false) return result(next.text, next.name, { dry_run: true });
    const backup = await backupWorklog(env, folder, name, day, buf);
    if (!(await fs.readFile(file)).equals(buf)) continue;
    await writeFileAtomic(file, encodeWorklog(next.text, d.bom, d.crlf), { prefix: '.tb-worklog-', fallbackDirect: true });
    const now = await renameLog(env, dir, folder, name, next.name, notices);
    return result(next.text, now, { ...(now !== name ? { renamed_from: name } : {}), backup });
  }
  throw new ToolError('일지가 계속 바뀌고 있어 쓰지 못했습니다 — 잠시 뒤 다시 하세요.');
}

export const TOOLS: readonly ToolDef[] = [
  {
    name: 'planner_overview',
    description:
      '홈 화면의 지금 상태를 한 번에 본다 — 열린 할 일(기한 지남·오늘·이번 주·다음 주 이후·기한 없음·기다리는 중), 작업일지에서 아직 할 일로 올리지 않은 열린 사안(후보), 일지에서는 닫혔는데 열려 있는 할 일. 무엇을 고치기 전에 먼저 부른다.',
    inputSchema: obj({}),
    readOnly: true,
    run: overview,
  },
  {
    name: 'planner_task_list',
    description: '할 일 목록. state: open(기본 — 내 차례 + 기다리는 중)·todo·waiting·done·all. client·query(제목·메모·요청자)·due_to(그 날짜까지 기한)로 거른다.',
    inputSchema: obj({
      state: { type: 'string', enum: ['open', 'todo', 'waiting', 'done', 'all'] },
      client: { type: 'string', description: '고객사·구분에 들어 있는 글자' },
      query: { type: 'string', description: '제목·메모·요청자에 들어 있는 글자' },
      due_to: { type: 'string', description: 'YYYY-MM-DD — 기한이 이 날짜까지인 것' },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    }),
    readOnly: true,
    run: taskList,
  },
  {
    name: 'planner_worklog_find_case',
    description:
      '작업일지에서 사안(■ 블록)을 찾는다. 같은 사안은 하나로 묶어 가장 최근 기록을 돌려준다. 돌려준 case는 planner_task_add·planner_event_link·planner_worklog_add에 그대로 넘긴다. query는 사안 제목·요청자·고객사·폴더·파일 제목에서 찾는 낱말(띄어 쓰면 모두 들어 있어야 한다), 비우면 기간 안의 모든 사안. client는 그 사안의 고객사(사안 줄의 표지 `■ [고객사]`, 없으면 기본 고객사)다. meeting: true는 지난 회의 기록이다.',
    inputSchema: obj({
      query: { type: 'string' },
      days: { type: 'integer', minimum: 1, maximum: SCAN_DAYS, description: '며칠 전 일지까지 볼지 (기본: 홈 설정의 후보 기간)' },
      folder: { type: 'string', description: '작업일지 폴더 아래 하위 폴더 이름 하나로 좁힌다' },
      open_only: { type: 'boolean', description: '마지막 상태가 열려 있는(회신 대기·확인 필요·예정 등) 사안만' },
      limit: { type: 'integer', minimum: 1, maximum: 50 },
    }),
    readOnly: true,
    run: findCase,
  },
  {
    name: 'planner_task_add',
    description:
      '할 일을 더한다. case를 주면 그 일지 사안에서 올린 할 일이 되어 홈에서 출처를 누르면 그 사안이 열린다(고객사·요청자는 사안에서 채운다). 같은 사안·같은 제목의 열린 할 일이 있으면 더하지 않고 알려 준다. 제목·기한·기다리는 상대를 적는 법은 planner_rules {scope: "task"}.',
    inputSchema: obj(
      {
        title: { type: 'string' },
        client: { type: 'string', description: '고객사·구분' },
        who: { type: 'string', description: '요청자' },
        due: { type: 'string', description: '기한 YYYY-MM-DD' },
        state: { type: 'string', enum: ['todo', 'waiting'], description: 'todo = 내 차례(기본), waiting = 기다리는 중' },
        waiting_on: { type: 'string', description: '기다리는 대상 — 주면 기다리는 중으로 더한다' },
        note: { type: 'string' },
        case: CASE_SCHEMA,
        allow_duplicate: { type: 'boolean' },
      },
      ['title'],
    ),
    readOnly: false,
    run: taskAdd,
  },
  {
    name: 'planner_task_update',
    description:
      '할 일을 고친다 — 제목·고객사·요청자·기한(due: null이면 기한 없음)·상태·기다리는 대상·메모, 끝냄(done: true)·끝냄 취소(done: false). 지우지는 않는다(지우기는 앱에서). 고친 것은 planner_undo로 되돌릴 수 있다.',
    inputSchema: obj(
      {
        id: { type: 'string' },
        title: { type: 'string' },
        client: { type: 'string' },
        who: { type: 'string' },
        due: { type: ['string', 'null'], description: 'YYYY-MM-DD, null = 기한 없음' },
        state: { type: 'string', enum: ['todo', 'waiting'] },
        waiting_on: { type: 'string' },
        note: { type: 'string' },
        done: { type: 'boolean' },
      },
      ['id'],
    ),
    readOnly: false,
    run: taskUpdate,
  },
  {
    name: 'planner_event_link',
    description:
      '달력 일정을 할 일(task_id)이나 일지 사안(case)에 잇는다 — 홈의 일정에서 그 사안·할 일로 넘어갈 수 있다. 일정 자체(시각·제목)는 바꾸지 않는다. calendar_id·event_id는 달력 도구가 돌려준 값(본인 달력은 primary). unlink: true면 끊는다.',
    inputSchema: obj(
      {
        calendar_id: { type: 'string' },
        event_id: { type: 'string' },
        task_id: { type: 'string' },
        case: CASE_SCHEMA,
        unlink: { type: 'boolean' },
      },
      ['calendar_id', 'event_id'],
    ),
    readOnly: false,
    run: eventLink,
  },
  {
    name: 'planner_worklog_add',
    description:
      '작업일지에 사안 하나를 적는다 — 그날 일지에 덧붙이고, 없으면 새로 만든다(이미 적힌 줄은 건드리지 않는다). 놓이는 자리는 도구가 정한다: 그 사안이 그날 일지에 이미 있으면 새 블록을 만들지 않으며, 그때 결과의 merged가 true이고 block은 합쳐진 블록 전체, added는 이번에 넣은 줄이다. 이 작업의 요약(summary)은 일지의 첫 줄 제목과 파일 이름 끝에 더해진다 — 그래서 파일 이름이 바뀔 수 있고, 바뀐 이름은 결과의 file에 있다. 이어지는 사안이면 planner_worklog_find_case가 돌려준 case를, 새 사안이면 title(과 who·channel)을 준다. 기호(■ ▶ - > ※)와 빈 줄은 도구가 붙인다. 쓰기 전에 planner_rules {scope: "worklog"}로 규칙을 읽는다 — 어긋난 줄은 고쳐 쓰거나(fixed) 까닭과 함께 돌려보낸다. 돌려준 case는 planner_task_add·planner_event_link에 바로 넘길 수 있다. dry_run: true면 쓰지 않고 붙일 글만 보여 준다.',
    inputSchema: obj({
      case: CASE_SCHEMA,
      title: { type: 'string', description: '새 사안 — 무엇을 해야 했는가 한 줄' },
      who: { type: 'array', items: { type: 'string' }, description: '요청한 상대의 이름(호칭 없이)' },
      channel: { type: 'string', description: '메일·메신저·유선·현장' },
      summary: { type: 'string', description: '필수 — 이 작업의 핵심 요약 한 구("{고객팀} {핵심 작업}", 30자 안팎). 일지의 첫 줄 제목과 파일 이름에 더한다. 제목에 이미 있는 작업이면 ""' },
      client: { type: 'string', description: '기본 고객사가 아닐 때만 — 사안 줄에 [고객사] 표지가 붙는다' },
      calendar: { type: 'boolean', description: '달력에 있던 회의·방문이면 true(설치·패치 같은 작업 일정은 아님)' },
      notes: { type: 'array', items: { type: 'string' }, description: '※ 배경·참고' },
      acts: {
        type: 'array',
        description: '▶ 내가 한 일, 시간 순서로. 비우면 사안 한 줄만 적는다',
        items: obj(
          {
            text: { type: 'string' },
            facts: {
              type: 'array',
              description: '- 확정된 사실. 부연(>)이 없으면 글자만 줘도 된다',
              items: { anyOf: [{ type: 'string' }, obj({ text: { type: 'string' }, details: { type: 'array', items: { type: 'string' } } }, ['text'])] },
            },
          },
          ['text'],
        ),
      },
      deliverables: {
        type: 'array',
        description: '※ 전달물 — 내가 작성해 보낸 쿼리·스크립트·설정의 원문 그대로',
        items: obj({ name: { type: 'string' }, raw: { type: 'string' } }, ['name', 'raw']),
      },
      date: { type: 'string', description: `YYYY-MM-DD — 기본은 오늘, ${WRITE_BACK_DAYS}일 전까지` },
      folder: { type: 'string', description: '일지 폴더 이름 — 주지 않으면 이어지는 사안의 폴더, 새 사안이면 고객사 폴더' },
      dry_run: { type: 'boolean' },
      recreate: { type: 'boolean', description: '전에 만들었다가 사용자가 지운 날의 일지를 다시 만든다 — 사용자가 그러라고 했을 때만' },
    }, ['summary']),
    readOnly: false,
    run: worklogAdd,
  },
  {
    name: 'planner_worklog_title',
    description:
      '그날 일지에 이미 적힌 사안의 요약을 첫 줄 제목과 파일 이름 끝에 더한다(본문은 그대로). 사용자가 직접 적은 사안처럼 제목에 요약이 없는 것을 채울 때 쓴다. items 없이 부르면 쓰지 않고 제목에 없는 사안(untitled)만 알려 준다.',
    inputSchema: obj({
      items: {
        type: 'array',
        description: '더할 요약들 — title은 untitled나 일지에 적힌 사안 제목 그대로, summary는 planner_worklog_add와 같은 모양(30자 안팎)',
        items: obj({ title: { type: 'string' }, summary: { type: 'string' } }, ['title', 'summary']),
      },
      date: { type: 'string', description: `YYYY-MM-DD — 기본은 오늘, ${WRITE_BACK_DAYS}일 전까지` },
      folder: { type: 'string', description: '일지 폴더 이름 — 주지 않으면 고객사 폴더' },
      dry_run: { type: 'boolean' },
    }),
    readOnly: false,
    run: worklogTitle,
  },
  {
    name: 'planner_manual_find',
    description:
      '문의에 회신하기 전에 볼 확인 절차를 찾는다 — 문의 유형마다 먼저 확인할 것(look)·첫 회신에서 물을 것(ask)·답에 따른 다음 단계(branches)·흔한 원인(cause)·첫 회신 문장(say). case를 주면 그 일지 사안의 글로, text를 주면 그 글(문의 내용)로 가까운 유형을 점수순으로 돌려준다. linked는 그 사안에 이미 이은 절차다. 읽기만 한다.',
    inputSchema: obj({
      case: CASE_SCHEMA,
      text: { type: 'string', description: '문의의 글 — 첫 줄을 제목으로 본다. case와 함께 주면 사안의 글에 덧붙여 찾는다' },
      limit: { type: 'integer', minimum: 1, maximum: 10, description: '후보 수 (기본 5)' },
      all: { type: 'boolean', description: 'true면 전체 유형의 목록(file·type·solution·look)을 함께 돌려준다 — 후보에 맞는 것이 없을 때' },
    }),
    readOnly: true,
    run: manualFind,
  },
  {
    name: 'planner_manual_link',
    description:
      '일지 사안에 확인 절차의 유형 하나를 잇는다 — 앱의 한 건 모아 보기 맨 위에 그 절차가 펴져 보인다. file·type은 planner_manual_find가 돌려준 값 그대로. 문의가 아닌 건이면 none: true, 이은 것을 거두려면 unlink: true. 사안 하나에 절차 하나다(다시 이으면 바뀐다).',
    inputSchema: obj(
      {
        case: CASE_SCHEMA,
        file: { type: 'string', description: '매뉴얼 파일 이름' },
        type: { type: 'string', description: '유형 제목 — planner_manual_find의 type 그대로' },
        none: { type: 'boolean', description: '맞는 절차가 없는 건으로 남긴다' },
        unlink: { type: 'boolean', description: '이음을 거둔다' },
      },
      ['case'],
    ),
    readOnly: false,
    run: manualLink,
  },
  {
    name: 'planner_rules',
    description:
      '작업일지(worklog)·주간보고(weekly)·할 일(task)의 지금 규칙과 본보기. 일지나 주간보고를 쓰기 전에 읽는다 — 앱·채팅·루틴이 모두 이 규칙을 쓰고, 규칙은 여기 말고 다른 곳에 적혀 있지 않다. version은 규칙 판 번호로, 쓰기 도구의 결과에도 실린다.',
    inputSchema: obj({ scope: { type: 'string', enum: [...RULE_SCOPES] } }, ['scope']),
    readOnly: true,
    run: rules,
  },
  {
    name: 'planner_weekly_check',
    description:
      '주간보고 파일(.md)을 앱과 같은 해석기로 검사한다 — 형식(parseErrors·validateErrors·7일), 경고(warnings), 표기(style), 긴 항목(size). pass가 false면 고치고 다시 부른다. style과 size도 0건이 정상이다.',
    inputSchema: obj({ file: { type: 'string', description: '주간보고 .md 파일의 전체 경로' } }, ['file']),
    readOnly: true,
    run: weeklyCheck,
  },
  {
    name: 'planner_changes',
    description: '할 일 저장소가 바뀐 기록 — 최근 것부터. 앱에서 사용자가 고친 것(by: app)과 도구가 고친 것(by: claude)이 함께 나온다. undoable이 true인 기록은 planner_undo로 되돌릴 수 있다.',
    inputSchema: obj({ limit: { type: 'integer', minimum: 1, maximum: 100 }, by: { type: 'string', enum: ['app', 'claude'] } }),
    readOnly: true,
    run: changes,
  },
  {
    name: 'planner_undo',
    description: '기록 하나를 되돌린다(rev = planner_changes의 번호). 도구가 고친 기록만, 그 뒤에 다시 바뀌지 않았을 때만 되돌린다.',
    inputSchema: obj({ rev: { type: 'integer' } }, ['rev']),
    readOnly: false,
    run: undo,
  },
  {
    name: 'planner_routine_start',
    description:
      '예약 루틴이 시작했음을 남긴다 — 예약 루틴만, 맨 처음에 한 번 부른다(보통 대화에서는 쓰지 않는다). 돌려주는 것: run(끝낼 때 넘길 번호), guide(따라야 할 지침 파일의 경로), open_asks(아직 답을 받지 못한 물음), closed_asks(최근 14일 안에 사용자가 처리한 물음 — 다시 묻지 않는다).',
    inputSchema: obj({ routine: { type: 'string', description: '예약 이름(taskId)' } }, ['routine']),
    readOnly: false,
    run: routineStart,
  },
  {
    name: 'planner_routine_finish',
    description:
      '예약 루틴의 결과를 남긴다 — 앱의 홈과 루틴 화면에 보인다. 중간에 그만두거나 실패해도 부른다. 같은 run으로 다시 부르면 덮어쓴다. asks는 사용자가 답해야 정해지는 것만 하나씩 나눠 적는다. 이미 열린 물음은 글만 새로 하고, 최근에 처리한 물음은 올리지 않는다.',
    inputSchema: obj(
      {
        run: { type: 'string', description: 'planner_routine_start가 돌려준 run' },
        status: { type: 'string', enum: [...RUN_STATUS], description: 'ok = 다 했다(할 것이 없었던 것도), partial = 일부를 못 했다, failed = 하지 못했다' },
        headline: { type: 'string', description: '결과 한 줄 — 무엇이 몇 건인지' },
        report: { type: 'string', description: '보고 전문(Markdown)' },
        files: { type: 'array', items: { type: 'string' }, description: '만들거나 고친 파일의 전체 경로 — 주간보고면 그 .md' },
        asks: {
          type: 'array',
          items: obj(
            {
              title: { type: 'string', description: '물음 한 줄 — 답할 수 있게 끝을 물음으로' },
              detail: { type: 'string', description: '왜 묻는지 한두 줄' },
              client: { type: 'string' },
              who: { type: 'string', description: '요청자' },
              task: { type: 'string', description: '사용자가 [할 일로]를 누르면 쓸 할 일 제목 — planner_rules {scope: "task"}의 제목 규칙대로' },
              key: { type: 'string', description: '같은 물음을 가리는 값 — 메일에서 온 것이면 스레드 id' },
              case: CASE_SCHEMA,
              again: { type: 'boolean', description: '처리한 물음이지만 그 뒤에 새 사실이 생겨 다시 묻는다' },
            },
            ['title'],
          ),
        },
        settled: { type: 'array', items: { type: 'string' }, description: 'open_asks 가운데 이번에 보니 이미 풀린 것의 id' },
      },
      ['run', 'headline', 'report'],
    ),
    readOnly: false,
    run: routineFinish,
  },
];

export type ToolResult = { ok: true; result: unknown } | { ok: false; result: { error: string; notice?: string } };

export async function callTool(env: ToolEnv, name: string, args: unknown): Promise<ToolResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { ok: false, result: { error: `모르는 도구입니다: ${name}` } };
  const input = args === undefined || args === null ? {} : args;
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, result: { error: '인자는 JSON 객체여야 합니다.' } };
  const notice = env.notice ? { notice: env.notice } : {};
  try {
    const result = await tool.run(env, input as Args);
    return { ok: true, result: env.notice && result && typeof result === 'object' ? { ...result, ...notice } : result };
  } catch (err) {
    return { ok: false, result: { error: err instanceof Error ? err.message : String(err), ...notice } };
  }
}

// ── MCP 서버 (stdio · 한 줄에 JSON-RPC 메시지 하나) ──────────────────────────

const INSTRUCTIONS = [
  'TemplateBuilder 홈 화면의 할 일과 작업일지·주간보고를 다룬다. 쓰는 규칙은 이 도구가 내준다(planner_rules).',
  '- 먼저 planner_overview로 지금 상태를 본다.',
  '- 일지 사안은 planner_worklog_find_case로 찾고, 돌려받은 case를 다른 도구에 그대로 넘긴다.',
  '- 달력 일정의 시각·제목을 바꾸거나 새로 잡는 일은 달력 도구로 한다. 여기서는 일정 ID를 할 일·사안에 잇기만 한다(planner_event_link).',
  '- 일지에 적으라고 하면: planner_rules {scope: "worklog"}로 규칙을 읽는다 → planner_worklog_find_case로 이어지는 사안인지 본다 → planner_worklog_add로 적는다. 일지 파일을 직접 고치지 않는다.',
  '- 그날 일지에 같은 사안이 이미 있으면 planner_worklog_add가 그 ■ 블록 안에 덧붙인다(결과의 merged). ■ 블록을 하나로 합치려고 일지 파일을 직접 고치지 않는다 — 새로 더할 줄만 planner_worklog_add에 준다.',
  '- 결과에 untitled가 있으면(제목에 요약이 없는 사안) planner_worklog_title로 그 사안의 요약을 더한다. 첫 줄 제목이나 파일 이름을 직접 고치지 않는다.',
  '- planner_worklog_add가 줄을 돌려보내면 그 까닭대로 고쳐 다시 낸다. 검사를 피하려고 파일에 직접 쓰지 않는다.',
  '- 주간보고를 쓸 때는 planner_rules {scope: "weekly"}로 규칙을 읽고, 쓴 뒤 planner_weekly_check로 검사한다.',
  '- 고객 문의의 회신을 준비할 때는 planner_manual_find로 확인 절차를 찾아 읽는다. 맞는 유형이 있으면 planner_manual_link로 그 사안에 잇고, 없으면 잇지 않는다.',
  '- 일지에 적기만 하는 작업(예약 루틴 포함)에서는 확인 절차를 잇지 않는다. 사용자가 이으라고 한 때에만 잇는다.',
  '- planner_routine_start·planner_routine_finish는 예약 루틴만 쓴다. 보통 대화에서는 부르지 않는다.',
  '- 고친 것은 앱에 "바뀜"으로 표시되고, planner_undo나 앱의 바뀐 기록에서 되돌릴 수 있다.',
].join('\n');

interface RpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

function rpcError(id: unknown, code: number, message: string): unknown {
  return { jsonrpc: '2.0', id: typeof id === 'string' || typeof id === 'number' ? id : null, error: { code, message } };
}

/** 메시지 하나를 처리한다 — 답할 것이 없으면(알림) null */
export async function handleRpc(env: ToolEnv, msg: unknown): Promise<unknown> {
  if (Array.isArray(msg)) {
    const out: unknown[] = [];
    for (const one of msg) {
      const res = await handleRpc(env, one);
      if (res !== null) out.push(res);
    }
    return out.length ? out : null;
  }
  const m = msg as RpcRequest | null;
  if (!m || typeof m !== 'object') return rpcError(null, -32600, 'Invalid Request');
  // 이쪽에서 보낸 요청이 없으므로 응답 모양의 메시지는 흘려보낸다
  if (m.method === undefined && ('result' in m || 'error' in m)) return null;
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return rpcError(m.id, -32600, 'Invalid Request');
  const isRequest = typeof m.id === 'string' || typeof m.id === 'number';
  if (!isRequest) return null; // 알림 — notifications/initialized 등
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result });
  const params = (m.params && typeof m.params === 'object' ? m.params : {}) as Record<string, unknown>;

  switch (m.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return ok({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: SERVER_NAME, version: APP_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: t.readOnly, destructiveHint: false, idempotentHint: t.readOnly, openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      if (!TOOLS.some((t) => t.name === name)) return rpcError(m.id, -32602, `Unknown tool: ${name}`);
      const r = await callTool(env, name, params.arguments);
      return ok({ content: [{ type: 'text', text: JSON.stringify(r.result, null, 1) }], isError: !r.ok });
    }
    default:
      return rpcError(m.id, -32601, `Method not found: ${m.method}`);
  }
}

/** 실행기가 넘기는 "소스가 바뀌었으면 새로 묶은 것" — 그대로면 null */
export type Reload = () => Promise<{ handle: typeof handleRpc; notice: string } | null>;

/**
 * 표준 입력으로 받은 메시지를 차례로 처리해 표준 출력에 답한다 — 입력이 닫히면 끝난다.
 * 서버는 세션이 열려 있는 동안 계속 돈다. 그 사이 규칙이나 도구가 바뀌면 다음 요청부터 새것으로 돌고 도구 목록이 바뀌었다고 알린다 —
 * 전에는 먼저 열어 둔 세션이 옛 규칙으로 일지를 썼다(2026-12-17, 요약 없이 들어간 사안).
 */
export async function serveStdio(
  env: ToolEnv,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
  reload?: Reload,
): Promise<void> {
  let handle: typeof handleRpc = handleRpc;
  let now = env;
  const rl = createInterface({ input, crlfDelay: Infinity });
  let chain: Promise<void> = Promise.resolve();
  const send = (msg: unknown) => {
    output.write(`${JSON.stringify(msg)}\n`);
  };
  rl.on('line', (line) => {
    if (!line.trim()) return;
    chain = chain.then(async () => {
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        send(rpcError(null, -32700, 'Parse error'));
        return;
      }
      try {
        const method = (msg as RpcRequest | null)?.method;
        const fresh = method === 'tools/call' || method === 'tools/list' ? await reload?.().catch(() => null) : null;
        if (fresh) {
          handle = fresh.handle;
          now = { ...env, notice: fresh.notice || undefined };
          send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
        }
        const res = await handle(now, msg);
        if (res !== null) send(res);
      } catch (err) {
        send(rpcError((msg as RpcRequest | null)?.id, -32603, err instanceof Error ? err.message : String(err)));
      }
    });
  });
  await new Promise<void>((resolve) => rl.once('close', resolve));
  await chain;
}

// ── 명령줄 ──────────────────────────────────────────────────────────────────

const USAGE = [
  '플래너 도구 — TemplateBuilder 홈의 할 일·작업일지 사안',
  '',
  '  planner-tool mcp                      MCP 서버(stdio)',
  '  planner-tool tools                    도구 목록',
  '  planner-tool call <도구> [인자]       도구 하나 실행 — 인자는 JSON 글자, @파일.json, 또는 - (표준 입력)',
  '',
  '  --by=app    기록에 사용자가 고친 것으로 남긴다(기본은 claude)',
  '',
  '환경 변수: TB_PLANNER_DIR(저장 폴더, 기본 사용자 폴더의 .template-builder) · TB_WORKLOG_ROOT(작업일지 폴더)',
].join('\n');

async function readAll(input: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of input) chunks.push(typeof c === 'string' ? Buffer.from(c) : (c as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

/** 명령줄 진입점 — 종료 코드를 돌려준다. `notice`는 실행기(scripts/planner-tool.mjs)가 전하는 말 */
export async function main(argv: readonly string[], notice = '', reload?: Reload): Promise<number> {
  const rest = argv.filter((a) => !a.startsWith('--'));
  const env: ToolEnv = { ...defaultEnv(argv.includes('--by=app') ? 'app' : 'claude'), ...(notice ? { notice } : {}) };
  const [cmd, name, raw] = rest;
  if (cmd === 'mcp') {
    // Claude 앱에서 루틴의 시각을 바꾸거나 껐으면 여기서 따라간다. 못 읽어도 서버는 돈다
    if (process.env.TB_ROUTINES_DIR) void refreshRoutines(env.dir, process.env.TB_ROUTINES_DIR, claudeSessionsDir(), env.now()).catch(() => undefined);
    await serveStdio(env, process.stdin, process.stdout, reload);
    return 0;
  }
  if (cmd === 'tools') {
    for (const t of TOOLS) process.stdout.write(`${t.name}${t.readOnly ? '' : ' (쓰기)'}\n  ${t.description}\n`);
    return 0;
  }
  if (cmd === 'call' && name) {
    let args: unknown = {};
    try {
      const text = raw === '-' ? await readAll(process.stdin) : raw?.startsWith('@') ? await fs.readFile(raw.slice(1), 'utf8') : raw;
      if (text && text.trim()) args = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    } catch (err) {
      process.stderr.write(`인자를 읽지 못했습니다: ${err instanceof Error ? err.message : String(err)}\n`);
      return 2;
    }
    const r = await callTool(env, name, args);
    process.stdout.write(`${JSON.stringify(r.result, null, 1)}\n`);
    return r.ok ? 0 : 1;
  }
  process.stderr.write(`${USAGE}\n`);
  return cmd && cmd !== 'help' ? 2 : 0;
}
