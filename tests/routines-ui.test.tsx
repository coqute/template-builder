/**
 * 루틴 화면 — 홈에 보이는 루틴(브리핑 · 확인할 것 · 돌지 않은 루틴)과 루틴 화면. 값은 모두 합성이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { Toaster } from 'sonner';
import { DocTypeHostProvider, type DocIntent, type DocTypeHostValue } from '../src/doctypes/DocTypeHost';
import { routinesModule } from '../src/doctypes/routines';
import { emptyState } from '../src/planner/ops';
import type { PlannerOp } from '../src/planner/types';
import { sampleRoutines } from '../src/routines/api';
import { BriefingFull, BriefingToggle, HomeInbox, RoutineTrouble, useHomeRoutines } from '../src/routines/HomeBoard';
import { applyRoutineOp, finishRun, startRun } from '../src/routines/model';
import { briefingPlan, parseReport } from '../src/routines/Report';
import type { RoutineOp, RoutineState } from '../src/routines/types';
import { useRoutines } from '../src/routines/useRoutines';

/** 화요일 낮 — 브리핑은 오늘, 작업 기록·주간보고는 어제 */
const NOW = new Date(2026, 10, 24, 12, 0);

function fakeApi(state: RoutineState, files: Record<string, string> = {}) {
  let cur = state;
  let stamp = 1;
  const api = {
    routinesGet: vi.fn(async () => ({ ok: true as const, state: cur })),
    routinesStat: vi.fn(async () => ({ ok: true as const, mtimeMs: stamp })),
    routinesApply: vi.fn(async (op: RoutineOp) => {
      cur = applyRoutineOp(cur, op, new Date());
      stamp++;
      return { ok: true as const, state: cur };
    }),
    routinesOpenGuide: vi.fn(async () => ({ ok: true })),
    readPath: vi.fn(async (p: string) => (files[p] === undefined ? { ok: false as const, error: '없음' } : { ok: true as const, content: files[p] })),
  };
  return { api, now: () => cur };
}

const use = (api: unknown) => ((window as unknown as { reportApi: unknown }).reportApi = api);

function Board({ applyTask, navigate }: { applyTask: (op: PlannerOp) => Promise<boolean>; navigate: (d: string, i?: DocIntent) => void }) {
  const r = useRoutines();
  const h = useHomeRoutines(r);
  const [open, setOpen] = useState(false);
  const none = () => undefined;
  return (
    <>
      <BriefingToggle h={h} open={open} onToggle={() => setOpen(!open)} />
      {open && <BriefingFull h={h} />}
      <RoutineTrouble h={h} navigate={navigate} />
      <HomeInbox h={h} r={r} today="2026-11-24" candidates={[]} dim={false} events={[]} onEventsAck={none} changed={[]} onChangedLog={none} onChangedAck={none} applyTask={applyTask} promote={none} ignoreCandidate={none} openOrigin={none} navigate={navigate} />
    </>
  );
}
function renderBoard(state: RoutineState, files?: Record<string, string>) {
  const f = fakeApi(state, files);
  use(f.api);
  const applyTask = vi.fn(async (_op: PlannerOp) => true);
  const navigate = vi.fn();
  render(
    <>
      <Board applyTask={applyTask} navigate={navigate} />
      <Toaster />
    </>,
  );
  return { ...f, applyTask, navigate };
}
const ask = (title: RegExp) => screen.getByText(title).closest<HTMLElement>('[data-ask]')!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (window as unknown as { reportApi?: unknown }).reportApi;
});

describe('홈의 루틴 구역', () => {
  it('브리핑 전문은 눌러야 펴지고, 첫 제목은 머리의 한 문장과 같아 되풀이하지 않는다', async () => {
    renderBoard(sampleRoutines(NOW));
    const toggle = await screen.findByTestId('briefing-toggle');
    expect(toggle.textContent).toBe('브리핑 전문');
    expect(screen.queryByTestId('routine-briefing')).toBeNull();
    fireEvent.click(toggle);
    const box = screen.getByTestId('routine-briefing');
    expect(within(box).queryByText(/먼저 할 것/)).toBeNull();
    expect(within(box).getByText('알림 분류 개선 요청 회신')).toBeTruthy();
    expect(toggle.textContent).toBe('브리핑 접기');
    fireEvent.click(toggle);
    expect(screen.queryByTestId('routine-briefing')).toBeNull();
  });

  it('[할 일로]는 할 일을 만들고 물음을 닫으며, 되돌리면 둘 다 되돌아온다', async () => {
    const { applyTask, now } = renderBoard(sampleRoutines(NOW));
    await screen.findByTestId('home-inbox');
    fireEvent.click(within(ask(/점검을 어제/)).getByText('할 일로'));
    await waitFor(() => expect(screen.queryByText(/점검을 어제/)).toBeNull());
    const op = applyTask.mock.calls[0][0] as Extract<PlannerOp, { type: 'task.add' }>;
    expect(op.draft).toMatchObject({ title: '예시IT 점검 결과를 일지에 적기', client: '예시IT', who: '홍길동', origin: { kind: 'worklog' } });
    expect(now().asks[0].closed).toMatchObject({ how: 'task', taskId: op.id });
    const undo = await waitFor(() => {
      const b = document.querySelector<HTMLButtonElement>('[data-sonner-toast] button[data-action]');
      if (!b) throw new Error('되돌리기가 없다');
      return b;
    });
    fireEvent.click(undo);
    await waitFor(() => expect(screen.getByText(/점검을 어제/)).toBeTruthy());
    expect(applyTask).toHaveBeenLastCalledWith({ type: 'task.remove', id: op.id });
  });

  it('할 일을 만들지 못하면 물음을 닫지 않는다', async () => {
    const { applyTask, now } = renderBoard(sampleRoutines(NOW));
    applyTask.mockResolvedValue(false);
    await screen.findByTestId('home-inbox');
    fireEvent.click(within(ask(/점검을 어제/)).getByText('할 일로'));
    await waitFor(() => expect(applyTask).toHaveBeenCalled());
    expect(now().asks.every((a) => !a.closed)).toBe(true);
  });

  it('[무시]는 닫기만 하고, [일지 열기]는 이어진 사안이 있을 때만 있다', async () => {
    const { applyTask, navigate, now } = renderBoard(sampleRoutines(NOW));
    await screen.findByTestId('home-inbox');
    expect(within(ask(/견적/)).queryByText('일지 열기')).toBeNull();
    fireEvent.click(within(ask(/점검을 어제/)).getByText('일지 열기'));
    expect(navigate).toHaveBeenCalledWith('worklog', expect.objectContaining({ kind: 'worklog-open' }));
    fireEvent.click(within(ask(/견적/)).getByText('무시'));
    await waitFor(() => expect(now().asks[1].closed?.how).toBe('ignore'));
    expect(applyTask).not.toHaveBeenCalled();
  });

  it('주간보고 초안은 그 자리에서 다시 검사하고, 열면 본 것으로 친다', async () => {
    const path = 'C:/reports/예시-주간보고.md';
    const { navigate, now } = renderBoard(sampleRoutines(NOW), { [path]: '@PREV 2026-11-16 ~ 2026-11-22\n\n# 2026-11-16(월)\n' });
    const row = await screen.findByTestId('routine-weekly');
    await waitFor(() => expect(within(row).getByText(/고칠 것 \d+건/)).toBeTruthy());
    fireEvent.click(within(row).getByText('주간보고 열기'));
    expect(navigate).toHaveBeenCalledWith('weekly', { kind: 'weekly-file', path });
    await waitFor(() => expect(now().runs.find((r) => r.id === 'r1')?.seenAt).toBeTruthy());
  });

  it('돌지 않은 루틴은 붉은 줄로, 보일 것이 없으면 구역을 그리지 않는다', async () => {
    vi.setSystemTime(new Date(2026, 10, 25, 9, 30)); // 이튿날 — 브리핑이 돌지 않았다
    renderBoard(sampleRoutines(NOW));
    expect((await screen.findAllByTestId('routine-trouble')).map((x) => x.querySelector('span')?.textContent)).toEqual([
      '아침 브리핑 — 오늘 09:00에 돌지 않았습니다. Claude 앱이 켜져 있는지 확인하세요.',
      '작업 기록 — 어제 17:20에 돌지 않았습니다. Claude 앱이 켜져 있는지 확인하세요.',
    ]);
    expect(screen.queryByTestId('briefing-toggle')).toBeNull();
    cleanup();
    const empty = fakeApi({ version: 1, rev: 0, routines: [], runs: [], asks: [] });
    use(empty.api);
    const { container } = render(<Board applyTask={async () => true} navigate={() => undefined} />);
    await waitFor(() => expect(empty.api.routinesGet).toHaveBeenCalled());
    expect(container.innerHTML).toBe('');
  });

  it('루틴 통로가 없는 앱(옛 preload)에서도 홈이 그대로 뜬다', () => {
    use({ plannerGet: async () => ({ ok: true, state: emptyState(), path: '' }) });
    const { container } = render(<Board applyTask={async () => true} navigate={() => undefined} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('루틴 화면', () => {
  function renderScreen(state: RoutineState, intent: DocIntent | null = null) {
    const f = fakeApi(state);
    use(f.api);
    const Workspace = routinesModule.Workspace as React.ComponentType;
    function Host() {
      const [cur, setCur] = useState(intent);
      const clearIntent = useCallback(() => setCur(null), []);
      const host = { toolbarSlot: null, registerHandlers: () => () => undefined, navigate: vi.fn(), intent: cur, clearIntent, reportLog: vi.fn(), reportWeekly: vi.fn() } as DocTypeHostValue;
      return (
        <DocTypeHostProvider value={host}>
          <Workspace />
        </DocTypeHostProvider>
      );
    }
    render(<Host />);
    return f;
  }
  const row = (id: string) => document.querySelector<HTMLElement>(`[data-routine="${id}"]`)!;

  it('루틴마다 상태와 마지막·다음 실행을 보이고, 고르면 보고 전문과 물음의 처리를 보인다', async () => {
    const { api, now } = renderScreen(sampleRoutines(NOW));
    await screen.findByTestId('routines');
    expect(row('morning').textContent).toContain('정상');
    expect(row('morning').textContent).toContain('다음 내일 09:00');
    expect(row('worklog').textContent).toContain('마지막 어제 17:24');
    fireEvent.click(row('worklog'));
    const report = await screen.findByTestId('routine-report');
    expect(within(report).getByRole('table')).toBeTruthy();
    expect(within(report).getAllByText('홈에서 답을 기다리는 중')).toHaveLength(2);
    // 전문을 폈으면 본 것이다
    await waitFor(() => expect(now().runs.find((r) => r.id === 'r2')?.seenAt).toBeTruthy());
    fireEvent.click(screen.getByText('지침 열기'));
    expect(api.routinesOpenGuide).toHaveBeenCalledWith('worklog');
  });

  it('홈에서 고른 실행을 펴고, 지난 실행을 고를 수 있다', async () => {
    let s = startRun(sampleRoutines(NOW), { id: 'r9', routine: 'worklog' }, new Date(2026, 10, 24, 11, 0));
    s = finishRun(s, { run: 'r9', status: 'failed', headline: '메일을 읽지 못함', report: '다시 돌려 주세요' }, new Date(2026, 10, 24, 11, 1), () => 'q9').state;
    renderScreen(s, { kind: 'routine-open', routine: 'worklog', run: 'r2' });
    await waitFor(() => expect((screen.getByLabelText('지난 실행') as HTMLSelectElement).value).toBe('r2'));
    fireEvent.change(screen.getByLabelText('지난 실행'), { target: { value: 'r9' } });
    expect((await screen.findByTestId('routine-report')).textContent).toContain('다시 돌려 주세요');
  });
});

describe('보고 글', () => {
  it('브리핑의 번호 목록에서 할 일 제목별 할 동작을 뽑는다 — 아래 줄도, 아래 목록도', () => {
    const md = '**먼저 할 것: 가**\n\n1. **가  나** (홍길동)\n   `옵션`을 켜고 **확인** → 기록\n   결과 회신\n2. **다** (예시IT)\n   - 하나\n   - 둘 → 셋\n3. **동작 없음** (예시IT)\n\n**오늘 일정**\n- **회의** 14:00';
    const plan = briefingPlan(md);
    // 화살표로 이은 할 동작은 하나씩 가른다 — 홈이 한 줄에 하나씩 그린다. `코드` 표시는 남긴다
    expect([...plan.steps]).toEqual([
      ['가 나', ['`옵션`을 켜고 확인', '기록', '결과 회신']],
      ['다', ['하나', '둘', '셋']],
    ]);
    // 차례에는 할 동작이 없는 할 일도 든다
    expect(plan.order).toEqual(['가 나', '다', '동작 없음']);
    expect(briefingPlan('')).toEqual({ order: [], steps: new Map() });
  });


  it('제목·굵은 한 줄은 제목으로, 이어진 줄은 줄바꿈을 지키고, 코드 안은 건드리지 않는다', () => {
    const parts = parseReport('# 결과\n앞줄\n뒷줄\n\n1. **할 일** (요청자)\n   할 동작\n\n**남은 일**\n```\n# 주석\nb\n```');
    expect(parts.map((p) => ('head' in p ? p.head : p.blocks.map((b) => b.kind).join()))).toEqual(['결과', 'p,list', '남은 일', 'code']);
    const blocks = (parts[1] as { blocks: Array<{ text?: string; items?: Array<{ text: string }> }> }).blocks;
    expect(blocks[0].text?.split('\u0001').map((x) => x.trim())).toEqual(['앞줄', '뒷줄']);
    expect(blocks[1].items?.[0].text.split('\u0001').map((x) => x.trim())).toEqual(['**할 일** (요청자)', '할 동작']);
    expect((parts[3] as { blocks: Array<{ text?: string }> }).blocks[0].text).toBe('# 주석\nb');
  });
});
