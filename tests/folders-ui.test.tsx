/**
 * 사이드바의 붙인 폴더 (v0.31.0 · v0.33.0) — 사용자가 붙인 폴더만 보이고, 누르면 한 층씩 읽고, 파일은 기본 프로그램으로 연다.
 * 작업일지 폴더는 스스로 들어가지 않는다 — 붙인 폴더가 그 안에 있을 때만 그 안의 일지를 작업일지 화면으로 넘긴다.
 * main 쪽 통로는 가짜로 바꾼다. 이름은 모두 합성 값이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FolderEntry, FolderRoot } from '../electron/folders-types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
});

const toast = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const DOC = 'C:\\예시\\Document';
const GONE = 'D:\\빠진 드라이브\\자료';
/** 작업일지 폴더 자체를 붙인 것 — 그 안의 일지는 작업일지 화면에서 연다 */
const WORK_PATH = 'C:\\예시\\작업 폴더';
const WORK: FolderRoot = { id: WORK_PATH, name: '작업 폴더', path: WORK_PATH, workRel: '' };
/** 작업일지 폴더 안의 한 폴더만 붙인 것 */
const INNER_PATH = 'C:\\예시\\작업 폴더\\기타 작업 내용';
const INNER: FolderRoot = { id: INNER_PATH, name: '기타 작업 내용', path: INNER_PATH, workRel: '기타 작업 내용' };
const fake = vi.hoisted(() => ({
  roots: [] as FolderRoot[],
  tree: {} as Record<string, FolderEntry[]>,
  api: {
    preview: false,
    roots: vi.fn(),
    attach: vi.fn(),
    detach: vi.fn(),
    list: vi.fn(),
    open: vi.fn(),
    reveal: vi.fn(),
  },
}));
vi.mock('../src/folders/api', () => ({ foldersApi: () => fake.api }));

import { FolderTree } from '../src/folders/FolderTree';

const file = (name: string): FolderEntry => ({ name, dir: false });
/** 나무의 줄 — 줄 끝의 단추(탐색기에서 보기·떼기)와 이름이 겹치므로 이름 칸의 글자로 찾는다 */
const row = (name: string) => {
  const hit = [...document.querySelectorAll<HTMLButtonElement>('button.tb-it')].filter((b) => b.querySelector('.t')?.textContent === name);
  if (hit.length !== 1) throw new Error(`"${name}" 줄이 ${hit.length}개`);
  return hit[0];
};
const findRow = (name: string) => waitFor(() => row(name));
const act1 = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  fake.roots = [{ id: DOC, name: 'Document', path: DOC }, WORK, { id: GONE, name: '자료', path: GONE, missing: true }];
  fake.tree = {
    [`${WORK_PATH}|`]: [{ name: '고객사 작업 내용', dir: true, count: 2 }, file('자주 쓰는 명령.txt')],
    [`${WORK_PATH}|고객사 작업 내용`]: [file('[2026-12-03] 수집 점검.txt'), file('[2026-12-04] 에이전트 설치 지원.txt')],
    [`${INNER_PATH}|`]: [file('[2026-12-02] 사내 교육.txt'), file('메모.txt')],
    [`${DOC}|`]: [{ name: '제안서', dir: true, count: 1 }, file('소개서.pdf'), file('[2026-12-01] 회의 메모.txt')],
    [`${DOC}|제안서`]: [file('제안서_예시IT.pptx')],
  };
  fake.api.roots.mockImplementation(async () => ({ ok: true, roots: fake.roots }));
  fake.api.list.mockImplementation(async ({ root, rel }: { root: string; rel: string }) => {
    const entries = fake.tree[`${root}|${rel}`];
    return entries ? { ok: true, entries, more: 0 } : { ok: false, error: '폴더가 없습니다 — 이름이 바뀌었거나 지워졌습니다.' };
  });
  fake.api.open.mockResolvedValue({ ok: true });
  fake.api.reveal.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

async function mount(props: Partial<Parameters<typeof FolderTree>[0]> = {}) {
  const onOpenLog = vi.fn();
  const onOpenWeekly = vi.fn();
  render(<FolderTree activeLog={null} onOpenLog={onOpenLog} activeWeekly={null} onOpenWeekly={onOpenWeekly} {...props} />);
  await findRow('Document');
  return { onOpenLog, onOpenWeekly };
}

describe('붙인 폴더', () => {
  it('붙인 폴더만, 붙인 순서로, 모두 접힌 채로 보인다 — 펴기 전에는 아무것도 읽지 않는다', async () => {
    await mount();
    expect(screen.getByRole('region', { name: '붙인 폴더' })).toBeTruthy();
    const roots = [...document.querySelectorAll('button.tb-it.is-root .t')].map((t) => t.textContent);
    expect(roots).toEqual(['Document', '작업 폴더', '자료']);
    expect(row('Document').getAttribute('aria-expanded')).toBe('false');
    expect(row('작업 폴더').getAttribute('aria-expanded')).toBe('false');
    expect(fake.api.list).not.toHaveBeenCalled();
    expect(screen.queryByText('소개서.pdf')).toBeNull();
    expect(screen.queryByText('고객사 작업 내용')).toBeNull();
  });

  it('붙인 폴더가 없으면 붙이는 길만 보인다 — 작업일지 폴더가 스스로 나타나지 않는다', async () => {
    fake.roots = [];
    render(<FolderTree activeLog={null} onOpenLog={vi.fn()} activeWeekly={null} onOpenWeekly={vi.fn()} />);
    await screen.findByText(/자주 여는 폴더를 여기에 붙여 둡니다/);
    expect(document.querySelectorAll('button.tb-it.is-root')).toHaveLength(0);
    expect(row('폴더 붙이기')).toBeTruthy();
    expect(fake.api.list).not.toHaveBeenCalled();
  });

  it('폴더를 누르면 그 한 층을 읽어 편다 — 다시 누르면 접고, 편 것을 기억한다', async () => {
    await mount();
    fireEvent.click(row('Document'));
    await screen.findByText('소개서.pdf');
    expect(row('제안서').textContent).toBe('제안서1'); // 안의 항목 수
    expect(fake.api.list).toHaveBeenCalledWith({ root: DOC, rel: '' });
    fireEvent.click(row('제안서'));
    await screen.findByText('제안서_예시IT.pptx');
    expect(fake.api.list).toHaveBeenCalledWith({ root: DOC, rel: '제안서' });
    expect(JSON.parse(store.get('tb:sidebar-open') ?? '[]').sort()).toEqual([`${DOC}|`, `${DOC}|제안서`].sort());

    fireEvent.click(row('Document'));
    expect(screen.queryByText('소개서.pdf')).toBeNull();
    cleanup();

    // 다시 띄우면 펴 두었던 폴더가 그대로 펴진다. 예전에 적어 둔 작업일지 폴더의 열쇠(work|)는 그냥 지나친다
    store.set('tb:sidebar-open', JSON.stringify(['work|', `${DOC}|`]));
    await mount();
    await screen.findByText('소개서.pdf');
    expect(fake.api.list.mock.calls.some(([ref]) => (ref as { root: string }).root === 'work')).toBe(false);
  });

  it('작업일지 폴더를 붙였으면 그 안의 일지는 작업일지 화면에서 열고, 열려 있는 일지의 줄을 켠다', async () => {
    const active = { folder: '고객사 작업 내용', name: '[2026-12-04] 에이전트 설치 지원.txt' };
    const { onOpenLog } = await mount({ activeLog: active });
    fireEvent.click(row('작업 폴더'));
    fireEvent.click(await findRow('고객사 작업 내용'));
    // 새것부터 — 날짜·요일·제목으로 보인다
    const on = await findRow('12-04 금 · 에이전트 설치 지원');
    expect(on.getAttribute('aria-current')).toBe('page');
    const other = row('12-03 목 · 수집 점검');
    expect(other.getAttribute('aria-current')).toBeNull();
    expect(on.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(other);
    expect(onOpenLog).toHaveBeenCalledWith({ folder: '고객사 작업 내용', name: '[2026-12-03] 수집 점검.txt' });
    expect(fake.api.open).not.toHaveBeenCalled();
  });

  it('작업일지 폴더 안의 한 폴더만 붙여도 그 안의 일지는 작업일지 화면에서 연다', async () => {
    fake.roots = [{ id: DOC, name: 'Document', path: DOC }, INNER];
    const { onOpenLog } = await mount({ activeLog: { folder: '기타 작업 내용', name: '[2026-12-02] 사내 교육.txt' } });
    fireEvent.click(row('기타 작업 내용'));
    const log = await findRow('12-02 수 · 사내 교육');
    expect(log.getAttribute('aria-current')).toBe('page');
    fireEvent.click(log);
    expect(onOpenLog).toHaveBeenCalledWith({ folder: '기타 작업 내용', name: '[2026-12-02] 사내 교육.txt' });
    // 일지가 아닌 파일은 여기서도 기본 프로그램으로
    fireEvent.click(row('메모.txt'));
    await waitFor(() => expect(fake.api.open).toHaveBeenCalledWith({ root: INNER_PATH, rel: '메모.txt' }));
  });

  it('그 밖의 파일은 기본 프로그램으로 연다 — 작업일지 폴더 밖이면 날짜가 붙은 글도. 열지 못하면 까닭을 알린다', async () => {
    const { onOpenLog } = await mount();
    fireEvent.click(row('작업 폴더'));
    fireEvent.click(await findRow('자주 쓰는 명령.txt'));
    await waitFor(() => expect(fake.api.open).toHaveBeenCalledWith({ root: WORK_PATH, rel: '자주 쓰는 명령.txt' }));

    fireEvent.click(row('Document'));
    const dated = await findRow('12-01 화 · 회의 메모');
    expect(dated.getAttribute('aria-current')).toBeNull();
    fireEvent.click(dated);
    await waitFor(() => expect(fake.api.open).toHaveBeenLastCalledWith({ root: DOC, rel: '[2026-12-01] 회의 메모.txt' }));
    expect(onOpenLog).not.toHaveBeenCalled();

    fake.api.open.mockResolvedValueOnce({ ok: false, error: '실행 파일·바로 가기는 앱에서 열지 않습니다 — 탐색기에서 보기로 여세요.' });
    fireEvent.click(row('소개서.pdf'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('앱에서 열지 않습니다')));
    expect(fake.api.open).toHaveBeenLastCalledWith({ root: DOC, rel: '소개서.pdf' });
  });

  it('주간보고 파일은 어느 폴더에 있든 주간보고 화면에서 열고, 열려 있는 파일의 줄을 켠다 — 다른 .md는 기본 프로그램으로 (v0.36.0)', async () => {
    const WEEKLY = '[2026.11.16 ~ 2026.11.22] 홍길동 주간보고서.md';
    fake.tree[`${DOC}|`] = [file(WEEKLY), file('[2026.11.09 ~ 2026.11.15] 홍길동 주간보고서.md'), file('설치 안내.md')];
    fake.tree[`${INNER_PATH}|`] = [file(WEEKLY)];
    fake.roots = [{ id: DOC, name: 'Document', path: DOC }, INNER];
    const { onOpenWeekly, onOpenLog } = await mount({ activeWeekly: `${DOC.toLowerCase()}\\${WEEKLY}` });
    fireEvent.click(row('Document'));
    fireEvent.click(await findRow('[2026.11.09 ~ 2026.11.15] 홍길동 주간보고서.md'));
    expect(onOpenWeekly).toHaveBeenLastCalledWith(`${DOC}\\[2026.11.09 ~ 2026.11.15] 홍길동 주간보고서.md`);
    expect(row(WEEKLY).getAttribute('aria-current')).toBe('page');
    expect(row('[2026.11.09 ~ 2026.11.15] 홍길동 주간보고서.md').getAttribute('aria-current')).toBeNull();
    expect(fake.api.open).not.toHaveBeenCalled();
    fireEvent.click(row('설치 안내.md'));
    await waitFor(() => expect(fake.api.open).toHaveBeenCalledWith({ root: DOC, rel: '설치 안내.md' }));
    // 작업일지 폴더 안의 폴더를 붙였어도 주간보고는 주간보고 화면으로
    fireEvent.click(row('Document'));
    fireEvent.click(row('기타 작업 내용'));
    fireEvent.click(await findRow(WEEKLY));
    expect(onOpenWeekly).toHaveBeenLastCalledWith(`${INNER_PATH}\\${WEEKLY}`);
    expect(onOpenLog).not.toHaveBeenCalled();
  });

  it('줄 끝의 단추로 탐색기에서 본다', async () => {
    await mount();
    fireEvent.click(row('Document'));
    await findRow('제안서');
    fireEvent.click(act1('제안서 — 탐색기에서 보기'));
    await waitFor(() => expect(fake.api.reveal).toHaveBeenCalledWith({ root: DOC, rel: '제안서' }));
    fireEvent.click(act1('Document — 탐색기에서 보기'));
    await waitFor(() => expect(fake.api.reveal).toHaveBeenCalledWith({ root: DOC, rel: '' }));
  });

  it('폴더 붙이기 — 붙인 폴더가 펴진 채로 나타난다. 그만두면 그대로', async () => {
    const GUIDE = 'C:\\예시\\guide-docs';
    await mount();
    fake.api.attach.mockResolvedValueOnce({ ok: true, roots: fake.roots }); // 고르기 창에서 그만둠
    fireEvent.click(row('폴더 붙이기'));
    await waitFor(() => expect(fake.api.attach).toHaveBeenCalledTimes(1));
    expect(toast.success).not.toHaveBeenCalled();

    fake.tree[`${GUIDE}|`] = [file('alert-setup.md')];
    fake.api.attach.mockResolvedValueOnce({ ok: true, roots: [...fake.roots, { id: GUIDE, name: 'guide-docs', path: GUIDE }] });
    fireEvent.click(row('폴더 붙이기'));
    await screen.findByText('alert-setup.md');
    expect(row('guide-docs').getAttribute('aria-expanded')).toBe('true');
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('지금 자리에 그대로'));

    fake.api.attach.mockResolvedValueOnce({ ok: false, error: '이미 붙인 폴더입니다.' });
    fireEvent.click(row('폴더 붙이기'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('붙이지 못했습니다: 이미 붙인 폴더입니다.'));
  });

  it('떼기 — 어느 폴더든 목록에서만 빠진다(작업일지 폴더를 붙인 것도)', async () => {
    await mount();
    expect(act1('작업 폴더 떼기')).toBeTruthy();
    fake.api.detach.mockResolvedValueOnce({ ok: true, roots: [WORK] });
    fireEvent.click(act1('Document 떼기'));
    await waitFor(() => expect(screen.queryByText('Document')).toBeNull());
    expect(fake.api.detach).toHaveBeenCalledWith(DOC);
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('디스크의 폴더는 그대로'));
  });

  it('지금 없는 폴더는 없다고 보이고 읽지 않는다 — 뗄 수는 있다', async () => {
    store.set('tb:sidebar-open', JSON.stringify([`${GONE}|`]));
    await mount();
    const gone = row('자료');
    expect(gone.textContent).toBe('자료없음');
    expect(gone.getAttribute('aria-expanded')).toBeNull();
    fireEvent.click(gone);
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('지금은 없습니다'));
    expect(fake.api.list.mock.calls.some(([ref]) => (ref as { root: string }).root === GONE)).toBe(false);
    expect(act1('자료 떼기')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '자료 — 탐색기에서 보기' })).toBeNull();
  });

  it('읽지 못한 폴더는 그 자리에 까닭을 보인다', async () => {
    delete fake.tree[`${DOC}|`];
    await mount();
    fireEvent.click(row('Document'));
    expect((await screen.findByRole('alert')).textContent).toContain('폴더가 없습니다');
  });

  it('새로 고침 — 펴 둔 폴더를 다시 읽는다 (탐색기에서 더한 파일이 보인다)', async () => {
    await mount();
    fireEvent.click(row('Document'));
    await findRow('소개서.pdf');
    fake.tree[`${DOC}|`] = [...fake.tree[`${DOC}|`], file('방문 준비물.txt')];
    await act(async () => {
      fireEvent.click(act1('폴더 새로 고침'));
    });
    await findRow('방문 준비물.txt');
    expect(fake.api.roots).toHaveBeenCalledTimes(2);
  });
});
