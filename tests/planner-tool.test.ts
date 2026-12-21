// @vitest-environment node
/**
 * 플래너 도구(electron/planner-tool.ts) — 명령줄·MCP 서버가 할 일 저장소와 작업일지 사안을 다루는 길.
 * 실제 임시 폴더에 쓰고 읽는다. 일지·이름·고객사는 모두 합성 값이다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { applyToStore, readLog, readStore } from '../electron/planner-store';
import { callTool, handleRpc, serveStdio, TOOLS, type ToolEnv } from '../electron/planner-tool';
import { SAMPLE_MANUAL } from '../src/manual/api';
import { addDays } from '../src/planner/dates';
import type { PlannerState, WorklogAnchor } from '../src/planner/types';
import { EXAMPLE_DRAFTS, renderCase, rulesVersion } from '../src/rules';
import { allowSlowDisk, removeDir } from './disk';

allowSlowDisk();

const TODAY = '2026-11-24';
const FOLDER = 'AB Z+ 작업';
const day = (n: number) => addDays(TODAY, n);

let tmp = '';
let dir = '';
let root = '';
let env: ToolEnv;

async function log(folder: string, date: string, title: string, body: string, raw?: Buffer): Promise<string> {
  const file = path.join(root, folder, `[${date}] ${title}.txt`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, raw ?? `[${date}] ${title}\n\n${body}\n`);
  return file;
}

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'tb-planner-tool-'));
  dir = path.join(tmp, 'store');
  root = path.join(tmp, 'worklogs');
  env = { dir, worklogRoot: root, by: 'claude', now: () => new Date(2026, 10, 24, 10, 0, 0) };
  await log(FOLDER, day(-11), '웹훅 점검', '■ (담당A/메신저) 웹훅 연동 설정 전수 확인\n※ event DB 접속 불가로 담당B 대리님에게 조회 요청 예정');
  await log(FOLDER, day(-5), '수집 점검', '■ (홍길동/메일) 수집 누락 원인 문의\n▶ 에이전트 로그 회수 후 원인 확인\n- 대상: 수집 서버 2대\n- 원인 확인 중 — 제조사 회신 대기');
  await log(FOLDER, day(-3), '패치 안내', '■ (담당C/메일) v2.1 패치 안내\n▶ 패치 파일 전달 완료');
  await log(FOLDER, day(-2), '주간 미팅', '■ MX 주간 미팅 회의 (캘린더 일정)\n▶ 회의 참석 — 알림 분류 개선 일정 협의');
});

afterEach(async () => {
  await removeDir(tmp);
});

/* eslint-disable @typescript-eslint/no-explicit-any */
async function run(name: string, args: unknown = {}): Promise<any> {
  const r = await callTool(env, name, args);
  if (!r.ok) throw new Error(`${name} 실패: ${r.result.error}`);
  return r.result;
}

async function fail(name: string, args: unknown = {}): Promise<string> {
  const r = await callTool(env, name, args);
  expect(r.ok).toBe(false);
  return (r.result as { error: string }).error;
}

async function state(): Promise<PlannerState> {
  const r = await readStore(dir);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

async function caseOf(query: string): Promise<WorklogAnchor> {
  const r = await run('planner_worklog_find_case', { query });
  expect(r.total).toBe(1);
  return r.cases[0].case;
}

describe('읽기', () => {
  it('빈 저장소 — 요약은 0건이고 일지의 열린 사안이 후보로 나온다', async () => {
    const r = await run('planner_overview');
    expect(r.today).toBe(TODAY);
    expect(r.counts).toMatchObject({ late: 0, today: 0, week: 0, later: 0, none: 0, waiting: 0, done: 0 });
    expect(r.open_tasks).toEqual([]);
    expect(r.worklog.ready).toBe(true);
    // 닫힌 사안(패치 안내)과 지난 회의 기록은 후보가 아니다
    expect(r.worklog.candidates.map((c: any) => c.title).sort()).toEqual(['수집 누락 원인 문의', '웹훅 연동 설정 전수 확인']);
    expect(r.worklog.candidates.find((c: any) => c.title === '수집 누락 원인 문의')).toMatchObject({ status: 'wait', waiting_on: '제조사', date: day(-5) });
    // 읽기만 했다 — 저장 폴더도 만들지 않는다
    await expect(readdir(dir)).rejects.toThrow();
  });

  it('작업일지 폴더를 모르면 할 일은 그대로 보여 주고 이유를 알린다', async () => {
    const r = await callTool({ ...env, worklogRoot: path.join(tmp, '없는 폴더') }, 'planner_overview', {});
    expect(r.ok).toBe(true);
    expect((r.result as any).worklog).toMatchObject({ ready: false });
    expect((r.result as any).worklog.error).toContain('작업일지 폴더가 없습니다');
  });

  it('사안 찾기 — 낱말은 모두 들어 있어야 하고, 같은 사안은 최근 기록 하나로 묶인다', async () => {
    await log(FOLDER, day(-1), '수집 후속', '■ (홍길동/메일) 수집 누락 원인 문의 (11/19 문의 후속)\n▶ 로그 분석 결과 전달 완료');
    const all = await run('planner_worklog_find_case', {});
    // 지난 회의 기록도 찾는다(달력 일정을 잇는 데 쓴다) — 후보에는 오르지 않고 meeting으로 표시된다
    expect(all.cases.find((c: any) => c.case.title === 'MX 주간 미팅 회의')).toMatchObject({ meeting: true, status: null });
    expect(all.cases.filter((c: any) => c.meeting)).toHaveLength(1);
    const hit = await run('planner_worklog_find_case', { query: '수집 홍길동' });
    expect(hit.total).toBe(1);
    expect(hit.cases[0]).toMatchObject({ first_date: day(-5), occurrences: 2, status: { cls: 'done' } });
    expect(hit.cases[0].case).toMatchObject({ folder: FOLDER, date: day(-1), name: `[${day(-1)}] 수집 후속.txt` });
    expect((await run('planner_worklog_find_case', { query: '수집 담당A' })).total).toBe(0);
    // 닫힌 사안은 open_only에서 빠진다
    const open = await run('planner_worklog_find_case', { open_only: true });
    expect(open.cases.map((c: any) => c.case.title)).toEqual(['웹훅 연동 설정 전수 확인']);
    expect(await fail('planner_worklog_find_case', { folder: '../밖' })).toContain('허용되지 않는 폴더');
  });
});

describe('할 일', () => {
  it('더하고 고치고 끝낸다 — 고친 쪽이 claude로 남는다', async () => {
    const added = await run('planner_task_add', { title: '저장소 증설 용량 산정', client: '예시IT', due: day(3) });
    expect(added.task).toMatchObject({ title: '저장소 증설 용량 산정', client: '예시IT', due: day(3), state: 'todo', by: 'claude' });
    const id = added.task.id;
    expect((await run('planner_task_list')).tasks.map((t: any) => t.id)).toEqual([id]);

    const moved = await run('planner_task_update', { id, due: day(10), waiting_on: '담당B' });
    expect(moved.task).toMatchObject({ due: day(10), state: 'waiting', waiting_on: '담당B' });
    expect((await run('planner_task_update', { id, due: null, state: 'todo' })).task).toMatchObject({ due: null, state: 'todo', group: 'none' });

    const done = await run('planner_task_update', { id, done: true });
    expect(done.task.state).toBe('done');
    expect((await run('planner_task_list')).total).toBe(0);
    expect((await run('planner_task_list', { state: 'done' })).total).toBe(1);
    expect((await state()).tasks[0]).toMatchObject({ by: 'claude' });
    expect((await readLog(dir, 10)).every((e) => e.by === 'claude')).toBe(true);
  });

  it('틀린 입력은 저장소를 바꾸지 않는다', async () => {
    const { task } = await run('planner_task_add', { title: '방화벽 정책 신청' });
    const rev = (await state()).rev;
    expect(await fail('planner_task_add', {})).toContain('title');
    expect(await fail('planner_task_add', { title: '기한 틀림', due: '2026-02-30' })).toContain('날짜');
    expect(await fail('planner_task_add', { title: '방화벽  정책 신청' })).toContain('이미 있습니다');
    expect(await fail('planner_task_add', { title: '오타', duee: day(1) })).toContain('모르는 인자');
    expect(await fail('planner_task_update', { id: 't_없음', title: 'x' })).toContain('찾지 못했습니다');
    expect(await fail('planner_task_update', { id: task.id })).toContain('바꿀 것이 없습니다');
    expect(await fail('planner_task_update', { id: task.id, done: false })).toContain('이미 열린');
    expect(await fail('없는_도구')).toContain('모르는 도구');
    expect((await state()).rev).toBe(rev);
    // 같은 제목이라도 따로 더하겠다고 하면 더한다
    await run('planner_task_add', { title: '방화벽 정책 신청', allow_duplicate: true });
    expect((await state()).tasks).toHaveLength(2);
  });

  it('일지 사안에서 올린 할 일 — 출처가 사안이고, 그 사안은 후보에서 빠진다', async () => {
    const c = await caseOf('웹훅');
    const { task } = await run('planner_task_add', { title: '웹훅 설정 조회 요청', case: c, due: day(1) });
    expect(task.case).toMatchObject({ folder: FOLDER, caseKey: c.caseKey, date: day(-11) });
    expect(task.who).toBe('담당A');
    expect((await state()).tasks[0].origin).toMatchObject({ kind: 'worklog' });
    const o = await run('planner_overview');
    expect(o.worklog.candidates.map((x: any) => x.title)).toEqual(['수집 누락 원인 문의']);
    expect((await run('planner_worklog_find_case', { query: '웹훅' })).cases[0].tasks).toEqual([task.id]);
    expect(await fail('planner_task_add', { title: '다른 제목', case: c })).toContain('같은 사안');
    // 일지에 없는 사안은 잇지 않는다
    expect(await fail('planner_task_add', { title: 'x', case: { ...c, caseKey: '없는사안' } })).toContain('사안을 찾지 못했습니다');
    expect(await fail('planner_task_add', { title: 'x', case: { ...c, name: '..\\밖.txt' } })).toContain('파일명');
  });

  it('일지에서 닫힌 사안의 할 일을 알려 준다', async () => {
    const c = await caseOf('웹훅');
    const { task } = await run('planner_task_add', { title: '웹훅 설정 조회 요청', case: c });
    await log(FOLDER, day(-1), '웹훅 후속', '■ (담당A/메신저) 웹훅 연동 설정 전수 확인 (11/13 문의 후속)\n▶ 조회 결과 안내 완료');
    const o = await run('planner_overview');
    expect(o.worklog.closed_in_worklog).toEqual([{ id: task.id, title: '웹훅 설정 조회 요청', closed_on: day(-1) }]);
  });
});

describe('달력 일정 잇기', () => {
  it('일정을 할 일과 사안에 잇고 끊는다', async () => {
    const c = await caseOf('수집');
    const { task } = await run('planner_task_add', { title: '로그 회수' });
    const ref = { calendar_id: 'primary', event_id: 'evt-1' };
    const r = await run('planner_event_link', { ...ref, task_id: task.id, case: c });
    expect(r.revs).toHaveLength(2);
    let s = await state();
    expect(s.links).toEqual([expect.objectContaining({ calendarId: 'primary', eventId: 'evt-1', anchor: expect.objectContaining({ caseKey: c.caseKey }) })]);
    expect(s.tasks[0].event).toEqual({ calendarId: 'primary', eventId: 'evt-1' });

    expect(await fail('planner_event_link', ref)).toContain('task_id');
    expect(await fail('planner_event_link', { ...ref, event_id: 'evt-2', unlink: true })).toContain('이어진 일지 사안이 없습니다');
    await run('planner_event_link', { ...ref, unlink: true });
    await run('planner_event_link', { ...ref, task_id: task.id, unlink: true });
    s = await state();
    expect(s.links).toEqual([]);
    expect(s.tasks[0].event).toBeNull();
  });
});

describe('작업일지에 적기', () => {
  const ACTS = [{ text: '담당B 대리님에게 조회 요청', facts: ['대상: 웹훅 설정 3건', { text: '설정 화면 접속 불가', details: ['event DB 점검 중'] }] }];
  const BODY = ['', '▶ 담당B 대리님에게 조회 요청', '- 대상: 웹훅 설정 3건', '- 설정 화면 접속 불가', '  > event DB 점검 중'];
  const todays = async (folder = FOLDER) => (await readdir(path.join(root, folder))).filter((n) => n.startsWith(`[${TODAY}]`));

  it('이어지는 사안 — 오늘 일지가 없으면 새로 만들고, 사안 줄은 지난 일지 그대로. 지난 일지는 건드리지 않는다', async () => {
    const c = await caseOf('웹훅');
    const before = await readFile(path.join(root, FOLDER, c.name));
    const dry = await run('planner_worklog_add', { case: c, summary: '', acts: ACTS, dry_run: true });
    expect(dry).toMatchObject({ dry_run: true, created: true });
    expect(await todays()).toEqual([]);

    const r = await run('planner_worklog_add', { case: c, summary: '', acts: ACTS });
    expect(r).toMatchObject({ date: TODAY, folder: FOLDER, file: `[${TODAY}] 웹훅 연동 설정 전수 확인.txt`, created: true, rules: rulesVersion() });
    expect(r.block).toBe(dry.block);
    const text = await readFile(path.join(root, FOLDER, r.file), 'utf8');
    expect(text).toBe(`[${TODAY}] 웹훅 연동 설정 전수 확인\n\n${['■ (담당A/메신저) 웹훅 연동 설정 전수 확인', ...BODY].join('\n')}\n`);
    expect((await readFile(path.join(root, FOLDER, c.name))).equals(before)).toBe(true);
    // 이어 적은 것은 같은 사안으로 묶인다
    expect((await run('planner_worklog_find_case', { query: '웹훅' })).cases[0]).toMatchObject({ occurrences: 2, first_date: day(-11) });
  });

  it('새 사안 — 돌려준 case로 바로 할 일을 올린다', async () => {
    const [example] = EXAMPLE_DRAFTS;
    const r = await run('planner_worklog_add', { ...example, summary: '설치파일 전달' });
    expect(r).toMatchObject({ file: `[${TODAY}] 설치파일 전달.txt`, block: renderCase(example), case: { title: example.title, date: TODAY } });
    expect(r.fixed).toBeUndefined();
    expect(r.notices).toBeUndefined();
    const { task } = await run('planner_task_add', { title: '반입 일정 확인', case: r.case });
    expect(task).toMatchObject({ who: '홍길동', case: { name: r.file } });
  });

  it('지난 회의를 이어 적으면 달력 일정 표시도 그대로다 — 남은 할 일 후보로 오르지 않게', async () => {
    const r = await run('planner_worklog_add', { case: await caseOf('주간 미팅'), summary: '', notes: ['회의록: Notion 예시 회의 > 주간 미팅'], acts: [{ text: '알림 분류 기준 협의' }] });
    expect(r.block.split('\n')[0]).toBe('■ MX 주간 미팅 회의 (캘린더 일정)');
    expect((await run('planner_worklog_find_case', { query: '주간 미팅' })).cases[0]).toMatchObject({ meeting: true, occurrences: 2 });
  });

  it('오늘 일지가 있으면 끝에만 붙인다 — BOM·CRLF와 앞 내용은 바이트 그대로, 원본은 백업', async () => {
    const original = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`[${TODAY}] 오늘 작업\r\n\r\n■ (담당C/메일) 계정 추가 요청\r\n▶ 계정 2개 추가 완료\r\n\r\n`, 'utf8')]);
    const file = await log(FOLDER, TODAY, '오늘 작업', '', original);
    const c = await caseOf('웹훅');
    const r = await run('planner_worklog_add', { case: c, summary: '', acts: ACTS });
    expect(r).toMatchObject({ file: `[${TODAY}] 오늘 작업.txt`, created: false });
    const after = await readFile(file);
    const head = original.subarray(0, original.length - 4); // 끝의 빈 줄 둘은 정리된다
    expect(after.subarray(0, head.length).equals(head)).toBe(true);
    expect(after.subarray(head.length).toString('utf8')).toBe(`\r\n\r\n${['■ (담당A/메신저) 웹훅 연동 설정 전수 확인', ...BODY].join('\r\n')}\r\n`);
    expect((await readFile(r.backup)).equals(original)).toBe(true);
    expect(path.dirname(r.backup)).toBe(path.join(dir, 'worklog-backup'));
    // 같은 블록을 두 번 붙이지 않는다
    expect(await fail('planner_worklog_add', { case: c, summary: '', acts: ACTS })).toContain('같은 블록이 이미 있습니다');
    expect((await readFile(file)).equals(after)).toBe(true);
    // 같은 사안에 새 내용이면 그 블록 안에 덧붙인다 — ■ 줄은 다시 쓰지 않고, 앞 바이트(BOM·CRLF)는 그대로다
    const more = await run('planner_worklog_add', { case: c, summary: '', acts: [{ text: '조회 결과 안내' }] });
    expect(more).toMatchObject({ merged: true, added: '▶ 조회 결과 안내', case: { nth: 0, name: r.file, line: r.case.line } });
    expect(more.notices).toHaveLength(1);
    expect(more.notices[0]).toContain('그 블록 안에 덧붙였습니다');
    const merged = await readFile(file);
    expect(merged.subarray(0, after.length).equals(after)).toBe(true);
    expect(merged.subarray(after.length).toString('utf8')).toBe('\r\n▶ 조회 결과 안내\r\n');
    expect(more.block).toBe(['■ (담당A/메신저) 웹훅 연동 설정 전수 확인', ...BODY, '', '▶ 조회 결과 안내'].join('\n'));
  });

  describe('같은 날 같은 사안은 ■ 블록 하나 (v0.40.1)', () => {
    const FIRST = '■ (담당A/메신저) 웹훅 연동 설정 전수 확인\n※ 요청 범위: 운영 서버\n\n▶ 설정 목록 조회\n- 대상: 웹훅 설정 3건';
    const OTHER = '■ (담당C/메일) 계정 추가 요청\n\n▶ 계정 2개 추가 완료';
    const heads = (text: string) => text.split('\n').filter((l) => l.startsWith('■'));
    const read = async (name: string) => readFile(path.join(root, FOLDER, name), 'utf8');

    it('그 블록이 일지의 마지막이면 블록 끝에 ▶ 줄을 잇는다 — find_case는 그날 한 건으로 센다', async () => {
      await log(FOLDER, TODAY, '오늘 작업', `${OTHER}\n\n${FIRST}`);
      const c = await caseOf('웹훅');
      expect(c.date).toBe(TODAY);
      const r = await run('planner_worklog_add', { case: c, summary: '', acts: [{ text: '담당B 대리님에게 조회 요청', facts: ['설정 화면 접속 불가'] }] });
      expect(r).toMatchObject({ merged: true, merged_line: c.line, case: { line: c.line, nth: 0, date: TODAY } });
      const text = await read(r.file);
      expect(text).toBe(`[${TODAY}] 오늘 작업\n\n${OTHER}\n\n${FIRST}\n\n▶ 담당B 대리님에게 조회 요청\n- 설정 화면 접속 불가\n`);
      expect(heads(text)).toHaveLength(2);
      // 오늘 한 번, 11일 전 한 번 — 오늘 둘로 세지 않는다
      expect((await run('planner_worklog_find_case', { query: '웹훅' })).cases[0]).toMatchObject({ occurrences: 2 });
    });

    it('뒤에 다른 ■가 있으면 다음 ■ 앞에 끼운다 — 뒤 사안과 거기에 이은 할 일은 그대로', async () => {
      await log(FOLDER, TODAY, '오늘 작업', `${FIRST}\n\n${OTHER}`);
      const other = (await run('planner_worklog_find_case', { query: '계정 추가' })).cases[0].case;
      const { task } = await run('planner_task_add', { title: '계정 권한 확인', case: other });
      const c = await caseOf('웹훅');

      const dry = await run('planner_worklog_add', { case: c, summary: '', acts: [{ text: '조회 결과 안내' }], dry_run: true });
      expect(await read(c.name)).toBe(`[${TODAY}] 오늘 작업\n\n${FIRST}\n\n${OTHER}\n`);
      const r = await run('planner_worklog_add', { case: c, summary: '', acts: [{ text: '조회 결과 안내' }] });
      // 써 보기와 실제가 같은 자리 · 같은 모양
      expect(dry).toMatchObject({ dry_run: true, merged: true, merged_line: r.merged_line, added: r.added, block: r.block });
      expect(await read(r.file)).toBe(`[${TODAY}] 오늘 작업\n\n${FIRST}\n\n▶ 조회 결과 안내\n\n${OTHER}\n`);
      expect(r.block).toBe(`${FIRST}\n\n▶ 조회 결과 안내`);
      // 줄이 밀린 뒤 사안도 다시 찾는다 — 이어 둔 할 일이 그 사안을 가리킨다
      const moved = (await run('planner_worklog_find_case', { query: '계정 추가' })).cases[0].case;
      expect(moved.line).toBe(other.line + 2);
      const linked = (await run('planner_task_list')).tasks.find((x: any) => x.id === task.id);
      expect(linked.case).toMatchObject({ title: '계정 추가 요청', name: r.file });
    });

    it('메모는 있던 메모 뒤(첫 ▶ 앞), 전달물은 블록 끝에 — 이미 적힌 줄은 그대로', async () => {
      await log(FOLDER, TODAY, '오늘 작업', `${FIRST}\n\n※ 조회 결과\n설정 A: 정상\n\n${OTHER}`);
      const r = await run('planner_worklog_add', {
        case: await caseOf('웹훅'),
        summary: '',
        notes: ['담당B 대리님 회신 받음'],
        acts: [{ text: '조회 결과 안내' }],
        deliverables: [{ name: '안내 문구', raw: '설정 3건 모두 정상입니다.' }],
      });
      expect(r.merged).toBe(true);
      expect(await read(r.file)).toBe(
        `[${TODAY}] 오늘 작업\n\n` +
          '■ (담당A/메신저) 웹훅 연동 설정 전수 확인\n※ 요청 범위: 운영 서버\n※ 담당B 대리님 회신 받음\n\n▶ 설정 목록 조회\n- 대상: 웹훅 설정 3건\n\n▶ 조회 결과 안내\n\n' +
          `※ 조회 결과\n설정 A: 정상\n\n※ 안내 문구\n설정 3건 모두 정상입니다.\n\n${OTHER}\n`,
      );
      expect(r.added).toBe('※ 담당B 대리님 회신 받음\n\n▶ 조회 결과 안내\n\n※ 안내 문구\n설정 3건 모두 정상입니다.');
      // 더할 줄이 그 블록에 모두 있으면 쓰지 않는다
      const before = await read(r.file);
      expect(await fail('planner_worklog_add', { case: await caseOf('웹훅'), summary: '', acts: [{ text: '조회 결과 안내' }] })).toContain('같은 줄이 이미 있습니다');
      expect(await read(r.file)).toBe(before);
    });

    it('다른 날의 사안을 이어 적으면 그날 일지 끝에 새 블록 — 지난 일지는 그대로', async () => {
      await log(FOLDER, TODAY, '오늘 작업', OTHER);
      const c = await caseOf('웹훅');
      expect(c.date).toBe(day(-11));
      const past = await readFile(path.join(root, FOLDER, c.name));
      const r = await run('planner_worklog_add', { case: c, summary: '', acts: [{ text: '조회 결과 안내' }] });
      expect(r.merged).toBeUndefined();
      expect(await read(r.file)).toBe(`[${TODAY}] 오늘 작업\n\n${OTHER}\n\n■ (담당A/메신저) 웹훅 연동 설정 전수 확인\n\n▶ 조회 결과 안내\n`);
      expect((await readFile(path.join(root, FOLDER, c.name))).equals(past)).toBe(true);
      // 지난 일지의 case를 다시 넘겨도 오늘은 방금 만든 그 블록에 덧붙는다
      const again = await run('planner_worklog_add', { case: c, summary: '', acts: [{ text: '설정 변경 완료' }] });
      expect(again).toMatchObject({ merged: true, case: { date: TODAY, nth: 0 } });
      expect(heads(await read(again.file))).toHaveLength(2);
    });

    it('새 사안으로 적어도 같은 제목이 오늘 있으면 그 블록에 — 고객사 표지가 다르거나 회의면 따로 둔다', async () => {
      await log(FOLDER, TODAY, '오늘 작업', `■ (홍길동/메일) 수집 서버 점검\n\n▶ 점검 일정 안내\n\n■ 수집 서버 점검 (캘린더 일정)`);
      const same = await run('planner_worklog_add', { title: '수집 서버 점검', who: ['담당C'], channel: '메신저', summary: '', acts: [{ text: '점검 완료' }] });
      expect(same.merged).toBe(true);
      const text = await read(same.file);
      // 사안 줄은 먼저 적힌 것 그대로이고, 회의 블록에는 넣지 않았다
      expect(heads(text)).toEqual(['■ (홍길동/메일) 수집 서버 점검', '■ 수집 서버 점검 (캘린더 일정)']);
      expect(text).toContain('▶ 점검 일정 안내\n\n▶ 점검 완료\n\n■ 수집 서버 점검 (캘린더 일정)');
    });
  });

  it('그 작업의 요약을 첫 줄 제목과 파일 이름 끝에 더한다 — 적힌 제목은 그대로, 이미 있는 작업이면 더하지 않는다 (v0.36.0)', async () => {
    const before = `[${TODAY}] 오늘 작업\n\n■ (담당C/메일) 계정 추가 요청\n▶ 계정 2개 추가 완료\n`;
    const old = path.basename(await log(FOLDER, TODAY, '오늘 작업', before.split('\n\n')[1]));
    const first = (await run('planner_worklog_find_case', { query: '계정 추가' })).cases[0].case;
    const { task } = await run('planner_task_add', { title: '계정 권한 확인', case: first });

    const dry = await run('planner_worklog_add', { title: '수집 서버 패치', summary: '운영팀 수집 서버 패치', dry_run: true });
    expect(dry).toMatchObject({ file: `[${TODAY}] 오늘 작업, 운영팀 수집 서버 패치.txt`, renamed_from: old });
    expect(await todays()).toEqual([old]);

    const r = await run('planner_worklog_add', { title: '수집 서버 패치', summary: '운영팀 수집 서버 패치 (11/18 문의 후속)' });
    expect(r).toMatchObject({ file: dry.file, created: false, title_line: `[${TODAY}] 오늘 작업, 운영팀 수집 서버 패치`, case: { name: dry.file } });
    expect(await todays()).toEqual([r.file]);
    const text = await readFile(path.join(root, FOLDER, r.file), 'utf8');
    expect(text).toBe(`${before.replace('오늘 작업', '오늘 작업, 운영팀 수집 서버 패치')}\n■ 수집 서버 패치\n`);
    // 옛 이름을 가리키던 할 일의 이음도 따라간다
    expect((await state()).tasks.find((t) => t.id === task.id)?.origin).toMatchObject({ anchor: { name: r.file } });

    // 이미 들어 있는 작업·빈 요약 — 이름도 제목도 그대로
    for (const summary of ['운영팀  수집서버 패치', '']) {
      const again = await run('planner_worklog_add', { title: `점검 ${summary.length}`, summary });
      expect(again.file).toBe(r.file);
      expect(again.renamed_from).toBeUndefined();
    }
    // 기본 고객사가 아니면 고객사 이름으로 시작한다
    const long = await run('planner_worklog_add', { title: '긴 제목', summary: `${'가'.repeat(190)}` });
    expect(long.file).toBe(r.file); // 파일 이름이 너무 길어지면 첫 줄에만 더한다
    expect(long.title_line).toContain('가'.repeat(190));
    expect(long.notices.join()).toContain('worklog.file-title');
  });

  it('직접 적은 사안처럼 제목에 요약이 없는 것을 알려 주고, planner_worklog_title로 채운다 — 본문은 그대로 (v0.37.0)', async () => {
    const body = '■ 수집 서버 점검\n\n▶ 점검 완료\n\n■ (홍길동/메신저) 보고서 화면 오류 문의\n\n▶ 원인 확인';
    await log(FOLDER, TODAY, '수집 서버 점검', body);
    const add = await run('planner_worklog_add', { title: '알림 설정 변경', acts: [{ text: '알림 설정 변경 완료' }], summary: '알림 설정 변경' });
    expect(add.untitled).toEqual(['보고서 화면 오류 문의']);

    const look = await run('planner_worklog_title');
    expect(look).toMatchObject({ file: add.file, untitled: ['보고서 화면 오류 문의'] });
    const before = await readFile(path.join(root, FOLDER, add.file), 'utf8');

    const item = { title: '보고서 화면 오류 문의', summary: '운영팀 보고서 화면 오류 확인' };
    const dry = await run('planner_worklog_title', { items: [item], dry_run: true });
    expect(await readdir(path.join(root, FOLDER))).toContain(add.file);
    const r = await run('planner_worklog_title', { items: [item] });
    expect(r).toMatchObject({ file: dry.file, renamed_from: add.file, title_line: dry.title_line });
    expect(r.file).toBe(`[${TODAY}] 수집 서버 점검, 알림 설정 변경, 운영팀 보고서 화면 오류 확인.txt`);
    expect(r.untitled).toBeUndefined();
    const after = await readFile(path.join(root, FOLDER, r.file), 'utf8');
    expect(after.split('\n').slice(1)).toEqual(before.split('\n').slice(1));
    expect((await readdir(path.join(root, FOLDER))).filter((n) => n.startsWith(`[${TODAY}]`))).toEqual([r.file]);
    expect(await readFile(r.backup, 'utf8')).toBe(before);

    expect(await fail('planner_worklog_title', { items: [{ title: '없는 사안', summary: '요약' }] })).toContain('없는 사안');
    expect(await fail('planner_worklog_title', { items: [{ title: '알림 설정 변경' }] })).toContain('summary');
    expect(await fail('planner_worklog_title', { date: day(-1) })).toContain('없습니다');
  });

  it('새로 만든 일지의 이름이 바뀌어도 "도구가 만든 일지" 기록이 따라간다 — 지우면 되살리지 않는다', async () => {
    await run('planner_worklog_add', { title: '첫 사안', summary: '첫 작업' });
    const r = await run('planner_worklog_add', { title: '둘째 사안', summary: '둘째 작업' });
    expect(r.file).toBe(`[${TODAY}] 첫 작업, 둘째 작업.txt`);
    const made = JSON.parse(await readFile(path.join(dir, 'worklog-created.json'), 'utf8'));
    expect(made).toEqual([expect.objectContaining({ folder: FOLDER, date: TODAY, name: r.file })]);
    await rm(path.join(root, FOLDER, r.file));
    expect(await fail('planner_worklog_add', { title: '셋째 사안', summary: '셋째 작업' })).toContain(r.file);
  });

  it('고칠 수 있는 줄은 고쳐 쓰고 무엇을 고쳤는지 알린다 — 어긋난 줄이 있으면 아무것도 쓰지 않는다', async () => {
    const r = await run('planner_worklog_add', { title: '패치 파일 요청', summary: '', who: ['홍길동 책임님'], channel: '메일', acts: [{ text: '패치 파일 전달 완료', facts: ['대상: 수집 서버 2대 — 고객 회신 대기'] }] });
    expect(r.block).toBe('■ (홍길동/메일) 패치 파일 요청\n\n▶ 패치 파일 전달\n- 대상: 수집 서버 2대');
    expect(r.fixed.map((f: any) => f.rule)).toEqual(expect.arrayContaining(['worklog.who-name', 'worklog.ending', 'worklog.no-waiting']));
    const file = path.join(root, FOLDER, r.file);
    const before = await readFile(file);
    const error = await fail('planner_worklog_add', { title: '로그 확인', summary: '', acts: [{ text: '담당자 확인 후 회신 예정' }, { text: '안내서 https://docs.example.com/a 전달' }] });
    // 까닭은 규칙마다 한 줄씩
    expect(error).toContain('[worklog.no-waiting]');
    expect(error).toContain('[worklog.plain-text]');
    expect((await readFile(file)).equals(before)).toBe(true);
  });

  it('어느 날·어느 폴더에 적는가', async () => {
    await mkdir(path.join(root, '기타 작업 내용'));
    expect(await run('planner_worklog_add', { title: '사내 공유 자료 정리', summary: '', folder: '기타 작업 내용', date: day(-1) })).toMatchObject({ folder: '기타 작업 내용', date: day(-1), created: true });
    expect(await fail('planner_worklog_add', { title: '없는 폴더', summary: '', folder: '새 폴더' })).toContain('그런 일지 폴더가 없습니다');
    expect(await fail('planner_worklog_add', { title: '처음 보는 고객사 일', summary: '', client: '없는고객사' })).toContain('등록한 고객사가 아닙니다');
    expect(await fail('planner_worklog_add', { title: '내일 일', summary: '', date: day(1) })).toContain('아직 오지 않은 날');
    expect(await fail('planner_worklog_add', { title: '옛날 일', summary: '', date: day(-15) })).toContain('14일보다');
    await log(FOLDER, TODAY, '하나', '■ 사안 하나\n▶ 처리 완료');
    await log(FOLDER, TODAY, '둘', '■ 사안 둘\n▶ 처리 완료');
    expect(await fail('planner_worklog_add', { title: '고를 수 없음', summary: '' })).toContain('2개');
  });

  it('도구가 만든 일지를 사용자가 지웠으면 되살리지 않는다 — 다시 만들라고 했을 때만', async () => {
    const r = await run('planner_worklog_add', { title: '첫 사안', summary: '' });
    await rm(path.join(root, FOLDER, r.file));
    expect(await fail('planner_worklog_add', { title: '둘째 사안', summary: '' })).toContain('recreate');
    expect(await todays()).toEqual([]);
    expect(await run('planner_worklog_add', { title: '둘째 사안', summary: '', recreate: true })).toMatchObject({ created: true });
  });

  it('인자 모양이 틀리면 쓰지 않는다', async () => {
    const c = await caseOf('웹훅');
    expect(await fail('planner_worklog_add', {})).toContain('title');
    expect(await fail('planner_worklog_add', { title: '사안' })).toContain('summary');
    expect(await fail('planner_worklog_add', { case: c, title: '둘 다', summary: '' })).toContain('하나만');
    expect(await fail('planner_worklog_add', { case: c, summary: '', who: ['홍길동'] })).toContain('지난 사안의 것');
    expect(await fail('planner_worklog_add', { title: '사안', summary: '', acts: [{ text: '한 줄\n■ 숨긴 사안' }] })).toContain('줄바꿈');
    expect(await fail('planner_worklog_add', { title: '사안', summary: '', acts: [{ text: '가'.repeat(600) }] })).toContain('너무 깁니다');
    expect(await fail('planner_worklog_add', { title: '사안', summary: '', acts: Array.from({ length: 61 }, () => ({ text: '줄' })) })).toContain('60줄');
    expect(await fail('planner_worklog_add', { title: '사안', summary: '', acts: [{ text: '확인', fact: [] }] })).toContain('모르는 칸');
    expect(await fail('planner_worklog_add', { title: '사안', summary: '', deliverables: [{ name: '쿼리', raw: 'SELECT 1;' }] })).toContain('acts');
    expect(await todays()).toEqual([]);
  });
});

describe('규칙 내주기', () => {
  it('범위마다 글과 판 번호를 준다 — 일지는 본보기와 함께', async () => {
    const w = await run('planner_rules', { scope: 'worklog' });
    expect(w.version).toBe(rulesVersion());
    expect(w.examples.map((x: any) => x.block)).toEqual(EXAMPLE_DRAFTS.map(renderCase));
    for (const scope of ['weekly', 'task']) expect((await run('planner_rules', { scope })).rules.length).toBeGreaterThan(100);
    expect(await fail('planner_rules', {})).toContain('scope');
  });

  it('주간보고 검사 — 앱과 같은 해석기', async () => {
    const file = path.join(tmp, '[2026.11.16 ~ 2026.11.22] 주간보고.md');
    await writeFile(file, '@CURRENT 2026-11-16 ~ 2026-11-22\n@AUTHOR 김테스트\n\n# 2026-11-16(월)\n@LOC 본사\n@CUS AB Z+\n@SUM [AB Z+] 점검\n- 점검\n');
    const r = await run('planner_weekly_check', { file });
    expect(r).toMatchObject({ days: 1, pass: false });
    expect(await fail('planner_weekly_check', { file: '보고.md' })).toContain('전체 경로');
  });
});

describe('바뀐 기록 · 되돌리기', () => {
  it('도구가 고친 것을 되돌린다', async () => {
    const { task, rev } = await run('planner_task_add', { title: '대시보드 템플릿 정리' });
    const upd = await run('planner_task_update', { id: task.id, due: day(2) });
    const list = await run('planner_changes');
    expect(list.changes.map((c: any) => [c.rev, c.op, c.by, c.undoable])).toEqual([
      [upd.revs[0], 'task.update', 'claude', true],
      [rev, 'task.add', 'claude', true],
    ]);
    expect(list.changes[0].title).toBe('대시보드 템플릿 정리');

    // 더한 기록은 그 뒤에 고쳐졌으므로 되돌리지 않는다 — 고친 것부터 되돌린다
    expect(await fail('planner_undo', { rev })).toContain('그 뒤에 다시 바뀐');
    await run('planner_undo', { rev: upd.revs[0] });
    expect((await state()).tasks[0]).toMatchObject({ id: task.id, due: null });
    await run('planner_undo', { rev });
    expect((await state()).tasks).toEqual([]);
    expect(await fail('planner_undo', { rev })).toContain('이미 없습니다');
    expect(await fail('planner_undo', { rev: 999 })).toContain('찾지 못했습니다');
    expect(await fail('planner_undo', {})).toContain('rev');
  });

  it('앱에서 사용자가 고친 것은 되돌리지 않는다', async () => {
    const r = await applyToStore(dir, { type: 'task.add', draft: { title: '사용자가 더한 일' } }, 'app');
    expect(r.ok).toBe(true);
    const list = await run('planner_changes', { by: 'app' });
    expect(list.changes).toEqual([expect.objectContaining({ by: 'app', undoable: false })]);
    expect(await fail('planner_undo', { rev: list.changes[0].rev })).toContain('사용자가 고친 기록');
    expect((await state()).tasks).toHaveLength(1);
  });
});

describe('MCP 서버', () => {
  const rpc = (id: number | string, method: string, params?: unknown) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });

  it('initialize — 아는 규격 날짜는 그대로, 모르는 날짜는 아는 최신으로 답한다', async () => {
    const a: any = await handleRpc(env, rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } }));
    expect(a).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'tb-planner' } } });
    const b: any = await handleRpc(env, rpc(2, 'initialize', { protocolVersion: '2099-01-01' }));
    expect(b.result.protocolVersion).toBe('2025-06-18');
    expect(b.result.instructions).toContain('planner_overview');
  });

  it('tools/list — 읽기 도구에는 읽기 전용 표시', async () => {
    const r: any = await handleRpc(env, rpc(3, 'tools/list'));
    expect(r.result.tools.map((t: any) => t.name)).toEqual(TOOLS.map((t) => t.name));
    for (const t of r.result.tools) {
      expect(t.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      expect(t.description.length).toBeGreaterThan(10);
    }
    const ro = Object.fromEntries(r.result.tools.map((t: any) => [t.name, t.annotations.readOnlyHint]));
    expect(ro).toMatchObject({ planner_overview: true, planner_task_list: true, planner_worklog_find_case: true, planner_changes: true, planner_rules: true, planner_weekly_check: true, planner_task_add: false, planner_worklog_add: false, planner_undo: false });
  });

  it('tools/call — 결과는 글자 JSON, 틀린 입력은 isError', async () => {
    const ok: any = await handleRpc(env, rpc('a', 'tools/call', { name: 'planner_task_add', arguments: { title: '분기 리뷰 자료' } }));
    expect(ok.result.isError).toBe(false);
    expect(JSON.parse(ok.result.content[0].text).task.title).toBe('분기 리뷰 자료');
    const bad: any = await handleRpc(env, rpc('b', 'tools/call', { name: 'planner_task_add', arguments: {} }));
    expect(bad.result.isError).toBe(true);
    expect(JSON.parse(bad.result.content[0].text).error).toContain('title');
    expect(await handleRpc(env, rpc('c', 'tools/call', { name: '없는_도구' }))).toMatchObject({ id: 'c', error: { code: -32602 } });
  });

  it('실행기가 전한 말(옛 묶음으로 돌고 있음)은 성공·실패 결과에 모두 실린다', async () => {
    const old = { ...env, notice: '옛 묶음' };
    expect((await callTool(old, 'planner_rules', { scope: 'task' })).result).toMatchObject({ notice: '옛 묶음' });
    expect((await callTool(old, 'planner_rules', {})).result).toMatchObject({ notice: '옛 묶음' });
    expect(await run('planner_rules', { scope: 'task' })).not.toHaveProperty('notice');
  });

  it('알림에는 답하지 않고, 모르는 요청은 오류로 답한다', async () => {
    expect(await handleRpc(env, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect(await handleRpc(env, { jsonrpc: '2.0', id: 9, result: {} })).toBeNull();
    expect(await handleRpc(env, rpc(4, 'ping'))).toEqual({ jsonrpc: '2.0', id: 4, result: {} });
    expect(await handleRpc(env, rpc(5, 'resources/list'))).toMatchObject({ id: 5, error: { code: -32601 } });
    expect(await handleRpc(env, { id: 6, method: 'ping' })).toMatchObject({ id: 6, error: { code: -32600 } });
    expect(await handleRpc(env, 'x')).toMatchObject({ id: null, error: { code: -32600 } });
  });

  it('표준 입출력 — 한 줄에 하나씩, 온 순서대로 답한다', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', (c: Buffer) => chunks.push(c));
    const served = serveStdio(env, input, output);
    input.write(`${JSON.stringify(rpc(1, 'initialize', { protocolVersion: '2025-06-18' }))}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    input.write('{깨진 줄\n\n');
    input.write(`${JSON.stringify(rpc(2, 'tools/call', { name: 'planner_task_add', arguments: { title: '첫째' } }))}\n`);
    input.write(`${JSON.stringify(rpc(3, 'tools/call', { name: 'planner_task_list', arguments: {} }))}\n`);
    input.end();
    await served;
    const out = Buffer.concat(chunks).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(out.map((m) => m.id)).toEqual([1, null, 2, 3]);
    expect(out[1].error.code).toBe(-32700);
    expect(JSON.parse(out[3].result.content[0].text).tasks.map((t: any) => t.title)).toEqual(['첫째']);
  });

  it('세션이 열려 있는 동안 소스가 바뀌면 다음 요청부터 새것으로 돌고, 도구 목록이 바뀌었다고 알린다 (v0.37.0)', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', (c: Buffer) => chunks.push(c));
    let left = 0;
    const newer = { handle: async (e: ToolEnv, m: unknown) => ({ jsonrpc: '2.0', id: (m as { id: number }).id, result: { newer: true, notice: e.notice } }), notice: '새 묶음' };
    const served = serveStdio(env, input, output, async () => (++left === 2 ? newer : null));
    for (const id of [1, 2, 3]) input.write(`${JSON.stringify(rpc(id, 'tools/call', { name: 'planner_task_list', arguments: {} }))}\n`);
    input.end();
    await served;
    const out = Buffer.concat(chunks).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(out.map((m) => m.id ?? m.method)).toEqual([1, 'notifications/tools/list_changed', 2, 3]);
    expect(out[0].result.newer).toBeUndefined();
    expect(out.slice(2).map((m) => m.result)).toEqual([{ newer: true, notice: '새 묶음' }, { newer: true, notice: '새 묶음' }]);
  });
});

describe('확인 절차 (v0.40.0)', () => {
  const INSTALL = '설치 후 에이전트가 목록에 안 보임';

  beforeEach(async () => {
    const manualDir = path.join(tmp, '매뉴얼');
    await mkdir(manualDir, { recursive: true });
    for (const f of SAMPLE_MANUAL) await writeFile(path.join(manualDir, f.name), f.text);
    env = { ...env, manualDir };
  });

  it('문의의 글로 가까운 유형과 그 다섯 줄을 돌려준다 — 읽기만 한다', async () => {
    const r = await run('planner_manual_find', { text: '어제 설치한 에이전트가 목록에서 보이지 않습니다\n기동 로그는 아직 받지 못함' });
    expect(r.types).toBe(3);
    expect(r.candidates[0]).toMatchObject({ file: '01-앱.md', type: INSTALL, look: expect.stringContaining('액세스 키'), cause: '다른 프로젝트의 키로 설치' });
    expect(r.candidates[0].branches).toHaveLength(2);
    expect(r.candidates[0].say).toContain('확인');
    expect(r.note).toContain('planner_manual_link');
    expect((await state()).rev).toBe(0);
    const all = await run('planner_manual_find', { all: true });
    expect(all.all.map((t: any) => t.file)).toEqual(['01-앱.md', '01-앱.md', '02-서버.md']);
    expect(await fail('planner_manual_find', {})).toContain('case나 text');
  });

  it('사안에 유형을 잇고, 다시 찾으면 이은 것이 함께 나온다 — 채팅이 고른 것은 AI가 고른 것으로 남는다', async () => {
    const c = await caseOf('수집 누락');
    const before = await run('planner_manual_find', { case: c });
    expect(before.linked).toBeNull();
    expect(before.case.caseKey).toBe(c.caseKey);
    const r = await run('planner_manual_link', { case: c, file: '01-앱.md', type: INSTALL });
    expect(r.linked).toMatchObject({ file: '01-앱.md', type: INSTALL, by: 'ai' });
    expect((await state()).procs).toEqual([{ folder: FOLDER, caseKey: c.caseKey, title: '수집 누락 원인 문의', file: '01-앱.md', type: INSTALL, by: 'ai' }]);
    expect((await run('planner_manual_find', { case: c })).linked).toMatchObject({ type: INSTALL, by: 'ai' });
    // 다시 이으면 바뀐다 — 사안 하나에 절차 하나
    await run('planner_manual_link', { case: c, file: '02-서버.md', type: '서버가 목록에 안 보임' });
    expect((await state()).procs.map((p) => p.file)).toEqual(['02-서버.md']);
    const none = await run('planner_manual_link', { case: c, none: true });
    expect(none.linked).toEqual({ none: true, by: 'ai' });
    expect((await run('planner_manual_find', { case: c })).linked).toEqual({ none: true, by: 'ai' });
    await run('planner_undo', { rev: none.rev });
    expect((await state()).procs.map((p) => p.file)).toEqual(['02-서버.md']);
    await run('planner_manual_link', { case: c, unlink: true });
    expect((await state()).procs).toEqual([]);
  });

  it('매뉴얼에 없는 유형이나 모자란 인자는 받지 않는다', async () => {
    const c = await caseOf('수집 누락');
    expect(await fail('planner_manual_link', { case: c, file: '01-앱.md', type: '없는 유형' })).toContain('찾지 못했습니다');
    expect(await fail('planner_manual_link', { case: c, file: '01-앱.md' })).toContain('함께');
    expect(await fail('planner_manual_link', { case: c })).toContain('하나만');
    expect(await fail('planner_manual_link', { case: c, none: true, unlink: true })).toContain('하나만');
    expect(await fail('planner_manual_link', { file: '01-앱.md', type: INSTALL })).toContain('case');
    expect((await state()).procs).toEqual([]);
    env = { ...env, manualDir: path.join(tmp, '없는 폴더') };
    expect(await fail('planner_manual_find', { text: '설치' })).toContain('확인 절차 폴더');
  });
});

describe('실행기 (scripts/planner-tool.mjs)', () => {
  function launch(args: string[], stdin?: string): Promise<{ code: number | null; out: string; err: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts', 'planner-tool.mjs'), ...args], {
        cwd: process.cwd(),
        env: { ...process.env, TB_PLANNER_DIR: dir, TB_WORKLOG_ROOT: root },
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
      child.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, out, err }));
      child.stdin.end(stdin ?? '');
    });
  }

  it('명령줄로 더하고, MCP 서버로 같은 저장소를 읽는다', async () => {
    const argFile = path.join(tmp, 'args.json');
    await writeFile(argFile, JSON.stringify({ title: '정기점검 체크리스트 갱신', due: TODAY }));
    const added = await launch(['call', 'planner_task_add', `@${argFile}`]);
    expect(added.err).toBe('');
    expect(added.code).toBe(0);
    expect(JSON.parse(added.out).task.title).toBe('정기점검 체크리스트 갱신');

    const bad = await launch(['call', 'planner_task_add', '-'], '{}');
    expect(bad.code).toBe(1);
    expect(JSON.parse(bad.out).error).toContain('title');

    const session = [
      rpcLine(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      rpcLine(2, 'tools/list'),
      rpcLine(3, 'tools/call', { name: 'planner_overview', arguments: {} }),
    ].join('\n');
    const mcp = await launch(['mcp'], `${session}\n`);
    expect(mcp.code).toBe(0);
    // 표준 출력에는 JSON-RPC 메시지만 나온다
    const msgs = mcp.out.trim().split('\n').map((l) => JSON.parse(l));
    expect(msgs.map((m) => m.id)).toEqual([1, 2, 3]);
    expect(msgs[1].result.tools).toHaveLength(TOOLS.length);
    const o = JSON.parse(msgs[2].result.content[0].text);
    expect(o.open_tasks.map((t: any) => t.title)).toEqual(['정기점검 체크리스트 갱신']);
    expect(o.worklog.ready).toBe(true);
    expect((await state()).tasks[0].by).toBe('claude');
  }, 60000);

  function rpcLine(id: number, method: string, params?: unknown): string {
    return JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
  }
});
