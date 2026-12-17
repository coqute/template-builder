/**
 * 작업일지의 고객사 — 화면 (v0.30.0). 모든 고객사의 일지를 한 폴더에 쓰고, 사안 줄의 표지 `■ [고객사] …`로 가른다.
 *  · 고객사 창(등록·기본 고객사·폴더 이름), 목록의 고객사 칩, 편집기의 표지 달기·자동 완성,
 *    대화 → 블록·할 일 → 오늘 일지에서 고객사가 표지로 들어가는지.
 * 값은 모두 합성이다(AB Z+·다솜라이프·가람물산·홍길동).
 */
import { createRef, useState, type MutableRefObject } from 'react';
import { flushSync } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import type { AiCompleteRequest, AiCompleteResult } from '../electron/ai-types';
import type { WorklogConfig, WorklogCustomersRequest, WorklogFileRef, WorklogFileText, WorklogFolderRenameRequest } from '../electron/worklog-types';
import { WorklogEditor, type WorklogEditorHandle } from '../src/components/WorklogEditor';
import { DocTypeHostProvider, type DocTypeHandlers, type DocTypeHostValue } from '../src/doctypes/DocTypeHost';
import { worklogModule } from '../src/doctypes/worklog';
import type { PlannerApi } from '../src/planner/api';
import { applyOp, emptyState, newTaskId } from '../src/planner/ops';
import { TaskLogDialog } from '../src/planner/components/TaskLogDialog';
import type { Task } from '../src/planner/types';
import { BlockFromChatDialog } from '../src/worklog/components/BlockFromChatDialog';
import { WorklogCustomersDialog } from '../src/worklog/components/WorklogCustomersDialog';
import { applyCustomerSettings, customerSettings, type CustomerSettings } from '../src/worklog/customers';
import { tagRange, worklogCompletions } from '../src/worklog/editor';
import { isoToday } from '../src/worklog/format';
import { moveFolderInStorage, WEEKLY_MAP_KEY } from '../src/worklog/useWorklog';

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
const NEW_FOLDER = '고객사 작업';
const ETC = '기타 작업 내용';
const TODAY = isoToday();

const register = (over: Partial<CustomerSettings> = {}) => applyCustomerSettings({ names: ['다솜라이프', '가람물산'], defaultCustomer: '', folder: FOLDER, ...over });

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

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });
};

/** 목록에서 연 일지는 잠깐 뒤에 그 줄로 간다(편집기가 본문을 받은 뒤) — 그때까지 기다린다 */
const jumped = async () => {
  await settle();
  await act(async () => {
    await new Promise((r) => setTimeout(r, 60));
  });
};

const btn = (text: string, within: ParentNode = document.body) => [...within.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === text) as HTMLButtonElement | undefined;
const dialog = (labelId: string) => document.querySelector(`[role=dialog][aria-labelledby="${labelId}"]`) as HTMLElement | null;

// ── 편집기 ───────────────────────────────────────────────────────────────────
describe('편집기 — 고객사 표지', () => {
  beforeEach(() => void register());

  const TEXT = `[${TODAY}] 작업\n\n■ (홍길동/메신저) 접속 오류 문의\n▶ 안내\n- 확인\n\n■ 정기 점검\n▶ 점검`;

  function mount() {
    const ref = createRef<WorklogEditorHandle>();
    const seen: string[] = [];
    const cursor = vi.fn();
    function Harness() {
      const [value, setValue] = useState(TEXT);
      return (
        <WorklogEditor
          ref={ref}
          value={value}
          onChange={(v) => {
            seen.push(v);
            setValue(v);
          }}
          file={null}
          vocab={{ requesters: [{ name: '홍길동', count: 3 }], channels: [{ name: '메신저', count: 2 }] }}
          onFix={() => undefined}
          onCursor={cursor}
        />
      );
    }
    render(<Harness />);
    return { editor: ref.current as WorklogEditorHandle, last: () => seen[seen.length - 1], cursor };
  }

  it('표지 자리는 등록한 고객사일 때만 잡힌다', () => {
    expect(tagRange('■ [다솜라이프] (홍길동) 접속 오류')).toEqual({ from: 2, to: 9, client: '다솜라이프' });
    expect(tagRange('■[가람물산]점검')).toEqual({ from: 1, to: 7, client: '가람물산' });
    expect(tagRange('■ [긴급] 접속 오류')).toBeNull();
    expect(tagRange('▶ [다솜라이프] 안내')).toBeNull();
  });

  it('커서가 있는 사안의 ■ 줄에만 표지를 달고·바꾸고·뗀다 — 커서는 쓰던 줄에 그대로', () => {
    const { editor, last, cursor } = mount();
    act(() => editor.jumpToLine(5)); // 첫 사안의 `- 확인` 줄
    expect(cursor).toHaveBeenLastCalledWith(5);
    act(() => editor.setCaseTag('다솜라이프'));
    expect(last().split('\n')[2]).toBe('■ [다솜라이프] (홍길동/메신저) 접속 오류 문의');
    expect(last().split('\n')[6]).toBe('■ 정기 점검'); // 다른 사안은 그대로
    expect(editor.cursorLine()).toBe(5);
    act(() => editor.setCaseTag('가람물산'));
    expect(last().split('\n')[2]).toBe('■ [가람물산] (홍길동/메신저) 접속 오류 문의');
    act(() => editor.setCaseTag(''));
    expect(last()).toBe(TEXT);
  });

  it('사안 위(제목 줄)에서는 아무 일도 하지 않는다', () => {
    const { editor, last } = mount();
    act(() => editor.jumpToLine(1));
    act(() => editor.setCaseTag('다솜라이프'));
    expect(last()).toBeUndefined();
  });

  it('`■ [` 뒤에는 고객사 이름을, 표지 뒤 `(`에는 요청자를 권한다', () => {
    const complete = worklogCompletions(() => ({ requesters: [{ name: '홍길동', count: 3 }], channels: [{ name: '메신저', count: 2 }] }));
    const at = (doc: string) => complete(new CompletionContext(EditorState.create({ doc }), doc.length, false));
    const tags = at('■ [다');
    expect(tags?.from).toBe(3);
    expect(tags?.options.map((o) => [o.label, o.apply])).toEqual([
      ['AB Z+', 'AB Z+] '],
      ['다솜라이프', '다솜라이프] '],
      ['가람물산', '가람물산] '],
    ]);
    expect(tags?.options[0].detail).toContain('기본');
    expect(at('■ [다솜라이프] (')?.options.map((o) => o.label)).toEqual(['홍길동']);
    expect(at('■ [다솜라이프] (홍길동/')?.options.map((o) => o.label)).toEqual(['메신저']);
    expect(at('▶ [')).toBeNull();
  });
});

// ── 고객사 창 ────────────────────────────────────────────────────────────────
describe('고객사 창', () => {
  function open(o: { counts?: Array<[string, number]>; folder?: string | null } = {}) {
    // main이 하는 일을 흉내 낸다 — 저장하면 설정이 바뀐다
    const onSave = vi.fn(async (req: WorklogCustomersRequest) => {
      const cur = customerSettings();
      applyCustomerSettings({ ...cur, ...(req.names ? { names: req.names } : {}), ...(req.defaultCustomer !== undefined ? { defaultCustomer: req.defaultCustomer } : {}) });
      return true;
    });
    const onRenameFolder = vi.fn(async () => true);
    const onClose = vi.fn();
    render(<WorklogCustomersDialog counts={new Map(o.counts ?? [])} folder={o.folder === undefined ? FOLDER : o.folder} onSave={onSave} onRenameFolder={onRenameFolder} onClose={onClose} />);
    const dlg = dialog('wl-customers-title')!;
    const names = () => [...dlg.querySelectorAll('section[aria-label="고객사 목록"] li span.font-semibold')].map((s) => s.textContent);
    const input = () => dlg.querySelector('input[aria-label="새 고객사 이름"]') as HTMLInputElement;
    const add = async (name: string) => {
      fireEvent.change(input(), { target: { value: name } });
      await act(async () => {
        fireEvent.submit(input().closest('form')!);
      });
    };
    return { dlg, onSave, onRenameFolder, onClose, names, input, add };
  }

  it('앱에 적힌 고객사는 지울 수 없고 처음에는 기본 고객사다 — 새 고객사를 더하면 목록에 바로 나온다', async () => {
    const ui = open();
    expect(ui.names()).toEqual(['AB Z+']);
    expect(ui.dlg.textContent).toContain('기본 제공');
    expect((ui.dlg.querySelector('input[aria-label="AB Z+ — 기본 고객사로"]') as HTMLInputElement).checked).toBe(true);
    await ui.add('  다솜라이프 ');
    expect(ui.onSave).toHaveBeenCalledWith({ names: ['다솜라이프'] });
    expect(ui.names()).toEqual(['AB Z+', '다솜라이프']);
    expect(ui.input().value).toBe('');
    await ui.add('가람물산');
    expect(ui.onSave).toHaveBeenLastCalledWith({ names: ['다솜라이프', '가람물산'] });
  });

  it('이미 있는 고객사·쓸 수 없는 이름은 저장하지 않고 까닭을 알린다', async () => {
    register();
    const ui = open();
    await ui.add('abz+');
    expect(ui.dlg.querySelector('[role=alert]')?.textContent).toBe('이미 있는 고객사입니다: AB Z+');
    await ui.add('다솜 라이프');
    expect(ui.dlg.querySelector('[role=alert]')?.textContent).toBe('이미 있는 고객사입니다: 다솜라이프');
    await ui.add('새[고객]');
    expect(ui.dlg.querySelector('[role=alert]')?.textContent).toContain('쓸 수 없습니다');
    expect(ui.onSave).not.toHaveBeenCalled();
    // 다시 치면 알림이 걷힌다
    fireEvent.change(ui.input(), { target: { value: '새고객' } });
    expect(ui.dlg.querySelector('[role=alert]')).toBeNull();
  });

  it('기본 고객사를 바꾼다 — 표지 없는 사안의 고객사', async () => {
    register();
    const ui = open();
    await act(async () => {
      fireEvent.click(ui.dlg.querySelector('input[aria-label="다솜라이프 — 기본 고객사로"]')!);
    });
    expect(ui.onSave).toHaveBeenCalledWith({ defaultCustomer: '다솜라이프' });
    expect((ui.dlg.querySelector('input[aria-label="다솜라이프 — 기본 고객사로"]') as HTMLInputElement).checked).toBe(true);
    expect(ui.dlg.textContent).toContain('표지 없는 사안은 기본 고객사(다솜라이프)의 사안입니다');
  });

  it('사안이 있는 고객사는 한 번 더 눌러야 지운다 — 일지 파일은 건드리지 않는다고 알린다', async () => {
    register();
    const ui = open({ counts: [['다솜라이프', 4]] });
    const row = (name: string) => [...ui.dlg.querySelectorAll('li')].find((li) => li.textContent?.includes(name))!;
    expect(row('다솜라이프').textContent).toContain('사안 4건');
    await act(async () => {
      btn('지우기', row('다솜라이프'))!.click();
    });
    expect(ui.onSave).not.toHaveBeenCalled();
    expect(ui.dlg.querySelector('[role=status]')?.textContent).toContain('사안 4건이 고객사 표지가 아니라 사안 글로 읽힙니다');
    await act(async () => {
      btn('한 번 더 눌러 지우기', row('다솜라이프'))!.click();
    });
    expect(ui.onSave).toHaveBeenCalledWith({ names: ['가람물산'] });
    expect(ui.names()).toEqual(['AB Z+', '가람물산']);
    // 사안이 없는 고객사는 바로 지운다
    await act(async () => {
      btn('지우기', row('가람물산'))!.click();
    });
    expect(ui.onSave).toHaveBeenLastCalledWith({ names: [] });
  });

  it('고객사 일지 폴더의 이름 — 권하는 이름을 미리 넣어 두고, 같은 이름이면 누를 수 없다', async () => {
    const ui = open();
    const input = ui.dlg.querySelector('input[aria-label="새 폴더 이름"]') as HTMLInputElement;
    expect(ui.dlg.textContent).toContain(`지금 이름: ${FOLDER}`);
    expect(input.value).toBe(NEW_FOLDER);
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    expect(ui.onRenameFolder).toHaveBeenCalledWith(FOLDER, NEW_FOLDER);
    fireEvent.change(input, { target: { value: FOLDER } });
    expect(btn('이름 바꾸기', ui.dlg)!.disabled).toBe(true);
  });

  it('이미 권하는 이름이면 칸을 비워 두고, 폴더가 없으면 안내만 한다', () => {
    const a = open({ folder: NEW_FOLDER });
    expect((a.dlg.querySelector('input[aria-label="새 폴더 이름"]') as HTMLInputElement).value).toBe('');
    cleanup();
    const b = open({ folder: null });
    expect(b.dlg.querySelector('input[aria-label="새 폴더 이름"]')).toBeNull();
    expect(b.dlg.textContent).toContain('아직 일지 폴더가 없습니다');
  });
});

// ── 작업일지 화면 ────────────────────────────────────────────────────────────
function log(folder: string, date: string, title: string, body: string): WorklogFileText {
  const text = `[${date}] ${title}\n\n${body}\n`;
  return { folder, name: `[${date}] ${title}.txt`, date, title, size: text.length, mtimeMs: 1, text };
}

function fakeApi(seed: WorklogFileText[], start: Partial<CustomerSettings> = {}) {
  let files = [...seed];
  let customers: CustomerSettings = { names: [], defaultCustomer: '', folder: FOLDER, ...start };
  const config = (): WorklogConfig => ({
    root: 'C:\\wl',
    folders: [...new Set(files.map((f) => f.folder))].map((name) => ({ name, count: files.filter((f) => f.folder === name).length })).sort((a, b) => b.count - a.count),
    customers,
  });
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
    worklogSetCustomers: vi.fn(async (req: WorklogCustomersRequest) => {
      customers = { ...customers, ...(req.names ? { names: req.names } : {}), ...(req.defaultCustomer !== undefined ? { defaultCustomer: req.defaultCustomer } : {}) };
      return { ok: true as const, config: config() };
    }),
    worklogRenameFolder: vi.fn(async (req: WorklogFolderRenameRequest) => {
      files = files.map((f) => (f.folder === req.from ? { ...f, folder: req.to } : f));
      customers = { ...customers, folder: customers.folder === req.from ? req.to : customers.folder };
      return { ok: true as const, config: config() };
    }),
  };
}

function mountWorklog() {
  const slot = document.createElement('div');
  document.body.appendChild(slot);
  let handlers: MutableRefObject<DocTypeHandlers> | null = null;
  const host: DocTypeHostValue = {
    reportLog: vi.fn(),
    reportWeekly: vi.fn(),
    toolbarSlot: slot,
    registerHandlers: (ref) => {
      handlers = ref;
      return () => undefined;
    },
    navigate: vi.fn(),
    intent: null,
    clearIntent: vi.fn(),
  };
  const view = render(
    <DocTypeHostProvider value={host}>
      <worklogModule.Workspace theme="paper" profile={{ name: '홍길동', email: 'hong@example.com', company: '예시IT' }} zoom="fit" onZoomChange={() => undefined} templatesVersion={0} />
    </DocTypeHostProvider>,
  );
  // 목록은 화면 안의 단이 아니라 고르기 창에 있다(v0.34.0) — 창은 body에 뜨고, 닫혀 있으면 단추를 눌러 연다
  const chooser = () => view.container.querySelector('button[data-chooser]') as HTMLButtonElement;
  const panel = () => document.querySelector('[role=dialog][aria-label="일지 고르기"]') as HTMLElement | null;
  const list = () => {
    // 다른 act 안에서 불려도 바로 그려지게 한다(겹친 act는 바깥 것이 끝날 때까지 그리지 않는다)
    if (!panel()) act(() => flushSync(() => chooser().click()));
    return document.querySelector('[data-testid="worklog-list"]') as HTMLElement;
  };
  return {
    view,
    handlers: () => handlers!.current,
    chooser,
    panel,
    list,
    chips: () => [...list().querySelectorAll('[role=radio]')].map((c) => c.textContent),
    chip: (label: string) => [...list().querySelectorAll('[role=radio]')].find((c) => c.textContent === label) as HTMLButtonElement,
    rows: () => [...list().querySelectorAll('section li button')] as HTMLButtonElement[],
    step: (label: '이전 일지' | '다음 일지') => view.container.querySelector(`button.tb-step[aria-label="${label}"]`) as HTMLButtonElement,
    picker: () => view.container.querySelector('select[aria-label="이 사안의 고객사"]') as HTMLSelectElement | null,
    openName: () => chooser()?.getAttribute('data-value') ?? null,
    navigate: host.navigate as ReturnType<typeof vi.fn>,
  };
}

describe('작업일지 화면 — 한 폴더에서 고객사를 가른다', () => {
  const MIXED = '■ (홍길동/메신저) 접속 오류 문의\n▶ 안내\n\n■ [다솜라이프] (김철수/메일) 설치 지원\n▶ 원격 지원';
  const seed = () => [
    log(FOLDER, TODAY, '오늘 작업', MIXED),
    log(FOLDER, '2026-11-03', '지난 점검', '■ 정기 점검\n▶ 점검'),
    log(FOLDER, '2026-11-02', '설치 준비', '■ [다솜라이프] 설치 일정 협의\n▶ 일정 확정'),
    log(ETC, '2026-11-02', '사내 자료', '■ 가이드 문서 작성\n▶ 초안'),
  ];

  async function start(api: ReturnType<typeof fakeApi>) {
    (window as unknown as { reportApi: unknown }).reportApi = api;
    const ui = mountWorklog();
    await settle();
    return ui;
  }

  it('칩은 전체 · 고객사(기본 먼저) · 기타 폴더 — 고객사를 고르면 그 고객사의 사안이 있는 날만 보인다', async () => {
    const ui = await start(fakeApi(seed(), { names: ['다솜라이프'] }));
    expect(ui.chips()).toEqual(['전체', 'AB Z+', '다솜라이프', '기타']);
    expect(ui.rows()).toHaveLength(4);
    // 전체에서는 날마다 든 고객사를 표지로 보인다 — 고객사가 없는 날은 폴더 이름
    expect(ui.rows().map((r) => [...r.querySelectorAll('span.rounded-sharp')].map((s) => s.textContent).join('+'))).toEqual(['AB Z+ +다솜라이프'.replace(' +', '+'), 'AB Z+', '다솜라이프', '기타']);

    act(() => ui.chip('다솜라이프').click());
    expect(ui.rows().map((r) => r.getAttribute('title'))).toEqual([`${FOLDER} › [${TODAY}] 오늘 작업.txt`, `${FOLDER} › [2026-11-02] 설치 준비.txt`]);
    act(() => ui.chip('AB Z+').click());
    expect(ui.rows().map((r) => r.getAttribute('title'))).toEqual([`${FOLDER} › [${TODAY}] 오늘 작업.txt`, `${FOLDER} › [2026-11-03] 지난 점검.txt`]);
    act(() => ui.chip('기타').click());
    expect(ui.rows().map((r) => r.getAttribute('title'))).toEqual([`${ETC} › [2026-11-02] 사내 자료.txt`]);
  });

  it('고객사가 섞인 날을 그 고객사 칩에서 열면 그 고객사의 사안 줄로 가고, 머리 줄의 고객사가 그 사안을 따른다', async () => {
    const ui = await start(fakeApi(seed(), { names: ['다솜라이프'] }));
    expect(ui.openName()).toBe(`[${TODAY}] 오늘 작업.txt`);
    const picker = ui.picker()!;
    expect([...picker.options].map((o) => o.textContent)).toEqual(['AB Z+ (기본)', '다솜라이프']);
    expect(picker.disabled).toBe(true); // 커서가 제목 줄에 있다 — 사안이 아니다
    act(() => ui.chip('다솜라이프').click());
    await act(async () => {
      ui.rows()[0].click();
    });
    await jumped();
    expect(ui.picker()!.disabled).toBe(false);
    expect(ui.picker()!.value).toBe('다솜라이프');
    // 상태 줄 — 고객사가 둘 이상 든 날은 고객사별 사안 수
    expect(ui.view.container.textContent).toContain('■ 2 (AB Z+ 1, 다솜라이프 1)');
  });

  it('머리 줄에서 고객사를 바꾸면 그 사안 줄의 표지가 바뀐다', async () => {
    const api = fakeApi(seed(), { names: ['다솜라이프'] });
    const ui = await start(api);
    act(() => ui.chip('다솜라이프').click());
    await act(async () => {
      ui.rows()[0].click();
    });
    await jumped();
    const lines = () => [...ui.view.container.querySelectorAll('.cm-line')].map((l) => l.textContent);
    expect(lines()).toContain('■ [다솜라이프] (김철수/메일) 설치 지원');
    act(() => {
      fireEvent.change(ui.picker()!, { target: { value: 'AB Z+' } });
    });
    expect(lines()).toContain('■ (김철수/메일) 설치 지원'); // 기본 고객사는 표지 없이
    expect(lines()).not.toContain('■ [다솜라이프] (김철수/메일) 설치 지원');
    expect(ui.picker()!.value).toBe('AB Z+');
  });

  it('고객사를 등록하지 않았고 표지도 없으면 머리 줄에 고객사 고르기가 없다 — [+ 고객사]로 등록하면 칩이 생긴다', async () => {
    const api = fakeApi([log(FOLDER, TODAY, '오늘 작업', '■ 정기 점검\n▶ 점검'), log(ETC, '2026-11-02', '사내 자료', '■ 자료\n▶ 작성')]);
    const ui = await start(api);
    expect(ui.picker()).toBeNull();
    expect(ui.chips()).toEqual(['전체', 'AB Z+', '기타']);
    act(() => btn('고객사', ui.list())!.click());
    const dlg = dialog('wl-customers-title')!;
    const input = dlg.querySelector('input[aria-label="새 고객사 이름"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '다솜라이프' } });
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    await settle();
    expect(api.worklogSetCustomers).toHaveBeenCalledWith({ names: ['다솜라이프'] });
    expect(ui.chips()).toEqual(['전체', 'AB Z+', '다솜라이프', '기타']);
    expect(ui.picker()).not.toBeNull();
  });

  it('폴더 이름을 바꾸면 목록·열린 일지·앱에 보관한 폴더 이름이 함께 바뀐다', async () => {
    const api = fakeApi(seed(), { names: ['다솜라이프'] });
    store.set(WEEKLY_MAP_KEY, JSON.stringify({ [FOLDER]: { client: 'AB Z+', cus: '한강 SRE', loc: '한강' }, [ETC]: { client: '사내', cus: '사내', loc: '' } }));
    const ui = await start(api);
    act(() => btn('고객사', ui.list())!.click());
    const dlg = dialog('wl-customers-title')!;
    const input = dlg.querySelector('input[aria-label="새 폴더 이름"]') as HTMLInputElement;
    expect(input.value).toBe(NEW_FOLDER);
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    await settle();
    expect(api.worklogRenameFolder).toHaveBeenCalledWith({ from: FOLDER, to: NEW_FOLDER });
    expect(ui.rows().map((r) => r.getAttribute('title'))).toEqual([
      `${NEW_FOLDER} › [${TODAY}] 오늘 작업.txt`,
      `${NEW_FOLDER} › [2026-11-03] 지난 점검.txt`,
      `${NEW_FOLDER} › [2026-11-02] 설치 준비.txt`,
      `${ETC} › [2026-11-02] 사내 자료.txt`,
    ]);
    expect(ui.chips()).toEqual(['전체', 'AB Z+', '다솜라이프', '기타']); // 폴더 이름에 고객사가 없어도 고객사 일지 폴더다
    expect(Object.keys(JSON.parse(store.get(WEEKLY_MAP_KEY)!))).toEqual([NEW_FOLDER, ETC]);
    expect(JSON.parse(store.get('tb:worklog:last:v1')!)).toMatchObject({ folder: NEW_FOLDER });
    expect(dlg.textContent).toContain(`지금 이름: ${NEW_FOLDER}`);
  });
});

// ── 화면 안에 목록 단을 따로 두지 않는다 (v0.34.0) ─────────────────────────────
// 2026-12-11 — 끝낸 뒤 일지에 기록한 할 일은 일지에서 찾아갈 길이 없었다: 끝낸 할 일도 표지를 단다
describe('작업일지 화면 — ■ 줄의 할 일 표지 (v0.34.1)', () => {
  it('끝낸 할 일은 옅은 "끝낸 할 일 ↗"로 남고, 누르면 홈의 그 할 일로 간다 — 남은 할 일의 표지는 전과 같다', async () => {
    const name = `[${TODAY}] 오늘 작업.txt`;
    const api = fakeApi([log(FOLDER, TODAY, '오늘 작업', '■ (홍길동/메신저) 접속 오류 문의\n▶ 안내\n\n■ 체크리스트 갱신\n▶ 처리 완료')]);
    const anchor = (caseKey: string, line: number, title: string, source = '') => ({ folder: FOLDER, name, date: TODAY, caseKey, nth: 0, line, title, source });
    const ctx = { now: new Date().toISOString(), today: TODAY, by: 'app' as const, newId: newTaskId };
    let state = emptyState();
    state = applyOp(state, { type: 'task.add', id: 't_open', draft: { title: '접속 오류 원인 확인', origin: { kind: 'worklog', anchor: anchor('접속오류문의', 3, '접속 오류 문의', '홍길동/메신저') } } }, ctx).state;
    state = applyOp(state, { type: 'task.add', id: 't_done', draft: { title: '체크리스트 갱신' } }, ctx).state;
    state = applyOp(state, { type: 'task.done', id: 't_done', done: true }, ctx).state;
    // 홈에서 [완료만 기록]으로 적으면 이 동작이 그 블록에 잇는다
    state = applyOp(state, { type: 'task.link', id: 't_done', anchor: anchor('체크리스트갱신', 6, '체크리스트 갱신') }, ctx).state;
    Object.assign(api, {
      plannerGet: vi.fn(async () => ({ ok: true as const, state, path: 'C:/store/planner.json' })),
      calendarStatus: vi.fn(async () => ({ connected: false, canRead: false, canList: false, canWrite: false })),
    });
    (window as unknown as { reportApi: unknown }).reportApi = api;
    const ui = mountWorklog();
    await settle();
    const pins = () => [...ui.view.container.querySelectorAll('button.wl-pin')] as HTMLButtonElement[];
    await waitFor(() => expect(pins()).toHaveLength(2));
    expect(pins().map((p) => [p.textContent, p.classList.contains('is-done')])).toEqual([
      ['할 일 ↗', false],
      ['끝낸 할 일 ↗', true],
    ]);
    expect(pins()[0].closest('.cm-line')?.textContent).toContain('■ (홍길동/메신저) 접속 오류 문의');
    expect(pins()[1].closest('.cm-line')?.textContent).toContain('■ 체크리스트 갱신');
    fireEvent.mouseDown(pins()[1]);
    expect(ui.navigate).toHaveBeenCalledWith('home', { kind: 'home-focus', taskId: 't_done' });
    fireEvent.mouseDown(pins()[0]);
    expect(ui.navigate).toHaveBeenLastCalledWith('home', { kind: 'home-focus', taskId: 't_open' });
  });
});

describe('작업일지 화면 — 목록은 고르기 창에서', () => {
  const seed = () => [
    log(FOLDER, TODAY, '오늘 작업', '■ (홍길동/메신저) 접속 오류 문의\n▶ 안내\n\n■ [다솜라이프] (김철수/메일) 설치 지원\n▶ 원격 지원'),
    log(FOLDER, '2026-11-03', '지난 점검', '■ 정기 점검\n▶ 점검'),
    log(FOLDER, '2026-11-02', '설치 준비', '■ [다솜라이프] 설치 일정 협의\n▶ 일정 확정'),
  ];
  async function start() {
    (window as unknown as { reportApi: unknown }).reportApi = fakeApi(seed(), { names: ['다솜라이프'] });
    const ui = mountWorklog();
    await settle();
    return ui;
  }
  const key = (target: Element | Window, k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(target, { key: k, bubbles: true, cancelable: true, ...init });
  const search = (ui: Awaited<ReturnType<typeof start>>) => ui.panel()!.querySelector('input[aria-label="전체 일지 검색"]') as HTMLInputElement;

  it('화면 안에 목록 단이 없다 — 지금 연 일지의 이름이 적힌 자리가 고르는 단추다', async () => {
    const ui = await start();
    expect(ui.view.container.querySelector('aside')).toBeNull();
    expect(ui.view.container.querySelector('.split-view')).toBeNull();
    expect(document.querySelector('[data-testid="worklog-list"]')).toBeNull(); // 닫혀 있는 동안에는 목록을 그리지 않는다
    const b = ui.chooser();
    expect(b.getAttribute('aria-haspopup')).toBe('dialog');
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(b.textContent).toContain(TODAY);
    expect(b.textContent).toContain('오늘 작업');
    expect(b.title).toContain('일지 3개');
  });

  it('단추를 누르면 그 아래에 창이 뜨고 찾기 칸에 커서가 간다 — 다시 누르면 닫힌다', async () => {
    const ui = await start();
    act(() => ui.chooser().click());
    expect(ui.list().getAttribute('aria-label')).toBe('작업일지 목록'); // 읽히는 이름은 여기서만 본다
    const panel = ui.panel()!;
    expect(panel.parentElement).toBe(document.body);
    expect(panel.classList.contains('tb-chooser')).toBe(true);
    expect(ui.chooser().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(search(ui));
    expect(panel.querySelector('[aria-current="true"]')!.getAttribute('title')).toBe(`${FOLDER} › [${TODAY}] 오늘 작업.txt`);
    act(() => ui.chooser().click());
    expect(ui.panel()).toBeNull();
  });

  it('하나를 고르면 그 일지가 열리고 창이 닫힌다', async () => {
    const ui = await start();
    await act(async () => {
      ui.rows()[1].click();
    });
    await settle();
    expect(ui.openName()).toBe('[2026-11-03] 지난 점검.txt');
    expect(ui.panel()).toBeNull();
    expect(ui.chooser().textContent).toContain('지난 점검');
  });

  it('Esc — 찾는 낱말이 있으면 낱말만 지우고, 없으면 창을 닫고 단추로 돌아간다. 밖을 눌러도 닫힌다', async () => {
    const ui = await start();
    act(() => ui.chooser().click());
    fireEvent.change(search(ui), { target: { value: '설치' } });
    key(search(ui), 'Escape');
    expect(ui.panel()).not.toBeNull();
    expect(search(ui).value).toBe('');
    key(search(ui), 'Escape');
    expect(ui.panel()).toBeNull();
    expect(document.activeElement).toBe(ui.chooser());

    act(() => ui.chooser().click());
    fireEvent.mouseDown(ui.panel()!.querySelector('[data-row]')!); // 창 안을 누르는 것은 밖이 아니다
    expect(ui.panel()).not.toBeNull();
    fireEvent.mouseDown(ui.step('이전 일지'));
    expect(ui.panel()).toBeNull();
  });

  it('↑↓로 줄을 오간다 — 찾기 칸에서 ↓는 첫 줄, 첫 줄에서 ↑는 찾기 칸', async () => {
    const ui = await start();
    act(() => ui.chooser().click());
    const rows = [...ui.panel()!.querySelectorAll('[data-row]')] as HTMLElement[];
    expect(rows).toHaveLength(3);
    key(search(ui), 'ArrowDown');
    expect(document.activeElement).toBe(rows[0]);
    key(rows[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows[1]);
    key(rows[1], 'ArrowUp');
    key(rows[0], 'ArrowUp');
    expect(document.activeElement).toBe(search(ui));
  });

  it('‹ ›는 날짜순으로 옆 일지를 연다 — 끝에서는 흐리게 두고 까닭을 말한다', async () => {
    const ui = await start();
    expect(ui.step('다음 일지').getAttribute('aria-disabled')).toBe('true');
    expect(ui.step('다음 일지').title).toContain('가장 최근 일지');
    expect(ui.step('이전 일지').getAttribute('aria-disabled')).toBeNull();
    expect(ui.step('이전 일지').title).toContain('지난 점검');
    await act(async () => {
      ui.step('이전 일지').click();
    });
    await settle();
    expect(ui.openName()).toBe('[2026-11-03] 지난 점검.txt');
    await act(async () => {
      ui.step('이전 일지').click();
    });
    await settle();
    expect(ui.openName()).toBe('[2026-11-02] 설치 준비.txt');
    expect(ui.step('이전 일지').getAttribute('aria-disabled')).toBe('true');
    expect(ui.step('이전 일지').title).toContain('가장 오래된 일지');
    await act(async () => {
      ui.step('이전 일지').click(); // 끝에서는 아무 일도 없다
    });
    expect(ui.openName()).toBe('[2026-11-02] 설치 준비.txt');
    await act(async () => {
      ui.step('다음 일지').click();
    });
    await settle();
    expect(ui.openName()).toBe('[2026-11-03] 지난 점검.txt');
  });

  it('Ctrl+F와 메뉴의 열기가 고르기 창을 연다 — 고른 칩과 찾던 낱말은 닫았다 열어도 남는다', async () => {
    const ui = await start();
    act(() => void ui.handlers().shortcut?.('f'));
    expect(ui.panel()).not.toBeNull();
    expect(document.activeElement).toBe(search(ui));
    act(() => ui.chip('다솜라이프').click());
    fireEvent.change(search(ui), { target: { value: '설치' } });
    key(search(ui), 'Escape');
    key(search(ui), 'Escape');
    expect(ui.panel()).toBeNull();
    act(() => ui.handlers().menu['menu:open']?.());
    expect(ui.panel()).not.toBeNull();
    expect([...ui.panel()!.querySelectorAll('[role=radio][aria-checked="true"]')].map((c) => c.textContent)).toEqual(['다솜라이프']);
    expect(ui.rows().map((r) => r.getAttribute('title'))).toEqual([`${FOLDER} › [${TODAY}] 오늘 작업.txt`, `${FOLDER} › [2026-11-02] 설치 준비.txt`]);
  });
});

describe('앱에 보관한 폴더 이름 옮기기', () => {
  it('저장 전 보관본·마지막에 본 일지·주간보고 폴더 설정 — 그 폴더의 것만', () => {
    store.set('tb:worklog:unsaved:v1', JSON.stringify([{ folder: FOLDER, name: 'a.txt', text: 'x', base: '', at: 1 }, { folder: ETC, name: 'b.txt', text: 'y', base: '', at: 2 }]));
    store.set('tb:worklog:last:v1', JSON.stringify({ folder: ETC, name: 'b.txt' }));
    store.set(WEEKLY_MAP_KEY, JSON.stringify({ [FOLDER]: { client: 'AB Z+' } }));
    moveFolderInStorage(FOLDER, NEW_FOLDER);
    expect(JSON.parse(store.get('tb:worklog:unsaved:v1')!).map((d: { folder: string }) => d.folder)).toEqual([NEW_FOLDER, ETC]);
    expect(JSON.parse(store.get('tb:worklog:last:v1')!)).toEqual({ folder: ETC, name: 'b.txt' });
    expect(JSON.parse(store.get(WEEKLY_MAP_KEY)!)).toEqual({ [NEW_FOLDER]: { client: 'AB Z+' } });
  });
});

// ── AI 창 ────────────────────────────────────────────────────────────────────
const ok = (json: unknown): Extract<AiCompleteResult, { ok: true }> => ({ ok: true, json, model: 'claude-opus-5-5', usage: { input: 900, output: 200, cacheRead: 0 }, fallbackUsed: false, ms: 3000 });

function fakeAi() {
  let finish: (r: AiCompleteResult) => void = () => {};
  const calls: AiCompleteRequest[] = [];
  (window as unknown as { reportApi: unknown }).reportApi = {
    aiComplete: vi.fn((req: AiCompleteRequest) => {
      calls.push(req);
      return new Promise<AiCompleteResult>((resolve) => {
        finish = resolve;
      });
    }),
    aiCancel: vi.fn(async () => ({ ok: true })),
    onAiProgress: vi.fn(() => () => {}),
  };
  return { calls, finish: (r: AiCompleteResult) => finish(r) };
}

describe('대화 → 블록 — 고객사', () => {
  const BLOCKS = { blocks: [{ who: [], title: '접속 오류 문의', summary: '접속 오류 문의', notes: [], acts: [{ text: '원인 안내', facts: [] }], deliverables: [] }], questions: [] };

  async function make(folder: string, pick?: string) {
    const ai = fakeAi();
    const onInsert = vi.fn();
    render(<BlockFromChatDialog date={TODAY} folder={folder} myName="박민수" vocab={{ requesters: [], channels: [] }} initialChat="접속이 안 됩니다 / 재시작 안내" onInsert={onInsert} onClose={() => undefined} />);
    const dlg = dialog('wl-chat-title')!;
    const select = dlg.querySelector('select[aria-label="고객사"]') as HTMLSelectElement | null;
    if (pick && select) fireEvent.change(select, { target: { value: pick } });
    fireEvent.click(screen.getByTestId('ai-run'));
    await waitFor(() => expect(ai.calls).toHaveLength(1));
    await act(async () => {
      ai.finish(ok(BLOCKS));
    });
    const draft = () => (dlg.querySelector('textarea') as HTMLTextAreaElement).value;
    return { dlg, select, draft, ai };
  }

  it('고객사를 고르면 만든 블록의 ■ 줄에 표지가 달린다 — 고객사 이름은 보내지 않는다', async () => {
    register();
    const t = await make(FOLDER, '다솜라이프');
    expect([...t.select!.options].map((o) => o.textContent)).toEqual(['AB Z+', '다솜라이프', '가람물산']);
    expect(t.draft().split('\n')[0]).toBe('■ [다솜라이프] 접속 오류 문의');
    expect(t.ai.calls[0].user).not.toContain('다솜라이프');
  });

  it('기본 고객사 그대로면 표지 없이', async () => {
    register();
    const t = await make(FOLDER);
    expect(t.select!.value).toBe('AB Z+');
    expect(t.draft().split('\n')[0]).toBe('■ 접속 오류 문의');
  });

  it('고객사가 하나뿐이거나 고객사 일지 폴더가 아니면 고르는 칸이 없다', async () => {
    const a = await make(FOLDER);
    expect(a.select).toBeNull();
    expect(a.draft().split('\n')[0]).toBe('■ 접속 오류 문의');
    cleanup();
    register();
    const b = await make(ETC);
    expect(b.select).toBeNull();
  });
});

describe('할 일 → 오늘 일지 — 고객사', () => {
  const TASK: Task = {
    id: 't1',
    title: '방화벽 정책 요청',
    client: '가람물산',
    who: '',
    due: null,
    state: 'todo',
    waitingOn: '',
    waitingSince: null,
    note: '정책 요청서 전달',
    origin: { kind: 'manual' },
    event: null,
    createdAt: '2026-12-01T01:00:00.000Z',
    updatedAt: '2026-12-01T01:00:00.000Z',
    doneAt: null,
    by: 'app',
  };
  const api = (files: WorklogFileText[] = []) =>
    ({
      worklogReadAll: vi.fn(async () => ({ ok: true as const, files })),
      mailStatus: vi.fn(async () => ({ canRead: false })),
    }) as unknown as PlannerApi;

  it('손으로 넣은 할 일 — 넘겨받은 표지를 머리 줄에 단다', async () => {
    register();
    fakeAi();
    render(<TaskLogDialog task={TASK} today="2026-12-03" api={api()} myName="박민수" knownNames={[]} tag="가람물산" onAppend={async () => true} onMemo={() => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText('■ [가람물산] 방화벽 정책 요청')).toBeTruthy());
    cleanup();
    render(<TaskLogDialog task={TASK} today="2026-12-03" api={api()} myName="박민수" knownNames={[]} onAppend={async () => true} onMemo={() => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText('■ 방화벽 정책 요청')).toBeTruthy());
  });

  it('일지 사안에서 온 할 일 — 같은 제목이라도 그 고객사의 이전 기록만 읽는다', async () => {
    register();
    fakeAi();
    const text = '[2026-12-01] 작업\n\n■ (홍길동/메신저) 접속 오류 문의\n▶ 기본 고객사 쪽 안내\n\n■ [다솜라이프] (김철수/메일) 접속 오류 문의\n▶ 다솜라이프 쪽 로그 요청';
    const file: WorklogFileText = { folder: FOLDER, name: '[2026-12-01] 작업.txt', date: '2026-12-01', title: '작업', size: text.length, mtimeMs: 1, text };
    const anchor = { folder: FOLDER, name: file.name, date: '2026-12-01', caseKey: '접속오류문의', nth: 0, line: 6, title: '접속 오류 문의', source: '김철수/메일', client: '다솜라이프' };
    render(<TaskLogDialog task={{ ...TASK, title: '접속 오류 문의', client: '다솜라이프', origin: { kind: 'worklog', anchor } }} today="2026-12-03" api={api([file])} myName="박민수" knownNames={[]} onAppend={async () => true} onMemo={() => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText(/이 사안이 일지에 1번 적혀 있습니다/)).toBeTruthy());
    expect(screen.getByText('■ [다솜라이프] (김철수/메일) 접속 오류 문의')).toBeTruthy();
  });
});
