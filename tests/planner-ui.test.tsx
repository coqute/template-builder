/**
 * 홈 화면 — 요약 줄·2주 띠·할 일 입력·끝냄과 되돌리기·후보·빈 상태·달력 미연결·시작 화면.
 * main 대신 메모리 통로로 같은 계약을 흉내 낸다. 값은 모두 합성이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { Toaster } from 'sonner';
import type { WorklogFileText } from '../electron/worklog-types';
import { DocTypeHostProvider, type DocIntent, type DocTypeHostValue } from '../src/doctypes/DocTypeHost';
import { homeModule } from '../src/doctypes/home';
import { DOC_TYPE_MODULES } from '../src/doctypes';
import { saveStartMode, useDocType } from '../src/hooks/useDocType';
import { buildTaskDraft } from '../src/planner/components/TaskDialog';
import { addDays, mondayOf, todayIso } from '../src/planner/dates';
import { usePlanner } from '../src/planner/usePlanner';
import { applyOp, emptyState, newTaskId, PlannerError } from '../src/planner/ops';
import type { CalendarStatus, NotionPage, NotionSource, PlannerLogEntry, PlannerOp, PlannerState, RawEvent, TaskDraft } from '../src/planner/types';
import { declsOf, readCss, rulesWhere } from './css-rules';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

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

const TODAY = todayIso();
const FOLDER = 'AB Z+ 작업';

function log(date: string, body: string): WorklogFileText {
  const text = `[${date}] 점검\n\n${body}\n`;
  return { folder: FOLDER, name: `[${date}] 점검.txt`, date, title: '점검', size: text.length, mtimeMs: 1, text };
}

function event(id: string, summary: string, date: string, start: string, end: string): RawEvent {
  const at = (t: string) => new Date(`${date}T${t}:00`).toISOString();
  return { calendarId: 'primary', id, summary, location: '', allDay: false, start: at(start), end: at(end), status: 'confirmed', eventType: 'default', htmlLink: '', meet: false, declined: false, holiday: false, canWrite: true, updated: '' };
}

interface FakeOptions {
  tasks?: TaskDraft[];
  logs?: WorklogFileText[];
  events?: RawEvent[];
  status?: CalendarStatus;
  /** Notion — 주면 키가 있는 것으로 치고, 이 DB들을 고른 설정으로 시작한다 */
  notion?: { sources: NotionSource[]; meetings?: string; pages: NotionPage[]; fail?: string };
}

function fakeApi(o: FakeOptions = {}) {
  let state: PlannerState = emptyState();
  const entries: PlannerLogEntry[] = [];
  /** 저장 파일의 시각 — 고칠 때마다 오른다 */
  let stamp = 1;
  const ctx = (by: 'app' | 'claude' = 'app') => ({ now: new Date().toISOString(), today: TODAY, by, newId: newTaskId });
  const run = (op: PlannerOp, by: 'app' | 'claude') => {
    const done = applyOp(state, op, ctx(by));
    state = done.state;
    entries.push(done.log);
    stamp++;
  };
  for (const draft of o.tasks ?? []) state = applyOp(state, { type: 'task.add', draft }, ctx()).state;
  if (o.notion) state = applyOp(state, { type: 'settings', patch: { notion: { sources: o.notion.sources, meetings: o.notion.meetings ?? '', loose: true } } }, ctx()).state;
  const ok = () => ({ ok: true as const, state, path: 'C:/store/planner.json' });
  const api = {
    plannerGet: vi.fn(async () => ok()),
    plannerApply: vi.fn(async (op: PlannerOp) => {
      try {
        run(op, 'app');
        return ok();
      } catch (err) {
        return { ok: false as const, error: err instanceof PlannerError ? err.message : String(err) };
      }
    }),
    plannerStat: vi.fn(async () => ({ ok: true as const, mtimeMs: stamp, size: 1 })),
    plannerLog: vi.fn(async (limit = 50) => ({ ok: true as const, entries: [...entries].reverse().slice(0, limit) })),
    plannerReveal: vi.fn(async () => ({ ok: true })),
    calendarStatus: vi.fn(async () => o.status ?? { connected: true, canRead: true, canList: true, canWrite: false }),
    calendarList: vi.fn(async () => ({ ok: true as const, calendars: [] })),
    calendarEvents: vi.fn(async () => ({ ok: true as const, events: o.events ?? [], readAt: Date.now(), fromCache: false, baseline: null })),
    calendarAck: vi.fn(async () => ({ ok: true })),
    calendarInsert: vi.fn(),
    calendarPatch: vi.fn(),
    calendarDelete: vi.fn(),
    worklogConfig: vi.fn(async () => ({ root: 'C:/wl', folders: [{ name: FOLDER, count: (o.logs ?? []).length }] })),
    worklogList: vi.fn(async () => ({ ok: true as const, files: [] })),
    worklogRead: vi.fn(),
    worklogSave: vi.fn(),
    worklogCreate: vi.fn(),
    worklogRename: vi.fn(),
    worklogReadAll: vi.fn(async () => ({ ok: true as const, files: o.logs ?? [] })),
    worklogWeeklyHistory: vi.fn(async () => []),
    notionStatus: vi.fn(async () => ({ connected: !!o.notion, stored: !!o.notion, encryption: true })),
    notionSetKey: vi.fn(async () => ({ ok: true as const })),
    notionClearKey: vi.fn(async () => ({ ok: true })),
    notionSources: vi.fn(async () => ({ ok: true as const, sources: o.notion?.sources ?? [] })),
    notionResolve: vi.fn(),
    notionRecent: vi.fn(async (_req: { sources: string[]; since: string; loose?: boolean; force?: boolean }) =>
      o.notion?.fail
        ? { ok: false as const, code: 'not-found' as const, message: o.notion.fail }
        : { ok: true as const, pages: o.notion?.pages ?? [], readAt: Date.now(), fromCache: false, failed: [] as string[] },
    ),
    openExternal: vi.fn(async () => ({ ok: true })),
  };
  /** 앱 밖(명령줄·MCP 도구)에서 저장소를 고친 것처럼 — 화면은 저장 파일의 시각을 보고 알아챈다 */
  const outside = (op: PlannerOp) => run(op, 'claude');
  return { api, state: () => state, outside };
}

/** `toolbarSlot`을 주면 머리 줄의 단추(할 일 추가 · 새로 고침 …)가 그 안에 그려진다 */
function renderHome(api: unknown, intent: DocIntent | null = null, toolbarSlot: HTMLElement | null = null) {
  (window as unknown as { reportApi: unknown }).reportApi = api;
  const navigate = vi.fn();
  const host: DocTypeHostValue = { toolbarSlot, registerHandlers: () => () => undefined, navigate, intent, clearIntent: vi.fn(), reportLog: vi.fn(), reportWeekly: vi.fn() };
  const Workspace = homeModule.Workspace;
  render(
    <DocTypeHostProvider value={host}>
      <Workspace theme="paper" profile={{ name: '홍길동', email: 'hong@example.com', company: '예시IT' }} zoom="fit" onZoomChange={() => undefined} templatesVersion={0} />
      <Toaster />
    </DocTypeHostProvider>,
  );
  return { navigate };
}

const tasksBox = () => screen.getByTestId('home-tasks');
/** 토스트에 달린 동작 단추(되돌리기 등) — 적힌 글자가 아니라 토스트 안의 단추 자리로 찾는다 */
const toastAction = () =>
  waitFor(() => {
    const b = document.querySelector<HTMLButtonElement>('[data-sonner-toast] button[data-action]');
    if (!b) throw new Error('토스트에 동작 단추가 없다');
    return b;
  });

describe('홈 화면', () => {
  beforeEach(() => store.clear());
  afterEach(() => {
    cleanup();
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });

  it('할 일을 기한별로 묶고 요약 줄에 다음 일정과 숫자를 보여 준다', async () => {
    const tomorrow = addDays(TODAY, 1);
    const { api } = fakeApi({
      tasks: [{ title: '지난 일', due: addDays(TODAY, -3) }, { title: '오늘 할 일', due: TODAY, client: 'AB Z+' }, { title: '기한 없는 일' }, { title: '기다리는 일', state: 'waiting', waitingOn: '고객' }],
      events: [event('e1', 'MX 주간 미팅', tomorrow, '14:00', '15:00')],
    });
    renderHome(api);
    await screen.findByText('오늘 할 일', { selector: 'button' });
    const box = tasksBox();
    expect([...box.querySelectorAll('[data-bucket]')].map((s) => s.getAttribute('data-bucket'))).toEqual(['late', 'today', 'none', 'waiting']);
    expect(within(box).getByText('AB Z+')).toBeTruthy();
    expect(within(box).getByText('고객 회신')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('home-next').textContent).toContain('MX 주간 미팅'));
    expect(screen.getByTestId('home-next').textContent).toContain('14:00');
    const weekEvents = tomorrow <= addDays(mondayOf(TODAY), 6) ? 1 : 0;
    expect([...screen.getByTestId('home-tiles').querySelectorAll('b')].map((b) => b.textContent)).toEqual(['1', '1', '0', '1', String(weekEvents)]);
    // 같은 수를 상태 줄에서 되풀이하지 않는다 — 상태 줄은 무엇을 언제 읽었는지만 말한다(v0.35.0)
    expect(screen.getByTestId('home-status').textContent).not.toContain('할 일');
  });

  it('입력칸에 적고 Enter — 끝의 M/D는 기한이 되고, 체크하면 끝남·되돌리기', async () => {
    const { api, state } = fakeApi();
    renderHome(api);
    const input = await screen.findByTestId('task-quick-add');
    const d = new Date();
    d.setDate(d.getDate() + 2);
    fireEvent.change(input, { target: { value: `백업 절차 확인 ${d.getMonth() + 1}/${d.getDate()}` } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await within(await screen.findByTestId('home-tasks')).findByText('백업 절차 확인');
    expect(state().tasks[0]).toMatchObject({ title: '백업 절차 확인', due: addDays(TODAY, 2), state: 'todo' });
    expect((input as HTMLInputElement).value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: /백업 절차 확인 — 끝냄으로/ }));
    await waitFor(() => expect(state().tasks[0].doneAt).not.toBeNull());
    await waitFor(() => expect(screen.queryByTestId('home-tasks')).toBeNull()); // 열린 일이 없어 빈 상태로
    const undoBtn = await toastAction();
    expect(undoBtn.textContent).toBe('되돌리기');
    fireEvent.click(undoBtn);
    await waitFor(() => expect(state().tasks[0].doneAt).toBeNull());
    await within(await screen.findByTestId('home-tasks')).findByText('백업 절차 확인');
  });

  it('머리 줄의 [할 일 추가]는 추가하는 창을 띄운다 — 칸을 채워 [추가]하면 목록에 나타나고 그 줄에 테두리가 둘러진다', async () => {
    const { api, state } = fakeApi();
    const slot = document.body.appendChild(document.createElement('div'));
    renderHome(api, null, slot);
    const quick = await screen.findByTestId('task-quick-add');
    expect(screen.queryByTestId('task-dialog')).toBeNull();
    fireEvent.click(within(slot).getByTestId('task-add'));

    const dlg = screen.getByTestId('task-dialog');
    const title = within(dlg).getByTestId('task-title') as HTMLInputElement;
    // 읽히는 이름은 여기서만 본다 — 다른 테스트는 표식으로 찾는다
    expect(quick.getAttribute('aria-label')).toBe('할 일 추가');
    expect(within(slot).getByRole('button', { name: /^할 일 추가/ })).toBe(within(slot).getByTestId('task-add'));
    expect(screen.getByRole('dialog', { name: '할 일 추가' })).toBe(dlg);
    expect(within(dlg).getByLabelText('제목')).toBe(title);
    expect(within(dlg).getByTestId('task-waiting').textContent).toBe('기다리는 중');
    expect(title.value).toBe('');
    fireEvent.change(title, { target: { value: '수집 서버  패치 일정 회신' } });
    fireEvent.change(within(dlg).getByLabelText(/^기한/), { target: { value: addDays(TODAY, 3) } });
    fireEvent.change(within(dlg).getByLabelText('고객사·구분'), { target: { value: 'AB Z+' } });
    fireEvent.change(within(dlg).getByLabelText('요청자'), { target: { value: '홍길동' } });
    fireEvent.change(within(dlg).getByLabelText(/^메모/), { target: { value: '패치 파일은 받아 둠' } });
    // 기다리는 대상 칸은 '기다리는 중'을 골랐을 때만 나온다
    expect(within(dlg).queryByLabelText(/^기다리는 대상/)).toBeNull();
    fireEvent.click(within(dlg).getByTestId('task-waiting'));
    fireEvent.change(within(dlg).getByLabelText(/^기다리는 대상/), { target: { value: '고객 회신' } });
    fireEvent.click(within(dlg).getByRole('button', { name: '추가' }));

    await waitFor(() => expect(state().tasks).toHaveLength(1));
    expect(state().tasks[0]).toMatchObject({ title: '수집 서버 패치 일정 회신', due: addDays(TODAY, 3), client: 'AB Z+', who: '홍길동', note: '패치 파일은 받아 둠', state: 'waiting', waitingOn: '고객 회신', origin: { kind: 'manual' } });
    await waitFor(() => expect(screen.queryByTestId('task-dialog')).toBeNull());
    await within(await screen.findByTestId('home-tasks')).findByText('수집 서버 패치 일정 회신');
    // 더한 줄을 찾기 쉽게 잠깐 테두리를 두른다
    await waitFor(() => expect(document.querySelector(`[data-task="${state().tasks[0].id}"]`)?.className).toContain('is-flash'));
    slot.remove();
  });

  it('입력칸에 적어 둔 글이 있으면 추가 창이 그 글과 기한으로 열리고, 제목이 비면 넣지 않는다', async () => {
    const { api, state } = fakeApi();
    const slot = document.body.appendChild(document.createElement('div'));
    renderHome(api, null, slot);
    const input = (await screen.findByTestId('task-quick-add')) as HTMLInputElement;
    const d = new Date();
    d.setDate(d.getDate() + 2);
    const typed = `점검 결과 보고 ${d.getMonth() + 1}/${d.getDate()}`;
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(within(slot).getByTestId('task-add'));

    const dlg = screen.getByTestId('task-dialog');
    const title = within(dlg).getByTestId('task-title') as HTMLInputElement;
    expect(title.value).toBe('점검 결과 보고');
    expect((within(dlg).getByLabelText(/^기한/) as HTMLInputElement).value).toBe(addDays(TODAY, 2));
    // 제목을 지우면 넣지 않고 알린다
    fireEvent.change(title, { target: { value: '   ' } });
    fireEvent.click(within(dlg).getByRole('button', { name: '추가' }));
    expect(within(dlg).getByRole('alert').textContent).toBe('제목을 입력하세요.');
    expect(state().tasks).toHaveLength(0);
    // 취소하면 닫히고, 입력칸에 적어 둔 글은 그대로다
    fireEvent.click(within(dlg).getByRole('button', { name: '취소' }));
    expect(screen.queryByTestId('task-dialog')).toBeNull();
    expect(input.value).toBe(typed);
    // 다시 열어 Enter로 넣으면 입력칸이 비워진다.
    // Enter의 기본 동작은 막는다(false = 막음) — 창이 닫히며 초점이 돌아간 [할 일 추가] 단추를 같은 Enter가 다시 누르지 않게
    fireEvent.click(within(slot).getByTestId('task-add'));
    const again = within(screen.getByTestId('task-dialog')).getByTestId('task-title');
    // 한글을 조합하는 중의 Enter는 글자를 확정하는 키다 — 넣지 않는다
    expect(fireEvent.keyDown(again, { key: 'Enter', isComposing: true })).toBe(true);
    expect(state().tasks).toHaveLength(0);
    expect(fireEvent.keyDown(again, { key: 'Enter' })).toBe(false);
    await waitFor(() => expect(state().tasks).toHaveLength(1));
    expect(state().tasks[0]).toMatchObject({ title: '점검 결과 보고', due: addDays(TODAY, 2), state: 'todo' });
    await waitFor(() => expect(input.value).toBe(''));
    slot.remove();
  });

  it('추가 창의 입력값 — 제목은 있어야 하고, 기한은 실제 날짜여야 하며, 기다리는 대상은 기다리는 중일 때만 남는다', () => {
    const base = { title: '  방화벽   정책 신청 ', due: '', client: ' MX ', who: '', waiting: false, waitingOn: '담당C', note: ' 신청서 양식 확인 ' };
    expect(buildTaskDraft(base)).toEqual({ title: '방화벽 정책 신청', due: null, client: 'MX', who: '', state: 'todo', waitingOn: '', note: '신청서 양식 확인' });
    expect(buildTaskDraft({ ...base, waiting: true, due: '2026-12-01' })).toMatchObject({ state: 'waiting', waitingOn: '담당C', due: '2026-12-01' });
    expect(buildTaskDraft({ ...base, title: ' ' })).toBe('제목을 입력하세요.');
    expect(buildTaskDraft({ ...base, due: '2026-02-30' })).toBe('기한을 날짜로 고르세요.');
  });

  it('제목을 누르면 상자가 펼쳐지고, 상태를 기다리는 중으로 바꾸면 그 묶음으로 간다', async () => {
    const { api, state } = fakeApi({ tasks: [{ title: '방화벽 정책 신청', client: 'MX' }] });
    renderHome(api);
    fireEvent.click(await screen.findByRole('button', { name: '방화벽 정책 신청' }));
    const editor = screen.getByRole('group', { name: '방화벽 정책 신청 고치기' });
    fireEvent.click(within(editor).getByTestId('task-edit-waiting'));
    await waitFor(() => expect(state().tasks[0].state).toBe('waiting'));
    await waitFor(() => expect(tasksBox().querySelector('[data-bucket="waiting"]')).not.toBeNull());
    expect(state().tasks[0].waitingSince).toBe(TODAY);
  });

  it('기다리는 중인 할 일도 체크해서 끝낸다 — 되돌리면 기다리는 중으로 돌아온다 (v0.29.2)', async () => {
    // 전에는 이 줄의 앞자리가 누를 수 없는 표지(…)여서, 회신을 받아도 '내 차례'로 바꾼 뒤에야 끝낼 수 있었다
    const { api, state } = fakeApi({ tasks: [{ title: '제조사 회신 확인', client: 'MX', state: 'waiting', waitingOn: '담당C' }, { title: '정기점검 준비' }] });
    renderHome(api);
    const waiting = () => tasksBox().querySelector('[data-bucket="waiting"]') as HTMLElement | null;
    await waitFor(() => expect(waiting()).not.toBeNull());
    const check = within(waiting()!).getByRole('button', { name: '제조사 회신 확인 — 끝냄으로' });
    expect(check.className).toContain('is-wait');
    expect(check.getAttribute('aria-pressed')).toBe('false');
    expect((check as HTMLButtonElement).disabled).toBe(false);
    // 모양도 다른 할 일의 체크 칸과 같다 — 기다리는 줄만 따로 그리는 규칙이 없고 테두리는 실선이다
    // (v0.34.2: 점선 테두리는 누를 수 없는 표지처럼 읽혔다)
    const chk = rulesWhere(readCss('src/styles/planner.css'), (sel) => sel.includes('.hm-chk'));
    expect(declsOf(chk, '.hm-chk').border).toMatch(/\bsolid\b/);
    expect(chk.filter((r) => r.selector.includes('is-wait'))).toEqual([]);
    for (const r of chk) expect(Object.values(r.decls).join(' '), r.selector).not.toMatch(/dashed|dotted/);

    fireEvent.click(check);
    await waitFor(() => expect(state().tasks[0].doneAt).not.toBeNull());
    // 끝낸 뒤에도 상태는 그대로 둔다 — 되돌렸을 때 기다리는 중으로 돌아오게
    expect(state().tasks[0]).toMatchObject({ state: 'waiting', waitingOn: '담당C' });
    await waitFor(() => expect(waiting()).toBeNull());

    fireEvent.click(await toastAction());
    await waitFor(() => expect(state().tasks[0].doneAt).toBeNull());
    await waitFor(() => expect(waiting()).not.toBeNull());
    expect(within(waiting()!).getByText('제조사 회신 확인')).toBeTruthy();
    // 기다린 날 수를 세는 기준(기다리기 시작한 날)도 그대로다
    expect(state().tasks[0]).toMatchObject({ state: 'waiting', waitingOn: '담당C', waitingSince: TODAY });
  });

  it('작업일지의 열린 사안이 후보로 올라오고, [할 일로]·[무시]가 된다', async () => {
    const { api, state } = fakeApi({
      logs: [
        log(addDays(TODAY, -5), '■ (홍길동/메일) 수집 누락 원인 문의\n▶ 로그 회수\n- 원인 확인 중 — 제조사 회신 대기'),
        log(addDays(TODAY, -9), '■ (담당A/메신저) 웹훅 연동 설정 전수 확인\n※ 조회 요청 예정'),
        log(addDays(TODAY, -2), '■ (담당C/유선) 알림 설정 문의\n▶ 안내\n- 안내 완료'),
      ],
    });
    const { navigate } = renderHome(api);
    const section = await waitFor(() => {
      const el = tasksBox().querySelector('[data-bucket="candidates"]');
      if (!el) throw new Error('후보 없음');
      return el as HTMLElement;
    });
    expect([...section.querySelectorAll('[data-candidate]')]).toHaveLength(2);
    expect(section.textContent).toContain('제조사 회신 대기');
    expect(section.textContent).not.toContain('알림 설정 문의');

    // 출처를 누르면 작업일지 탭의 그 사안으로
    fireEvent.click(within(section).getAllByRole('button', { name: /^일지 / })[0]);
    expect(navigate).toHaveBeenCalledWith('worklog', expect.objectContaining({ kind: 'worklog-open', anchor: expect.objectContaining({ folder: FOLDER, title: '수집 누락 원인 문의' }) }));

    fireEvent.click(within(section).getAllByRole('button', { name: '할 일로' })[0]);
    await waitFor(() => expect(state().tasks).toHaveLength(1));
    expect(state().tasks[0]).toMatchObject({ title: '수집 누락 원인 문의', state: 'waiting', waitingOn: '제조사', who: '홍길동', origin: { kind: 'worklog' } });
    await waitFor(() => expect(tasksBox().querySelectorAll('[data-candidate]')).toHaveLength(1));

    fireEvent.click(within(tasksBox()).getByRole('button', { name: '무시' }));
    await waitFor(() => expect(state().hiddenCandidates).toHaveLength(1));
    await waitFor(() => expect(tasksBox().querySelectorAll('[data-candidate]')).toHaveLength(0));
  });

  it('빈 상태 — 할 일도 일정도 없을 때', async () => {
    const { api } = fakeApi();
    renderHome(api);
    expect(await screen.findByText('남은 할 일이 없습니다')).toBeTruthy();
    expect(await screen.findByText('이번 주와 다음 주에 잡힌 일정이 없습니다')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('home-next').textContent).toBe('오늘과 앞으로 2주 동안 정해진 일정이 없습니다'));
  });

  it('달력 권한이 없으면 안내를 보여 주고 일정 쓰기 단추는 없다 — 할 일은 그대로 쓴다', async () => {
    const { api } = fakeApi({ tasks: [{ title: '오늘 할 일', due: TODAY }], status: { connected: false, canRead: false, canList: false, canWrite: false, reason: 'scope-missing' } });
    renderHome(api);
    expect(await screen.findByText('Google 달력이 연결되지 않았습니다')).toBeTruthy();
    expect(screen.getByTestId('home-next').textContent).toContain('달력이 연결되지 않아');
    expect(api.calendarEvents).not.toHaveBeenCalled();
    expect(screen.queryByText(/일정 추가/)).toBeNull();
    expect(await within(await screen.findByTestId('home-tasks')).findByText('오늘 할 일')).toBeTruthy();
    expect(screen.getByTestId('home-status').textContent).toContain('Google 달력 미연결');
  });

  it('달력에 쓸 수 있을 때만 일정 추가가 나온다', async () => {
    const { api } = fakeApi({ status: { connected: true, canRead: true, canList: true, canWrite: true } });
    renderHome(api);
    expect(await screen.findByText(/일정 추가/)).toBeTruthy();
  });

  it('날 칸을 누르면 그날이 기한인 것만 또렷이 남는다', async () => {
    const { api } = fakeApi({ tasks: [{ title: '오늘 할 일', due: TODAY }, { title: '기한 없는 일' }] });
    renderHome(api);
    await within(await screen.findByTestId('home-tasks')).findByText('기한 없는 일');
    const todayCell = screen.getAllByRole('button', { pressed: false }).find((b) => b.classList.contains('is-today'))!;
    fireEvent.click(todayCell);
    const rows = [...tasksBox().querySelectorAll('[data-task]')];
    expect(rows.map((r) => r.classList.contains('is-dim'))).toEqual([false, true]);
  });
});

describe('홈 화면 — 달력 일정의 동작 (2026-11-24 점검)', () => {
  beforeEach(() => store.clear());
  afterEach(() => {
    cleanup();
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });
  const WRITABLE: CalendarStatus = { connected: true, canRead: true, canList: true, canWrite: true };
  const LINK = 'https://www.google.com/calendar/event?eid=ZTEgaG9uZ0BleGFtcGxlLmNvbQ';
  const TOMORROW = addDays(TODAY, 1);
  const rowOf = (id: string) => document.querySelector(`[data-event="primary/${id}"]`) as HTMLElement;
  /** 그 일정의 줄 묶음 — 줄 + 바로 가는 길 + 펼친 단추 */
  const wrapOf = (id: string) => rowOf(id).closest('.hm-agw') as HTMLElement;
  /** 그 일정 줄을 펼친다 — 이미 펼쳐져 있으면 그대로 둔다(고친 뒤에도 줄은 펼쳐진 채다) */
  const openRow = async (id: string) => {
    await waitFor(() => expect(rowOf(id)).not.toBeNull());
    if (rowOf(id).getAttribute('aria-expanded') !== 'true') fireEvent.click(rowOf(id));
  };

  it('[달력에서 열기] — 그 일정의 링크를 바깥 브라우저로 열고, 열지 못하면 알린다', async () => {
    const { api } = fakeApi({ events: [{ ...event('e1', 'MX 주간 미팅', TOMORROW, '14:00', '15:00'), htmlLink: LINK }] });
    renderHome(api);
    // 설계 §6.4 — 줄을 펼치지 않아도 `달력 ↗`가 줄에 바로 있다
    await waitFor(() => expect(rowOf('e1')).not.toBeNull());
    expect(rowOf('e1').getAttribute('aria-expanded')).toBe('false');
    const link = within(wrapOf('e1')).getByRole('button', { name: /달력에서 열기/ });
    expect(link.textContent).toBe('달력 ↗');
    fireEvent.click(link);
    await waitFor(() => expect(api.openExternal).toHaveBeenCalledWith(LINK));
    expect(screen.queryByText(/열지 못했습니다/)).toBeNull();
    expect(rowOf('e1').getAttribute('aria-expanded')).toBe('false'); // 여는 것만으로 줄이 펼쳐지지 않는다

    api.openExternal.mockResolvedValueOnce({ ok: false, error: '열 수 없는 주소입니다' } as never);
    fireEvent.click(screen.getByRole('button', { name: /달력에서 열기/ }));
    expect(await screen.findByText(/달력에서 이 일정을 열지 못했습니다 — 열 수 없는 주소입니다/)).toBeTruthy();
  });

  it('링크가 없는 일정에는 [달력에서 열기]가 없고, 남이 만든 일정에는 고치기·지우기가 없다', async () => {
    const { api } = fakeApi({
      status: WRITABLE,
      events: [event('e1', '링크 없는 일정', TOMORROW, '10:00', '11:00'), { ...event('e2', '초대받은 회의', TOMORROW, '14:00', '15:00'), htmlLink: LINK, canWrite: false }],
    });
    renderHome(api);
    await openRow('e1');
    expect(within(wrapOf('e1')).queryByRole('button', { name: /달력에서 열기/ })).toBeNull();
    expect(within(wrapOf('e1')).getByTestId('event-edit').textContent).toBe('고치기·옮기기');
    fireEvent.click(rowOf('e1')); // 접는다
    await openRow('e2');
    expect(within(wrapOf('e2')).getByRole('button', { name: /달력에서 열기/ })).toBeTruthy();
    expect(within(wrapOf('e2')).queryByTestId('event-edit')).toBeNull();
    expect(within(wrapOf('e2')).queryByRole('button', { name: '지우기' })).toBeNull();
    expect(within(wrapOf('e2')).getByRole('button', { name: '이 일정 숨기기' })).toBeTruthy();
  });

  it('[고치기·옮기기] — 바뀐 칸만 달력에 보낸다. 밤을 넘기는 일정은 길이를 지킨다', async () => {
    const overnight: RawEvent = { ...event('e1', '', TOMORROW, '22:00', '23:00'), end: new Date(`${addDays(TOMORROW, 1)}T01:00:00`).toISOString(), htmlLink: LINK };
    const { api } = fakeApi({ status: WRITABLE, events: [overnight] });
    api.calendarPatch.mockImplementation(async () => ({ ok: true, event: overnight }));
    renderHome(api);

    // 장소만 고친다 — 제목이 없던 일정의 자리 글과 시각은 보내지 않는다
    await openRow('e1');
    fireEvent.click(screen.getByTestId('event-edit'));
    let dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByTestId('event-title') as HTMLInputElement).value).toBe('(제목 없음)');
    fireEvent.change(within(dialog).getByLabelText('장소 (선택)'), { target: { value: '본사 3층' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '고치기' }));
    await waitFor(() => expect(api.calendarPatch).toHaveBeenCalledTimes(1));
    expect(api.calendarPatch).toHaveBeenLastCalledWith({ ref: { calendarId: 'primary', eventId: 'e1' }, patch: { location: '본사 3층' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // 시작만 한 시간 당긴다 — 끝은 다음 날 01:00 그대로
    await openRow('e1');
    fireEvent.click(screen.getByTestId('event-edit'));
    dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('시작'), { target: { value: '21:00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '고치기' }));
    await waitFor(() => expect(api.calendarPatch).toHaveBeenCalledTimes(2));
    expect(api.calendarPatch).toHaveBeenLastCalledWith({
      ref: { calendarId: 'primary', eventId: 'e1' },
      patch: { allDay: false, start: `${TOMORROW}T21:00`, end: `${addDays(TOMORROW, 1)}T01:00` },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // 아무것도 고치지 않으면 달력에 쓰지 않는다
    await openRow('e1');
    fireEvent.click(screen.getByTestId('event-edit'));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '고치기' }));
    expect(await screen.findByText('바뀐 것이 없어 달력에 쓰지 않았습니다.')).toBeTruthy();
    expect(api.calendarPatch).toHaveBeenCalledTimes(2);
  });

  it('[지우기] — 한 번 더 확인하고, 그 일정으로 달력에 올려 둔 할 일의 표시를 지운다', async () => {
    const { api, state } = fakeApi({
      status: WRITABLE,
      tasks: [{ title: '달력에 올린 일', due: TOMORROW, event: { calendarId: 'primary', eventId: 'e1' } }],
      events: [{ ...event('e1', '달력에 올린 일', TOMORROW, '10:00', '11:00'), htmlLink: LINK, recurring: true }],
    });
    api.calendarDelete.mockImplementation(async () => ({ ok: true }));
    renderHome(api);
    // 할 일을 펼치면 "달력에 올림" 표시가 있다
    fireEvent.click(await within(await screen.findByTestId('home-tasks')).findByRole('button', { name: '달력에 올린 일' }));
    expect(within(tasksBox()).getByText('달력에 올림')).toBeTruthy();
    expect(within(tasksBox()).queryByRole('button', { name: '달력에 올리기' })).toBeNull();
    await openRow('e1');
    // 할 일 상자에도 [지우기]가 있다 — 일정 줄 아래의 것을 누른다
    fireEvent.click(within(wrapOf('e1')).getByRole('button', { name: '지우기' }));
    const dialog = await screen.findByRole('dialog');
    expect(api.calendarDelete).not.toHaveBeenCalled(); // 확인 전에는 지우지 않는다
    expect(dialog.textContent).toContain('반복 일정의 이번 회차만');
    fireEvent.click(within(dialog).getByRole('button', { name: '지우기' }));
    await waitFor(() => expect(api.calendarDelete).toHaveBeenCalledWith({ calendarId: 'primary', eventId: 'e1' }));
    await waitFor(() => expect(state().tasks[0].event).toBeNull());
    await waitFor(() => expect(within(tasksBox()).queryByText('달력에 올림')).toBeNull());
    expect(within(tasksBox()).getByRole('button', { name: '달력에 올리기' })).toBeTruthy();
  });
  it('앱에서 고친 일정이 나중에 밖에서 또 바뀌면 "바뀜"으로 알린다 (한 번 고쳤다고 계속 가리지 않는다)', async () => {
    const at = (time: string) => event('e1', 'MX 주간 미팅', TOMORROW, time, '18:00');
    let current: RawEvent[] = [at('14:00')];
    let baseline: RawEvent[] | null = null;
    const { api } = fakeApi({ status: WRITABLE });
    api.calendarEvents.mockImplementation(async () => ({ ok: true as const, events: current, readAt: Date.now(), fromCache: false, baseline }) as never);
    api.calendarAck.mockImplementation(async () => {
      baseline = current;
      return { ok: true };
    });
    api.calendarPatch.mockImplementation(async () => {
      current = [{ ...current[0], location: '본사 3층' }];
      return { ok: true, event: current[0] };
    });
    renderHome(api);
    baseline = current; // 처음 읽은 일정이 견줄 기준이 된다

    // 앱에서 장소를 고친다 — 내가 고친 것은 "바뀜"으로 띄우지 않는다
    await openRow('e1');
    fireEvent.click(screen.getByTestId('event-edit'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('장소 (선택)'), { target: { value: '본사 3층' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '고치기' }));
    await waitFor(() => expect(api.calendarAck).toHaveBeenCalled());
    expect(screen.queryByText(/지난번 본 뒤 바뀐 일정/)).toBeNull();

    // 그 뒤 밖에서(다른 기기·달력 도구) 같은 일정의 시각이 바뀐다
    current = [{ ...at('16:00'), location: '본사 3층' }];
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText('지난번 본 뒤 바뀐 일정 1건')).toBeTruthy();
    expect(rowOf('e1').textContent).toContain('바뀜');
  });

  it('일지 사안과 이어진 일정은 줄에 `일지 ↗`가 있고, 누르면 작업일지 탭의 그 사안으로 간다', async () => {
    const anchor = { folder: FOLDER, name: '[2026-11-18] 점검.txt', date: '2026-11-18', caseKey: '수집누락원인문의', nth: 0, line: 3, title: '수집 누락 원인 문의', source: '홍길동/메일' };
    const { api, outside } = fakeApi({ events: [{ ...event('e1', 'AB Z+ 수집 서버 패치', TOMORROW, '10:00', '12:00'), htmlLink: LINK }, event('e2', '이어지지 않은 일정', TOMORROW, '15:00', '16:00')] });
    outside({ type: 'link.set', link: { calendarId: 'primary', eventId: 'e1', anchor } });
    const { navigate } = renderHome(api);
    await waitFor(() => expect(rowOf('e1')).not.toBeNull());
    const go = await within(wrapOf('e1')).findByRole('button', { name: /이어진 일지 사안 열기/ });
    expect(go.textContent).toBe('일지 ↗');
    expect(within(wrapOf('e2')).queryByRole('button', { name: /이어진 일지 사안 열기/ })).toBeNull();
    fireEvent.click(go);
    expect(navigate).toHaveBeenCalledWith('worklog', expect.objectContaining({ kind: 'worklog-open', anchor: expect.objectContaining({ caseKey: '수집누락원인문의' }) }));
  });

  it('남의 달력의 일정은 2주 띠에만 옅게 나오고, 확정 일정 목록과 다음 일정에는 없다', async () => {
    const theirs: RawEvent = { ...event('t1', '가나스토어 정기점검', TODAY, '23:00', '23:30'), calendarId: 'damdang-a@example.com', other: true, calendarName: '담당A', canWrite: false };
    const { api } = fakeApi({ events: [theirs, event('e1', 'MX 주간 미팅', TOMORROW, '14:00', '15:00')] });
    renderHome(api);
    await waitFor(() => expect(rowOf('e1')).not.toBeNull());
    const dim = document.querySelector('.hm-ev.is-other') as HTMLElement;
    // 제목이 먼저, 누구 것인지는 뒤에 — 이름이 앞에 오면 좁은 칸에서 제목이 잘려 무슨 일정인지 알 수 없다
    expect(dim.querySelector('b')?.textContent).toBe('가나스토어 정기점검');
    expect(dim.querySelector('em')?.textContent).toBe('담당A');
    expect(dim.textContent?.indexOf('가나스토어')).toBeLessThan(dim.textContent?.indexOf('담당A') ?? -1);
    expect(document.querySelector('[data-event="damdang-a@example.com/t1"]')).toBeNull(); // 목록에는 없다
    expect(screen.getByTestId('home-next').textContent).toContain('MX 주간 미팅');
    expect(screen.getByTestId('home-next').textContent).not.toContain('가나스토어');
  });

  it('지난 일정은 날짜별로 묶어 날짜를 보인다 — 최근 날부터', async () => {
    const d1 = addDays(TODAY, -1);
    const d3 = addDays(TODAY, -3);
    const { api } = fakeApi({ events: [event('p1', '가나스토어 정기점검', d3, '10:00', '11:00'), event('p2', 'MX 주간 미팅', d1, '14:00', '15:00'), event('p3', 'AB Z+ 현장 지원', d1, '09:00', '10:00')] });
    renderHome(api);
    const toggle = await screen.findByRole('button', { name: '보기' });
    fireEvent.click(toggle);
    const days = [...document.querySelectorAll('[data-past-day]')] as HTMLElement[];
    expect(days.map((d) => d.getAttribute('data-past-day'))).toEqual([d1, d3]);
    expect(days[0].querySelector('.hm-agd-h')?.textContent).toContain('어제');
    expect(days[1].querySelector('.hm-agd-h')?.textContent).toContain('3일 전');
    expect([...days[0].querySelectorAll('.hm-ag-n')].map((x) => x.textContent)).toHaveLength(2);
    expect(days[1].querySelector('.hm-ag-n')?.textContent).toContain('가나스토어 정기점검');
  });

  it('남의 달력의 일정은 그 달력의 색 점으로 가른다 — 하나여도 여럿이어도 같은 표시, 미리보기에도', async () => {
    const their = (id: string, cal: string, color: string | undefined, title: string): RawEvent => ({
      ...event(id, title, TODAY, '23:00', '23:30'),
      calendarId: cal,
      other: true,
      calendarName: [cal, 'example.com'].join('@'),
      canWrite: false,
      ...(color ? { calendarColor: color } : {}),
    });
    const many = [their('a1', 'damdang-a', '#4986e7', '현장 지원'), their('a2', 'damdang-a', '#4986e7', '점검'), their('b1', 'damdang-b', '#f83a22', '회의'), their('c1', 'damdang-c', undefined, '색 없는 달력')];
    const one = { ...their('z1', 'damdang-d', '#16a765', '가나스토어 정기점검'), start: new Date(`${TOMORROW}T10:00:00`).toISOString(), end: new Date(`${TOMORROW}T11:00:00`).toISOString() };
    const { api } = fakeApi({ events: [...many, one, event('e1', 'MX 주간 미팅', TOMORROW, '14:00', '15:00')] });
    renderHome(api);
    await waitFor(() => expect(rowOf('e1')).not.toBeNull());
    const cell = (date: string) => document.querySelector(`.hm-day[data-date="${date}"]`) as HTMLElement;
    const bg = (el: Element) => (el as HTMLElement).style.background || (el as HTMLElement).style.backgroundColor;
    // 여럿 — 달력마다 색 점 하나씩(같은 달력의 두 건은 점 하나, 색이 없는 달력은 점이 없다)
    const summary = cell(TODAY).querySelector('.hm-ev.is-other') as HTMLElement;
    expect(summary.querySelector('b')?.textContent).toBe('다른 달력 4건');
    expect([...summary.querySelectorAll('.hm-dot')].map(bg)).toHaveLength(2);
    // 하나 — 제목 앞에 그 달력의 색 점(여럿일 때와 같은 표시)
    const single = cell(TOMORROW).querySelector('.hm-ev.is-other') as HTMLElement;
    expect(single.querySelector('b')?.textContent).toBe('가나스토어 정기점검');
    expect([...single.querySelectorAll('.hm-dot')].map(bg)).toHaveLength(1);
    expect(single.classList.contains('has-dot')).toBe(true);
    expect(summary.classList.contains('has-dot')).toBe(true);
    // 미리보기 — 줄마다 누구 것인지 앞에 색 점
    fireEvent.click(cell(TODAY));
    const rows = [...screen.getByTestId('home-day').querySelectorAll('[data-group="others"] .hm-pk-r')];
    // 색이 있는 달력의 세 줄에만 점이 붙는다(줄의 차례는 일정을 읽은 순서라 여기서 따지지 않는다)
    expect(rows.map((r) => r.querySelectorAll('.hm-dot').length).sort()).toEqual([0, 1, 1, 1]);
  });

  it('남의 달력의 일정이 한 날에 여럿이면 한 줄로 줄인다 — 몇 건인지와 그 가운데 휴가', async () => {
    const theirs = Array.from({ length: 5 }, (_, i): RawEvent => ({ ...event(`t${i}`, `동료 일정 ${i + 1}`, TODAY, `1${i}:00`, `1${i}:30`), calendarId: 'damdang-a@example.com', other: true, calendarName: '담당A', canWrite: false }));
    const { api } = fakeApi({ events: [...theirs, event('e1', 'MX 주간 미팅', TOMORROW, '14:00', '15:00')] });
    renderHome(api);
    await waitFor(() => expect(rowOf('e1')).not.toBeNull());
    const dim = [...document.querySelectorAll('.hm-day.is-today .hm-ev.is-other')];
    expect(dim).toHaveLength(1);
    expect(dim[0].querySelector('b')?.textContent).toBe('다른 달력 5건');
    expect(dim[0].querySelector('em')).toBeNull(); // 휴가가 없으면 적지 않는다
    // 전부는 말풍선과 그날 미리보기에서 읽는다
    expect(dim[0].getAttribute('title')).toContain('동료 일정 5');
  });

  it('읽을 달력 설정이 바뀌면 그 설정으로 달력을 다시 읽는다 (새로 고침을 누르지 않아도)', async () => {
    const { api, outside } = fakeApi({ status: WRITABLE, events: [event('e1', 'MX 주간 미팅', TOMORROW, '14:00', '15:00')] });
    renderHome(api);
    await waitFor(() => expect(rowOf('e1')).not.toBeNull());
    const lastRequest = () => (api.calendarEvents.mock.calls.at(-1) as unknown as [unknown] | undefined)?.[0];
    const first = api.calendarEvents.mock.calls.length;
    expect(lastRequest()).toMatchObject({ calendars: ['primary'] });
    // 설정(F1)이나 밖에서 설정을 고친 것처럼
    outside({ type: 'settings', patch: { calendars: ['primary', 'damdang-a@example.com'] } });
    await waitFor(() => expect(api.calendarEvents.mock.calls.length).toBeGreaterThan(first), { timeout: 6000 });
    expect(lastRequest()).toMatchObject({ calendars: ['primary', 'damdang-a@example.com'] });
  }, 10000);
});

describe('홈 화면 — 떠났다 돌아올 때 (기억해 둔 것 · 읽는 주기)', () => {
  beforeEach(() => store.clear());
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });

  const statusText = () => screen.getByTestId('home-status').textContent ?? '';
  const row = (id: string) => document.querySelector(`[data-event="primary/${id}"]`);

  it('처음 열 때는 비어 있다가 채워지고, 돌아왔을 때는 마지막으로 읽은 내용으로 바로 시작한다', async () => {
    const { api } = fakeApi({ tasks: [{ title: '오늘 할 일', due: TODAY }], events: [event('e1', 'MX 주간 미팅', addDays(TODAY, 1), '14:00', '15:00')] });
    renderHome(api);
    expect(statusText()).toContain('달력 확인 중'); // 처음 — 아직 읽은 것이 없다
    await waitFor(() => expect(row('e1')).not.toBeNull());
    await waitFor(() => expect(statusText()).toContain('Google 달력 연결됨'));
    cleanup(); // 다른 탭으로 — 홈 화면이 사라진다

    // 돌아왔을 때 읽기가 끝나지 않아도(통로가 멈춰 있어도) 화면은 채워져 있다
    const never = new Promise<never>(() => undefined);
    api.plannerStat.mockImplementation(() => never);
    renderHome(api);
    expect(statusText()).not.toContain('달력 확인 중');
    expect(statusText()).toContain('Google 달력 연결됨');
    expect(row('e1')).not.toBeNull();
    expect(within(tasksBox()).getByText('오늘 할 일')).toBeTruthy();
  });

  /** 붙잡아 둔 응답 — open()할 때까지 기다린다 */
  function held<T>(value: T) {
    let open: () => void = () => undefined;
    const gate = new Promise<void>((r) => (open = r));
    return { open: () => open(), wait: async () => (await gate, value) };
  }
  const calReadAt = () => screen.getByTestId('home-calendar-status').dataset.readAt;
  const OLD = Date.now() - 40 * 60 * 1000;

  it('앱을 막 켰을 때는 지난번에 읽어 둔 일정·Notion을 먼저 보이고, 새로 읽은 것이 오면 바꾼다', async () => {
    const source: NotionSource = { id: 'ds-meet', name: '회의', url: 'https://www.notion.so/ds-meet' };
    const { api } = fakeApi({ notion: { sources: [source], meetings: 'ds-meet', pages: [] } });
    const NOW = Date.now();
    const freshCal = held({ ok: true as const, events: [event('e2', '분기 점검 회의', addDays(TODAY, 1), '10:00', '11:00')], readAt: NOW, fromCache: false, baseline: null });
    const freshNotion = held({ ok: true as const, pages: [], readAt: NOW, fromCache: false, failed: [] as string[] });
    api.calendarEvents.mockImplementation(() => freshCal.wait());
    api.notionRecent.mockImplementation(() => freshNotion.wait());
    const calendarLast = vi.fn(async (_req: unknown) => ({ events: [event('e1', 'MX 주간 미팅', addDays(TODAY, 1), '14:00', '15:00')], calendars: ['primary'], readAt: OLD, baseline: null }));
    const notionLast = vi.fn(async (_req: unknown) => ({ pages: [], failed: [] as string[], readAt: OLD }));
    Object.assign(api, { calendarLast, notionLast });

    renderHome(api);
    // 새로 읽기가 끝나지 않았는데도 지난번 것이 보인다 — 읽은 시각도 그때의 것
    await waitFor(() => expect(row('e1')).not.toBeNull());
    expect(calReadAt()).toBe(String(OLD));
    await waitFor(() => expect(screen.getByTestId('home-notion-status').dataset.readAt).toBe(String(OLD)));
    // 지난번 것은 새로 읽는 것과 같은 조건으로 묻는다(다른 날·다른 달력의 것이 보이지 않게)
    const { force: _f, ...askedCal } = (api.calendarEvents.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(calendarLast.mock.calls[0]?.[0]).toEqual(askedCal);
    const { force: _g, ...askedNotion } = api.notionRecent.mock.calls[0]![0] as Record<string, unknown>;
    expect(notionLast.mock.calls[0]?.[0]).toEqual(askedNotion);

    freshCal.open();
    freshNotion.open();
    await waitFor(() => expect(row('e2')).not.toBeNull());
    expect(row('e1')).toBeNull();
    expect(calReadAt()).toBe(String(NOW));
    await waitFor(() => expect(screen.getByTestId('home-notion-status').dataset.readAt).toBe(String(NOW)));

    // 다른 탭에 갔다 돌아올 때는 묻지 않는다 — 창이 기억해 둔 것이 더 새것이다
    cleanup();
    renderHome(api);
    await waitFor(() => expect(api.calendarEvents.mock.calls.length).toBeGreaterThan(1));
    expect(row('e2')).not.toBeNull();
    expect(calendarLast).toHaveBeenCalledTimes(1);
    expect(notionLast).toHaveBeenCalledTimes(1);
  });

  it('새로 읽은 것이 먼저 왔으면 지난번 것으로 되돌리지 않는다', async () => {
    const NOW = Date.now();
    const { api } = fakeApi();
    api.calendarEvents.mockImplementation(async () => ({ ok: true as const, events: [event('e2', '분기 점검 회의', addDays(TODAY, 1), '10:00', '11:00')], readAt: NOW, fromCache: false, baseline: null }));
    const late = held({ events: [event('e1', 'MX 주간 미팅', addDays(TODAY, 1), '14:00', '15:00')], calendars: ['primary'], readAt: OLD, baseline: null });
    const calendarLast = vi.fn((_req: unknown) => late.wait());
    Object.assign(api, { calendarLast });
    renderHome(api);
    await waitFor(() => expect(calendarLast).toHaveBeenCalled());
    late.open();
    await waitFor(() => expect(row('e2')).not.toBeNull());
    expect(row('e1')).toBeNull();
    expect(calReadAt()).toBe(String(NOW));
  });

  it('지난번에 읽어 둔 것이 없거나 통로가 답하지 못해도 새로 읽은 것은 보인다', async () => {
    const { api } = fakeApi({ events: [event('e2', '분기 점검 회의', addDays(TODAY, 1), '10:00', '11:00')] });
    Object.assign(api, { calendarLast: vi.fn(async () => Promise.reject(new Error('통로 없음'))), notionLast: vi.fn(async () => null) });
    renderHome(api);
    await waitFor(() => expect(row('e2')).not.toBeNull());
    expect(statusText()).toContain('Google 달력 연결됨');
  });

  it('새로 읽은 달력이 화면의 것과 같으면 읽은 시각만 바뀐다 — 일정 목록을 다시 만들지 않고, 바뀐 일정만 새것이 된다', async () => {
    const { api } = fakeApi();
    let at = 1000;
    let title = '분기 점검 회의';
    // 읽을 때마다 새 객체로 온다(통로를 건너오면 늘 그렇다)
    api.calendarEvents.mockImplementation(async () => ({
      ok: true as const,
      events: [event('e1', 'MX 주간 미팅', addDays(TODAY, 1), '14:00', '15:00'), event('e2', title, addDays(TODAY, 2), '10:00', '11:00')],
      readAt: at,
      fromCache: false,
      baseline: null,
    }));
    (window as unknown as { reportApi: unknown }).reportApi = api;
    const { result } = renderHook(() => usePlanner());
    await waitFor(() => expect(result.current.cal.raw).toHaveLength(2));
    await waitFor(() => expect(result.current.busy).toBe(false));
    const first = result.current;

    // 읽은 시각까지 같으면(main이 기억해 둔 것) 아무것도 바꾸지 않는다
    await act(async () => void (await result.current.reloadCalendar()));
    expect(result.current.cal).toBe(first.cal);

    at = 2000; // 같은 내용을 새로 읽었다
    await act(async () => void (await result.current.reloadCalendar()));
    expect(result.current.cal.readAt).toBe(2000);
    expect(result.current.cal.raw).toBe(first.cal.raw);
    expect(result.current.events).toBe(first.events); // 분류한 일정 · 날짜별 목록을 다시 계산하지 않았다
    expect(result.current.agenda).toBe(first.agenda);

    title = '분기 점검 회의 (장소 변경)';
    at = 3000;
    await act(async () => void (await result.current.reloadCalendar()));
    expect(result.current.cal.raw).not.toBe(first.cal.raw);
    expect(result.current.cal.raw[0]).toBe(first.cal.raw[0]); // 그대로인 일정은 전의 객체
    expect(result.current.cal.raw[1]).not.toBe(first.cal.raw[1]);
    expect(result.current.cal.raw[1]?.summary).toBe(title);
    expect(result.current.events).not.toBe(first.events);
  });

  it('새로 읽은 Notion이 화면의 것과 같으면 목록을 그대로 둔다 — 고친 페이지가 있을 때만 바뀐다', async () => {
    const source: NotionSource = { id: 'ds-meet', name: '회의', url: 'https://www.notion.so/ds-meet' };
    const { api } = fakeApi({ notion: { sources: [source], meetings: 'ds-meet', pages: [] } });
    const day = `${TODAY}T01:00:00.000Z`;
    let at = 1000;
    let edited = day;
    api.notionRecent.mockImplementation(async () => ({
      ok: true as const,
      pages: [{ id: 'p1', sourceId: 'ds-meet', title: '합성 회의록', createdAt: day, editedAt: edited, url: 'https://www.notion.so/p1' }],
      readAt: at,
      fromCache: false,
      failed: [] as string[],
    }));
    (window as unknown as { reportApi: unknown }).reportApi = api;
    const { result } = renderHook(() => usePlanner());
    await waitFor(() => expect(result.current.notion.pages).toHaveLength(1));
    await waitFor(() => expect(result.current.busy).toBe(false));
    const first = result.current;

    at = 2000;
    await act(async () => void (await result.current.reloadNotion()));
    expect(result.current.notion.readAt).toBe(2000);
    expect(result.current.notion.pages).toBe(first.notion.pages);
    expect(result.current.notionDays).toBe(first.notionDays);

    edited = `${TODAY}T02:30:00.000Z`;
    at = 3000;
    await act(async () => void (await result.current.reloadNotion()));
    expect(result.current.notion.pages).not.toBe(first.notion.pages);
    expect(result.current.notion.pages[0]?.editedAt).toBe(edited);
  });

  it('돌아오면 저장소는 다시 읽어 그 사이 바뀐 것을 받고, 달력은 통로에 다시 묻는다(force 없이 — main이 기억해 둔 것을 준다)', async () => {
    const { api, outside } = fakeApi({ tasks: [{ title: '내가 적은 일' }], events: [event('e1', 'MX 주간 미팅', addDays(TODAY, 1), '14:00', '15:00')] });
    renderHome(api);
    await waitFor(() => expect(row('e1')).not.toBeNull());
    cleanup();
    outside({ type: 'task.add', draft: { title: '떠나 있는 동안 더한 일' } });
    const before = api.calendarEvents.mock.calls.length;
    renderHome(api);
    expect(within(tasksBox()).getByText('내가 적은 일')).toBeTruthy(); // 기억해 둔 것
    await within(tasksBox()).findByText('떠나 있는 동안 더한 일'); // 다시 읽은 것
    await waitFor(() => expect(api.calendarEvents.mock.calls.length).toBeGreaterThan(before));
    const req = (api.calendarEvents.mock.calls.at(-1) as unknown as [{ force?: boolean }])[0];
    expect(req.force).toBeFalsy();
    expect(api.calendarList).not.toHaveBeenCalledWith({ force: true });
  });

  it('다른 화면에서 방금 만든 할 일을 보여 달라고 넘어오면 — 기억해 둔 화면에 그 줄이 없어도, 다시 읽은 뒤 그 줄로 간다', async () => {
    const { api, outside, state } = fakeApi({ tasks: [{ title: '내가 적은 일' }] });
    renderHome(api);
    await within(await screen.findByTestId('home-tasks')).findByText('내가 적은 일');
    cleanup();
    outside({ type: 'task.add', draft: { title: '일지에서 만든 일' } });
    const id = state().tasks.find((x) => x.title === '일지에서 만든 일')?.id ?? '';
    // 저장소를 늦게 읽는다 — 처음 찾아보는 때(60ms)에는 그 줄이 아직 없다
    const read = api.plannerGet.getMockImplementation();
    api.plannerGet.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 200));
      return (read as NonNullable<typeof read>)();
    });
    const proto = Element.prototype as unknown as { scrollIntoView?: (o?: unknown) => void };
    const orig = proto.scrollIntoView;
    const went: string[] = [];
    proto.scrollIntoView = function (this: Element) {
      went.push(this.getAttribute('data-task') ?? '');
    };
    try {
      renderHome(api, { kind: 'home-focus', taskId: id });
      expect(document.querySelector(`[data-task="${id}"]`)).toBeNull(); // 기억해 둔 화면에는 없다
      await waitFor(() => expect(went).toContain(id), { timeout: 3000 });
    } finally {
      proto.scrollIntoView = orig;
    }
  });

  it('다른 통로(다른 실행)의 기억은 섞이지 않는다', async () => {
    const one = fakeApi({ tasks: [{ title: '첫 통로의 일' }] });
    renderHome(one.api);
    await within(await screen.findByTestId('home-tasks')).findByText('첫 통로의 일');
    cleanup();
    const two = fakeApi({ tasks: [{ title: '둘째 통로의 일' }] });
    renderHome(two.api);
    expect(screen.queryByText('첫 통로의 일')).toBeNull();
    await within(await screen.findByTestId('home-tasks')).findByText('둘째 통로의 일');
  });

  it('보이는 동안에는 1분마다 보고, 읽은 지 5분이 지났을 때만 달력·Notion을 다시 읽는다', async () => {
    vi.useFakeTimers();
    const MIN = 60 * 1000;
    const pass = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    const source: NotionSource = { id: 'ds-meet', name: '회의', url: 'https://www.notion.so/ds-meet' };
    const { api } = fakeApi({ events: [event('e1', 'MX 주간 미팅', addDays(TODAY, 1), '14:00', '15:00')], notion: { sources: [source], meetings: 'ds-meet', pages: [] } });
    // main의 5분 기억을 흉내 낸다 — 기억해 둔 것을 줄 때는 readAt이 처음 읽은 시각이다
    const memo = (kept: { at: number; reads: number }) => () => {
      const hit = kept.at > 0 && Date.now() - kept.at < 5 * MIN;
      if (!hit) {
        kept.at = Date.now();
        kept.reads++;
      }
      return { readAt: kept.at, fromCache: hit };
    };
    const cal = { at: 0, reads: 0 };
    const calMemo = memo(cal);
    api.calendarEvents.mockImplementation(async () => ({ ok: true as const, events: [event('e1', 'MX 주간 미팅', addDays(TODAY, 1), '14:00', '15:00')], baseline: null, ...calMemo() }));
    const no = { at: 0, reads: 0 };
    const noMemo = memo(no);
    api.notionRecent.mockImplementation(async () => ({ ok: true as const, pages: [], failed: [] as string[], ...noMemo() }));

    renderHome(api);
    await pass(50);
    expect([cal.reads, no.reads]).toEqual([1, 1]);
    const asked = api.calendarEvents.mock.calls.length;

    await pass(4 * MIN); // 1분마다 네 번 봤지만 아직 5분이 안 됐다 — 통로에 묻지도 않는다
    expect(api.calendarEvents.mock.calls.length).toBe(asked);
    expect([cal.reads, no.reads]).toEqual([1, 1]);

    await pass(2 * MIN); // 6분째 — 5분이 된 확인에서 한 번 읽었다
    expect([cal.reads, no.reads]).toEqual([2, 2]);
    await pass(3 * MIN); // 9분째 — 두 번째로 읽은 지 4분, 그대로
    expect([cal.reads, no.reads]).toEqual([2, 2]);
    await pass(2 * MIN); // 11분째 — 10분에 또 한 번(한 번 걸러 읽지 않는다)
    expect([cal.reads, no.reads]).toEqual([3, 3]);
  });

  it('창이 가려져 있으면 주기가 돼도 읽지 않고, 창이 다시 앞에 오면 그때 읽는다', async () => {
    vi.useFakeTimers();
    const MIN = 60 * 1000;
    const pass = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    const { api } = fakeApi({ events: [event('e1', 'MX 주간 미팅', addDays(TODAY, 1), '14:00', '15:00')] });
    renderHome(api);
    await pass(50);
    const asked = api.calendarEvents.mock.calls.length;
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      await pass(7 * MIN);
      expect(api.calendarEvents.mock.calls.length).toBe(asked);
      visibility.mockReturnValue('visible');
      act(() => void window.dispatchEvent(new Event('focus')));
      await pass(50);
      expect(api.calendarEvents.mock.calls.length).toBe(asked + 1);
    } finally {
      visibility.mockRestore();
    }
  });
});

describe('홈 화면 — 앱 밖에서 바뀐 것 (명령줄·MCP 도구)', () => {
  beforeEach(() => store.clear());
  afterEach(() => {
    cleanup();
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });

  it('밖에서 더한 할 일을 다시 읽어 보여 주고 "Claude가 바꾼 할 일"로 알린다 — [확인]하면 사라진다', async () => {
    const { api, outside } = fakeApi({ tasks: [{ title: '내가 적은 일' }] });
    renderHome(api);
    await within(await screen.findByTestId('home-tasks')).findByText('내가 적은 일');
    expect(screen.queryByText(/Claude가 바꾼 할 일/)).toBeNull();

    outside({ type: 'task.add', draft: { title: '밖에서 더한 일', due: TODAY } });
    // 저장 파일의 시각을 3초마다 본다
    await within(tasksBox()).findByText('밖에서 더한 일', {}, { timeout: 6000 });
    const banner = screen.getByText('Claude가 바꾼 할 일 1건').closest('[role="status"]') as HTMLElement;
    expect(banner.textContent).toContain('밖에서 더한 일');
    const rows = [...tasksBox().querySelectorAll('[data-task]')];
    expect(rows.map((r) => r.textContent?.includes('바뀜'))).toEqual([true, false]);

    fireEvent.click(within(banner).getByRole('button', { name: '확인' }));
    await waitFor(() => expect(screen.queryByText(/Claude가 바꾼 할 일/)).toBeNull());
    expect(tasksBox().textContent).not.toContain('바뀜');
    expect(store.get('tb:home:seen-claude:v1')).toBeTruthy();
  }, 10000);

  it('[기록 보기] — 누가 무엇을 고쳤는지 보고 되돌린다', async () => {
    const { api, state, outside } = fakeApi();
    outside({ type: 'task.add', draft: { title: '밖에서 더한 일' } });
    const id = state().tasks[0].id;
    outside({ type: 'task.update', id, patch: { due: addDays(TODAY, 3) } });
    renderHome(api);
    fireEvent.click(await screen.findByRole('button', { name: '기록 보기' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('바뀐 기록')).toBeTruthy();
    // 같은 할 일의 기록은 가장 최근 것(기한을 고친 기록)만 되돌릴 수 있다
    const undo = await within(dialog).findAllByTestId('log-undo');
    expect(undo).toHaveLength(1);
    expect(within(dialog).getAllByText('Claude')).toHaveLength(2);
    expect(dialog.textContent).toContain('고침');
    expect(dialog.textContent).toContain('더함');
    expect(undo[0].closest('.hm-row')?.textContent).toContain('고침');

    // 되돌리면 기한이 없던 모양으로
    fireEvent.click(undo[0]);
    await waitFor(() => expect(state().tasks[0].due).toBeNull());
    expect(state().tasks[0].id).toBe(id);
    await screen.findByText('되돌렸습니다.');
    // 되돌린 것도 기록에 남는다(앱이 고친 것으로)
    await waitFor(() => expect(within(dialog).getAllByText('앱').length).toBeGreaterThan(0));
  });
});

describe('홈 화면 — 날을 고르면 그날의 미리보기가 가운데에 열린다', () => {
  beforeEach(() => store.clear());
  afterEach(() => {
    cleanup();
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });
  const dayCell = (date: string) => document.querySelector(`.hm-day[data-date="${date}"]`) as HTMLElement;
  const preview = () => screen.getByTestId('home-day');

  it('공휴일 달력의 날 가운데 공휴일만 쉬는 날로 칠한다 — 기념일은 옅게 이름만', async () => {
    const hol = (id: string, summary: string, date: string, extra: Partial<RawEvent> = {}): RawEvent => ({
      ...event(id, summary, date, '00:00', '00:00'),
      calendarId: 'holiday',
      allDay: true,
      start: date,
      end: addDays(date, 1),
      holiday: true,
      canWrite: false,
      ...extra,
    });
    const eve = addDays(TODAY, 1);
    const off = addDays(TODAY, 2);
    const { api } = fakeApi({ events: [hol('h1', '예시 기념일', eve, { observance: true }), hol('h2', '예시 공휴일', off)] });
    renderHome(api);
    await waitFor(() => expect(dayCell(off)?.querySelector('.hm-off')?.textContent).toBe('예시 공휴일'));
    expect(dayCell(off).classList.contains('is-off')).toBe(true);
    expect(within(dayCell(off)).queryByTestId('day-note')).toBeNull();
    // 기념일 — 쉬는 날 표시가 없고 이름만 있다. 일정 수에도 들지 않는다
    expect(dayCell(eve).classList.contains('is-off')).toBe(false);
    expect(dayCell(eve).querySelector('.hm-off')).toBeNull();
    expect(within(dayCell(eve)).getByTestId('day-note').textContent).toBe('예시 기념일');
    expect(dayCell(eve).querySelectorAll('.hm-ev')).toHaveLength(0);
    // 기념일 줄에는 붉은색을 쓰지 않는다 — 공휴일 줄과 같은 자리 · 같은 높이
    const css = readCss('src/styles/planner.css');
    // 이름이 다른 규칙과 겹치지 않는다 — 겹치면 그쪽의 여백 · 줄 높이가 얹혀 공휴일 줄과 자리가 어긋난다
    expect(rulesWhere(css, (sel) => sel === '.hm-obs')).toHaveLength(1);
    const note = declsOf(rulesWhere(css, (sel) => sel === '.hm-obs'), '.hm-obs');
    const offLine = declsOf(rulesWhere(css, (sel) => sel === '.hm-off'), '.hm-off');
    expect(Object.values(note).join(' ')).not.toContain('--stamp-red');
    expect(offLine.color).toContain('--stamp-red');
    expect([note['padding-top'], note['font-size']]).toEqual([offLine['padding-top'], offLine['font-size']]);
    // 확정 일정 목록 — 공휴일 줄만 쉬는 날 표시가 붙는다
    const row = (key: string) => document.querySelector(`.hm-ag[data-event="${key}"]`) as HTMLElement;
    expect([row('holiday/h2').classList.contains('is-off'), row('holiday/h1').classList.contains('is-off'), row('holiday/h1').classList.contains('is-obs')]).toEqual([true, false, true]);
    expect(Object.values(declsOf(rulesWhere(css, (sel) => sel.startsWith('.hm-ag.is-obs')), '.hm-ag.is-obs .hm-ag-n')).join(' ')).not.toContain('--stamp-red');
    // 그날 미리보기 — 붉은 이름 대신 옅은 이름, 그 주의 날 줄에서도 붉지 않다
    fireEvent.click(dayCell(eve));
    expect(within(preview()).getByTestId('preview-note').textContent).toContain('예시 기념일');
    expect(preview().querySelector('.hm-pk-off')).toBeNull();
    const picked = preview().querySelector('.hm-pk-d.is-sel') as HTMLElement;
    expect(picked.classList.contains('is-red')).toBe([0, 6].includes(new Date(`${eve}T00:00:00`).getDay()));
  });

  it('그날의 일정·다른 달력·할 일을 한데 보여 주고, 닫기·Esc·바깥을 눌러 닫는다', async () => {
    // 동료 달력의 이름은 대개 메일 주소다 — 골뱅이는 공개 검사가 실제 주소로 읽지 않게 이어 붙인다
    const mail = ['damdang-b', 'example.com'].join('@');
    const events: RawEvent[] = [
      { ...event('e1', 'AB Z+ 수집 서버 패치 사전 점검과 작업 순서 협의', TODAY, '10:00', '12:00'), location: '누리사옥 4층', htmlLink: 'https://www.google.com/calendar/event?eid=ZTE' },
      event('e2', 'MX 주간 미팅', TODAY, '14:00', '15:00'),
      { ...event('t1', '가나스토어 현장 점검', TODAY, '13:00', '17:00'), calendarId: 'team', other: true, calendarName: mail, canWrite: false },
    ];
    const { api } = fakeApi({ events, tasks: [{ title: '정기점검 체크리스트 갱신', client: '가나스토어', due: TODAY }, { title: '로그 회수 후 원인 정리', due: addDays(TODAY, -3) }, { title: '다음 주 할 일', due: addDays(TODAY, 9) }] });
    renderHome(api);
    await waitFor(() => expect(dayCell(TODAY)).not.toBeNull());
    expect(screen.queryByTestId('home-day')).toBeNull();
    // 띠의 동료 일정 — 제목이 먼저, 메일 주소는 골뱅이 앞만
    const other = dayCell(TODAY).querySelector('.hm-ev.is-other') as HTMLElement;
    expect(other.querySelector('b')?.textContent).toBe('가나스토어 현장 점검');
    expect(other.querySelector('em')?.textContent).toBe('damdang-b');

    fireEvent.click(dayCell(TODAY));
    const box = preview();
    expect(box.getAttribute('role')).toBe('dialog');
    expect(box.getAttribute('aria-label')).toContain('미리보기');
    // 일정 — 시각·긴 제목 전체·장소
    const mine = box.querySelector('[data-group="events"]') as HTMLElement;
    expect(within(mine).getByText('AB Z+ 수집 서버 패치 사전 점검과 작업 순서 협의')).toBeTruthy();
    expect(mine.textContent).toContain('10:00');
    expect(mine.textContent).toContain('~ 12:00');
    expect(mine.textContent).toContain('누리사옥 4층');
    expect(within(mine).getByText('MX 주간 미팅')).toBeTruthy();
    // 다른 달력 — 누구 것인지와 제목
    const theirs = box.querySelector('[data-group="others"]') as HTMLElement;
    expect(theirs.textContent).toContain('가나스토어 현장 점검');
    expect(theirs.textContent).toContain('damdang-b');
    // 할 일 — 오늘이 기한인 것과 기한이 지난 것(오늘 칸에서만), 앞날 것은 없다
    const todo = box.querySelector('[data-group="tasks"]') as HTMLElement;
    expect(within(todo).getByText('정기점검 체크리스트 갱신')).toBeTruthy();
    expect(todo.textContent).toContain('3일 지남');
    expect(within(todo).queryByText('다음 주 할 일')).toBeNull();
    expect([...box.querySelectorAll('.hm-pk-sum span')].map((s) => s.textContent)).toEqual(expect.arrayContaining(['일정 2', '다른 달력 1', '할 일 2']));

    // 달력으로, 할 일 줄로
    fireEvent.click(within(mine).getByRole('button', { name: '달력에서 열기 — AB Z+ 수집 서버 패치 사전 점검과 작업 순서 협의' }));
    await waitFor(() => expect(api.openExternal).toHaveBeenCalledWith('https://www.google.com/calendar/event?eid=ZTE'));
    // 할 일 줄을 누르면 창을 닫고 아래 목록의 그 줄로 간다
    fireEvent.click(within(todo).getByRole('button', { name: '할 일로 가기 — 정기점검 체크리스트 갱신' }));
    expect(screen.queryByTestId('home-day')).toBeNull();
    await waitFor(() => expect(document.querySelector('.is-flash')).not.toBeNull());

    // 닫는 세 가지 — [닫기], Esc, 창 바깥
    fireEvent.click(dayCell(TODAY));
    fireEvent.click(within(preview()).getByRole('button', { name: '닫기 (Esc)' }));
    expect(screen.queryByTestId('home-day')).toBeNull();
    fireEvent.click(dayCell(TODAY));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('home-day')).toBeNull();
    fireEvent.click(dayCell(TODAY));
    fireEvent.mouseDown(preview()); // 창 안을 눌러서는 닫히지 않는다
    expect(screen.queryByTestId('home-day')).not.toBeNull();
    fireEvent.mouseDown(preview().parentElement as HTMLElement);
    expect(screen.queryByTestId('home-day')).toBeNull();
  });

  it('창을 닫지 않고 옆 날로 넘어간다 — ‹ ›, 그 주의 날 줄, ← → 키', async () => {
    const mon = mondayOf(TODAY);
    const { api } = fakeApi({ events: [event('e1', 'MX 주간 미팅', addDays(mon, 2), '14:00', '15:00'), event('e2', '가나스토어 정기점검', addDays(mon, 3), '10:00', '11:00')], tasks: [{ title: '수요일 기한', due: addDays(mon, 2) }] });
    renderHome(api);
    await waitFor(() => expect(dayCell(mon)).not.toBeNull());
    fireEvent.click(dayCell(addDays(mon, 2)));
    const shown = () => preview().getAttribute('data-date');
    expect(shown()).toBe(addDays(mon, 2));
    expect(within(preview()).getByText('MX 주간 미팅')).toBeTruthy();
    // 그 주의 날 줄 — 월~일 일곱, 고른 날이 눌린 모양, 날마다 건수(일정 1 + 할 일 1 = 2)
    const pills = [...preview().querySelectorAll('.hm-pk-d')] as HTMLElement[];
    expect(pills).toHaveLength(7);
    expect(pills.map((x) => x.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false', 'false', 'false', 'false']);
    expect(pills[2].querySelector('i')?.textContent).toBe('2');
    // 오늘의 수에는 기한이 지난 할 일도 든다(DayPreview의 tasks 설명) — 목요일에 돌리면 수요일 기한의 할 일이 오늘(목)에도 세어진다.
    // 전에는 '1'로 고정해 목요일에만 실패했다(2026-11-26 실측, 앱 동작은 그대로).
    expect(pills[3].querySelector('i')?.textContent).toBe(TODAY === addDays(mon, 3) ? '2' : '1');
    expect(pills[0].querySelector('i')).toBeNull(); // 아무것도 없는 날에는 수를 적지 않는다
    // › 로 다음 날
    fireEvent.click(within(preview()).getByRole('button', { name: '뒷 날' }));
    expect(shown()).toBe(addDays(mon, 3));
    expect(within(preview()).getByText('가나스토어 정기점검')).toBeTruthy();
    // ← 키로 두 번 앞
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(shown()).toBe(addDays(mon, 1));
    // 날 줄에서 일요일로
    fireEvent.click([...preview().querySelectorAll('.hm-pk-d')][6] as HTMLElement);
    expect(shown()).toBe(addDays(mon, 6));
    // 띠의 처음에서는 ‹ 가, 끝에서는 › 가 꺼진다
    fireEvent.click(preview().querySelector('.hm-pk-d') as HTMLElement);
    expect(shown()).toBe(mon);
    expect((within(preview()).getByRole('button', { name: '앞 날' }) as HTMLButtonElement).disabled).toBe(true);
    for (let k = 0; k < 13; k++) fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(shown()).toBe(addDays(mon, 13));
    expect((within(preview()).getByRole('button', { name: '뒷 날' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('달력에 쓸 수 있으면 [이 날에 일정 추가]가 그날 날짜로 일정 창을 연다 — 쓸 수 없으면 단추가 없다', async () => {
    const day = addDays(mondayOf(TODAY), 9);
    const ro = fakeApi();
    renderHome(ro.api);
    await waitFor(() => expect(dayCell(day)).not.toBeNull());
    fireEvent.click(dayCell(day));
    expect(within(preview()).queryByRole('button', { name: /이 날에 일정 추가/ })).toBeNull();
    cleanup();

    const rw = fakeApi({ status: { connected: true, canRead: true, canList: true, canWrite: true } });
    renderHome(rw.api);
    await waitFor(() => expect(dayCell(day)).not.toBeNull());
    fireEvent.click(dayCell(day));
    fireEvent.click(within(preview()).getByRole('button', { name: /이 날에 일정 추가/ }));
    // 미리보기는 물러나고 일정 창이 그 날짜로 열린다
    expect(screen.queryByTestId('home-day')).toBeNull();
    await waitFor(() => expect((document.querySelector('input[type="date"]') as HTMLInputElement | null)?.value).toBe(day));
  });

  it('열리면 창이 초점을 받고 Tab은 창 안에서 돈다 — 닫히면 누른 날 칸으로 초점이 돌아온다', async () => {
    const { api } = fakeApi({ events: [{ ...event('e1', 'MX 주간 미팅', TODAY, '14:00', '15:00'), htmlLink: 'https://calendar.google.com/calendar/event?eid=ZTE' }] });
    renderHome(api);
    await waitFor(() => expect(dayCell(TODAY)).not.toBeNull());
    dayCell(TODAY).focus();
    fireEvent.click(dayCell(TODAY));
    expect(document.activeElement).toBe(preview());
    const inside = [...preview().querySelectorAll('button:not([disabled])')] as HTMLElement[];
    // 마지막에서 Tab → 처음으로, 처음에서 Shift+Tab → 마지막으로
    inside.at(-1)?.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(inside[0]);
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(inside.at(-1));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('home-day')).toBeNull();
    expect(document.activeElement).toBe(dayCell(TODAY));
  });

  it('아무것도 없는 날은 없다고 알린다', async () => {
    const { api } = fakeApi();
    renderHome(api);
    await waitFor(() => expect(dayCell(TODAY)).not.toBeNull());
    fireEvent.click(dayCell(addDays(mondayOf(TODAY), 13)));
    expect(preview().textContent).toContain('이 날에는 일정·할 일·Notion 작성이 없습니다.');
  });
});

describe('홈 화면 — Notion (읽기만): 어느 날에 무엇을 썼는가', () => {
  beforeEach(() => store.clear());
  afterEach(() => {
    cleanup();
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });
  const DBS: NotionSource[] = [
    { id: 'ds-meet', name: '회의', url: 'https://www.notion.so/00000000000000000000000000000001' },
    { id: 'ds-support', name: 'SR', url: 'https://www.notion.so/00000000000000000000000000000002' },
  ];
  const at = (date: string, time: string) => new Date(`${date}T${time}:00`).toISOString();
  const page = (id: string, sourceId: string, title: string, created: string, edited = created): NotionPage => ({ id, sourceId, title, createdAt: created, editedAt: edited, url: `https://www.notion.so/${id}` });
  const dayCell = (date: string) => document.querySelector(`.hm-day[data-date="${date}"]`) as HTMLElement;
  const weekLabels = () => [...document.querySelectorAll('.hm-wk-l')].map((x) => x.textContent);
  const YESTERDAY = addDays(TODAY, -1);

  it('키가 없으면 띠는 이번 주·다음 주 그대로이고 Notion을 읽지 않는다', async () => {
    const { api } = fakeApi();
    renderHome(api);
    await screen.findByTestId('home-status');
    await waitFor(() => expect(api.notionStatus).toHaveBeenCalled());
    expect(weekLabels()).toEqual(['이번 주', '다음 주']);
    expect(document.querySelector('.hm-ev.is-notion')).toBeNull();
    expect(screen.queryByTestId('home-notion-status')).toBeNull();
    expect(screen.queryByTestId('home-notion-note')).toBeNull();
    expect(api.notionRecent).not.toHaveBeenCalled();
  });

  it('띠에 지난 주 줄이 붙고, 날 칸에 그날 쓴 페이지가 표지와 함께 나온다 — 날을 누르면 미리보기에서 전부 읽고 연다', async () => {
    const pages = [
      page('s1', 'ds-support', '수집 누락 원인 문의', at(addDays(TODAY, -6), '11:00'), at(TODAY, '00:10')),
      page('s2', 'ds-support', '알림 분류 개선 요청', at(YESTERDAY, '15:30')),
      page('s3', 'ds-support', '에이전트 재기동 절차 문의', at(YESTERDAY, '13:10')),
      page('s4', 'ds-support', '대시보드 권한 문의', at(YESTERDAY, '10:40')),
      page('m1', 'ds-meet', '분기 정리 회의', at(YESTERDAY, '09:00')),
    ];
    const { api } = fakeApi({ notion: { sources: DBS, meetings: 'ds-meet', pages } });
    renderHome(api);
    await waitFor(() => expect(dayCell(YESTERDAY)?.querySelector('.hm-ev.is-notion')).not.toBeNull());
    expect(weekLabels()).toEqual(['지난 주', '이번 주', '다음 주']);
    // 읽는 범위 = 지난 주 월요일부터
    const since = new Date(`${addDays(mondayOf(TODAY), -7)}T00:00:00`).toISOString();
    expect(api.notionRecent).toHaveBeenCalledWith(expect.objectContaining({ sources: ['ds-meet', 'ds-support'], since, loose: true }));
    // 날 칸 — 한 줄: 가장 늦게 쓴 것의 제목과 나머지 수
    const chips = [...dayCell(YESTERDAY).querySelectorAll('.hm-ev.is-notion')];
    expect(chips).toHaveLength(1);
    expect(chips[0].querySelector('b')?.textContent).toBe('알림 분류 개선 요청');
    expect(chips[0].querySelector('em')?.textContent).toBe('+3');
    expect(chips[0].querySelectorAll('.hm-nm')).toHaveLength(1);
    expect(dayCell(YESTERDAY).getAttribute('aria-label')).toContain('Notion 작성 4건');
    // 6일 전에 만들고 오늘 고친 페이지 — 만든 날과 고친 날 두 곳에
    expect(dayCell(TODAY).querySelector('.hm-ev.is-notion b')?.textContent).toBe('수집 누락 원인 문의');
    expect(dayCell(TODAY).querySelector('.hm-ev.is-notion em')).toBeNull(); // 하나뿐이면 수를 붙이지 않는다
    expect(dayCell(addDays(TODAY, -6)).querySelector('.hm-ev.is-notion b')?.textContent).toBe('수집 누락 원인 문의');

    fireEvent.click(dayCell(YESTERDAY));
    const group = screen.getByTestId('home-day').querySelector('[data-group="notion"]') as HTMLElement;
    expect([...group.querySelectorAll('.hm-pk-n b')].map((b) => b.textContent)).toEqual(['알림 분류 개선 요청', '에이전트 재기동 절차 문의', '대시보드 권한 문의', '분기 정리 회의']);
    expect(group.textContent).toContain('SR · 새로 만듦');
    expect(group.textContent).toContain('회의 · 새로 만듦');
    fireEvent.click(within(group).getByRole('button', { name: 'Notion에서 열기 — 대시보드 권한 문의' }));
    await waitFor(() => expect(api.openExternal).toHaveBeenCalledWith('https://www.notion.so/s4'));
    // 오늘 칸의 것은 만든 날이 아니라 고친 날이다 — 창 안에서 다음 날로 넘어가 본다
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('home-day').querySelector('[data-group="notion"]')?.textContent).toContain('SR · 고침');
    expect(screen.getByTestId('home-notion-status').textContent).toContain('Notion 연결됨');
  });

  it('회의록은 만든 시각이 맞는 본인 일정 줄에 이어진다 — 누르면 Notion이 열리고 줄은 펼쳐지지 않는다', async () => {
    const events = [event('e1', 'AB Z+ 현장 지원', TODAY, '10:00', '12:00'), event('e2', 'MX 주간 미팅', TODAY, '14:00', '15:00')];
    const pages = [page('m1', 'ds-meet', '예시 고객사 협의', at(TODAY, '10:05'))];
    const { api } = fakeApi({ events, notion: { sources: DBS, meetings: 'ds-meet', pages } });
    renderHome(api);
    const link = await screen.findByRole('button', { name: 'Notion 회의록 열기 — AB Z+ 현장 지원' });
    expect(screen.queryByRole('button', { name: 'Notion 회의록 열기 — MX 주간 미팅' })).toBeNull();
    fireEvent.click(link);
    await waitFor(() => expect(api.openExternal).toHaveBeenCalledWith('https://www.notion.so/m1'));
    expect(document.querySelector('[data-event="primary/e1"]')?.getAttribute('aria-expanded')).toBe('false');
    // 2주 띠의 그 일정 조각에도 표지가 붙는다
    const chips = [...document.querySelectorAll('.hm-strip .hm-ev:not(.is-notion)')].filter((c) => c.querySelector('.hm-nm'));
    expect(chips.map((c) => c.querySelector('b')?.textContent)).toEqual(['AB Z+ 현장 지원']);
    // 그날 미리보기의 일정 줄에도 회의록 링크가 있다
    fireEvent.click(document.querySelector(`.hm-day[data-date="${TODAY}"]`) as HTMLElement);
    const mine = screen.getByTestId('home-day').querySelector('[data-group="events"]') as HTMLElement;
    expect(within(mine).getAllByRole('button', { name: 'Notion 회의록 열기 — AB Z+ 현장 지원' })).toHaveLength(1);
    // 달력에는 쓰지 않는다
    expect(api.calendarInsert).not.toHaveBeenCalled();
    expect(api.calendarPatch).not.toHaveBeenCalled();
  });

  it('읽지 못하면 까닭과 [다시 읽기] — 홈의 나머지는 그대로 뜬다', async () => {
    const { api } = fakeApi({ tasks: [{ title: '정기점검 체크리스트 갱신', due: TODAY }], notion: { sources: DBS, meetings: 'ds-meet', pages: [], fail: '찾지 못했습니다 — 연결을 더했는지 확인하세요.' } });
    renderHome(api);
    const note = await screen.findByTestId('home-notion-note');
    expect(note.textContent).toContain('Notion을 읽지 못했습니다');
    expect(within(tasksBox()).getByText('정기점검 체크리스트 갱신')).toBeTruthy();
    expect(screen.getByTestId('home-notion-status').textContent).toContain('읽지 못함');
    const before = api.notionRecent.mock.calls.length;
    fireEvent.click(within(note).getByRole('button', { name: '다시 읽기' }));
    await waitFor(() => expect(api.notionRecent.mock.calls.length).toBeGreaterThan(before));
    expect(api.notionRecent.mock.calls.at(-1)?.[0]).toMatchObject({ force: true });
  });

  it('키는 있는데 볼 DB를 고르지 않았으면 고르라고 안내한다', async () => {
    const { api } = fakeApi({ notion: { sources: [], pages: [] } });
    renderHome(api);
    const note = await screen.findByTestId('home-notion-note');
    expect(note.textContent).toContain('볼 DB를 아직 고르지 않았습니다');
    expect(api.notionRecent).not.toHaveBeenCalled();
  });
});

describe('시작 화면 (useDocType)', () => {
  beforeEach(() => store.clear());
  const IDS = DOC_TYPE_MODULES.map((m) => m.id);

  it('홈이 맨 앞에 등록돼 있고, 켜면 늘 홈으로 연다', () => {
    expect(IDS[0]).toBe('home');
    store.set('tb:doc-type', 'email');
    expect(renderHook(() => useDocType(IDS)).result.current.docType).toBe('home');
  });

  it('설정에서 마지막 화면을 고르면 예전처럼 마지막 탭으로 연다', () => {
    store.set('tb:doc-type', 'email');
    act(() => saveStartMode('last'));
    expect(renderHook(() => useDocType(IDS)).result.current.docType).toBe('email');
    // 저장된 탭이 없거나 모르는 값이면 홈
    store.set('tb:doc-type', 'ghost');
    expect(renderHook(() => useDocType(IDS)).result.current.docType).toBe('home');
  });

  it('홈이 없는 목록에서는 예전 규칙 그대로', () => {
    store.set('tb:doc-type', 'email');
    expect(renderHook(() => useDocType(['weekly', 'email'])).result.current.docType).toBe('email');
  });
});

describe('홈 화면 — 아이콘 띠 · 끝낸 일 · 메모 표시 (v0.32.0)', () => {
  let slot: HTMLElement;
  beforeEach(() => {
    store.clear();
    slot = document.createElement('div');
    document.body.append(slot);
  });
  afterEach(() => {
    cleanup();
    slot.remove();
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });

  it('머리 줄에 ⋯ 메뉴가 없고, 그 안에 있던 기능이 아이콘 단추로 늘 보인다 — 숨긴 것이 없으면 까닭을 알린다', async () => {
    const { api } = fakeApi({ tasks: [{ title: '오늘 할 일', due: TODAY }] });
    renderHome(api, null, slot);
    await screen.findByText('오늘 할 일', { selector: 'button' });
    const labels = [...slot.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['할 일 추가', '새로 고침', '무시한 후보·숨긴 일정', '바뀐 기록', 'Google 달력 열기', '저장 폴더 열기']);
    expect(within(slot).queryByLabelText('더보기')).toBeNull();
    const hidden = within(slot).getByRole('button', { name: '무시한 후보·숨긴 일정' });
    expect(hidden.getAttribute('aria-disabled')).toBe('true');
    expect(hidden.title).toContain('숨긴 것이 없습니다');
    fireEvent.click(hidden);
    expect(screen.queryByRole('dialog', { name: /숨긴/ })).toBeNull();
    // 바뀐 기록은 한 번에 열린다(전에는 ⋯ → 바뀐 기록)
    fireEvent.click(within(slot).getByTestId('planner-log-open'));
    expect(await screen.findByTestId('planner-log')).toBeTruthy();
  });

  it('[끝낸 일]은 할 일 구역의 머리에 있다 — 켜면 끝낸 일과 메모 표시가 보이고, 켜 둔 것이 남는다', async () => {
    const { api, state, outside } = fakeApi({ tasks: [{ title: '남은 일', due: TODAY }, { title: '끝낸 일감', note: '주기를 30초로 바꿈.\n하루 지켜봄.' }] });
    outside({ type: 'task.done', id: state().tasks[1].id, done: true });
    renderHome(api, null, slot);
    await screen.findByText('남은 일', { selector: 'button' });
    const section = screen.getByTestId('home-task-section');
    expect(screen.getByTestId('home-task-section')).toBe(section);
    const toggle = within(section).getByRole('button', { name: '끝낸 일 보기' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.textContent).toBe('끝낸 일 1');
    expect(tasksBox().querySelector('[data-bucket="done"]')).toBeNull();
    expect(within(tasksBox()).queryByText('끝낸 일감')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    const done = tasksBox().querySelector('[data-bucket="done"]') as HTMLElement;
    expect(within(done).getByText('끝낸 일감')).toBeTruthy();
    // 메모가 있는 줄에만 표시가 붙는다 — 올리면 앞부분이 보이고(title), 누르면 아래로 펼쳐 전부 보인다
    const memo = within(done).getByRole('button', { name: '끝낸 일감 — 메모 보기' });
    expect(memo.title).toBe('메모 — 주기를 30초로 바꿈.\n하루 지켜봄.');
    expect(tasksBox().querySelectorAll('.hm-memo')).toHaveLength(1);
    fireEvent.click(memo);
    expect((within(done).getByRole('textbox', { name: /메모/ }) as HTMLTextAreaElement).value).toBe('주기를 30초로 바꿈.\n하루 지켜봄.');

    // 화면을 떠났다 돌아와도 켜져 있다
    cleanup();
    renderHome(api, null, slot);
    await screen.findByText('남은 일', { selector: 'button' });
    expect(within(screen.getByTestId('home-task-section')).getByRole('button', { name: '끝낸 일 보기' }).getAttribute('aria-pressed')).toBe('true');
    expect(await within(tasksBox()).findByText('끝낸 일감')).toBeTruthy();
    // 다시 누르면 접히고, 그것도 남는다
    fireEvent.click(within(screen.getByTestId('home-task-section')).getByRole('button', { name: '끝낸 일 보기' }));
    expect(within(tasksBox()).queryByText('끝낸 일감')).toBeNull();
    expect(store.get('tb:home-done')).toBe('0');
  });
});

// 2026-12-11 — "직접 추가한 할 일을 일지에 넣으면 직접 입력으로만 나온다": 기록한 블록과 할 일을 서로 잇는다
describe('홈 화면 — 직접 더한 할 일을 일지에 기록하면 서로 이어진다 (v0.34.1)', () => {
  let slot: HTMLElement;
  beforeEach(() => {
    store.clear();
    slot = document.createElement('div');
    document.body.append(slot);
  });
  afterEach(() => {
    cleanup();
    slot.remove();
    (window as unknown as { reportApi: unknown }).reportApi = undefined;
  });
  const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  const rowOf = (id: string) => tasksBox().querySelector(`[data-task="${id}"]`) as HTMLElement;

  it('끝낸 뒤 [오늘 일지에 기록] → [완료만 기록] — 할 일 줄에 `일지 M/D ↗`가 생기고, 누르면 방금 적은 블록으로 간다', async () => {
    store.set('tb:home-done', '1'); // 끝낸 일을 펴 둔다 — 끝낸 줄에서 확인한다
    const { api, state } = fakeApi({ tasks: [{ title: '남은 일', due: TODAY }, { title: '체크리스트 갱신' }] });
    const files: Record<string, string> = {};
    api.worklogCreate.mockImplementation(async (req: { date: string; title: string; text: string }) => {
      const name = `[${req.date}] ${req.title}.txt`;
      files[name] = req.text;
      return { ok: true as const, name, mtimeMs: 1, size: 1 };
    });
    const { navigate } = renderHome(api, null, slot);
    await within(await screen.findByTestId('home-tasks')).findByText('체크리스트 갱신');
    const id = state().tasks[1].id;
    // 직접 더한 할 일에는 출처를 적지 않는다(v0.35.0) — 갈 곳이 없는 표시다
    expect(within(rowOf(id)).queryByRole('button', { name: /^일지 / })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /체크리스트 갱신 — 끝냄으로/ }));
    await waitFor(() => expect(state().tasks[1].doneAt).not.toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: '오늘 일지에 기록' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByTestId('tasklog-plain'));

    const name = `[${TODAY}] 체크리스트 갱신.txt`;
    await waitFor(() => expect(state().tasks[1].origin.kind).toBe('worklog'));
    expect(files[name]).toBe(`[${TODAY}] 체크리스트 갱신\n\n■ 체크리스트 갱신\n\n▶ 처리 완료\n`);
    const anchor = { folder: FOLDER, name, date: TODAY, caseKey: '체크리스트갱신', nth: 0, line: 3, title: '체크리스트 갱신', source: '' };
    expect(state().tasks[1]).toMatchObject({ title: '체크리스트 갱신', origin: { kind: 'worklog', anchor } });
    expect(state().tasks[1].doneAt).not.toBeNull(); // 끝낸 것은 그대로다
    expect(state().tasks[0].origin).toEqual({ kind: 'manual' }); // 다른 할 일은 건드리지 않는다

    // 줄의 출처가 누를 수 있는 일지 링크가 됐다
    fireEvent.click(await within(rowOf(id)).findByRole('button', { name: new RegExp(`^일지 ${md(TODAY)}`) }));
    expect(navigate).toHaveBeenLastCalledWith('worklog', { kind: 'worklog-open', anchor });
    // 알림에서도 바로 간다
    navigate.mockClear();
    expect((await screen.findByText(/오늘 일지를 만들어 기록했습니다: .* — 이 할 일과 이었습니다/)).textContent).toContain(name);
    fireEvent.click(screen.getByRole('button', { name: '일지에서 보기' }));
    expect(navigate).toHaveBeenCalledWith('worklog', { kind: 'worklog-open', anchor });

    // 바뀐 기록에 한 줄로 남고, 되돌리면 이음이 풀린다
    fireEvent.click(within(slot).getByTestId('planner-log-open'));
    const logBox = await screen.findByTestId('planner-log');
    await waitFor(() => expect(logBox.textContent).toContain('일지에 이음'));
    const entries = (await api.plannerLog()).entries;
    expect(entries[0]).toMatchObject({ op: 'task.link', id });
  });

  it('남은 할 일: 펼친 상자의 [일지에 기록]에서 블록을 만들어 넣어도 이어진다 — 같은 제목의 사안이 그날 일지에 이미 있으면 그 블록 안에 덧붙고 그 블록을 가리킨다 (v0.40.1)', async () => {
    const { api, state } = fakeApi({ tasks: [{ title: '체크리스트 갱신', client: 'AB Z+' }] });
    const name = `[${TODAY}] 오늘 작업.txt`;
    const files: Record<string, string> = { [name]: `[${TODAY}] 오늘 작업\n\n■ 체크리스트 갱신\n▶ 항목 정리\n` };
    api.worklogList.mockImplementation(async () => ({ ok: true as const, files: [{ folder: FOLDER, name, date: TODAY, title: '오늘 작업', size: 1, mtimeMs: 1 }] as never[] }));
    api.worklogRead.mockImplementation(async () => ({ ok: true as const, text: files[name], mtimeMs: 1, size: 1, bom: false, crlf: false, legacyEncoding: false }));
    api.worklogSave.mockImplementation(async (req: { name: string; text: string; base: string }) => {
      if (files[req.name] !== req.base) return { ok: false as const, code: 'changed' as const, disk: files[req.name], mtimeMs: 2, size: 1 };
      files[req.name] = req.text;
      return { ok: true as const, mtimeMs: 2, size: 1 };
    });
    api.worklogRename.mockImplementation(async (req: { name: string; title: string }) => {
      const next = `[${TODAY}] ${req.title}.txt`;
      files[next] = files[req.name];
      delete files[req.name];
      return { ok: true as const, name: next };
    });
    Object.assign(api, {
      aiComplete: vi.fn(async () => ({
        ok: true as const,
        json: { summary: '점검 항목 정리', notes: [], acts: [{ text: '점검 항목 3개 고쳐 반영', facts: [], }], deliverables: [], questions: [] },
        model: 'claude-opus-5-5',
        usage: { input: 100, output: 50, cacheRead: 0 },
        fallbackUsed: false,
        ms: 10,
      })),
      aiCancel: vi.fn(async () => ({ ok: true })),
      onAiProgress: vi.fn(() => () => {}),
    });
    renderHome(api);
    fireEvent.click(await within(await screen.findByTestId('home-tasks')).findByText('체크리스트 갱신', { selector: 'button' }));
    fireEvent.click(await screen.findByRole('button', { name: '일지에 기록' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/일지에 넣으면 그 블록이 이 할 일과 이어집니다/)).toBeTruthy();
    fireEvent.change(within(dialog).getByPlaceholderText(/제조사지원 회신 받아/), { target: { value: '점검 항목 3개 고쳐 반영함' } });
    await act(async () => (within(dialog).getByTestId('ai-run') as HTMLButtonElement).click());
    const put = await within(dialog).findByRole('button', { name: '오늘 일지에 넣기' });
    await act(async () => put.click());

    await waitFor(() => expect(state().tasks[0].origin.kind).toBe('worklog'));
    // 그 작업의 요약은 첫 줄 제목과 파일 이름 끝에 더한다 — 이음은 바뀐 이름을 가리킨다
    const renamed = `[${TODAY}] 오늘 작업, 점검 항목 정리.txt`;
    expect(files).toEqual({ [renamed]: `[${TODAY}] 오늘 작업, 점검 항목 정리\n\n■ 체크리스트 갱신\n▶ 항목 정리\n\n▶ 점검 항목 3개 고쳐 반영\n` });
    // ■ 줄은 하나 — 있던 블록 안에 덧붙었고, 이음은 그 블록을 가리킨다
    expect(state().tasks[0]).toMatchObject({ doneAt: null, origin: { kind: 'worklog', anchor: { folder: FOLDER, name: renamed, date: TODAY, nth: 0, line: 3, title: '체크리스트 갱신' } } });
    const id = state().tasks[0].id;
    await waitFor(() => expect(within(rowOf(id)).getByRole('button', { name: new RegExp(`^일지 ${md(TODAY)}`) })).toBeTruthy());
    expect(await screen.findByText(/오늘 일지의 그 사안에 덧붙였습니다: .* — 이 할 일과 이었습니다/)).toBeTruthy();
  });

  it('이미 일지 사안에서 온 할 일은 기록해도 가리키던 사안을 그대로 둔다', async () => {
    const anchor = { folder: FOLDER, name: `[${addDays(TODAY, -5)}] 점검.txt`, date: addDays(TODAY, -5), caseKey: '수집누락원인문의', nth: 0, line: 3, title: '수집 누락 원인 문의', source: '홍길동/메일' };
    const { api, state, outside } = fakeApi({ tasks: [{ title: '남은 일', due: TODAY }, { title: '수집 누락 원인 문의', origin: { kind: 'worklog', anchor } }] });
    outside({ type: 'task.done', id: state().tasks[1].id, done: true });
    api.worklogCreate.mockImplementation(async (req: { date: string; title: string }) => ({ ok: true as const, name: `[${req.date}] ${req.title}.txt`, mtimeMs: 1, size: 1 }));
    store.set('tb:home-done', '1');
    renderHome(api);
    const id = state().tasks[1].id;
    await waitFor(() => expect(rowOf(id)).toBeTruthy());
    fireEvent.click(within(rowOf(id)).getByText('수집 누락 원인 문의', { selector: 'button' }));
    fireEvent.click(await screen.findByRole('button', { name: '일지에 기록' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByTestId('tasklog-plain'));
    const toastLine = await screen.findByText(/오늘 일지를 만들어 기록했습니다/);
    expect(toastLine.textContent).not.toContain('이었습니다');
    expect(state().tasks[1].origin).toEqual({ kind: 'worklog', anchor });
    expect((await api.plannerLog()).entries.some((e) => e.op === 'task.link')).toBe(false);
  });

  it('일지의 "끝낸 할 일" 표지에서 넘어오면 끝낸 일을 펴서 그 줄로 간다 — 켜 둔 것으로 적어 두지는 않는다', async () => {
    const anchor = { folder: FOLDER, name: `[${TODAY}] 체크리스트 갱신.txt`, date: TODAY, caseKey: '체크리스트갱신', nth: 0, line: 3, title: '체크리스트 갱신', source: '' };
    const { api, state, outside } = fakeApi({ tasks: [{ title: '남은 일', due: TODAY }, { title: '체크리스트 갱신', origin: { kind: 'worklog', anchor } }] });
    const [open, done] = state().tasks.map((t) => t.id);
    outside({ type: 'task.done', id: done, done: true });
    const proto = Element.prototype as unknown as { scrollIntoView?: (o?: unknown) => void };
    const orig = proto.scrollIntoView;
    const went: string[] = [];
    proto.scrollIntoView = function (this: Element) {
      went.push(this.getAttribute('data-task') ?? '');
    };
    try {
      // 남은 할 일로 넘어올 때는 끝낸 일을 펴지 않는다
      renderHome(api, { kind: 'home-focus', taskId: open });
      await waitFor(() => expect(went).toContain(open), { timeout: 3000 });
      expect(tasksBox().querySelector('[data-bucket="done"]')).toBeNull();
      cleanup();

      renderHome(api, { kind: 'home-focus', taskId: done });
      await waitFor(() => expect(went).toContain(done), { timeout: 3000 });
      expect(within(tasksBox().querySelector('[data-bucket="done"]') as HTMLElement).getByText('체크리스트 갱신')).toBeTruthy();
      expect(within(screen.getByTestId('home-task-section')).getByRole('button', { name: '끝낸 일 보기' }).getAttribute('aria-pressed')).toBe('true');
      expect(store.get('tb:home-done')).toBeUndefined();
    } finally {
      proto.scrollIntoView = orig;
    }
  });
});
