// @vitest-environment node
/**
 * 작업일지의 고객사 (v0.30.0) — main의 통로: 설정 읽기(worklog:config), 고객사 저장(worklog:set-customers),
 * 일지 폴더 이름 바꾸기(worklog:rename-folder). Electron은 가짜로 대신하고 파일은 실제 임시 폴더에 쓴다.
 * 값은 모두 합성 값이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { WorklogConfig, WorklogCustomersResult, WorklogFolderRenameResult } from '../electron/worklog-types';

const mocks = vi.hoisted(() => ({ userData: '', handlers: new Map<string, (evt: unknown, ...args: unknown[]) => unknown>() }));

vi.mock('electron', () => ({
  app: { getPath: () => mocks.userData },
  ipcMain: { handle: (channel: string, fn: (evt: unknown, ...args: unknown[]) => unknown) => void mocks.handlers.set(channel, fn) },
  dialog: {},
  shell: {},
}));

import { applyToStore, readAppInfo, readLog, readStore, writeAppInfo } from '../electron/planner-store';
import { registerWorklogIpc } from '../electron/worklog';
import { applyCustomerSettings, folderDefaultClient } from '../src/worklog/customers';
import { allowSlowDisk, removeDir } from './disk';

allowSlowDisk();

const OLD = 'AB Z+ 작업';
const NEW = '고객사 작업';
const ETC = '기타 작업 내용';

let tmp = '';
let root = '';
let dir = '';

const call = <T>(channel: string, ...args: unknown[]) => mocks.handlers.get(channel)!(null, ...args) as Promise<T>;

async function log(folder: string, date: string, title: string): Promise<void> {
  await mkdir(path.join(root, folder), { recursive: true });
  await writeFile(path.join(root, folder, `[${date}] ${title}.txt`), `[${date}] ${title}\n\n■ (홍길동/메신저) ${title}\n▶ 확인\n`);
}

beforeEach(async () => {
  applyCustomerSettings({});
  tmp = await mkdtemp(path.join(os.tmpdir(), 'tb-wl-ipc-'));
  root = path.join(tmp, 'worklogs');
  dir = path.join(tmp, 'store');
  mocks.userData = path.join(tmp, 'userData');
  await mkdir(mocks.userData, { recursive: true });
  await writeFile(path.join(mocks.userData, 'worklog.json'), JSON.stringify({ root }));
  process.env.TB_PLANNER_DIR = dir;
  await log(OLD, '2026-12-01', '접속 오류 문의');
  await log(OLD, '2026-12-02', '정기 점검');
  await log(ETC, '2026-12-01', '사내 자료');
  mocks.handlers.clear();
  registerWorklogIpc(() => null);
});

afterEach(async () => {
  delete process.env.TB_PLANNER_DIR;
  applyCustomerSettings({});
  await removeDir(tmp);
});

describe('설정 읽기', () => {
  it('고객사 일지 폴더를 지금 있는 폴더에서 골라 app.json에 적어 둔다 — 앱 밖의 도구도 같은 폴더를 본다', async () => {
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.folders).toEqual([
      { name: OLD, count: 2 },
      { name: ETC, count: 1 },
    ]);
    expect(c.customers).toEqual({ names: [], defaultCustomer: '', folder: OLD });
    expect(await readAppInfo(dir)).toEqual({ worklogRoot: root, customerFolder: OLD });
  });

  it('적어 둔 폴더가 없어졌으면(밖에서 이름을 바꿈) 다시 고른다', async () => {
    await writeAppInfo(dir, { customerFolder: '없어진 폴더', customers: ['다솜라이프'] });
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.customers).toEqual({ names: ['다솜라이프'], defaultCustomer: '', folder: OLD });
    expect((await readAppInfo(dir)).customerFolder).toBe(OLD);
  });
});

describe('고객사 저장', () => {
  it('등록하고 기본 고객사를 정한다 — 겹친 이름은 하나로', async () => {
    const a = await call<WorklogCustomersResult>('worklog:set-customers', { names: [' 다솜라이프 ', '다솜 라이프', '가람물산'] });
    expect(a.ok && a.config.customers).toEqual({ names: ['다솜라이프', '가람물산'], defaultCustomer: '', folder: OLD });
    const b = await call<WorklogCustomersResult>('worklog:set-customers', { defaultCustomer: '가람 물산' });
    expect(b.ok && b.config.customers?.defaultCustomer).toBe('가람물산'); // 표준 표기로 적는다
    expect(await readAppInfo(dir)).toMatchObject({ customers: ['다솜라이프', '가람물산'], defaultCustomer: '가람물산' });
    expect(folderDefaultClient(OLD)).toBe('가람물산');
  });

  it('기본 고객사였던 고객사를 지우면 기본값으로 돌아간다', async () => {
    await call('worklog:set-customers', { names: ['다솜라이프'], defaultCustomer: '다솜라이프' });
    const r = await call<WorklogCustomersResult>('worklog:set-customers', { names: [] });
    expect(r.ok && r.config.customers).toEqual({ names: [], defaultCustomer: '', folder: OLD });
    expect(folderDefaultClient(OLD)).toBe('AB Z+');
  });

  it('쓸 수 없는 이름·모르는 기본 고객사는 저장하지 않는다', async () => {
    await call('worklog:set-customers', { names: ['다솜라이프'] });
    const bad = await call<WorklogCustomersResult>('worklog:set-customers', { names: ['다솜라이프', '가람[물산]'] });
    expect(bad).toMatchObject({ ok: false });
    const unknown = await call<WorklogCustomersResult>('worklog:set-customers', { defaultCustomer: '모르는곳' });
    expect(unknown).toEqual({ ok: false, error: '기본 고객사는 등록한 고객사 가운데서 고르세요.' });
    expect(await readAppInfo(dir)).toMatchObject({ customers: ['다솜라이프'], defaultCustomer: '' });
  });
});

describe('일지 폴더 이름 바꾸기', () => {
  const anchor = (folder: string) => ({ folder, name: '[2026-12-01] 접속 오류 문의.txt', date: '2026-12-01', caseKey: '접속오류문의', nth: 0, line: 3, title: '접속 오류 문의', source: '홍길동/메신저' });

  it('폴더·app.json·홈의 할 일이 가리키는 폴더가 함께 바뀐다 — 표지 없는 사안의 고객사는 그대로', async () => {
    await call('worklog:config');
    await applyToStore(dir, { type: 'task.add', draft: { title: '접속 오류 문의', origin: { kind: 'worklog', anchor: anchor(OLD) } } }, 'app');
    await applyToStore(dir, { type: 'task.add', draft: { title: '사내 자료', origin: { kind: 'worklog', anchor: { ...anchor(ETC), name: '[2026-12-01] 사내 자료.txt' } } } }, 'app');
    const r = await call<WorklogFolderRenameResult>('worklog:rename-folder', { from: OLD, to: ` ${NEW} ` });
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    expect(r.warning).toBeUndefined();
    expect(r.config.folders).toEqual([
      { name: NEW, count: 2 },
      { name: ETC, count: 1 },
    ]);
    expect(r.config.customers?.folder).toBe(NEW);
    expect((await readdir(root)).sort()).toEqual([NEW, ETC].sort());
    expect((await readdir(path.join(root, NEW))).sort()).toEqual(['[2026-12-01] 접속 오류 문의.txt', '[2026-12-02] 정기 점검.txt']);
    expect((await readAppInfo(dir)).customerFolder).toBe(NEW);
    const store = await readStore(dir);
    expect(store.ok && store.state.tasks.map((t) => (t.origin.kind === 'worklog' ? t.origin.anchor.folder : ''))).toEqual([NEW, ETC]);
    // 폴더 이름에 고객사가 없어도 고객사 일지 폴더다
    expect(folderDefaultClient(NEW)).toBe('AB Z+');
  });

  it('홈이 그 폴더를 가리키지 않으면 저장소는 건드리지 않는다(바뀐 기록이 남지 않는다)', async () => {
    await applyToStore(dir, { type: 'task.add', draft: { title: '손으로 넣은 일' } }, 'app');
    const before = await readStore(dir);
    const r = await call<WorklogFolderRenameResult>('worklog:rename-folder', { from: OLD, to: NEW });
    expect(r.ok).toBe(true);
    const after = await readStore(dir);
    expect(after.ok && before.ok && after.state.rev).toBe(before.ok ? before.state.rev : -1);
  });

  it('고객사 일지가 아닌 폴더의 이름을 바꿔도 고객사 일지 폴더는 그대로다', async () => {
    await call('worklog:config');
    const r = await call<WorklogFolderRenameResult>('worklog:rename-folder', { from: ETC, to: '사내 작업' });
    expect(r.ok && r.config.customers?.folder).toBe(OLD);
    expect((await readAppInfo(dir)).customerFolder).toBe(OLD);
  });

  it('홈 저장소를 읽지 못하면 폴더 이름을 바꾸지 않는다 — "가리키는 것이 없다"로 보고 지나가지 않는다', async () => {
    await call('worklog:config');
    // 저장 파일 자리에 폴더가 있으면 읽기가 오류로 끝난다(잠김·권한 오류와 같은 갈래)
    await mkdir(path.join(dir, 'planner.json'), { recursive: true });
    const r = await call<WorklogFolderRenameResult>('worklog:rename-folder', { from: OLD, to: NEW });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain('폴더 이름을 바꾸지 않았습니다');
    expect((await readdir(root)).sort()).toEqual([OLD, ETC].sort());
    expect((await readAppInfo(dir)).customerFolder).toBe(OLD);
  });

  it('같은 이름이 있거나 쓸 수 없는 이름이면 아무것도 바꾸지 않는다', async () => {
    await call('worklog:config');
    for (const to of [ETC, '주간보고서', 'a/b', '']) {
      const r = await call<WorklogFolderRenameResult>('worklog:rename-folder', { from: OLD, to });
      expect(r.ok, to).toBe(false);
    }
    expect(await call<WorklogFolderRenameResult>('worklog:rename-folder', { from: '../밖', to: NEW })).toEqual({ ok: false, error: '허용되지 않는 폴더입니다.' });
    expect((await readdir(root)).sort()).toEqual([OLD, ETC].sort());
    expect((await readAppInfo(dir)).customerFolder).toBe(OLD);
  });
});

describe('없어진 폴더를 가리키는 홈의 이음 바로잡기 (v0.30.1)', () => {
  const anchor = (folder: string, name: string) => ({ folder, name, date: name.slice(1, 11), caseKey: '접속오류문의', nth: 0, line: 3, title: '접속 오류 문의', source: '홍길동/메신저' });
  const A = '[2026-12-01] 접속 오류 문의.txt';
  const B = '[2026-12-02] 정기 점검.txt';
  const E = '[2026-12-01] 사내 자료.txt';
  const foldersOf = async () => {
    const s = await readStore(dir);
    return s.ok ? [...s.state.tasks.map((t) => (t.origin.kind === 'worklog' ? t.origin.anchor.folder : '')), ...s.state.links.map((l) => l.anchor.folder)] : [];
  };
  const revOf = async () => {
    const s = await readStore(dir);
    return s.ok ? s.state.rev : -1;
  };
  const seed = async () => {
    await call('worklog:config');
    await applyToStore(dir, { type: 'task.add', draft: { title: '접속 오류 문의', origin: { kind: 'worklog', anchor: anchor(OLD, A) } } }, 'app');
    await applyToStore(dir, { type: 'task.add', draft: { title: '정기 점검', origin: { kind: 'worklog', anchor: anchor(OLD, B) } } }, 'app');
    await applyToStore(dir, { type: 'task.add', draft: { title: '사내 자료', origin: { kind: 'worklog', anchor: anchor(ETC, E) } } }, 'app');
    await applyToStore(dir, { type: 'link.set', link: { calendarId: 'primary', eventId: 'evt-1', anchor: anchor(OLD, A) } }, 'app');
  };

  it('앱 밖에서 폴더 이름을 바꿨어도 설정을 읽을 때 할 일·일정 이음이 따라간다 — 바뀐 기록에 남는다', async () => {
    await seed();
    await rename(path.join(root, OLD), path.join(root, NEW));
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.customers?.folder).toBe(NEW);
    expect(c.notice).toContain(`'${OLD}'`);
    expect(c.notice).toContain(`'${NEW}'`);
    expect(c.notice).toContain('3건');
    expect(await foldersOf()).toEqual([NEW, NEW, ETC, NEW]);
    const log = await readLog(dir, 1);
    expect(log[0]).toMatchObject({ op: 'worklog.folder', by: 'app', after: { from: OLD, to: NEW } });
    // 다시 읽으면 더 옮길 것이 없다 — 안내도 저장도 없다
    const rev = await revOf();
    const again = await call<WorklogConfig>('worklog:config');
    expect(again.notice).toBeUndefined();
    expect(await revOf()).toBe(rev);
  });

  it('가리키는 폴더가 그대로 있으면 건드리지 않는다', async () => {
    await seed();
    const rev = await revOf();
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.notice).toBeUndefined();
    expect(await revOf()).toBe(rev);
    expect(await foldersOf()).toEqual([OLD, OLD, ETC, OLD]);
  });

  it('그 일지 파일이 어느 폴더에도 없으면 옮기지 않는다', async () => {
    await seed();
    await rm(path.join(root, OLD), { recursive: true, force: true });
    const rev = await revOf();
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.notice).toBeUndefined();
    expect(await revOf()).toBe(rev);
    expect(await foldersOf()).toEqual([OLD, OLD, ETC, OLD]);
  });

  it('파일이 두 폴더에 갈라져 있어 어느 폴더인지 가를 수 없으면 옮기지 않는다', async () => {
    await seed();
    await mkdir(path.join(root, '새 폴더'), { recursive: true });
    await rename(path.join(root, OLD, A), path.join(root, '새 폴더', A));
    await rename(path.join(root, OLD, B), path.join(root, ETC, B));
    await rm(path.join(root, OLD), { recursive: true, force: true });
    const rev = await revOf();
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.notice).toBeUndefined();
    expect(await revOf()).toBe(rev);
  });

  it('같은 이름의 파일이 다른 폴더에도 있어도, 한 폴더가 전부 갖고 있으면 그 폴더로 옮긴다', async () => {
    await seed();
    await rename(path.join(root, OLD), path.join(root, NEW));
    await writeFile(path.join(root, ETC, A), '[2026-12-01] 접속 오류 문의\n\n■ 다른 글\n');
    const c = await call<WorklogConfig>('worklog:config');
    expect(c.notice).toContain(`'${NEW}'`);
    expect(await foldersOf()).toEqual([NEW, NEW, ETC, NEW]);
  });
});
