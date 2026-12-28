// @vitest-environment node
/**
 * 루틴 — 실행 기록·확인할 것의 계산(src/routines/model.ts), 저장소(electron/routine-store.ts), 도구(planner_routine_*).
 * 값은 모두 합성이다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { callTool, type ToolEnv } from '../electron/planner-tool';
import { changeRoutines, readClaudeSchedule, readRoutineDefs, readRoutines } from '../electron/routine-store';
import { applyRoutineOp, cronLabel, emptyRoutines, finishRun, lastDue, nextDue, normalizeRoutines, parseCron, RoutineError, startRun, syncRoutines, viewOf, type RoutineDef } from '../src/routines/model';
import type { RoutineState } from '../src/routines/types';
import { allowSlowDisk, removeDir } from './disk';

allowSlowDisk();

const DEFS: RoutineDef[] = [
  { id: 'brief', name: '아침 브리핑', kind: 'briefing', cron: '0 9 * * 1-5', guide: 'C:/guides/brief.md' },
  { id: 'log', name: '작업 기록', kind: 'worklog', cron: '20 17 * * 1-5', guide: 'C:/guides/log.md' },
];
// 2026-11-24는 화요일
const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m);
const base = (when = at(20, 8)): RoutineState => syncRoutines(emptyRoutines(), DEFS, null, when);
let n = 0;
const id = () => `q_${++n}`;
const finish = (s: RoutineState, run: string, when: Date, more: Partial<Parameters<typeof finishRun>[1]> = {}) => finishRun(s, { run, status: 'ok', headline: '끝', report: '글', ...more }, when, id);

describe('예약 시각', () => {
  it('분·시·요일을 읽고, 모르는 모양은 판정하지 않는다', () => {
    expect(parseCron('20 17 * * 1-5')).toEqual({ minute: 20, hour: 17, days: [1, 2, 3, 4, 5] });
    expect(parseCron('0 9 * * 7')?.days).toEqual([0]);
    expect(parseCron('*/5 * * * *')).toBeNull();
    expect(parseCron('0 9 1 * *')).toBeNull();
    expect([cronLabel('0 9 * * 1-5'), cronLabel('0 9 * * 1'), cronLabel('5 8 * * *'), cronLabel('*/5 * * * *')]).toEqual(['평일 09:00', '월 09:00', '매일 08:05', '*/5 * * * *']);
  });

  it('직전·다음 예약 시각은 쉬는 요일을 건너뛴다', () => {
    const c = parseCron('0 9 * * 1-5')!;
    expect(lastDue(c, at(22, 12))).toEqual(at(20, 9)); // 일요일 → 금요일
    expect(nextDue(c, at(20, 9))).toEqual(at(23, 9)); // 금요일 9시 정각 → 월요일
  });
});

describe('루틴 상태', () => {
  const view = (s: RoutineState, when: Date, i = 0) => viewOf(s.routines[i], s.runs, when);

  it('돌았으면 그 결과, 예약 시각이 20분 넘게 지나도 돌지 않았으면 missed', () => {
    let s = startRun(base(), { id: 'r1', routine: 'brief' }, at(23, 9, 3));
    s = finish(s, 'r1', at(23, 9, 4)).state;
    expect(view(s, at(23, 12)).health).toBe('ok');
    expect(view(s, at(24, 9, 15)).health).toBe('ok'); // 아직 기다린다
    expect(view(s, at(24, 9, 30))).toMatchObject({ health: 'missed', missed: at(24, 9), next: at(25, 9) });
    // 늦게라도 돌면 풀린다
    s = finish(startRun(s, { id: 'r2', routine: 'brief' }, at(24, 11)), 'r2', at(24, 11, 1), { status: 'partial' }).state;
    expect(view(s, at(24, 12)).health).toBe('partial');
  });

  it('시작만 있고 한 시간이 지나면 stopped, 처음 오르기 전의 예약은 세지 않는다, 꺼 둔 것은 off', () => {
    const s = startRun(base(), { id: 'r1', routine: 'brief' }, at(23, 9, 3));
    expect(view(s, at(23, 9, 30)).health).toBe('running');
    expect(view(s, at(23, 10, 30)).health).toBe('stopped');
    expect(viewOf(base(at(23, 12)).routines[0], [], at(23, 13)).health).toBe('none');
    const off = syncRoutines(s, DEFS, new Map([['brief', { cron: '0 9 * * 1-5', enabled: false }]]), at(23, 12));
    expect(view(off, at(24, 12)).health).toBe('off');
    // 예약 목록에 없는 루틴은 Claude 앱에서 지운 것이다
    expect(off.routines[1]).toMatchObject({ enabled: false, from: 'claude' });
  });

  it('Claude 앱의 시각을 따르고, 다음에 목록을 읽지 못하면 전에 읽은 시각을 지킨다', () => {
    const s = syncRoutines(base(), DEFS, new Map(DEFS.map((d) => [d.id, { cron: '30 8 * * 1-5', enabled: true }])), at(23, 12));
    expect(s.routines[0]).toMatchObject({ cron: '30 8 * * 1-5', from: 'claude', since: base().routines[0].since });
    expect(syncRoutines(s, DEFS, null, at(24, 12))).toBe(s);
  });
});

describe('확인할 것', () => {
  const ask = { title: '알림 문의에 답했나요?', client: '예시IT', key: 'thread-1' };
  const round = (s: RoutineState, run: string, when: Date, more: Parameters<typeof finish>[3]) => finish(startRun(s, { id: run, routine: 'log' }, when), run, when, more);

  it('같은 물음은 하나로 — 열려 있으면 글만 새로 하고, 처음 물은 때를 지킨다', () => {
    const a = round(base(), 'r1', at(23, 17, 24), { asks: [ask] });
    const b = round(a.state, 'r2', at(24, 17, 24), { asks: [{ ...ask, title: '알림 문의, 회신하셨나요?' }] });
    expect([a.added.length, b.added.length, b.merged.length]).toEqual([1, 0, 1]);
    expect(b.state.asks).toHaveLength(1);
    expect(b.state.asks[0]).toMatchObject({ title: '알림 문의, 회신하셨나요?', run: 'r2', at: at(23, 17, 24).toISOString() });
  });

  it('처리한 물음은 14일 동안 다시 올리지 않고, 새 사실이 있거나 14일이 지나면 올린다', () => {
    const a = round(base(), 'r1', at(2, 17), { asks: [ask] });
    const closed = applyRoutineOp(a.state, { type: 'ask.close', id: a.added[0].id, how: 'ignore' }, at(2, 18));
    const b = round(closed, 'r2', at(3, 17), { asks: [ask] });
    expect([b.added.length, b.skipped.map((x) => x.how)]).toEqual([0, ['ignore']]);
    expect(round(closed, 'r3', at(3, 17), { asks: [{ ...ask, again: true }] }).added).toHaveLength(1);
    expect(round(closed, 'r4', at(17, 17), { asks: [ask] }).added).toHaveLength(1);
  });

  it('키가 없으면 제목과 고객사로 가리고, 고객사가 다르면 다른 물음이다', () => {
    const q = { title: '점검을 하셨나요?', client: '예시IT' };
    const r = round(base(), 'r1', at(23, 17), { asks: [q, { ...q, title: '점검을  하셨나요' }, { ...q, client: '가나스토어' }] });
    expect(r.state.asks.map((a) => a.client)).toEqual(['예시IT', '가나스토어']);
  });

  it('루틴이 풀렸다고 알린 물음은 닫히고, 화면에서 되살릴 수 있다', () => {
    const a = round(base(), 'r1', at(23, 17), { asks: [ask] });
    const b = round(a.state, 'r2', at(24, 17), { settled: [a.added[0].id] }).state;
    expect(b.asks[0].closed?.how).toBe('settled');
    expect(applyRoutineOp(b, { type: 'ask.reopen', id: b.asks[0].id }, at(24, 18)).asks[0].closed).toBeNull();
  });

  it('모르는 루틴·실행·물음은 던지고, 실행은 루틴마다 40개만 남긴다', () => {
    expect(() => startRun(base(), { id: 'x', routine: '없음' }, at(23, 9))).toThrow(RoutineError);
    expect(() => finish(base(), 'x', at(23, 9))).toThrow('planner_routine_start');
    expect(() => applyRoutineOp(base(), { type: 'ask.close', id: 'x', how: 'task' }, at(23, 9))).toThrow(RoutineError);
    let s = startRun(base(), { id: 'keep', routine: 'log' }, at(1, 9));
    for (let i = 0; i < 45; i++) s = startRun(s, { id: `r${i}`, routine: 'brief' }, at(2, 9, i));
    expect(s.runs.filter((r) => r.routine === 'brief')).toHaveLength(40);
    expect(s.runs[0].id).toBe('keep');
    expect(normalizeRoutines(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});

describe('도구와 저장소', () => {
  let tmp = '';
  let env: ToolEnv;
  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'tb-routines-'));
    const guides = path.join(tmp, 'guides');
    const sessions = path.join(tmp, 'sessions', 'a', 'b');
    await mkdir(guides, { recursive: true });
    await mkdir(sessions, { recursive: true });
    await writeFile(path.join(guides, 'routines.json'), JSON.stringify({ routines: DEFS.map(({ guide: _g, ...d }) => d) }));
    await writeFile(path.join(sessions, 'scheduled-tasks.json'), JSON.stringify({ scheduledTasks: [{ id: 'brief', cronExpression: '10 9 * * 1-5', enabled: true }, { id: 'log', cronExpression: '20 17 * * 1-5' }] }));
    env = { dir: path.join(tmp, 'store'), routinesDir: guides, claudeSessionsDir: path.join(tmp, 'sessions'), by: 'claude', now: () => at(24, 9, 3) };
  });
  afterEach(async () => {
    await removeDir(tmp);
  });
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const run = async (name: string, args: unknown): Promise<any> => {
    const r = await callTool(env, name, args);
    if (!r.ok) throw new Error(r.result.error);
    return r.result;
  };
  const state = async () => {
    const r = await readRoutines(env.dir);
    if (!r.ok) throw new Error(r.error);
    return r.state;
  };

  it('시작하면 지침 경로와 전에 물은 것을 받고, 끝내면 보고와 물음이 남는다', async () => {
    const a = await run('planner_routine_start', { routine: 'brief' });
    expect(a).toMatchObject({ name: '아침 브리핑', now: '2026-11-24 09:03', guide: path.join(tmp, 'guides', 'brief.md'), open_asks: [], closed_asks: [] });
    expect((await state()).routines[0]).toMatchObject({ cron: '10 9 * * 1-5', from: 'claude' });
    const f = await run('planner_routine_finish', { run: a.run, headline: '할 일 1건', report: '**할 일 1건**', asks: [{ title: '회신했나요?', key: 't1' }] });
    expect(f).toMatchObject({ saved: true, status: 'ok', asks_added: ['회신했나요?'] });
    const b = await run('planner_routine_start', { routine: 'log' });
    expect(b.open_asks).toEqual([expect.objectContaining({ title: '회신했나요?', key: 't1' })]);
    const s = await state();
    expect(s.runs.map((r) => [r.routine, r.status])).toEqual([['brief', 'ok'], ['log', 'running']]);
    expect((await run('planner_routine_start', { routine: 'brief' })).last_run).toMatchObject({ status: 'ok', headline: '할 일 1건' });
  });

  it('틀린 입력은 까닭과 함께 돌려주고 저장소를 바꾸지 않는다', async () => {
    const a = await run('planner_routine_start', { routine: 'log' });
    const before = await readFile(path.join(env.dir, 'routines.json'), 'utf8');
    const bad = async (args: object) => run('planner_routine_finish', { run: a.run, headline: '끝', report: '글', ...args });
    await expect(run('planner_routine_start', { routine: '없음' })).rejects.toThrow('모르는 루틴');
    await expect(bad({ run: 'x' })).rejects.toThrow('planner_routine_start');
    await expect(bad({ headline: ' ' })).rejects.toThrow('headline');
    await expect(bad({ status: '좋음' })).rejects.toThrow('status');
    await expect(bad({ files: ['상대/경로.md'] })).rejects.toThrow('전체 경로');
    await expect(bad({ asks: [{ detail: '제목 없음' }] })).rejects.toThrow('title');
    expect(await readFile(path.join(env.dir, 'routines.json'), 'utf8')).toBe(before);
  });

  it('깨진 저장 파일은 옆으로 옮기고 새로 시작하며, 예약 목록이 없거나 깨졌으면 지침의 시각을 쓴다', async () => {
    await mkdir(env.dir, { recursive: true });
    await writeFile(path.join(env.dir, 'routines.json'), '{깨짐');
    expect((await readRoutines(env.dir)).ok).toBe(false);
    await writeFile(path.join(tmp, 'sessions', 'a', 'b', 'scheduled-tasks.json'), '{깨짐');
    expect(await readClaudeSchedule(path.join(tmp, 'sessions'))).toBeNull();
    expect(await readClaudeSchedule(path.join(tmp, '없는 폴더'))).toBeNull();
    await run('planner_routine_start', { routine: 'brief' });
    expect((await state()).routines[0]).toMatchObject({ cron: '0 9 * * 1-5', from: 'guide' });
    expect((await readdir(env.dir)).some((f) => f.startsWith('routines.json.bad-'))).toBe(true);
  });

  it('동시에 고쳐도 하나도 잃지 않는다', async () => {
    await run('planner_routine_start', { routine: 'brief' });
    await Promise.all(Array.from({ length: 8 }, (_, i) => changeRoutines(env.dir, (s) => startRun(s, { id: `p${i}`, routine: 'log' }, at(24, 10, i)))));
    expect((await state()).runs).toHaveLength(9);
  });
});

// 지침 폴더는 공개 사본에 없다 — 없으면 건너뛴다
const GUIDES = path.resolve(import.meta.dirname, '..', 'routines');
describe.skipIf(!existsSync(GUIDES))('저장소의 지침 폴더', () => {
  it('목록의 루틴마다 지침 파일이 있고, 시각을 읽을 수 있으며, 끝에 결과를 남기게 적혀 있다', async () => {
    const defs = await readRoutineDefs(GUIDES);
    expect(defs.length).toBeGreaterThan(0);
    for (const d of defs) {
      expect(parseCron(d.cron), d.id).not.toBeNull();
      expect(await readFile(d.guide, 'utf8'), d.id).toContain('planner_routine_finish');
    }
  });
});
