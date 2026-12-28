/**
 * 홈에서 일지로 — 일지 파일의 이름이 바뀌어도 그 일지를 열고(v0.34.5), [오늘 일지 열기]는 오늘 것을 연다(v0.44.0).
 * 전에는 파일 이름이 한 글자만 달라져도 "그 일지 파일을 찾지 못했습니다"로 끝났다. 값은 모두 합성이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import type { WorklogConfig, WorklogFileRef, WorklogFileText } from '../electron/worklog-types';
import { DocTypeHostProvider, type DocIntent, type DocTypeHostValue } from '../src/doctypes/DocTypeHost';
import { worklogModule } from '../src/doctypes/worklog';
import type { WorklogAnchor } from '../src/planner/types';
import { applyCustomerSettings } from '../src/worklog/customers';
import { isoToday } from '../src/worklog/format';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}));

// Node 22+의 실험적 localStorage가 happy-dom 것을 가린다 — 인메모리 스텁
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

const FOLDER = 'AB Z+ 작업';
const TODAY = isoToday();
const DAY = '2026-11-03';
const OLD = `[${DAY}] 접속 오류 문의.txt`;
const NEW = `[${DAY}] 접속 오류 문의, 정기 점검 일정 협의.txt`;
const TWIN = `[${DAY}] 사내 자료 정리.txt`;
const ANCHOR: WorklogAnchor = { folder: FOLDER, name: OLD, date: DAY, caseKey: '접속오류문의', nth: 0, line: 3, title: '접속 오류 문의', source: '홍길동/메신저' };

function log(name: string, body: string): WorklogFileText {
  const text = `${name.replace(/\.txt$/, '')}\n\n${body}\n`;
  return { folder: FOLDER, name, date: name.slice(1, 11), title: name.slice(13, -4), size: text.length, mtimeMs: 1, text };
}

const CASE = '■ (홍길동/메신저) 접속 오류 문의\n▶ 설정 확인 후 안내';
const today = () => log(`[${TODAY}] 오늘 작업.txt`, '■ 정기 점검\n▶ 점검');

function fakeApi(files: WorklogFileText[]) {
  const config = (): WorklogConfig => ({ root: 'C:\\wl', folders: [{ name: FOLDER, count: files.length }] });
  const find = (ref: WorklogFileRef) => files.find((f) => f.folder === ref.folder && f.name === ref.name);
  return {
    setDirty: vi.fn(),
    worklogConfig: vi.fn(async () => config()),
    worklogList: vi.fn(async () => ({ ok: true as const, files: files.map(({ text: _t, ...e }) => e).sort((a, b) => b.date.localeCompare(a.date)) })),
    worklogReadAll: vi.fn(async () => ({ ok: true as const, files })),
    worklogRead: vi.fn(async (ref: WorklogFileRef) => {
      const f = find(ref);
      return f ? { ok: true as const, text: f.text, mtimeMs: 1, size: f.text.length, bom: false, crlf: false, legacyEncoding: false } : { ok: false as const, error: '없음' };
    }),
    worklogStat: vi.fn(async () => ({ ok: true as const, mtimeMs: 1, size: 1 })),
    worklogSave: vi.fn(async () => ({ ok: true as const, mtimeMs: 1, size: 1 })),
  };
}

function mount(files: WorklogFileText[], intent: DocIntent = { kind: 'worklog-open', anchor: ANCHOR }) {
  (window as unknown as { reportApi: unknown }).reportApi = fakeApi(files);
  const slot = document.createElement('div');
  document.body.appendChild(slot);
  const host: DocTypeHostValue = {
    reportLog: vi.fn(),
    reportWeekly: vi.fn(),
    toolbarSlot: slot,
    registerHandlers: () => () => undefined,
    navigate: vi.fn(),
    intent,
    clearIntent: vi.fn(),
  };
  const view = render(
    <DocTypeHostProvider value={host}>
      <worklogModule.Workspace theme="paper" profile={{ name: '홍길동', email: 'hong@example.com', company: '예시IT' }} zoom="fit" onZoomChange={() => undefined} templatesVersion={0} />
    </DocTypeHostProvider>,
  );
  return {
    view,
    /** 지금 연 일지 — 화면이 앱 틀에 알린 것 */
    opened: () => (host.reportLog as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as { folder: string; name: string } | null | undefined,
    cleared: host.clearIntent as ReturnType<typeof vi.fn>,
  };
}

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 60));
  });
};

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  applyCustomerSettings({});
});
afterEach(() => {
  cleanup();
  applyCustomerSettings({});
  (window as unknown as { reportApi: unknown }).reportApi = undefined;
});

describe('홈에서 넘어온 사안 열기 — 일지 파일의 이름이 바뀌었을 때', () => {
  const notFound = () => (toast.info as ReturnType<typeof vi.fn>).mock.calls.filter(([m]) => String(m).includes('찾지 못했습니다'));

  it('이름이 그대로면 그 일지를 연다', async () => {
    const ui = mount([today(), log(OLD, CASE)]);
    await waitFor(() => expect(ui.cleared).toHaveBeenCalled());
    await settle();
    expect(ui.opened()).toEqual({ folder: FOLDER, name: OLD });
    expect(notFound()).toEqual([]);
  });

  it('이름이 바뀌었으면 같은 날짜의 일지를 연다 — 못 찾았다고 알리지 않는다', async () => {
    const ui = mount([today(), log(NEW, `${CASE}\n\n■ 정기 점검 일정 협의\n▶ 일정 확정`)]);
    await waitFor(() => expect(ui.cleared).toHaveBeenCalled());
    await settle();
    expect(ui.opened()).toEqual({ folder: FOLDER, name: NEW });
    expect(notFound()).toEqual([]);
  });

  it('같은 날짜 일지가 둘이면 본문을 읽은 뒤 그 사안이 든 일지를 연다', async () => {
    const ui = mount([today(), log(TWIN, '■ 가이드 문서 작성\n▶ 초안'), log(NEW, CASE)]);
    await waitFor(() => expect(ui.cleared).toHaveBeenCalled());
    await settle();
    expect(ui.opened()).toEqual({ folder: FOLDER, name: NEW });
    expect(notFound()).toEqual([]);
  });

  it('그 날짜의 일지가 없으면 못 찾았다고 알린다', async () => {
    const ui = mount([today(), log('[2026-11-04] 다른 날.txt', CASE)]);
    await waitFor(() => expect(ui.cleared).toHaveBeenCalled());
    await settle();
    expect(notFound()).toHaveLength(1);
    expect(ui.opened()?.name).toBe(`[${TODAY}] 오늘 작업.txt`);
  });
});

describe('홈의 [오늘 일지 열기]', () => {
  const go: DocIntent = { kind: 'worklog-today' };

  it('오늘 일지가 있으면 그것을 연다 — 만드는 창은 뜨지 않는다', async () => {
    const ui = mount([log(OLD, CASE), today()], go);
    await waitFor(() => expect(ui.cleared).toHaveBeenCalled());
    await settle();
    expect(ui.opened()?.name).toBe(`[${TODAY}] 오늘 작업.txt`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('오늘 일지가 없으면 만드는 창이 뜬다 — 일지가 하나도 없는 폴더에서도', async () => {
    for (const files of [[log(OLD, CASE)], []]) {
      const ui = mount(files, go);
      await waitFor(() => expect(ui.cleared).toHaveBeenCalled());
      expect(await screen.findByRole('dialog')).toBeTruthy();
      cleanup();
    }
  });
});
