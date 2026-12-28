/**
 * 루틴 저장소 — `사용자 폴더/.template-builder/routines.json` 읽기·쓰기와 지침 목록·예약 시각 읽기. 설계: docs/routines-design.md
 * Electron에 기대지 않아 플래너 도구(명령줄·MCP)와 앱이 함께 쓴다. 잠금은 할 일 저장소와 같은 것을 쥔다.
 */
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { errMsg } from './util';
import { readRaw, withLock, write } from './planner-store';
import { emptyRoutines, normalizeRoutines, syncRoutines, type ClaudeSchedule, type RoutineDef } from '../src/routines/model';
import type { RoutineKind, RoutineResult, RoutineState, RoutineStatResult } from '../src/routines/types';

export const ROUTINES_NAME = 'routines.json';

const parse = (raw: string): RoutineState => normalizeRoutines(JSON.parse(raw.replace(/^\uFEFF/, '')));

export const newRoutineId = (prefix: 'r' | 'q'): string => `${prefix}_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;

/** 읽기 — 파일이 없으면 빈 상태(만들지 않는다) */
export async function readRoutines(dir: string): Promise<RoutineResult> {
  const file = path.join(dir, ROUTINES_NAME);
  try {
    const raw = await readRaw(file);
    if (raw === null) return { ok: true, state: emptyRoutines() };
    try {
      return { ok: true, state: parse(raw) };
    } catch {
      // 남이 쓰는 중인 반쪽을 봤을 수 있다 — 잠금을 쥐고 한 번 더
      const again = await withLock(dir, () => readRaw(file));
      return { ok: true, state: again === null ? emptyRoutines() : parse(again) };
    }
  } catch (err) {
    return { ok: false, error: `루틴 기록을 읽지 못했습니다: ${errMsg(err)}` };
  }
}

export async function statRoutines(dir: string): Promise<RoutineStatResult> {
  try {
    return { ok: true, mtimeMs: (await fs.stat(path.join(dir, ROUTINES_NAME))).mtimeMs };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, mtimeMs: 0 };
    return { ok: false, error: errMsg(err) };
  }
}

/** 고치기 — 잠금 → 읽기 → `change` → 바꿔치기. `change`가 받은 상태를 그대로 돌려주면 쓰지 않는다. 던지면 파일은 그대로다 */
export async function changeRoutines(dir: string, change: (state: RoutineState) => RoutineState): Promise<RoutineState> {
  await fs.mkdir(dir, { recursive: true });
  return withLock(dir, async () => {
    const file = path.join(dir, ROUTINES_NAME);
    const raw = await readRaw(file);
    let state = emptyRoutines();
    if (raw !== null) {
      try {
        state = parse(raw);
      } catch {
        // 깨진 파일은 지우지 않고 옆으로 옮긴 뒤 새로 시작한다 — 실행 기록이라 다시 쌓인다
        await fs.rename(file, `${file}.bad-${Date.now()}`);
      }
    }
    const next = change(state);
    if (next !== state) await write(file, JSON.stringify(next, null, 1));
    return next;
  });
}

// ── 지침 목록과 예약 시각 ─────────────────────────────────────────────────

const KINDS: readonly RoutineKind[] = ['briefing', 'worklog', 'weekly', 'other'];
export const isGuidePath = (p: unknown): p is string => typeof p === 'string' && path.isAbsolute(p) && /\.md$/i.test(p);

/** 지침 폴더의 routines.json — 루틴마다 이름·종류·기본 시각·지침 파일 */
export async function readRoutineDefs(guidesDir: string): Promise<RoutineDef[]> {
  const raw = JSON.parse(await fs.readFile(path.join(guidesDir, 'routines.json'), 'utf8')) as { routines?: unknown };
  const out: RoutineDef[] = [];
  for (const x of Array.isArray(raw.routines) ? raw.routines : []) {
    const r = (x ?? {}) as Record<string, unknown>;
    if (typeof r.id !== 'string' || !/^[\w-]+$/.test(r.id)) throw new Error(`지침 목록의 루틴 이름이 올바르지 않습니다: ${String(r.id)}`);
    out.push({
      id: r.id,
      name: typeof r.name === 'string' ? r.name : r.id,
      kind: KINDS.includes(r.kind as RoutineKind) ? (r.kind as RoutineKind) : 'other',
      cron: typeof r.cron === 'string' ? r.cron : '',
      guide: path.join(guidesDir, `${r.id}.md`),
    });
  }
  return out;
}

/** Claude 앱이 예약 목록을 두는 폴더 — 공개된 형식이 아니라서 읽지 못해도 넘어간다 */
export const claudeSessionsDir = (): string => process.env.TB_CLAUDE_SESSIONS_DIR || path.join(process.env.APPDATA ?? '', 'Claude', 'claude-code-sessions');

/** Claude 앱의 예약 목록에서 시각과 켜짐 여부를 읽는다(읽기만). 찾지 못하거나 모양이 다르면 null */
export async function readClaudeSchedule(base: string): Promise<ClaudeSchedule> {
  let best: { at: number; file: string } | null = null;
  const dirs = async (d: string) => (await fs.readdir(d, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name));
  for (const a of await dirs(base)) {
    for (const b of await dirs(a)) {
      const file = path.join(b, 'scheduled-tasks.json');
      const st = await fs.stat(file).catch(() => null);
      if (st && (!best || st.mtimeMs > best.at)) best = { at: st.mtimeMs, file };
    }
  }
  if (!best) return null;
  try {
    const raw = JSON.parse(await fs.readFile(best.file, 'utf8')) as { scheduledTasks?: unknown };
    if (!Array.isArray(raw.scheduledTasks)) return null;
    const out = new Map<string, { cron: string; enabled: boolean }>();
    for (const x of raw.scheduledTasks) {
      const t = (x ?? {}) as { id?: unknown; cronExpression?: unknown; enabled?: unknown };
      if (typeof t.id === 'string' && typeof t.cronExpression === 'string') out.set(t.id, { cron: t.cronExpression, enabled: t.enabled !== false });
    }
    return out;
  } catch {
    return null;
  }
}

/** 지침 목록과 예약 시각을 저장소에 맞춘다 — 도구가 시작할 때와 루틴이 시작할 때 부른다 */
export async function refreshRoutines(dir: string, guidesDir: string, sessionsDir: string, now: Date): Promise<RoutineState> {
  const [defs, claude] = await Promise.all([readRoutineDefs(guidesDir), readClaudeSchedule(sessionsDir)]);
  return changeRoutines(dir, (s) => syncRoutines(s, defs, claude, now));
}
