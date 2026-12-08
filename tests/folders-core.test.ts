// @vitest-environment node
/**
 * 사이드바의 폴더 (v0.31.0) — 붙인 폴더 목록(app.json)·한 층 읽기·밖으로 나가지 못하게 막기·나무의 놓는 순서.
 * 실제 임시 폴더에 쓰고 읽는다. 이름은 모두 합성 값이다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_ENTRIES, MAX_ROOTS, addAttached, buildRoots, cleanAttached, hiddenName, listDir, removeAttached, resolveInside, runnableName } from '../electron/folders-core';
import { WORK_ROOT_ID } from '../electron/folders-types';
import { readAppInfo, writeAppInfo } from '../electron/planner-store';
import { GROUP_OVER, arrange, logName, worklogRef } from '../src/folders/tree';

let tmp = '';
const put = async (rel: string, body = 'x') => {
  const file = path.join(tmp, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
};

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'tb-folders-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('붙인 폴더 목록', () => {
  it('전체 경로만 받고, 같은 폴더는 한 번만, 정해진 수까지', () => {
    const a = path.join(tmp, 'Document');
    // 끝의 구분자·대소문자만 다른 것은 같은 폴더다
    expect(cleanAttached([a, `${a}${path.sep}`, a.toUpperCase(), 'rel/path', '', 3, null])).toEqual([a]);
    expect(cleanAttached('x')).toEqual([]);
    const many = Array.from({ length: MAX_ROOTS + 5 }, (_, i) => path.join(tmp, `f${i}`));
    expect(cleanAttached(many)).toHaveLength(MAX_ROOTS);
  });

  it('붙이기 — 작업일지 폴더와 이미 붙인 폴더는 다시 붙지 않는다', () => {
    const work = path.join(tmp, '작업 폴더');
    const doc = path.join(tmp, 'Document');
    const list = addAttached([], work, doc);
    expect(list).toEqual([doc]);
    expect(() => addAttached(list, work, `${doc}${path.sep}`)).toThrow('이미 붙인 폴더');
    expect(() => addAttached(list, work, work)).toThrow('작업일지 폴더는 이미');
    const full = Array.from({ length: MAX_ROOTS }, (_, i) => path.join(tmp, `f${i}`));
    expect(() => addAttached(full, work, doc)).toThrow(`${MAX_ROOTS}개까지`);
    expect(removeAttached(list, doc)).toEqual([]);
    expect(removeAttached(list, path.join(tmp, '없는 폴더'))).toEqual(list);
  });

  it('보일 폴더 — 작업일지 폴더가 맨 위, 없는 폴더는 없다고 알린다', async () => {
    const work = path.join(tmp, '작업 폴더');
    const doc = path.join(tmp, 'Document');
    const gone = path.join(tmp, '빠진 드라이브');
    await mkdir(work);
    await mkdir(doc);
    const roots = await buildRoots(work, [doc, gone, work]);
    expect(roots.map((r) => [r.id, r.name, r.work, !!r.missing])).toEqual([
      [WORK_ROOT_ID, '작업 폴더', true, false],
      [doc, 'Document', false, false],
      [gone, '빠진 드라이브', false, true],
    ]);
    // 작업일지 폴더를 아직 고르지 않았으면 붙인 폴더만
    expect((await buildRoots('', [doc])).map((r) => r.id)).toEqual([doc]);
  });

  it('app.json — 붙인 폴더는 다른 값을 쓸 때도 남는다', async () => {
    const doc = path.join(tmp, 'Document');
    expect(await writeAppInfo(tmp, { attachedFolders: [doc] })).toBe(true);
    // 작업일지 폴더·고객사를 적는 다른 쓰기가 이 값을 지우지 않아야 한다
    await writeAppInfo(tmp, { worklogRoot: path.join(tmp, '작업 폴더'), customers: ['가나스토어'] });
    expect(await readAppInfo(tmp)).toMatchObject({ attachedFolders: [doc], customers: ['가나스토어'] });
    await writeAppInfo(tmp, { attachedFolders: [] });
    expect((await readAppInfo(tmp)).attachedFolders).toEqual([]);
  });
});

describe('폴더 안의 자리 — 붙인 폴더 밖으로 나가지 못한다', () => {
  it('안의 경로는 실제 경로로 푼다', () => {
    expect(resolveInside(tmp, '')).toBe(tmp);
    expect(resolveInside(tmp, '제품 소개/소개서.pdf')).toBe(path.join(tmp, '제품 소개', '소개서.pdf'));
    expect(resolveInside(tmp, '제품 소개\\소개서.pdf')).toBe(path.join(tmp, '제품 소개', '소개서.pdf'));
  });

  it('위로 올라가는 경로·다른 드라이브·경로가 아닌 값은 막는다', () => {
    for (const bad of ['..', '../x', 'a/../../x', 'a/./b', 'C:/Windows', 'C:\\Windows\\x', 'a/b:c']) {
      expect(() => resolveInside(tmp, bad), bad).toThrow('붙인 폴더 밖');
    }
    for (const bad of [undefined, null, 3, {}]) expect(() => resolveInside(tmp, bad)).toThrow('경로가 올바르지');
  });
});

describe('한 층 읽기', () => {
  it('폴더 먼저·이름순, 폴더에는 안의 항목 수 — 숨김·임시 파일은 보이지 않는다', async () => {
    await put('제안서/제안서_예시IT.pptx');
    await put('제안서/제안서_가나스토어.pptx');
    await put('제안서/~$제안서_예시IT.pptx');
    await put('교육 자료/.keep');
    await put('소개서 10.pdf');
    await put('소개서 2.pdf');
    await put('.hidden.txt');
    await put('desktop.ini');
    await put('.git/config');
    const got = await listDir(tmp);
    expect(got).toEqual({
      entries: [
        { name: '교육 자료', dir: true, count: 0 },
        { name: '제안서', dir: true, count: 2 },
        { name: '소개서 2.pdf', dir: false }, // 숫자는 수로 견준다 — 2가 10보다 앞
        { name: '소개서 10.pdf', dir: false },
      ],
      more: 0,
    });
    expect((await listDir(path.join(tmp, '제안서'))).entries.map((e) => e.name)).toEqual(['제안서_가나스토어.pptx', '제안서_예시IT.pptx']);
  });

  it('한 층이 너무 많으면 줄이고 몇 개가 더 있는지 알린다', async () => {
    await mkdir(path.join(tmp, 'many'));
    await Promise.all(Array.from({ length: MAX_ENTRIES + 7 }, (_, i) => writeFile(path.join(tmp, 'many', `f${String(i).padStart(4, '0')}.txt`), '')));
    const got = await listDir(path.join(tmp, 'many'));
    expect(got.entries).toHaveLength(MAX_ENTRIES);
    expect(got.more).toBe(7);
  });

  it('없는 폴더는 던진다 — 부르는 쪽이 까닭을 보인다', async () => {
    await expect(listDir(path.join(tmp, '없는 폴더'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('숨김 이름과 누르면 도는 파일', () => {
    expect(['.git', '~$a.docx', 'Desktop.ini', 'Thumbs.db'].map(hiddenName)).toEqual([true, true, true, true]);
    expect(['가이드.md', 'a.bak_20261101', '보고서.pdf'].map(hiddenName)).toEqual([false, false, false]);
    expect(['설치.exe', 'run.BAT', '바로 가기.lnk', 'a.ps1', 'x.msi'].map(runnableName)).toEqual([true, true, true, true, true]);
    expect(['가이드.md', '보고서.pdf', '표.xlsx', '메모.txt', 'install.md'].map(runnableName)).toEqual([false, false, false, false, false]);
  });
});

describe('나무의 놓는 순서', () => {
  const file = (name: string) => ({ name, dir: false });

  it('일지 이름에서 날짜와 제목', () => {
    expect(logName('[2026-12-04] 에이전트 설치 지원.txt')).toEqual({ date: '2026-12-04', title: '에이전트 설치 지원' });
    expect(logName('[2026-12-04].txt')).toEqual({ date: '2026-12-04', title: '' });
    expect(logName('자주 쓰는 명령.txt')).toBeNull();
    expect(logName('[2026.11.30 ~ 2026.12.06] 주간 업무보고.md')).toBeNull();
  });

  it('폴더 → 날짜 파일(새것부터) → 나머지. 일지는 날짜·요일·제목으로 보인다', () => {
    const rows = arrange([{ name: '보관', dir: true, count: 3 }, file('[2026-12-01] 패치 일정 협의.txt'), file('[2026-12-04] 에이전트 설치 지원.txt'), file('메모.txt')]);
    expect(rows).toEqual([
      { kind: 'dir', name: '보관', count: 3 },
      { kind: 'file', name: '[2026-12-04] 에이전트 설치 지원.txt', label: '12-04 금 · 에이전트 설치 지원' },
      { kind: 'file', name: '[2026-12-01] 패치 일정 협의.txt', label: '12-01 화 · 패치 일정 협의' },
      { kind: 'file', name: '메모.txt', label: '메모.txt' },
    ]);
  });

  it('날짜 파일이 많으면 달로 묶는다 — 새 달부터', () => {
    const days = Array.from({ length: GROUP_OVER + 3 }, (_, i) => file(`[2026-${i < 10 ? '11' : '12'}-${String(i + 1).padStart(2, '0')}] 점검.txt`));
    const rows = arrange([...days, file('메모.txt')]);
    expect(rows.map((r) => (r.kind === 'month' ? `${r.label}:${r.files.length}` : r.kind))).toEqual([`2026. 12월:${GROUP_OVER + 3 - 10}`, '2026. 11월:10', 'file']);
    const dec = rows[0];
    expect(dec.kind === 'month' && dec.files[0].name).toBe(`[2026-12-${String(GROUP_OVER + 3).padStart(2, '0')}] 점검.txt`);
    // 주간보고(점으로 쓴 날짜)도 새것부터 놓인다
    expect(arrange([file('[2026.11.23 ~ 2026.11.29] 주간 업무보고.md'), file('[2026.11.30 ~ 2026.12.06] 주간 업무보고.md')]).map((r) => (r.kind === 'file' ? r.name.slice(1, 11) : ''))).toEqual(['2026.11.30', '2026.11.23']);
  });

  it('작업일지 화면이 여는 일지 — 작업일지 폴더 바로 아래와 한 층 아래의 날짜 파일만', () => {
    expect(worklogRef('고객사 작업 내용/[2026-12-04] 에이전트 설치 지원.txt')).toEqual({ folder: '고객사 작업 내용', name: '[2026-12-04] 에이전트 설치 지원.txt' });
    expect(worklogRef('[2026-12-04] 메모.txt')).toEqual({ folder: '', name: '[2026-12-04] 메모.txt' });
    expect(worklogRef('고객사 작업 내용/보관/[2026-12-04] 깊은 곳.txt')).toBeNull();
    expect(worklogRef('고객사 작업 내용/자주 쓰는 명령.txt')).toBeNull();
    expect(worklogRef('주간보고서/[2026.11.30 ~ 2026.12.06] 주간 업무보고.md')).toBeNull();
    expect(worklogRef('')).toBeNull();
  });
});
