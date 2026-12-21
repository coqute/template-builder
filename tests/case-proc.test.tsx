/**
 * 사안 ↔ 확인 절차 (v0.40.0) — 가까운 유형을 어떻게 추리는가, 무엇만 저장하는가, AI에 무엇을 보내는가,
 * 모아 보기 창과 확인 절차 화면에서 무엇이 보이는가. 값은 모두 합성이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AiCompleteRequest, AiCompleteResult } from '../electron/ai-types';
import type { WorklogFileText } from '../electron/worklog-types';
import { planProcPick, procCatalog, procPickSchema, readProcPick, type ProcPickInput } from '../src/ai/procPick';
import type { OkResult } from '../src/ai/result';
import { DocTypeHostProvider, type DocIntent, type DocTypeHostValue } from '../src/doctypes/DocTypeHost';
import { manualModule } from '../src/doctypes/manual';
import { SAMPLE_MANUAL } from '../src/manual/api';
import { CLEAR, findProc, pickProc, procTypes, rankProcs, typeKey, typeLabel, type ProcHit, type ProcType } from '../src/manual/match';
import { parseManual } from '../src/manual/parse';
import { forgetProcTypes } from '../src/manual/useProcs';
import type { PlannerApi } from '../src/planner/api';
import { caseQuery, entriesIn, indexCases, mailLabel, procKeys, refKey, type CaseQuery } from '../src/planner/caseMail';
import { CaseWindow } from '../src/planner/components/CaseWindow';
import { applyOp, emptyState, normalizeState, undoOps } from '../src/planner/ops';
import type { MailSearchRequest, MailThreadInfo, PlannerLogEntry, PlannerOp, PlannerState } from '../src/planner/types';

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

/** 합성 매뉴얼 — 미리보기의 두 편에 알림 한 편을 더한다. 유형 번호: T1 설치 후… · T2 일부 지표… · T3 서버가… · T4 임계치… · T5 알림이 너무… */
const ALERT = {
  name: '03-알림.md',
  text: [
    '# 알림 — 이벤트 알림',
    '',
    '## 문의 유형별 첫 확인',
    '',
    '### 임계치를 넘었는데 알림이 안 옴 (약 12건)',
    '- **핵심 확인**: 이벤트 기록에 발생이 남았는지 · 수신 설정',
    '- **핵심 질문**: 알림을 받는 사람과 수단',
    '- **핵심 갈래**:',
    '  - 발생 기록 없음 → 이벤트 조건 확인',
    '  - 발생은 있음 → 수신 설정 확인',
    '- **핵심 원인**: 수신 대상에서 빠짐',
    '- **문의 낱말**: 문자 미수신 · 메신저 누락',
    '- **첫 회신 문장**: "혹시 알림을 받지 못한 시각을 알려주실 수 있는 지 문의드립니다."',
    '',
    '### 알림이 너무 많이 옴',
    '- **핵심 확인**: 반복 알림 간격',
    '- **핵심 원인**: 해소 조건이 없음',
  ].join('\n'),
};
const MANUAL = [...SAMPLE_MANUAL, ALERT];
const TYPES = procTypes(MANUAL.map((f) => parseManual(f.name, f.text)));
const [INSTALL, , , ALERT_MISS, ALERT_MANY] = TYPES;

describe('가까운 유형 추리기', () => {
  it('이름표 줄이 있는 유형만 유형이다 — 제목 끝의 건수 표기는 이름에서 뗀다', () => {
    expect(TYPES.map((t) => `${t.file} / ${typeLabel(t.type)}`)).toEqual([
      '01-앱.md / 설치 후 에이전트가 목록에 안 보임',
      '01-앱.md / 일부 지표만 안 보임',
      '02-서버.md / 서버가 목록에 안 보임',
      '03-알림.md / 임계치를 넘었는데 알림이 안 옴',
      '03-알림.md / 알림이 너무 많이 옴',
    ]);
    expect(ALERT_MISS.type).toContain('(약 12건)');
    expect(ALERT_MISS.alias).toEqual(['문자 미수신', '메신저 누락']);
    expect(ALERT_MISS.core.branches).toHaveLength(2);
  });

  it('제목의 낱말이 겹치는 유형이 앞에 온다 — 조사가 붙은 꼴과 `문의 낱말` 줄의 말도 알아본다', () => {
    const top = (title: string, body = '') => rankProcs({ title, body }, TYPES)[0]?.proc;
    expect(top('설치한 에이전트가 목록에서 보이지 않음')).toBe(INSTALL);
    expect(top('임계치 초과인데 알림을 못 받음')).toBe(ALERT_MISS);
    expect(top('문자 미수신 건')).toBe(ALERT_MISS);
    expect(top('담당자 변경', '반복 알림 간격을 줄여 달라는 요청')).toBe(ALERT_MANY);
    expect(rankProcs({ title: '정기 방문' }, TYPES)).toEqual([]);
    expect(rankProcs({ title: '' }, TYPES)).toEqual([]);
  });

  it('1위가 뚜렷이 앞설 때만 펴 보인다 — 나머지는 후보 셋까지', () => {
    const hit = (proc: ProcType, score: number, own: number): ProcHit => ({ proc, score, own });
    const clear = pickProc([hit(TYPES[0], 40, CLEAR.own), hit(TYPES[1], 40 - CLEAR.lead, 10), hit(TYPES[2], 9, 9), hit(TYPES[3], 8, 8), hit(TYPES[4], 8, 8)]);
    expect(clear.top?.proc).toBe(TYPES[0]);
    expect(clear.near.map((h) => h.proc)).toEqual([TYPES[1], TYPES[2], TYPES[3]]);
    // 2위와 붙어 있거나, 솔루션만 맞아 유형의 몫이 낮으면 뚜렷하지 않다
    expect(pickProc([hit(TYPES[0], 40, 30), hit(TYPES[1], 40 - CLEAR.lead + 1, 10)]).top).toBeNull();
    expect(pickProc([hit(TYPES[0], 40, CLEAR.own - 1)]).top).toBeNull();
    expect(pickProc([hit(TYPES[0], CLEAR.near - 1, 3)])).toEqual({ top: null, near: [] });
  });

  it('이은 절차는 파일 이름과 유형 제목으로 다시 찾는다 — 건수 표기나 띄어쓰기가 바뀌어도 따라간다', () => {
    expect(findProc(TYPES, { file: ALERT.name, type: ALERT_MISS.type })).toBe(ALERT_MISS);
    expect(findProc(TYPES, { file: ALERT.name, type: '임계치를 넘었는데  알림이 안 옴 (약 30건)' })).toBe(ALERT_MISS);
    expect(findProc(TYPES, { file: '01-앱.md', type: ALERT_MISS.type })).toBeNull();
    expect(findProc(TYPES, { file: ALERT.name, type: '없는 유형' })).toBeNull();
    expect(typeKey('A b (약 3건)')).toBe('ab');
  });
});

// ── 저장 ────────────────────────────────────────────────────────────────────

const FOLDER = '점검 일지';
const log = (date: string, body: string): WorklogFileText => {
  const text = `[${date}] 점검\n\n${body}\n`;
  return { folder: FOLDER, name: `[${date}] 점검.txt`, date, title: '점검', size: text.length, mtimeMs: 1, text };
};
const FILES = [log('2026-11-04', '■ (김철수/메일) 설치한 에이전트가 목록에서 보이지 않는 문의\n※ 어제 설치한 서버 두 대\n▶ 기동 로그 요청\n\n■ (이영희/유선) 정기 방문 일정 협의\n▶ 일정 안내')];
const index = indexCases(FILES);
const query = (n = 0): CaseQuery => caseQuery(index, entriesIn(FILES[0], FILES[0].text)[n]);
const CTX = { now: '', today: '2026-11-05', by: 'app' as const, newId: () => 't_1' };

describe('사안에 이은 절차', () => {
  it('사안 하나에 하나만 남는다 — 다시 이으면 바뀌고, 없음으로 정한 것과 거둔 것을 가른다', () => {
    const q = query();
    let state = emptyState();
    const put = (op: PlannerOp): PlannerLogEntry => {
      const r = applyOp(state, op, CTX);
      state = r.state;
      return r.log as PlannerLogEntry;
    };
    put({ type: 'proc.link', proc: { ...q.ref, file: INSTALL.file, type: INSTALL.type }, to: 'on' });
    const changed = put({ type: 'proc.link', proc: { ...q.ref, file: ALERT.name, type: ALERT_MISS.type, by: 'ai' }, to: 'on' });
    expect(state.procs).toEqual([{ ...q.ref, file: ALERT.name, type: ALERT_MISS.type, by: 'ai' }]);
    // 저장했다 읽어도 같다
    expect(normalizeState(JSON.parse(JSON.stringify(state))).procs).toEqual(state.procs);
    put({ type: 'proc.link', proc: { ...q.ref, by: 'ai' }, to: 'none' });
    expect(state.procs).toEqual([{ ...q.ref, file: '', type: '', by: 'ai' }]);
    expect(procKeys(state.procs).size).toBe(0);
    put({ type: 'proc.link', proc: q.ref, to: 'auto' });
    expect(state.procs).toEqual([]);
    // 되돌리면 그 전의 이음으로
    for (const op of undoOps(changed) ?? []) put(op);
    expect(state.procs).toEqual([{ ...q.ref, file: INSTALL.file, type: INSTALL.type }]);
    expect(procKeys(state.procs).has(refKey(q.ref))).toBe(true);
    expect(procKeys(state.procs).has(refKey(query(1).ref))).toBe(false);
  });

  it('모양이 틀린 값은 받지 않는다 — 폴더가 든 파일 이름, 파일만 있고 유형이 없는 것', () => {
    const q = query();
    const bad = (proc: object) => () => applyOp(emptyState(), { type: 'proc.link', proc: { ...q.ref, ...proc }, to: 'on' } as PlannerOp, CTX);
    expect(bad({ file: '../01-앱.md', type: 'x' })).toThrow();
    expect(bad({ file: '01-앱.txt', type: 'x' })).toThrow();
    expect(bad({ file: '01-앱.md' })).toThrow();
    expect(bad({})).toThrow();
    expect(normalizeState({ procs: [{ ...q.ref, file: 'a/b.md', type: 'x' }, { caseKey: '', file: 'a.md', type: 'x' }] }).procs).toEqual([]);
  });

  it('일지 폴더의 이름이 바뀌어도 따라간다', () => {
    const q = query();
    const a = applyOp(emptyState(), { type: 'proc.link', proc: { ...q.ref, file: INSTALL.file, type: INSTALL.type }, to: 'on' }, CTX).state;
    const b = applyOp(a, { type: 'worklog.folder', from: FOLDER, to: '새 폴더' }, CTX).state;
    expect(procKeys(b.procs).has(refKey({ ...q.ref, folder: '새 폴더' }))).toBe(true);
  });

  it('표지에는 이은 것만 적는다', () => {
    expect(mailLabel([], '문의', true)).toBe('절차');
    expect(mailLabel([{ threadId: 'a', kind: 'issue', date: '' }], '문의', true)).toBe('메일 · 절차');
    expect(mailLabel([{ threadId: 'a', kind: 'issue', date: '' }], '문의')).toBe('메일');
  });
});

// ── AI로 고르기 ─────────────────────────────────────────────────────────────

const ok = (json: unknown): OkResult => ({ ok: true, json, model: 'claude-opus-5-5', usage: { input: 900, output: 40, cacheRead: 0 }, fallbackUsed: false, ms: 1500 });

describe('AI로 고르기 — 보내는 글과 받는 답', () => {
  const input = (more: Partial<ProcPickInput> = {}): ProcPickInput => ({
    title: '설치한 에이전트가 목록에서 보이지 않는 문의',
    who: ['김철수'],
    channel: '메일',
    logs: [{ date: '2026-11-04', text: '■ (김철수/메일) 설치한 에이전트가 목록에서 보이지 않는 문의\n※ 192.0.2.40 서버, 박민수 책임님이 설치' }],
    mail: null,
    myName: '홍길동',
    ...more,
  });

  it('유형마다 번호를 붙여 싣고, 답은 그 번호 가운데 하나로만 받는다', () => {
    const plan = planProcPick(input(), TYPES, 'claude-opus-5-5');
    if (!plan) throw new Error('plan');
    expect(plan.request.system).toContain(procCatalog(TYPES));
    expect(procCatalog(TYPES).split('\n').filter((l) => /^T\d+ \| /.test(l))).toHaveLength(TYPES.length);
    expect(procCatalog(TYPES)).toContain('T4 | 알림 | 임계치를 넘었는데 알림이 안 옴\n  문의에 나오는 말: 문자 미수신 · 메신저 누락\n  확인: 이벤트 기록에 발생이 남았는지 · 수신 설정\n  갈림: 발생 기록 없음 / 발생은 있음\n  원인: 수신 대상에서 빠짐');
    // 첫 회신 문장은 고르는 데 쓰지 않는다
    expect(plan.request.system).not.toContain('문의드립니다');
    expect(plan.request.schema).toEqual(procPickSchema(TYPES.length));
    expect(procPickSchema(2).properties.pick.enum).toEqual(['none', 'T1', 'T2']);
    expect(plan.request.effort).toBe('low');
  });

  it('이름 · 주소는 가려 보내고, 걸러지지 않은 메일은 싣지 않는다', () => {
    const mail = { subject: '에이전트 미표시', messages: [{ from: '김철수', to: '', date: '2026-11-04', mine: false, body: '198.51.100.7 에서 안 보입니다. 김철수 드림' }] };
    const plan = planProcPick(input({ mail: { ...mail, sanitized: true } }), TYPES, 'claude-opus-5-5');
    if (!plan) throw new Error('plan');
    const { user } = plan.request;
    for (const raw of ['김철수', '박민수', '192.0.2.40', '198.51.100.7']) expect(user, raw).not.toContain(raw);
    expect(user).toContain('⟦IP1⟧');
    expect(user).toContain('[메일] 에이전트 미표시');
    expect(plan.masker.summary()).toMatchObject({ IP: 2 });
    const unsafe = planProcPick(input({ mail: mail as never }), TYPES, 'claude-opus-5-5');
    expect(unsafe?.request.user).not.toContain('[메일]');
    expect(planProcPick(input(), [], 'claude-opus-5-5')).toBeNull();
    expect(planProcPick(input({ title: '  ' }), TYPES, 'claude-opus-5-5')).toBeNull();
  });

  it('번호를 유형으로 되돌린다 — 없음은 null, 보낸 적 없는 번호는 받지 않는다', () => {
    const plan = planProcPick(input(), TYPES, 'claude-opus-5-5');
    if (!plan) throw new Error('plan');
    const r = readProcPick(plan, ok({ pick: 'T1', second: 'T3', why: '⟦P1⟧ 님의 글에 설치 뒤 목록에 없다고 적혀 있다' }));
    expect(r.pick).toBe(INSTALL);
    expect(r.second).toBe(TYPES[2]);
    expect(r.why).toBe('김철수 님의 글에 설치 뒤 목록에 없다고 적혀 있다');
    expect(readProcPick(plan, ok({ pick: 'none', second: 'none', why: '설치 작업이다' }))).toMatchObject({ pick: null, second: null });
    expect(readProcPick(plan, ok({ pick: 'T2', second: 'T2', why: '' })).second).toBeNull();
    expect(() => readProcPick(plan, ok({ pick: 'T9', second: 'none', why: '' }))).toThrow();
    expect(() => readProcPick(plan, ok({ pick: 'T1' }))).toThrow();
  });
});

// ── 화면 ────────────────────────────────────────────────────────────────────

const thread = (threadId: string, subject: string, days: string[]): MailThreadInfo => ({ threadId, subject, from: '김철수', date: days[days.length - 1], days, people: [], count: days.length, mine: false });
const ISSUE = thread('issue001', '설치한 에이전트가 목록에서 보이지 않음', ['2026-11-04']);
const OTHER = thread('other001', '다음 달 회의실 예약', ['2026-10-25']);

describe('모아 보기 창의 확인 절차 칸', () => {
  type Win = { reportApi?: unknown };
  const aiComplete = vi.fn<(req: AiCompleteRequest) => Promise<AiCompleteResult>>();
  let manual: { exists: boolean; files: typeof MANUAL } = { exists: true, files: MANUAL };

  beforeEach(() => {
    store.clear();
    forgetProcTypes();
    manual = { exists: true, files: MANUAL };
    aiComplete.mockReset();
    (window as unknown as Win).reportApi = {
      manualRead: async () => ({ ok: true, folder: 'C:/매뉴얼', picked: false, exists: manual.exists, files: manual.exists ? manual.files.map((f) => ({ ...f, mtime: 0 })) : [] }),
      aiComplete,
    };
  });
  afterEach(() => {
    cleanup();
    delete (window as unknown as Win).reportApi;
  });

  function setup(o: { n?: number; state?: PlannerState } = {}) {
    let state = o.state ?? emptyState();
    const api = {
      mailStatus: async () => ({ canRead: true }),
      mailSearch: async (req: MailSearchRequest) => ({ ok: true, threads: req.who.startsWith('김') ? [ISSUE, OTHER] : [], query: '', more: false, readAt: 1, fromCache: false }),
      mailThread: async (threadId: string) => ({ ok: true, threadId, subject: ISSUE.subject, messages: [{ from: '김철수', to: '', date: '2026-11-04', mine: false, body: '198.51.100.7 서버에 설치했는데 목록에 없습니다.' }], truncated: false, sanitized: true }),
      worklogWeeklyHistory: async () => [],
      plannerApply: async (op: PlannerOp) => {
        state = applyOp(state, op, CTX).state;
        return { ok: true, state, path: '' };
      },
      openExternal: async () => ({ ok: true }),
    } as unknown as PlannerApi;
    const navigate = vi.fn();
    const host = { navigate } as unknown as DocTypeHostValue;
    let rerender: (ui: React.ReactElement) => void = () => undefined;
    const ui = (plan: PlannerState) => (
      <DocTypeHostProvider value={host}>
        <CaseWindow api={api} q={query(o.n ?? 0)} plan={plan} myName="홍길동" onPlan={(s) => rerender(ui(s))} onClose={() => undefined} />
      </DocTypeHostProvider>
    );
    rerender = render(ui(state)).rerender;
    return { navigate, procs: () => state.procs };
  }
  const box = () => screen.getByTestId('case-proc');
  const ready = () => waitFor(() => expect(['near', 'open', 'linked', 'none', 'lost']).toContain(box().dataset.state));
  const pickAll = (t: ProcType) => act(async () => fireEvent.change(screen.getByTestId('proc-all'), { target: { value: String(TYPES.indexOf(t)) } }));

  it('잇지 않은 건은 가까운 유형을 후보로만 보인다 — 고르면 그 절차의 핵심과 첫 회신 문장이 펴진다', async () => {
    const { procs } = setup();
    await ready();
    expect(['near', 'open']).toContain(box().dataset.state);
    expect(procs()).toEqual([]);
    await pickAll(INSTALL);
    expect(box().dataset.state).toBe('linked');
    expect(procs()).toEqual([{ ...query().ref, file: INSTALL.file, type: INSTALL.type }]);
    const card = screen.getByTestId('proc-card');
    expect(screen.getByTestId('proc-title').textContent).toContain('설치 후 에이전트가 목록에 안 보임');
    expect(card.textContent).toContain('액세스 키 대조');
    expect(card.textContent).toContain('다른 프로젝트의 키로 설치');
    expect(within(card).getByTestId('manual-copy')).toBeTruthy();
    // 이은 뒤에는 고르는 칸을 접어 둔다 — [바꾸기]로 연다
    expect(screen.queryByTestId('proc-pick')).toBeNull();
    fireEvent.click(screen.getByTestId('proc-change'));
    expect(screen.getByTestId('proc-pick')).toBeTruthy();
  });

  it('떼면 후보로 돌아가고, 맞는 절차 없음은 고른 것으로 남는다', async () => {
    const { procs } = setup();
    await ready();
    await pickAll(ALERT_MISS);
    await act(async () => fireEvent.click(screen.getByTestId('proc-off')));
    expect(procs()).toEqual([]);
    await act(async () => fireEvent.click(screen.getByTestId('proc-none')));
    expect(box().dataset.state).toBe('none');
    expect(procs()).toEqual([{ ...query().ref, file: '', type: '' }]);
    expect(screen.queryByTestId('proc-card')).toBeNull();
    await act(async () => fireEvent.click(screen.getByTestId('proc-again')));
    expect(procs()).toEqual([]);
  });

  it('AI로 고르면 가린 글을 보내고, 고른 유형을 바로 잇고, 까닭과 다음 후보를 보인다', async () => {
    aiComplete.mockResolvedValue(ok({ pick: 'T1', second: 'T3', why: '설치 뒤 목록에 없다는 말이 유형과 맞는다' }));
    const { procs } = setup();
    await waitFor(() => expect(screen.queryAllByTestId('case-mail')).toHaveLength(1));
    await act(async () => fireEvent.click(screen.getByTestId('proc-ai')));
    await waitFor(() => expect(box().dataset.state).toBe('linked'));
    expect(aiComplete).toHaveBeenCalledTimes(1);
    const req = aiComplete.mock.calls[0][0];
    expect(req.user).toContain('목록에 없습니다');
    for (const raw of ['김철수', '198.51.100.7']) expect(req.user, raw).not.toContain(raw);
    expect(procs()).toEqual([{ ...query().ref, file: INSTALL.file, type: INSTALL.type, by: 'ai' }]);
    expect(box().textContent).toContain('AI가 고름');
    const why = screen.getByTestId('proc-why');
    expect(why.textContent).toContain('설치 뒤 목록에 없다는 말이 유형과 맞는다');
    // 다음 후보로 바꾸면 사람이 고른 것이 된다
    await act(async () => fireEvent.click(within(why).getByRole('button')));
    expect(procs()).toEqual([{ ...query().ref, file: '02-서버.md', type: TYPES[2].type }]);
    expect(box().textContent).not.toContain('AI가 고름');
  });

  it('AI가 맞는 것이 없다고 하면 없음으로 남기고, 실패하면 까닭을 알리고 아무것도 잇지 않는다', async () => {
    aiComplete.mockResolvedValueOnce(ok({ pick: 'none', second: 'none', why: '문의가 아니라 방문 일정이다' }));
    const { procs } = setup({ n: 1 });
    await ready();
    await act(async () => fireEvent.click(screen.getByTestId('proc-ai')));
    await waitFor(() => expect(box().dataset.state).toBe('none'));
    expect(procs()).toEqual([{ ...query(1).ref, file: '', type: '', by: 'ai' }]);
    expect(screen.getByTestId('proc-why').textContent).toContain('방문 일정');
    await act(async () => fireEvent.click(screen.getByTestId('proc-again')));
    aiComplete.mockResolvedValueOnce({ ok: false, code: 'no-key', message: 'API 키가 없습니다.' });
    await act(async () => fireEvent.click(screen.getByTestId('proc-ai')));
    await waitFor(() => expect(screen.getByTestId('proc-error').textContent).toContain('API 키가 없습니다.'));
    expect(procs()).toEqual([]);
  });

  it('확인 절차 화면에서 그 유형을 연다', async () => {
    const state = applyOp(emptyState(), { type: 'proc.link', proc: { ...query().ref, file: ALERT.name, type: ALERT_MISS.type }, to: 'on' }, CTX).state;
    const { navigate } = setup({ state });
    await waitFor(() => expect(box().dataset.state).toBe('linked'));
    fireEvent.click(screen.getByTestId('proc-open'));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('manual', { kind: 'manual-open', file: ALERT.name, caseId: ALERT_MISS.caseId }));
  });

  it('이은 유형이 매뉴얼에서 사라졌으면 그렇게 알리고 다시 고르게 한다', async () => {
    const state = applyOp(emptyState(), { type: 'proc.link', proc: { ...query().ref, file: ALERT.name, type: '지금은 없는 유형' }, to: 'on' }, CTX).state;
    setup({ state });
    await waitFor(() => expect(box().dataset.state).toBe('lost'));
    expect(box().textContent).toContain('지금은 없는 유형');
    expect(screen.getByTestId('proc-pick')).toBeTruthy();
  });

  it('매뉴얼 폴더가 없어도 창의 나머지는 그대로 보인다', async () => {
    manual = { exists: false, files: [] };
    setup();
    await waitFor(() => expect(box().dataset.state).toBe('none'));
    expect(box().textContent).toContain('확인 절차 폴더가 없습니다');
    expect(screen.queryByTestId('proc-ai')).toBeNull();
    expect(screen.getByTestId('case-preview').textContent).toContain('기동 로그 요청');
  });
});

describe('확인 절차 화면', () => {
  afterEach(cleanup);

  it('다른 화면에서 유형을 짚어 넘어오면 그 매뉴얼을 연다', async () => {
    const clearIntent = vi.fn();
    const intent: DocIntent = { kind: 'manual-open', file: '02-서버.md', caseId: procTypes(SAMPLE_MANUAL.map((f) => parseManual(f.name, f.text)))[2].caseId };
    const host: DocTypeHostValue = { toolbarSlot: null, registerHandlers: () => () => undefined, navigate: vi.fn(), intent, clearIntent, reportLog: vi.fn(), reportWeekly: vi.fn() };
    const Workspace = manualModule.Workspace as React.ComponentType;
    render(
      <DocTypeHostProvider value={host}>
        <Workspace />
      </DocTypeHostProvider>,
    );
    await waitFor(() => expect(clearIntent).toHaveBeenCalled());
    // 넘겨받은 것을 지운 뒤 한 번 더 그린다 — 그려질 때까지 기다린다(한꺼번에 돌 때 한 박자 늦을 수 있다)
    await waitFor(() => expect(document.body.textContent).toContain('서버가 목록에 안 보임'));
    expect(document.body.textContent).not.toContain('일부 지표만 안 보임');
  });
});
