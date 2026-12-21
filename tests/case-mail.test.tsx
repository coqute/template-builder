/**
 * 사안 ↔ 메일 (v0.37.0) — 무엇을 잇고 무엇을 후보로만 두는가, 사람이 정한 것이 먼저인가, 창에서 무엇이 보이는가. 값은 모두 합성이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { WorklogFileText } from '../electron/worklog-types';
import { parseTolerant, renderCombined, renderHtml } from '../src/core/index';
import { dressItems } from '../src/components/HtmlPreview';
import { DocTypeHostProvider, type DocTypeHostValue } from '../src/doctypes/DocTypeHost';
import type { PlannerApi } from '../src/planner/api';
import { autoPick, candidatesFor, caseQuery, entriesIn, indexCases, itemQuery, mailLabel, rankFor, requestsFor, settleMails, weeklyMentions, type CaseQuery } from '../src/planner/caseMail';
import { lookCase } from '../src/planner/caseLook';
import { CaseWindow } from '../src/planner/components/CaseWindow';
import { applyOp, emptyState, normalizeState, undoOps } from '../src/planner/ops';
import type { MailSearchRequest, MailThreadInfo, PlannerLogEntry, PlannerOp, PlannerState } from '../src/planner/types';
import { mailQuery } from '../electron/mail-core';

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

const MAKER = 'support@vendor.example';
const FOLDER = '점검 일지';
const log = (date: string, body: string): WorklogFileText => {
  const text = `[${date}] 점검\n\n${body}\n`;
  return { folder: FOLDER, name: `[${date}] 점검.txt`, date, title: '점검', size: text.length, mtimeMs: 1, text };
};
const CASE = '■ (김철수/메일) 수집 서버 재시작 뒤 디스크 사용량 급증 원인 문의\n▶ 로그 확인\n- 보관 기간 설정이 빠짐';
const FILES = [
  log('2026-11-02', CASE),
  log('2026-11-04', `${CASE.split('\n')[0]}\n▶ 제조사에 문의\n\n■ (이영희/유선) 화면 글꼴 변경 요청\n▶ 안내`),
];
const thread = (threadId: string, subject: string, days: string[], more: Partial<MailThreadInfo> = {}): MailThreadInfo => ({
  threadId,
  subject,
  from: '김철수',
  date: days[days.length - 1],
  days,
  people: [],
  count: days.length,
  mine: false,
  ...more,
});
const ISSUE = thread('issue001', '수집 서버 재시작 뒤 디스크 사용량 급증', ['2026-11-02', '2026-11-04']);
const OTHER = thread('other001', '다음 달 회의실 예약', ['2026-10-25']);
const ASKED = thread('maker001', '[예시IT] 수집 서버 디스크 사용량 급증 원인 확인 요청', ['2026-11-04'], { from: '나', mine: true });
const FAR = thread('maker002', '[예시IT] 서버 라이선스 갱신', ['2026-11-03'], { from: '나', mine: true });

const index = indexCases(FILES);
const query = (n = 0): CaseQuery => caseQuery(index, entriesIn(FILES[1], FILES[1].text)[n]);

describe('사안 모으기', () => {
  it('여러 날에 적힌 같은 사안을 날짜순으로 모은다', () => {
    const q = query();
    expect(q.entries.map((e) => e.file.date)).toEqual(['2026-11-02', '2026-11-04']);
    expect(q.who).toEqual(['김철수']);
    expect(query(1).entries).toHaveLength(1);
  });

  it('제목이 같아도 몇 달 떨어진 것은 다른 건이다', () => {
    const far = indexCases([...FILES, log('2026-05-01', CASE)]);
    expect(caseQuery(far, entriesIn(FILES[1], FILES[1].text)[0]).dates).toEqual(['2026-11-02', '2026-11-04']);
  });

  it('같은 주의 사안들은 문의 조회가 같다 — 한 번 부른 것을 함께 쓴다', () => {
    const a = requestsFor(caseQuery(index, entriesIn(FILES[0], FILES[0].text)[0]), MAKER);
    const b = requestsFor(query(1), MAKER);
    expect(a.maker).toEqual(b.maker);
    expect(requestsFor({ ...query(), who: [] }, '').issue).toBeNull();
  });

  it('끝 날짜는 그날까지 찾는다', () => {
    expect(mailQuery({ who: '김철수', since: '2026-11-01', until: '2026-11-30' })).toContain('before:2026/12/01');
  });
});

describe('잇기', () => {
  const ranked = rankFor(query(), { issue: [ISSUE, OTHER, ASKED], maker: [ASKED, FAR] }, '2026-11-05');

  it('요청자의 뚜렷한 메일은 발생 메일로, 제목이 겹치는 문의는 문의로 잇는다 — 문의는 발생 메일에서 뺀다', () => {
    expect(autoPick(query(), ranked).map((m) => [m.threadId, m.kind])).toEqual([
      ['issue001', 'issue'],
      ['maker001', 'maker'],
    ]);
  });

  it('뚜렷하지 않으면 잇지 않고 후보로만 둔다', () => {
    const twin = rankFor(query(), { issue: [ISSUE, { ...ISSUE, threadId: 'issue002' }], maker: [FAR] }, '2026-11-05');
    expect(autoPick(query(), twin)).toEqual([]);
    const near = candidatesFor(query(), twin, []);
    expect(near.issue.map((t) => t.threadId).sort()).toEqual(['issue001', 'issue002']);
    expect(near.maker.map((t) => t.threadId)).toEqual(['maker002']);
  });

  it('사람이 뗀 것은 다시 잇지 않고, 고른 것은 앱이 찾지 못해도 남는다', () => {
    const q = query();
    const auto = autoPick(q, ranked);
    let state = emptyState();
    const ctx = { now: '2026-11-05T00:00:00Z', today: '2026-11-05', by: 'app' as const, newId: () => 't_1' };
    const put = (op: PlannerOp) => {
      const r = applyOp(state, op, ctx);
      state = r.state;
      return r.log as PlannerLogEntry;
    };
    const off = put({ type: 'mail.link', mail: { ...q.ref, threadId: 'issue001', kind: 'issue' }, to: 'off' });
    put({ type: 'mail.link', mail: { ...q.ref, threadId: 'other001', kind: 'issue' }, to: 'on' });
    expect(settleMails(auto, state.mails, q.ref).map((m) => m.threadId)).toEqual(['other001', 'maker001']);
    // 저장했다 읽어도 같고, 다른 사안에는 닿지 않는다
    expect(normalizeState(JSON.parse(JSON.stringify(state))).mails).toEqual(state.mails);
    expect(settleMails([], state.mails, query(1).ref)).toEqual([]);
    for (const op of undoOps(off) ?? []) put(op);
    expect(settleMails(auto, state.mails, q.ref).map((m) => m.threadId)).toContain('issue001');
  });

  it('일지 폴더의 이름이 바뀌어도 이은 메일이 따라간다', () => {
    const q = query();
    const ctx = { now: '', today: '2026-11-05', by: 'app' as const, newId: () => 't_1' };
    const a = applyOp(emptyState(), { type: 'mail.link', mail: { ...q.ref, threadId: 'other001', kind: 'issue' }, to: 'on' }, ctx).state;
    const b = applyOp(a, { type: 'worklog.folder', from: FOLDER, to: '새 폴더' }, ctx).state;
    expect(settleMails([], b.mails, { ...q.ref, folder: '새 폴더' })).toHaveLength(1);
  });

  it('이어진 것만 표지에 적는다', () => {
    expect(mailLabel([], '문의')).toBe('');
    expect(mailLabel([{ threadId: 'a', kind: 'maker', date: '' }], '문의')).toBe('문의');
  });
});

const WEEK = `@PREV 2026-11-02 ~ 2026-11-08
@AUTHOR 홍길동

# 2026-11-02 (월)
@LOC 회사
@CUS 예시
@SUM [예시] (김철수/메일) 수집 서버 재시작 뒤 디스크 사용량 급증 원인 문의
- 로그 확인

# 2026-11-05 (목)
@LOC 회사
@CUS 예시
@SUM [예시] (박민수/메일) 알림 설정 안내
- 안내
`;

describe('주간보고의 항목', () => {
  const report = parseTolerant(WEEK).report;
  const items = report.days.flatMap((d) => d.blocks.flatMap((b) => b.items.map((item) => ({ item, date: d.date }))));

  it('일지에 있는 항목은 그 사안으로, 없는 항목은 항목만으로 찾는다', () => {
    const [a, b] = items.map((x) => itemQuery(index, { ...x.item, client: '' }, x.date) as CaseQuery);
    expect(a.ref).toEqual(query().ref);
    expect(a.entries).toHaveLength(2);
    expect(b.entries).toHaveLength(0);
    expect(b.who).toEqual(['박민수']);
  });

  it('사안에서 그 건이 실린 보고를 찾는다 — 같은 주의 파일은 하나만', () => {
    const plain = { ...report, days: report.days.map((d) => ({ ...d, blocks: d.blocks.map((b) => ({ ...b, items: b.items.map((i) => ({ ...i, client: '' })) })) })) };
    const hit = weeklyMentions([{ report: plain, name: 'a.md', path: 'C:/a.md' }, { report: plain, name: 'b.md' }], query());
    expect(hit.map((m) => [m.name, m.date])).toEqual([['a.md', '2026-11-02']]);
  });

  it('항목 표식은 미리보기에만 — 복사·발송하는 HTML은 그대로다', () => {
    expect(renderHtml(report)).not.toContain('data-item');
    const marked = renderCombined([report], { marks: true }).html;
    expect(marked.replace(/ data-item="[^"]*"/g, '')).toBe(renderCombined([report]).html);
    document.body.innerHTML = marked;
    const els = [...document.querySelectorAll<HTMLElement>('[data-item]')];
    expect(els).toHaveLength(2);
    const marks = new Map([[els[0].dataset.item as string, '메일']]);
    dressItems(document, marks, true);
    dressItems(document, marks, true);
    expect(document.querySelectorAll('.tb-mark')).toHaveLength(1);
    dressItems(document, new Map(), true);
    expect(document.querySelectorAll('.tb-mark')).toHaveLength(0);
    document.body.innerHTML = '';
  });
});

describe('모아 보기 창', () => {
  beforeEach(() => store.clear());
  afterEach(cleanup);

  function setup(o: { fail?: 'maker' | 'all' } = {}) {
    let state: PlannerState = emptyState();
    const searches: MailSearchRequest[] = [];
    const api = {
      mailStatus: async () => ({ canRead: true }),
      mailSearch: async (req: MailSearchRequest) => {
        searches.push(req);
        const isMaker = !req.who.startsWith('김');
        if (o.fail === 'all' || (o.fail === 'maker' && isMaker)) return { ok: false, code: 'network', message: '끊김' };
        return { ok: true, threads: isMaker ? [ASKED, FAR] : [ISSUE, OTHER], query: '', more: false, readAt: 1, fromCache: false };
      },
      mailThread: async (threadId: string) => ({ ok: true, threadId, subject: `제목 ${threadId}`, messages: [{ from: '김철수', to: '', date: '2026-11-02', mine: false, body: `본문 ${threadId}` }], truncated: false, sanitized: true }),
      worklogWeeklyHistory: async () => [],
      plannerApply: async (op: PlannerOp) => {
        state = applyOp(state, op, { now: '', today: '2026-11-05', by: 'app', newId: () => 't_1' }).state;
        return { ok: true, state, path: '' };
      },
      openExternal: async () => ({ ok: true }),
    } as unknown as PlannerApi;
    const navigate = vi.fn();
    const host = { navigate } as unknown as DocTypeHostValue;
    let rerender: (ui: React.ReactElement) => void = () => undefined;
    const ui = (plan: PlannerState) => (
      <DocTypeHostProvider value={host}>
        <CaseWindow api={api} q={query()} plan={plan} myName="김테스트" onPlan={(s) => rerender(ui(s))} onClose={() => undefined} />
      </DocTypeHostProvider>
    );
    rerender = render(ui(state)).rerender;
    return { api, searches, navigate };
  }
  const linked = () => screen.queryAllByTestId('case-mail').map((el) => el.dataset.thread);

  it('일지 기록 옆에 발생 메일과 문의의 본문을 함께 보인다', async () => {
    setup();
    await waitFor(() => expect(linked()).toEqual(['issue001', 'maker001']));
    await waitFor(() => expect(screen.getByTestId('case-preview').textContent).toContain('본문 maker001'));
    expect(screen.getByTestId('case-preview').textContent).toContain('보관 기간 설정이 빠짐');
  });

  it('떼면 그 자리에서 빠지고, 후보에서 고르면 이어진다', async () => {
    setup();
    await waitFor(() => expect(linked()).toHaveLength(2));
    const first = screen.getAllByTestId('case-mail')[0];
    await act(async () => fireEvent.click(within(first).getByTitle(/이 건의 메일이 아닙니다/)));
    expect(linked()).toEqual(['maker001']);
    const near = screen.getAllByTestId('case-near');
    expect(near.length).toBeGreaterThan(0);
    await act(async () => fireEvent.click(within(near[0]).getByRole('button')));
    expect(linked()).toHaveLength(2);
  });

  it('한쪽만 읽히면 읽은 것은 보이고 까닭을 알린다 — 그 결과는 적어 두지 않는다', async () => {
    setup({ fail: 'maker' });
    await waitFor(() => expect(linked()).toEqual(['issue001']));
    expect(screen.getByRole('alert').textContent).toContain('끊김');
    expect([...store.keys()].some((k) => k.startsWith('tb:case-mail'))).toBe(false);
  });

  it('적어 두는 것은 스레드 번호와 날짜뿐이다 — 메일의 제목·사람·본문은 남기지 않는다', async () => {
    const { api } = setup();
    await waitFor(() => expect(linked()).toHaveLength(2));
    const r = await lookCase(api, query(), MAKER);
    expect(r.ok).toBe(true);
    const kept = [...store.entries()].filter(([k]) => k.startsWith('tb:case-mail')).map(([, v]) => v).join('');
    expect(kept).toContain('issue001');
    expect(Object.values(JSON.parse(kept) as Record<string, { found: object[] }>).flatMap((v) => v.found.flatMap((f) => Object.keys(f)))).toEqual(expect.not.arrayContaining(['subject', 'from', 'people', 'body']));
  });
});
