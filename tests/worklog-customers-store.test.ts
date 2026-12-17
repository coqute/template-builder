// @vitest-environment node
/**
 * 작업일지의 고객사 (v0.30.0) — 파일로 남는 것: 고객사 설정(app.json), 일지 폴더의 이름 바꾸기, 플래너 도구가 읽는 고객사.
 * 실제 임시 폴더에 쓰고 읽는다. 값은 모두 합성 값이다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { APP_INFO_NAME, readAppInfo, readStore, writeAppInfo } from '../electron/planner-store';
import { callTool, type ToolEnv } from '../electron/planner-tool';
import { cleanFolderName, renameFolder } from '../electron/worklog-folders';
import { applyCustomerSettings } from '../src/worklog/customers';
import { allowSlowDisk, removeDir } from './disk';

allowSlowDisk();

const FOLDER = '고객사 작업';
const ETC = '기타 작업 내용';
const TODAY = '2026-12-03';

let tmp = '';
let dir = '';
let root = '';

async function log(folder: string, date: string, title: string, body: string): Promise<void> {
  const file = path.join(root, folder, `[${date}] ${title}.txt`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `[${date}] ${title}\n\n${body}\n`);
}

beforeEach(async () => {
  applyCustomerSettings({});
  tmp = await mkdtemp(path.join(os.tmpdir(), 'tb-customers-'));
  dir = path.join(tmp, 'store');
  root = path.join(tmp, 'worklogs');
  await mkdir(root, { recursive: true });
});

afterEach(async () => {
  applyCustomerSettings({});
  await removeDir(tmp);
});

describe('고객사 설정 파일 (app.json)', () => {
  it('준 칸만 바꾸고 나머지는 그대로 둔다', async () => {
    expect(await readAppInfo(dir)).toEqual({});
    expect(await writeAppInfo(dir, { worklogRoot: root })).toBe(true);
    expect(await writeAppInfo(dir, { customers: ['다솜라이프'], defaultCustomer: '다솜라이프', customerFolder: FOLDER })).toBe(true);
    expect(await writeAppInfo(dir, { worklogRoot: `${root}2` })).toBe(true);
    expect(await readAppInfo(dir)).toEqual({ worklogRoot: `${root}2`, customers: ['다솜라이프'], defaultCustomer: '다솜라이프', customerFolder: FOLDER });
    // 작업일지 폴더 자체에 일지를 쓰면 고객사 일지 폴더는 ''다 — 모르는 것(칸 없음)과 다르다
    await writeAppInfo(dir, { customerFolder: '' });
    expect((await readAppInfo(dir)).customerFolder).toBe('');
  });

  it('틀린 모양의 값은 읽지 않는다', async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, APP_INFO_NAME), JSON.stringify({ worklogRoot: 3, customers: ['가람물산', 5, null], defaultCustomer: {}, customerFolder: 7 }));
    expect(await readAppInfo(dir)).toEqual({ customers: ['가람물산'] });
    await writeFile(path.join(dir, APP_INFO_NAME), '깨진 글');
    expect(await readAppInfo(dir)).toEqual({});
  });
});

describe('일지 폴더 이름 바꾸기', () => {
  beforeEach(async () => {
    await log('AB Z+ 작업', '2026-12-01', '점검', '■ (홍길동/메신저) 접속 오류\n▶ 안내');
    await log(ETC, '2026-12-01', '사내', '■ 자료 작성\n▶ 작성');
  });

  it('이름만 바뀌고 안의 파일은 그대로다', async () => {
    const before = await readFile(path.join(root, 'AB Z+ 작업', '[2026-12-01] 점검.txt'));
    expect(await renameFolder(root, 'AB Z+ 작업', `  ${FOLDER} `)).toBe(FOLDER);
    expect((await readdir(root)).sort()).toEqual([FOLDER, ETC].sort());
    expect((await readFile(path.join(root, FOLDER, '[2026-12-01] 점검.txt')).then((b) => b.equals(before)))).toBe(true);
    // 같은 이름으로는 아무 일도 하지 않는다
    expect(await renameFolder(root, FOLDER, FOLDER)).toBe(FOLDER);
  });

  it('같은 이름이 이미 있으면 바꾸지 않는다 — 두 폴더를 합치지 않는다', async () => {
    await expect(renameFolder(root, 'AB Z+ 작업', ETC)).rejects.toThrow('같은 이름이 이미 있습니다');
    await expect(renameFolder(root, 'AB Z+ 작업', 'ab z+ 작업 ')).resolves.toBe('ab z+ 작업'); // 대소문자만 바꾸는 것은 된다
    expect((await readdir(root)).sort()).toEqual(['ab z+ 작업', ETC].sort());
  });

  it('없는 폴더·아래 폴더·쓸 수 없는 이름', async () => {
    await expect(renameFolder(root, '없는 폴더', FOLDER)).rejects.toThrow('폴더가 없습니다');
    await expect(renameFolder(root, '', FOLDER)).rejects.toThrow('바로 아래');
    await expect(renameFolder(root, '..', FOLDER)).rejects.toThrow('바로 아래');
    await expect(renameFolder(root, 'AB Z+ 작업/안', FOLDER)).rejects.toThrow('바로 아래');
    for (const bad of ['', '  ', 'a/b', 'a\\b', 'a:b', '.숨김', '끝점.', 'CON', '주간보고서', '가'.repeat(61)]) {
      expect(() => cleanFolderName(bad)).toThrow();
    }
    expect((await readdir(root)).sort()).toEqual(['AB Z+ 작업', ETC].sort());
  });
});

describe('플래너 도구 — 고객사 표지', () => {
  let env: ToolEnv;

  /* eslint-disable @typescript-eslint/no-explicit-any */
  async function run(name: string, args: unknown = {}): Promise<any> {
    const r = await callTool(env, name, args);
    if (!r.ok) throw new Error(`${name} 실패: ${r.result.error}`);
    return r.result;
  }

  beforeEach(async () => {
    env = { dir, worklogRoot: root, by: 'claude', now: () => new Date(2026, 11, 3, 10, 0, 0) };
    // 앱이 적어 둔 설정 — 도구는 이 파일로 등록한 고객사와 고객사 일지 폴더를 안다
    await writeAppInfo(dir, { customers: ['다솜라이프', '가람물산'], customerFolder: FOLDER });
    await log(FOLDER, '2026-12-01', '접속 점검', '■ (홍길동/메신저) 접속 오류 문의\n▶ 원인 확인 중 — 제조사 회신 대기\n\n■ [다솜라이프] (김철수/메일) 접속 오류 문의\n▶ 로그 요청 — 회신 대기');
    await log(ETC, '2026-12-02', '사내', '■ 가이드 문서 작성\n▶ 초안 전달 — 회신 대기');
  });

  it('사안 찾기 — 같은 제목이라도 고객사마다 따로, 고객사 이름으로도 찾는다', async () => {
    const all = await run('planner_worklog_find_case', { query: '접속' });
    expect(all.cases.map((c: any) => [c.case.title, c.client]).sort()).toEqual([
      ['접속 오류 문의', 'AB Z+'],
      ['접속 오류 문의', '다솜라이프'],
    ]);
    const hit = await run('planner_worklog_find_case', { query: '다솜라이프' });
    expect(hit.total).toBe(1);
    expect(hit.cases[0].case).toMatchObject({ folder: FOLDER, client: '다솜라이프', source: '김철수/메일' });
    // 기본 고객사의 사안에는 표지가 없다
    const base = all.cases.find((c: any) => c.client === 'AB Z+');
    expect(base.case.client).toBeUndefined();
  });

  it('요약의 후보 — 고객사는 표지를 따른다', async () => {
    const o = await run('planner_overview');
    expect(o.worklog.candidates.map((c: any) => [c.title, c.client ?? '']).sort()).toEqual([
      ['가이드 문서 작성', ''],
      ['접속 오류 문의', 'AB Z+'],
      ['접속 오류 문의', '다솜라이프'],
    ]);
  });

  it('사안에서 올린 할 일의 고객사, 그 사안을 이어 적는 블록 — 같은 표지를 단다', async () => {
    const hit = await run('planner_worklog_find_case', { query: '다솜라이프' });
    const c = hit.cases[0].case;
    const { task } = await run('planner_task_add', { title: '접속 오류 문의', case: c });
    expect(task).toMatchObject({ client: '다솜라이프', who: '김철수' });
    expect((await readStore(dir).then((r) => (r.ok ? r.state.tasks[0].origin : null)))).toMatchObject({ kind: 'worklog', anchor: { client: '다솜라이프', folder: FOLDER } });
    // 그 사안만 후보에서 빠진다 — 같은 제목의 기본 고객사 사안은 남는다
    const o = await run('planner_overview');
    expect(o.worklog.candidates.map((x: any) => [x.title, x.client ?? '']).sort()).toEqual([
      ['가이드 문서 작성', ''],
      ['접속 오류 문의', 'AB Z+'],
    ]);
    const r = await run('planner_worklog_add', { case: c, summary: '', acts: [{ text: '로그 검토하여 원인 확인' }] });
    expect(r).toMatchObject({ folder: FOLDER, created: true, case: { client: '다솜라이프', caseKey: c.caseKey } });
    const text = await readFile(path.join(root, FOLDER, r.file), 'utf8');
    expect(text).toBe(`[${TODAY}] 접속 오류 문의\n\n■ [다솜라이프] (김철수/메일) 접속 오류 문의\n\n▶ 로그 검토하여 원인 확인\n`);
  });

  it('설정이 없으면 대괄호는 사안 글이다 — 전과 같다', async () => {
    await rm(path.join(dir, APP_INFO_NAME));
    const all = await run('planner_worklog_find_case', { query: '접속' });
    expect(all.cases.map((c: any) => c.case.title).sort()).toEqual(['[다솜라이프] (김철수/메일) 접속 오류 문의', '접속 오류 문의']);
  });
});
