// @vitest-environment node
/**
 * 일지 파일의 이름이 바뀌어도 홈의 이음이 따라간다 (v0.34.5).
 *  · 찾는 규칙(anchorFile — 같은 폴더의 같은 날짜 파일) · 저장소 동작(worklog.file) · ■ 줄 표지
 *  · main의 통로: 앱에서 이름을 바꿀 때(worklog:rename), 밖에서 바꿨을 때(worklog:config가 바로잡는다) · 플래너 도구
 * Electron은 가짜로 대신하고 파일은 실제 임시 폴더에 쓴다. 값은 모두 합성 값이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { WorklogConfig, WorklogRenameResult } from '../electron/worklog-types';

const mocks = vi.hoisted(() => ({ userData: '', handlers: new Map<string, (evt: unknown, ...args: unknown[]) => unknown>() }));

vi.mock('electron', () => ({
  app: { getPath: () => mocks.userData },
  ipcMain: { handle: (channel: string, fn: (evt: unknown, ...args: unknown[]) => unknown) => void mocks.handlers.set(channel, fn) },
  dialog: {},
  shell: {},
}));

import { applyToStore, readLog, readStore } from '../electron/planner-store';
import { callTool, type ToolEnv } from '../electron/planner-tool';
import { registerWorklogIpc } from '../electron/worklog';
import { anchorFile, hasAnchorCase } from '../src/planner/anchor';
import { applyOp, emptyState, newTaskId, PlannerError } from '../src/planner/ops';
import { casePins } from '../src/planner/pins';
import type { PlannerState, WorklogAnchor } from '../src/planner/types';
import { applyCustomerSettings } from '../src/worklog/customers';
import { parseWorklog } from '../src/worklog/format';
import { allowSlowDisk, removeDir } from './disk';

allowSlowDisk();

const FOLDER = 'AB Z+ 작업';
const ETC = '기타 작업 내용';
const DAY = '2026-12-01';
const OLD = `[${DAY}] 접속 오류 문의.txt`;
const NEW = `[${DAY}] 접속 오류 문의, 정기 점검 일정 협의.txt`;
const OTHER_DAY = '[2026-12-02] 정기 점검.txt';
const BODY = '■ (홍길동/메신저) 접속 오류 문의\n▶ 설정 확인 후 안내\n\n■ 정기 점검 일정 협의\n▶ 일정 확정\n';

const anchor = (over: Partial<WorklogAnchor> = {}): WorklogAnchor => ({ folder: FOLDER, name: OLD, date: DAY, caseKey: '접속오류문의', nth: 0, line: 3, title: '접속 오류 문의', source: '홍길동/메신저', ...over });
const SECOND = anchor({ caseKey: '정기점검일정협의', line: 6, title: '정기 점검 일정 협의', source: '' });
const file = (name: string, folder = FOLDER) => ({ folder, name, date: name.slice(1, 11) });

describe('닻이 가리키는 일지 파일 (anchorFile)', () => {
  it('이름이 같으면 그 파일이다 — 같은 날짜의 다른 파일이 있어도', () => {
    const files = [file(OLD), file(NEW), file(OTHER_DAY)];
    expect(anchorFile(files, anchor())).toEqual(file(OLD));
  });

  it('이름이 바뀌었으면 같은 폴더의 같은 날짜 파일이다', () => {
    expect(anchorFile([file(OTHER_DAY), file(NEW)], anchor())).toEqual(file(NEW));
  });

  it('다른 폴더·다른 날짜의 파일로는 따라가지 않는다', () => {
    expect(anchorFile([file(NEW, ETC), file(OTHER_DAY)], anchor())).toBeNull();
    expect(anchorFile([], anchor())).toBeNull();
  });

  it('같은 날짜 파일이 둘 이상이면 그 사안이 든 파일이 하나일 때만 그 파일이다 — 가를 수 없으면 짐작하지 않는다', () => {
    const twin = `[${DAY}] 사내 자료 정리.txt`;
    const files = [file(NEW), file(twin)];
    expect(anchorFile(files, anchor())).toBeNull(); // 본문을 볼 길이 없다
    expect(anchorFile(files, anchor(), (f) => f.name === NEW)).toEqual(file(NEW));
    expect(anchorFile(files, anchor(), () => true)).toBeNull(); // 두 파일에 다 있다
    expect(anchorFile(files, anchor(), () => false)).toBeNull(); // 어디에도 없다
  });

  it('사안이 들었는지는 사안 키와 고객사 표지로 본다 — 제목이 같아도 고객사가 다르면 다른 사안이다', () => {
    applyCustomerSettings({ names: ['다솜라이프'], defaultCustomer: '', folder: FOLDER });
    try {
      const text = `[${DAY}] 작업\n\n■ [다솜라이프] (홍길동/메신저) 접속 오류 문의\n▶ 안내\n`;
      expect(hasAnchorCase(text, anchor())).toBe(false);
      expect(hasAnchorCase(text, anchor({ client: '다솜라이프' }))).toBe(true);
      expect(hasAnchorCase(`[${DAY}] 작업\n\n${BODY}`, anchor())).toBe(true);
      expect(hasAnchorCase('', anchor())).toBe(false);
    } finally {
      applyCustomerSettings({});
    }
  });
});

describe('저장소 동작 worklog.file', () => {
  const ctx = { now: '2026-12-02T00:00:00.000Z', today: '2026-12-02', by: 'app' as const, newId: newTaskId };
  const seeded = (): PlannerState => {
    let s = emptyState();
    const add = (title: string, a: WorklogAnchor) => (s = applyOp(s, { type: 'task.add', draft: { title, origin: { kind: 'worklog', anchor: a } } }, ctx).state);
    add('접속 오류 문의', anchor());
    add('정기 점검 일정 협의', SECOND);
    add('다른 폴더의 같은 이름', anchor({ folder: ETC }));
    add('다른 날 일지', anchor({ name: OTHER_DAY, date: '2026-12-02' }));
    s = applyOp(s, { type: 'task.add', draft: { title: '직접 넣은 일' } }, ctx).state;
    return applyOp(s, { type: 'link.set', link: { calendarId: 'primary', eventId: 'evt-1', anchor: anchor() } }, ctx).state;
  };
  const namesOf = (s: PlannerState) => s.tasks.map((t) => (t.origin.kind === 'worklog' ? `${t.origin.anchor.folder}/${t.origin.anchor.name}` : ''));

  it('그 폴더의 그 파일을 가리키던 할 일·일정 이음만 새 이름으로 — 날짜·사안 키는 그대로', () => {
    const before = seeded();
    const { state, log } = applyOp(before, { type: 'worklog.file', folder: FOLDER, from: OLD, to: NEW }, ctx);
    expect(namesOf(state)).toEqual([`${FOLDER}/${NEW}`, `${FOLDER}/${NEW}`, `${ETC}/${OLD}`, `${FOLDER}/${OTHER_DAY}`, '']);
    expect(state.links.map((l) => l.anchor.name)).toEqual([NEW]);
    expect(state.tasks[0].origin).toEqual({ kind: 'worklog', anchor: anchor({ name: NEW }) });
    expect(state.tasks[0]).toMatchObject({ id: before.tasks[0].id, title: '접속 오류 문의', updatedAt: before.tasks[0].updatedAt });
    expect(state.rev).toBe(before.rev + 1);
    expect(log).toMatchObject({ op: 'worklog.file', after: { folder: FOLDER, from: OLD, to: NEW } });
  });

  it('틀린 이름은 받지 않는다', () => {
    for (const to of ['', '  ', OLD, 'a/b.txt', 'a\\b.txt']) {
      expect(() => applyOp(seeded(), { type: 'worklog.file', folder: FOLDER, from: OLD, to }, ctx)).toThrow(PlannerError);
    }
    expect(() => applyOp(seeded(), { type: 'worklog.file', folder: FOLDER, from: '', to: NEW }, ctx)).toThrow(PlannerError);
  });
});

describe('■ 줄 표지 — 이름이 바뀐 일지를 가리키는 할 일', () => {
  const ctx = { now: '2026-12-02T00:00:00.000Z', today: '2026-12-02', by: 'app' as const, newId: newTaskId };
  const doc = parseWorklog(`[${DAY}] 접속 오류 문의, 정기 점검 일정 협의\n\n${BODY}`);
  const plan = applyOp(emptyState(), { type: 'task.add', draft: { title: '접속 오류 문의', origin: { kind: 'worklog', anchor: anchor() } } }, ctx).state;

  it('지금 있는 일지 목록을 주면 표지가 그대로 붙는다 — 저장소가 새 이름을 따라오기 전에도', () => {
    expect(casePins(plan, file(NEW), doc, [file(NEW), file(OTHER_DAY)])).toEqual([{ line: 3, id: `task:${plan.tasks[0].id}`, label: '할 일' }]);
  });

  it('옛 이름의 파일이 그대로 있으면 그 파일의 것이다 — 같은 날짜의 다른 파일에는 붙지 않는다', () => {
    expect(casePins(plan, file(NEW), doc, [file(NEW), file(OLD)])).toEqual([]);
  });

  it('같은 날짜 파일이 둘이면 그 사안이 이 일지에 있을 때만 붙는다', () => {
    const twin = `[${DAY}] 사내 자료 정리.txt`;
    const files = [file(NEW), file(twin)];
    expect(casePins(plan, file(NEW), doc, files)).toEqual([{ line: 3, id: `task:${plan.tasks[0].id}`, label: '할 일' }]);
    expect(casePins(plan, file(twin), parseWorklog(`[${DAY}] 사내 자료 정리\n\n■ 가이드 문서 작성\n▶ 초안\n`), files)).toEqual([]);
  });
});

// ── main의 통로 · 플래너 도구 — 실제 임시 폴더 ─────────────────────────────────
let tmp = '';
let root = '';
let dir = '';

const call = <T>(channel: string, ...args: unknown[]) => mocks.handlers.get(channel)!(null, ...args) as Promise<T>;

async function log(folder: string, name: string, body = BODY): Promise<void> {
  await mkdir(path.join(root, folder), { recursive: true });
  await writeFile(path.join(root, folder, name), `${name.replace(/\.txt$/, '')}\n\n${body}`);
}

async function stored(): Promise<PlannerState> {
  const s = await readStore(dir);
  if (!s.ok) throw new Error(s.error);
  return s.state;
}
const namesOf = async () => [...(await stored()).tasks.map((t) => (t.origin.kind === 'worklog' ? t.origin.anchor.name : '')), ...(await stored()).links.map((l) => l.anchor.name)];

async function seed(): Promise<void> {
  await call('worklog:config');
  await applyToStore(dir, { type: 'task.add', draft: { title: '접속 오류 문의', origin: { kind: 'worklog', anchor: anchor() } } }, 'app');
  await applyToStore(dir, { type: 'task.add', draft: { title: '정기 점검', origin: { kind: 'worklog', anchor: anchor({ name: OTHER_DAY, date: '2026-12-02', caseKey: '정기점검', title: '정기 점검', source: '' }) } } }, 'app');
  await applyToStore(dir, { type: 'link.set', link: { calendarId: 'primary', eventId: 'evt-1', anchor: SECOND } }, 'app');
}

function onDisk(): void {
  beforeEach(async () => {
    applyCustomerSettings({});
    tmp = await mkdtemp(path.join(os.tmpdir(), 'tb-wl-follow-'));
    root = path.join(tmp, 'worklogs');
    dir = path.join(tmp, 'store');
    mocks.userData = path.join(tmp, 'userData');
    await mkdir(mocks.userData, { recursive: true });
    await writeFile(path.join(mocks.userData, 'worklog.json'), JSON.stringify({ root }));
    process.env.TB_PLANNER_DIR = dir;
    await log(FOLDER, OLD);
    await log(FOLDER, OTHER_DAY, '■ 정기 점검\n▶ 점검\n');
    await log(ETC, `[${DAY}] 사내 자료.txt`, '■ 가이드 문서 작성\n▶ 초안\n');
    mocks.handlers.clear();
    registerWorklogIpc(() => null);
  });
  afterEach(async () => {
    delete process.env.TB_PLANNER_DIR;
    applyCustomerSettings({});
    await removeDir(tmp);
  });
}

describe('앱에서 파일명을 바꾸면 (worklog:rename)', () => {
  onDisk();

  it('그 파일을 가리키던 할 일·일정 이음이 새 이름을 가리킨다 — 바뀐 기록에 남는다', async () => {
    await seed();
    const r = await call<WorklogRenameResult>('worklog:rename', { folder: FOLDER, name: OLD, title: '접속 오류 문의, 정기 점검 일정 협의' });
    expect(r).toEqual({ ok: true, name: NEW, moved: 2 });
    expect(await namesOf()).toEqual([NEW, OTHER_DAY, NEW]);
    expect((await readLog(dir, 1))[0]).toMatchObject({ op: 'worklog.file', by: 'app', after: { folder: FOLDER, from: OLD, to: NEW } });
    // 다음에 설정을 읽을 때 더 옮길 것이 없다
    const rev = (await stored()).rev;
    expect((await call<WorklogConfig>('worklog:config')).notice).toBeUndefined();
    expect((await stored()).rev).toBe(rev);
  });

  it('그 파일을 가리키는 것이 없으면 저장소를 건드리지 않는다', async () => {
    await seed();
    const rev = (await stored()).rev;
    const r = await call<WorklogRenameResult>('worklog:rename', { folder: ETC, name: `[${DAY}] 사내 자료.txt`, title: '사내 자료 정리' });
    expect(r).toEqual({ ok: true, name: `[${DAY}] 사내 자료 정리.txt` });
    expect((await stored()).rev).toBe(rev);
  });
});

describe('밖에서 파일명을 바꿨어도 설정을 읽을 때 따라간다 (worklog:config)', () => {
  onDisk();
  const move = (from: string, to: string, folder = FOLDER) => rename(path.join(root, folder, from), path.join(root, folder, to));

  it('같은 폴더의 같은 날짜 일지로 다시 잇고 알린다 — 다시 읽으면 더 옮기지 않는다', async () => {
    await seed();
    await move(OLD, NEW);
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.notice).toContain('2건');
    expect(c.notice).toContain('다시 이었습니다');
    expect(await namesOf()).toEqual([NEW, OTHER_DAY, NEW]);
    expect((await readLog(dir, 1))[0]).toMatchObject({ op: 'worklog.file', by: 'app', after: { folder: FOLDER, from: OLD, to: NEW } });
    const rev = (await stored()).rev;
    expect((await call<WorklogConfig>('worklog:config')).notice).toBeUndefined();
    expect((await stored()).rev).toBe(rev);
  });

  it('설정을 동시에 여러 번 읽어도(앱을 켤 때) 한 번만 옮기고 한 번만 알린다', async () => {
    await seed();
    await move(OLD, NEW);
    const before = (await stored()).rev;
    const all = await Promise.all([call<WorklogConfig>('worklog:config'), call<WorklogConfig>('worklog:config'), call<WorklogConfig>('worklog:config')]);
    expect(all.filter((c) => c.notice).length).toBe(1);
    expect((await stored()).rev).toBe(before + 1);
    expect((await readLog(dir, 10)).filter((e) => e.op === 'worklog.file')).toHaveLength(1);
    expect(await namesOf()).toEqual([NEW, OTHER_DAY, NEW]);
  });

  it('이름이 그대로면 저장소를 건드리지 않는다', async () => {
    await seed();
    const rev = (await stored()).rev;
    expect((await call<WorklogConfig>('worklog:config')).notice).toBeUndefined();
    expect((await stored()).rev).toBe(rev);
  });

  it('같은 날짜 일지가 둘이면 그 사안이 든 일지로 잇는다', async () => {
    await seed();
    await move(OLD, NEW);
    await log(FOLDER, `[${DAY}] 사내 자료 정리.txt`, '■ 가이드 문서 작성\n▶ 초안\n');
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.notice).toContain('2건');
    expect(await namesOf()).toEqual([NEW, OTHER_DAY, NEW]);
  });

  it('같은 날짜 일지 둘에 그 사안이 다 있거나, 사안들이 두 일지에 갈라져 있으면 옮기지 않는다', async () => {
    await seed();
    await move(OLD, NEW);
    await log(FOLDER, `[${DAY}] 같은 글.txt`); // 두 사안이 다 든 또 하나의 일지
    const rev = (await stored()).rev;
    expect((await call<WorklogConfig>('worklog:config')).notice).toBeUndefined();
    expect((await stored()).rev).toBe(rev);

    // 한 일지에는 앞 사안만, 다른 일지에는 뒤 사안만 — 같은 옛 이름을 가리키던 이음이 서로 다른 파일로 갈린다
    await writeFile(path.join(root, FOLDER, NEW), `[${DAY}] 앞\n\n■ (홍길동/메신저) 접속 오류 문의\n▶ 안내\n`);
    await writeFile(path.join(root, FOLDER, `[${DAY}] 같은 글.txt`), `[${DAY}] 뒤\n\n■ 정기 점검 일정 협의\n▶ 일정 확정\n`);
    expect((await call<WorklogConfig>('worklog:config')).notice).toBeUndefined();
    expect(await namesOf()).toEqual([OLD, OTHER_DAY, OLD]);
  });

  it('그 날짜의 일지가 없으면(지워짐·날짜를 바꿈) 그대로 둔다', async () => {
    await seed();
    await move(OLD, '[2026-12-03] 접속 오류 문의.txt');
    const rev = (await stored()).rev;
    expect((await call<WorklogConfig>('worklog:config')).notice).toBeUndefined();
    expect((await stored()).rev).toBe(rev);
    await rm(path.join(root, FOLDER, OTHER_DAY));
    expect((await call<WorklogConfig>('worklog:config')).notice).toBeUndefined();
    expect(await namesOf()).toEqual([OLD, OTHER_DAY, OLD]);
  });

  it('폴더 이름과 파일 이름이 함께 바뀌었어도 둘 다 따라간다', async () => {
    await seed();
    await move(OLD, NEW);
    await rename(path.join(root, FOLDER), path.join(root, '고객사 작업'));
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.notice).toContain("'고객사 작업'");
    expect(c.notice).toContain('다시 이었습니다');
    const s = await stored();
    expect(s.tasks.map((t) => (t.origin.kind === 'worklog' ? `${t.origin.anchor.folder}/${t.origin.anchor.name}` : ''))).toEqual([`고객사 작업/${NEW}`, `고객사 작업/${OTHER_DAY}`]);
    expect(s.links.map((l) => `${l.anchor.folder}/${l.anchor.name}`)).toEqual([`고객사 작업/${NEW}`]);
  });
});

describe('플래너 도구 — 이름이 바뀐 일지의 사안을 넘겨받아도 그 일지를 찾는다', () => {
  onDisk();
  const env = (): ToolEnv => ({ dir, worklogRoot: root, by: 'claude', now: () => new Date(2026, 11, 4, 10, 0, 0) });

  it('옛 이름으로 넘긴 사안에 할 일을 달면 지금 이름으로 잇고, 후속 블록도 그 사안의 후속으로 적는다', async () => {
    await rename(path.join(root, FOLDER, OLD), path.join(root, FOLDER, NEW));
    const added = await callTool(env(), 'planner_task_add', { title: '접속 오류 재현 확인', case: anchor() });
    expect(added.ok).toBe(true);
    const s = await stored();
    expect(s.tasks[0].origin).toMatchObject({ kind: 'worklog', anchor: { folder: FOLDER, name: NEW, date: DAY, caseKey: '접속오류문의', line: 3 } });

    const r = await callTool(env(), 'planner_worklog_append_followup', { case: anchor(), lines: ['▶ 재현 확인 후 안내'] });
    expect(r.ok).toBe(true);
    const today = (r.result as { file: string }).file;
    expect(await readFile(path.join(root, FOLDER, today), 'utf8')).toContain('■ (홍길동/메신저) 접속 오류 문의 (12/1 문의 후속)\n▶ 재현 확인 후 안내');
  });

  it('그 날짜의 일지가 없으면 전처럼 다시 찾으라고 알린다', async () => {
    await rm(path.join(root, FOLDER, OLD));
    const r = await callTool(env(), 'planner_task_add', { title: '접속 오류 재현 확인', case: anchor() });
    expect(r.ok).toBe(false);
    expect((r.result as { error: string }).error).toContain('planner_worklog_find_case');
  });
});
