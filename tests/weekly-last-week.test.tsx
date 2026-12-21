/**
 * 주간보고 화면은 들어올 때 지난주(보고 대상 주)의 주간보고를 연다 — 작업일지 화면이 오늘 일지를 여는 것과 같게 (v0.41.0).
 * 초안은 한 벌뿐이라, 저장하지 않은 글이 있으면 바꾸지 않고 알린다.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MutableRefObject } from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { mkdtemp, mkdir, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { nothingWritten, useWeeklyState } from '../src/hooks/useWeeklyState';
import { buildWeeklyTemplate } from '../src/hooks/useTemplate';
import { dirOfPath, filesOfWeek, lastWeek, weekLabel, weekOfName } from '../src/lib/weeklyFiles';
import { weeklyName } from '../src/folders/tree';
import { listWeeklyFiles } from '../electron/worklog-folders';
import { allowSlowDisk, removeDir } from './disk';
import { DocTypeHostProvider, type DocTypeHandlers, type DocTypeHostValue } from '../src/doctypes/DocTypeHost';
import { weeklyModule } from '../src/doctypes/weekly';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}));
import { toast } from 'sonner';

// 미리보기 iframe은 이 테스트가 보는 것이 아니다
vi.mock('../src/components/HtmlPreview', () => ({ HtmlPreview: () => null, ZoomToggle: () => null }));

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

const DRAFT = 'tb:md-draft:v1';
const LINK = 'tb:md-file-path:v1';
const AUTHOR = '김테스트';
/** 쓴 것이 있는 글 — 골격이 아니다 */
const WRITTEN = '@PREV 2026-09-21 ~ 2026-09-27\n@AUTHOR 김테스트\n\n# 2026-09-21(월)\n@LOC 예시빌딩\n@CUS 예시고객|점검\n@SUM 에이전트 점검\n';

const dot = (iso: string) => iso.replaceAll('-', '.');
/** 그 주의 주간보고 파일 이름 — 앱과 루틴이 저장하는 모양 */
const nameOf = (w: { start: string; end: string }, tail = '김테스트 주간보고서') => `[${dot(w.start)} ~ ${dot(w.end)}] ${tail}.md`;

describe('주간보고 파일 이름과 주', () => {
  it('파일 이름에서 보고 대상 주를 읽는다 — 점·줄표 날짜 모두, 주간보고 이름이 아니면 null', () => {
    expect(weekOfName('[2026.12.14 ~ 2026.12.20] 김테스트 주간보고서.md')).toEqual({ start: '2026-12-14', end: '2026-12-20' });
    expect(weekOfName('[2026-12-14~2026-12-20] 보고.MD')).toEqual({ start: '2026-12-14', end: '2026-12-20' });
    expect(weekOfName('안내서 원고.md')).toBeNull();
    expect(weekOfName('[2026.12.14 ~ 2026.12.20] 보고.txt')).toBeNull();
    // 사이드바가 주간보고로 알아보는 이름과 같은 모양을 읽는다
    for (const n of ['[2026.12.14 ~ 2026.12.20] 보고.md', '[2026-12-14~2026-12-20] x.md', '메모.md', '[2026.12.14] 일지.md']) {
      expect(weekOfName(n) !== null).toBe(weeklyName(n));
    }
  });

  it('지난주는 그날이 든 주의 바로 앞 월~일이다 — 월요일에도 일요일에도', () => {
    expect(lastWeek('2026-12-21')).toEqual({ start: '2026-12-14', end: '2026-12-20' }); // 월
    expect(lastWeek('2026-12-23')).toEqual({ start: '2026-12-14', end: '2026-12-20' }); // 수
    expect(lastWeek('2026-12-27')).toEqual({ start: '2026-12-14', end: '2026-12-20' }); // 일
    expect(lastWeek('2026-12-28')).toEqual({ start: '2026-12-21', end: '2026-12-27' }); // 다음 월
    expect(lastWeek('2027-01-04')).toEqual({ start: '2026-12-28', end: '2027-01-03' }); // 해를 넘는 주
    // 새 주간보고의 빈 골격이 잡는 주와 같다
    const tpl = buildWeeklyTemplate({ baseDate: new Date(2026, 11, 23) });
    expect({ start: tpl.prevStart, end: tpl.prevEnd }).toEqual(lastWeek('2026-12-23'));
  });

  it('그 주의 파일만 고른다 — 받은 순서 그대로, 화면에 적는 주와 폴더', () => {
    const week = { start: '2026-12-14', end: '2026-12-20' };
    const files = [
      { name: '[2026.12.07 ~ 2026.12.13] 가.md' },
      { name: '[2026.12.14 ~ 2026.12.20] 나.md' },
      { name: '메모.md' },
      { name: '[2026.12.14 ~ 2026.12.20] 다.md' },
      { name: '[2026.12.14 ~ 2026.12.19] 라.md' },
    ];
    expect(filesOfWeek(files, week).map((f) => f.name)).toEqual(['[2026.12.14 ~ 2026.12.20] 나.md', '[2026.12.14 ~ 2026.12.20] 다.md']);
    expect(weekLabel(week)).toBe('12/14 ~ 12/20');
    expect(weekLabel({ start: '2027-01-04', end: '2027-01-10' })).toBe('1/4 ~ 1/10');
    expect(dirOfPath('C:\\r\\주간\\a.md')).toBe('C:\\r\\주간');
    expect(dirOfPath('/r/주간/a.md')).toBe('/r/주간');
  });
});

describe('쓴 것이 없는 글', () => {
  it('빈 글 · 빈 골격은 잃을 것이 없고, 한 칸이라도 쓰면 쓴 글이다', () => {
    const tpl = buildWeeklyTemplate({ authorName: AUTHOR }).md;
    expect(nothingWritten('', AUTHOR)).toBe(true);
    expect(nothingWritten('  \n', AUTHOR)).toBe(true);
    expect(nothingWritten(tpl, AUTHOR)).toBe(true);
    // 다른 주에 만들어 둔 골격도 같다
    expect(nothingWritten(buildWeeklyTemplate({ authorName: AUTHOR, baseDate: new Date(2026, 8, 30) }).md, AUTHOR)).toBe(true);
    expect(nothingWritten(tpl.replace('@SUM', '@SUM 에이전트 점검'), AUTHOR)).toBe(false);
    expect(nothingWritten(tpl.replace('@LOC', '@LOC 예시빌딩'), AUTHOR)).toBe(false);
    expect(nothingWritten(WRITTEN, AUTHOR)).toBe(false);
    // 읽지 못하는 줄이 있으면 쓴 글로 본다 — 지키는 쪽으로
    expect(nothingWritten(`${tpl}\n손으로 적은 메모 줄\n`, AUTHOR)).toBe(false);
  });
});

describe('주간보고 폴더의 파일 목록 (디스크)', () => {
  allowSlowDisk();
  let root = '';
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'tb-weekly-'));
    await mkdir(path.join(root, '주간'), { recursive: true });
    await mkdir(path.join(root, '다른'), { recursive: true });
    const put = async (dir: string, name: string, at: number, body = '@PREV\n') => {
      const file = path.join(root, dir, name);
      await writeFile(file, body, 'utf8');
      await utimes(file, at, at);
    };
    await put('주간', '[2026.12.07 ~ 2026.12.13] 가.md', 1_000);
    await put('주간', '[2026.12.14 ~ 2026.12.20] 나.md', 3_000);
    await put('주간', '메모.txt', 9_000);
    await put('다른', '[2026.12.14 ~ 2026.12.20] 다.md', 2_000);
    await put('다른', '큰 파일.md', 8_000, 'x'.repeat(4096));
  });
  afterAll(() => removeDir(root));

  it('이름과 자리만 — 가장 최근에 고친 것이 앞, .md만, 없는 폴더는 건너뛴다', async () => {
    const dirs = [path.join(root, '주간'), path.join(root, '없는 폴더'), path.join(root, '다른')];
    const list = await listWeeklyFiles(dirs, 1024);
    expect(list.map((f) => f.name)).toEqual(['[2026.12.14 ~ 2026.12.20] 나.md', '[2026.12.14 ~ 2026.12.20] 다.md', '[2026.12.07 ~ 2026.12.13] 가.md']);
    expect(list[0].path).toBe(path.join(root, '주간', '[2026.12.14 ~ 2026.12.20] 나.md'));
    // 글은 싣지 않는다
    expect(Object.keys(list[0]).sort()).toEqual(['mtimeMs', 'name', 'path']);
    // 같은 폴더를 두 번 주어도 한 번만
    expect((await listWeeklyFiles([dirs[0], dirs[0]], 1024)).length).toBe(2);
    expect(await listWeeklyFiles([path.join(root, '없는 폴더')])).toEqual([]);
  });
});

describe('지난주 주간보고 열기', () => {
  type Api = NonNullable<Window['reportApi']>;
  const week = lastWeek();
  const LAST = `C:\\r\\주간\\${nameOf(week)}`;
  let disk: Record<string, string> = {};
  let files: Array<{ name: string; path: string; mtimeMs: number }> = [];
  const readPath = vi.fn(async (p: string) => (disk[p] === undefined ? { ok: false as const, error: '없는 파일' } : { ok: true as const, content: disk[p] }));
  const weeklyFiles = vi.fn(async (_dirs: string[]) => files);

  const entry = (p: string, mtimeMs = 1) => ({ name: p.replace(/^.*[\\/]/, ''), path: p, mtimeMs });
  function stubApi(over: Partial<Record<keyof Api, unknown>> = {}): void {
    (window as unknown as { reportApi: unknown }).reportApi = { setDirty: vi.fn(), readPath, worklogWeeklyFiles: weeklyFiles, ...over };
  }
  const flush = () => act(async () => { await Promise.resolve(); });
  const toasts = () => [toast.success, toast.info, toast.warning, toast.error].reduce((n, t) => n + vi.mocked(t).mock.calls.length, 0);
  const lastInfo = () => vi.mocked(toast.info).mock.calls.at(-1) as [string, { action?: { label: string; onClick: () => void } } | undefined] | undefined;

  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
    disk = { [LAST]: '지난주 글' };
    files = [entry(LAST)];
    stubApi();
  });
  afterAll(() => {
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });

  it('들어올 때 — 쓴 것이 없으면(빈 골격) 지난주 주간보고를 알림 없이 연다', async () => {
    store.set(DRAFT, buildWeeklyTemplate({ authorName: AUTHOR }).md);
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await act(async () => result.current.openLastWeekOnEnter());
    expect([result.current.md, result.current.filePath, result.current.dirty]).toEqual(['지난주 글', LAST, false]);
    expect(toasts()).toBe(0);
    // 다음에 켤 때도 이 파일에 이어져 있다
    expect(store.get(LINK)).toBe(LAST);
  });

  it('들어올 때 — 처음 쓰는 PC의 손대지 않은 예시도 지난주 것으로 바꾼다', async () => {
    store.set('tb:user-profile:v1', JSON.stringify({ name: AUTHOR, email: 't@example.com', company: '예시IT' }));
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await act(async () => result.current.openLastWeekOnEnter());
    expect(result.current.filePath).toBe(LAST);
    expect(toasts()).toBe(0);
  });

  it('들어올 때 — 다른 주의 파일을 저장된 그대로 열어 둔 채였으면 지난주 것으로 조용히 바꾼다', async () => {
    const OLD = 'C:\\r\\주간\\[2026.09.21 ~ 2026.09.27] 김테스트 주간보고서.md';
    disk[OLD] = WRITTEN;
    store.set(LINK, OLD);
    store.set(DRAFT, WRITTEN);
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await flush();
    await act(async () => result.current.openLastWeekOnEnter());
    expect([result.current.md, result.current.filePath]).toEqual(['지난주 글', LAST]);
    expect(toasts()).toBe(0);
  });

  it('들어올 때 — 저장하지 않은 글이 있으면 그대로 두고 알린다, [지난주 것 열기]로 열고 되돌릴 수 있다', async () => {
    store.set(DRAFT, WRITTEN);
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await act(async () => result.current.openLastWeekOnEnter());
    expect([result.current.md, result.current.filePath]).toEqual([WRITTEN, null]);
    const info = lastInfo()!;
    expect(info[0]).toContain(weekLabel(week));
    expect(info[1]?.action?.label).toBe('지난주 것 열기');
    // 화면을 오가도 같은 말을 되풀이하지 않는다
    await act(async () => result.current.openLastWeekOnEnter());
    expect(vi.mocked(toast.info)).toHaveBeenCalledTimes(1);
    // 누르면 열리고, 쓰던 글은 되돌릴 수 있다
    await act(async () => info[1]!.action!.onClick());
    await flush();
    expect([result.current.md, result.current.filePath]).toEqual(['지난주 글', LAST]);
    const undo = (vi.mocked(toast.success).mock.calls.at(-1)![1] as { action: { label: string; onClick: () => void } }).action;
    expect(undo.label).toBe('되돌리기');
    act(() => undo.onClick());
    expect([result.current.md, result.current.filePath]).toEqual([WRITTEN, null]);
  });

  it('들어올 때 — 파일에 이어진 글을 고치던 중이면(디스크와 다름) 바꾸지 않는다', async () => {
    const OLD = 'C:\\r\\주간\\[2026.09.14 ~ 2026.09.20] 김테스트 주간보고서.md';
    disk[OLD] = '저장된 글';
    store.set(LINK, OLD);
    store.set(DRAFT, '고치던 글');
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await flush();
    await act(async () => result.current.openLastWeekOnEnter());
    expect([result.current.md, result.current.filePath]).toEqual(['고치던 글', OLD]);
    expect(lastInfo()![1]?.action?.label).toBe('지난주 것 열기');
  });

  it('들어올 때 — 이미 지난주 파일이면 고치던 글을 그대로 둔다, 지난주 파일이 없으면 아무것도 하지 않는다', async () => {
    store.set(LINK, LAST);
    store.set(DRAFT, '지난주 글 고침');
    const a = renderHook(() => useWeeklyState(AUTHOR));
    await flush();
    vi.clearAllMocks();
    await act(async () => a.result.current.openLastWeekOnEnter());
    expect([a.result.current.md, a.result.current.filePath]).toEqual(['지난주 글 고침', LAST]);
    expect(toasts()).toBe(0);
    a.unmount();

    store.clear();
    files = [entry('C:\\r\\주간\\[2026.09.21 ~ 2026.09.27] 김테스트 주간보고서.md'), entry('C:\\r\\주간\\메모.md')];
    store.set(DRAFT, WRITTEN);
    const b = renderHook(() => useWeeklyState(AUTHOR));
    await act(async () => b.result.current.openLastWeekOnEnter());
    expect([b.result.current.md, b.result.current.filePath]).toEqual([WRITTEN, null]);
    expect(toasts()).toBe(0);
  });

  it('찾는 폴더 — 최근에 연 주간보고가 있던 폴더를 통로에 알려 준다(작업일지 폴더 아래의 주간보고 폴더는 통로가 더한다)', async () => {
    store.set('tb:recent-files:v1', JSON.stringify(['D:\\보관\\[2026.09.21 ~ 2026.09.27] 가.md', 'D:\\보관\\[2026.09.14 ~ 2026.09.20] 나.md', 'E:\\다른\\x.md']));
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await act(async () => result.current.openLastWeekOnEnter());
    expect(weeklyFiles.mock.calls.at(-1)![0]).toEqual(['D:\\보관', 'E:\\다른']);
  });

  it('[지난주 주간보고] — 있으면 열고(쓰던 글은 되돌리기), 이미 열려 있으면 그렇다고 알린다', async () => {
    store.set(DRAFT, WRITTEN);
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await act(async () => result.current.openLastWeek());
    expect([result.current.md, result.current.filePath]).toEqual(['지난주 글', LAST]);
    expect((vi.mocked(toast.success).mock.calls.at(-1)![1] as { action: { label: string } }).action.label).toBe('되돌리기');
    vi.clearAllMocks();
    await act(async () => result.current.openLastWeek());
    expect(result.current.filePath).toBe(LAST);
    expect(lastInfo()![0]).toContain('열려 있습니다');
  });

  it('[지난주 주간보고] — 아직 없으면 지난 주의 빈 골격으로 새로 쓴다', async () => {
    files = [];
    store.set(DRAFT, '');
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await act(async () => result.current.openLastWeek());
    expect(result.current.filePath).toBeNull();
    expect(result.current.md).toBe(buildWeeklyTemplate({ authorName: AUTHOR }).md);
    expect(result.current.md).toContain(`@PREV ${week.start} ~ ${week.end}`);
  });

  it('[지난주 주간보고] — 같은 주의 파일이 여럿이면 가장 최근에 고친 것을 열고 알린다', async () => {
    const OTHER = `D:\\보관\\${nameOf(week, '김테스트 주간보고서 (2)')}`;
    disk[OTHER] = '다른 사본';
    files = [entry(OTHER, 9), entry(LAST, 1)];
    store.set(DRAFT, '');
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await act(async () => result.current.openLastWeek());
    expect([result.current.md, result.current.filePath]).toEqual(['다른 사본', OTHER]);
    expect(lastInfo()![0]).toContain('2개');
  });

  it('통로가 없으면(웹 미리보기) 들어올 때 아무것도 하지 않고, 단추는 빈 골격을 만든다', async () => {
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
    store.set(DRAFT, '');
    const { result } = renderHook(() => useWeeklyState(AUTHOR));
    await act(async () => result.current.openLastWeekOnEnter());
    expect(result.current.md).toBe('');
    await act(async () => result.current.openLastWeek());
    expect(result.current.md).toContain('@PREV');
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });
});

describe('주간보고 화면 — 들어올 때 지난주 주간보고', () => {
  const week = lastWeek();
  const LAST = `C:\\r\\주간\\${nameOf(week)}`;
  const PICKED = 'C:\\r\\주간\\[2026.09.21 ~ 2026.09.27] 김테스트 주간보고서.md';
  const LAST_MD = WRITTEN.replace('에이전트 점검', '지난주에 한 일');
  const disk: Record<string, string> = { [LAST]: LAST_MD, [PICKED]: WRITTEN };
  const readPath = vi.fn(async (p: string) => (disk[p] === undefined ? { ok: false as const, error: '없는 파일' } : { ok: true as const, content: disk[p] }));
  const weeklyFiles = vi.fn(async () => [{ name: nameOf(week), path: LAST, mtimeMs: 1 }]);
  const flush = async (n = 12) => {
    for (let i = 0; i < n; i++) await Promise.resolve();
  };

  function renderScreen(intent: DocTypeHostValue['intent']) {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    let handlers: MutableRefObject<DocTypeHandlers> | null = null;
    const reportWeekly = vi.fn();
    const host: DocTypeHostValue = {
      reportLog: vi.fn(),
      reportWeekly,
      toolbarSlot: slot,
      registerHandlers: (ref) => {
        handlers = ref;
        return () => undefined;
      },
      navigate: vi.fn(),
      intent,
      clearIntent: vi.fn(),
    };
    render(
      <DocTypeHostProvider value={host}>
        <weeklyModule.Workspace theme="paper" profile={{ name: AUTHOR, email: 't@example.com', company: '예시IT' }} zoom="fit" onZoomChange={() => undefined} templatesVersion={0} />
      </DocTypeHostProvider>,
    );
    return { slot, reportWeekly, handlers: () => handlers!.current };
  }

  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
    (window as unknown as { reportApi: unknown }).reportApi = { setDirty: vi.fn(), readPath, worklogWeeklyFiles: weeklyFiles };
  });
  afterEach(() => {
    cleanup();
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });

  it('화면에 들어오면 지난주 주간보고가 열려 있다 — 툴바의 첫 단추가 [지난주 주간보고]', async () => {
    store.set(DRAFT, buildWeeklyTemplate({ authorName: AUTHOR }).md);
    const ui = renderScreen(null);
    await act(async () => {
      await flush();
    });
    expect(weeklyFiles).toHaveBeenCalledTimes(1);
    expect(ui.reportWeekly.mock.calls.at(-1)![0]).toBe(LAST);
    expect(store.get(DRAFT)).toBe(LAST_MD);
    expect(vi.mocked(toast.success)).not.toHaveBeenCalled();
    expect(vi.mocked(toast.info)).not.toHaveBeenCalled();
    const first = ui.slot.querySelector('button')!;
    expect(first.getAttribute('data-testid')).toBe('weekly-last-week');
    // 빈 골격으로 새로 쓰는 것은 아이콘 띠에 남는다
    expect(ui.slot.querySelector('[data-testid="weekly-new-blank"]')).not.toBeNull();
  });

  it('짚어서 연 파일(사이드바 · 모아 보기)이 있으면 그것이 먼저다 — 지난주 것을 찾지 않는다', async () => {
    store.set(DRAFT, buildWeeklyTemplate({ authorName: AUTHOR }).md);
    const ui = renderScreen({ kind: 'weekly-file', path: PICKED });
    await act(async () => {
      await flush();
    });
    expect(weeklyFiles).not.toHaveBeenCalled();
    expect(ui.reportWeekly.mock.calls.at(-1)![0]).toBe(PICKED);
    expect(store.get(DRAFT)).toBe(WRITTEN);
  });

  it('[지난주 주간보고] 단추와 새로 만들기(Ctrl+N)는 같은 일을 한다 — 다른 파일을 보다가도 지난주 것으로', async () => {
    const ui = renderScreen({ kind: 'weekly-file', path: PICKED });
    await act(async () => {
      await flush();
    });
    await act(async () => {
      (ui.slot.querySelector('[data-testid="weekly-last-week"]') as HTMLButtonElement).click();
      await flush();
    });
    expect(ui.reportWeekly.mock.calls.at(-1)![0]).toBe(LAST);
    // 메뉴의 새로 만들기도 같은 길이다 — 이미 열려 있으면 그렇다고 알린다
    await act(async () => {
      ui.handlers().menu['menu:new']!();
      await flush();
    });
    expect(ui.reportWeekly.mock.calls.at(-1)![0]).toBe(LAST);
    expect(vi.mocked(toast.info).mock.calls.at(-1)![0]).toContain('열려 있습니다');
  });
});

