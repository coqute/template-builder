/**
 * 홈 — 묶음·2주 띠·요약·달력 분류·바뀐 일정·주간보고 표지·일지 덧붙이기. 값은 모두 합성이다.
 */
import { describe, expect, it, vi } from 'vitest';
import type { WorklogEntry, WorklogSaveRequest } from '../electron/worklog-types';
import type { PlannerApi } from '../src/planner/api';
import { classifyEvents, detectClient, diffEvents, eventsOn, kindOf } from '../src/planner/classify';
import { addDays } from '../src/planner/dates';
import { bucketOf, buildStrip, closedInWorklog, groupTasks, nextEvent, orderTasks, visibleCandidates, waitingDays } from '../src/planner/model';
import { appendedAnchor, findAnchor } from '../src/planner/anchor';
import { applyOp, emptyState, newTaskId } from '../src/planner/ops';
import { casePins } from '../src/planner/pins';
import type { Candidate } from '../src/planner/sources/worklog';
import type { PlannerState, RawEvent, Task, TaskDraft, WorklogAnchor } from '../src/planner/types';
import { appendToWorklog, doneBlock, eventBlock, hasEventBlock } from '../src/planner/worklogWrite';
import { parseWorklog } from '../src/worklog/format';

// 2026-11-23은 월요일
const TODAY = '2026-11-23';
const ctx = { now: '2026-11-23T00:00:00.000Z', today: TODAY, by: 'app' as const, newId: newTaskId };

function stateOf(drafts: TaskDraft[]): PlannerState {
  return drafts.reduce((s, draft) => applyOp(s, { type: 'task.add', draft }, ctx).state, emptyState());
}

const at = (date: string, time: string) => new Date(`${date}T${time}:00`).toISOString();
function raw(id: string, summary: string, date: string, start = '10:00', end = '11:00', extra: Partial<RawEvent> = {}): RawEvent {
  return {
    calendarId: 'primary',
    id,
    summary,
    location: '',
    allDay: false,
    start: at(date, start),
    end: at(date, end),
    status: 'confirmed',
    eventType: 'default',
    htmlLink: '',
    meet: false,
    declined: false,
    holiday: false,
    canWrite: true,
    updated: '',
    ...extra,
  };
}
const allDay = (id: string, summary: string, date: string, endExclusive: string, extra: Partial<RawEvent> = {}) =>
  raw(id, summary, date, '00:00', '00:00', { allDay: true, start: date, end: endExclusive, ...extra });

const ANCHOR: WorklogAnchor = { folder: 'AB Z+ 작업', name: '[2026-11-18] 점검.txt', date: '2026-11-18', caseKey: '수집누락원인문의', nth: 0, line: 3, title: '수집 누락 원인 문의', source: '홍길동/메일' };

describe('묶음 (model.ts)', () => {
  it('기한으로 묶음을 정한다 — 이번 주는 일요일까지', () => {
    expect(bucketOf({ due: null }, TODAY)).toBe('none');
    expect(bucketOf({ due: '2026-11-22' }, TODAY)).toBe('late');
    expect(bucketOf({ due: TODAY }, TODAY)).toBe('today');
    expect(bucketOf({ due: '2026-11-29' }, TODAY)).toBe('week');
    expect(bucketOf({ due: '2026-11-30' }, TODAY)).toBe('later');
    // 일요일에 보면 '이번 주'는 그날뿐이다
    expect(bucketOf({ due: '2026-11-30' }, '2026-11-29')).toBe('later');
  });

  it('끝낸 일·기다리는 일은 따로, 묶음 안은 기한 빠른 순', () => {
    let s = stateOf([{ title: '나중', due: '2026-11-27' }, { title: '먼저', due: '2026-11-25' }, { title: '기다림', state: 'waiting', waitingOn: '고객' }, { title: '끝낼 일' }]);
    s = applyOp(s, { type: 'task.done', id: s.tasks[3].id, done: true }, ctx).state;
    const g = groupTasks(s.tasks, TODAY);
    expect(g.buckets.week.map((t) => t.title)).toEqual(['먼저', '나중']);
    expect(g.waiting.map((t) => t.title)).toEqual(['기다림']);
    expect(g.done.map((t) => t.title)).toEqual(['끝낼 일']);
    expect(g.buckets.none).toEqual([]);
    expect(waitingDays(g.waiting[0], '2026-11-28')).toBe(5);
  });

  it('후보는 무시한 것·이미 할 일로 올린 사안을 뺀다', () => {
    const cand = (title: string, key: string, anchor?: WorklogAnchor): Candidate => ({ key, source: 'worklog', cls: 'todo', title, client: '', who: '', phrase: '대응 예정', waitingOn: '', date: '2026-11-18', due: null, anchor });
    const list = [cand('가', 'k1', { ...ANCHOR, caseKey: '가' }), cand('나', 'k2', ANCHOR), cand('다', 'k3', { ...ANCHOR, caseKey: '다' })];
    const s = stateOf([{ title: '올린 일', origin: { kind: 'worklog', anchor: ANCHOR } }]);
    expect(visibleCandidates(list, { ...s, hiddenCandidates: ['k1'] }).map((c) => c.title)).toEqual(['다']);
  });

  it('일지에서 닫힌 사안의 할 일에는 끝냄 제안이 붙는다 — 가리키는 기록보다 뒤에 닫힌 것만', () => {
    const s = stateOf([{ title: '올린 일', origin: { kind: 'worklog', anchor: ANCHOR } }]);
    const key = `${ANCHOR.folder}\u0000${ANCHOR.caseKey}`;
    expect(closedInWorklog(s.tasks, { closed: new Map([[key, '2026-11-20']]) }).get(s.tasks[0].id)).toBe('2026-11-20');
    expect(closedInWorklog(s.tasks, { closed: new Map([[key, '2026-11-10']]) }).size).toBe(0);
    expect(closedInWorklog(s.tasks, null).size).toBe(0);
  });
});

describe('달력 분류 (classify.ts)', () => {
  it('회의·작업·휴가·공휴일·근무 위치를 가른다', () => {
    expect(kindOf({ summary: 'MX 주간 미팅', eventType: 'default', holiday: false, meet: false })).toBe('meeting');
    expect(kindOf({ summary: '온라인 점검', eventType: 'default', holiday: false, meet: true })).toBe('meeting');
    expect(kindOf({ summary: 'AB Z+ 수집 서버 패치', eventType: 'default', holiday: false, meet: false })).toBe('work');
    expect(kindOf({ summary: '[휴가] 홍길동', eventType: 'default', holiday: false, meet: false })).toBe('leave');
    expect(kindOf({ summary: '오후 반차', eventType: 'default', holiday: false, meet: false })).toBe('leave');
    expect(kindOf({ summary: '예시 공휴일', eventType: 'default', holiday: true, meet: false })).toBe('holiday');
    // 공휴일 달력의 기념일은 공휴일이 아니다 — 제목이 휴가·회의처럼 보여도 달력이 먼저다
    expect(kindOf({ summary: '예시 기념일', eventType: 'default', holiday: true, observance: true, meet: false })).toBe('observance');
    expect(kindOf({ summary: '예시 휴가 기념일', eventType: 'default', holiday: true, observance: true, meet: false })).toBe('observance');
    expect(kindOf({ summary: '예시 기념일', eventType: 'default', holiday: false, observance: true, meet: false })).toBe('work');
    // 회사 이름(테스트 설정: 예시IT)을 떼고 근무 위치 낱말뿐이면 회의가 아니다
    expect(kindOf({ summary: '예시IT 사무실', eventType: 'default', holiday: false, meet: false })).toBe('place');
    expect(kindOf({ summary: '사무실', eventType: 'default', holiday: false, meet: false })).toBe('place');
    expect(kindOf({ summary: '사무실 이전 회의', eventType: 'default', holiday: false, meet: false })).toBe('meeting');
    expect(kindOf({ summary: '재택', eventType: 'workingLocation', holiday: false, meet: false })).toBe('place');
  });

  it('취소·거절·생일·숨긴 일정은 버리고, 종일 일정의 끝은 포함 날짜로 바꾼다', () => {
    const events = classifyEvents(
      [
        raw('a', 'AB Z+ 수집 서버 패치', '2026-11-26', '10:00', '12:00', { location: '누리사옥 4층' }),
        raw('b', '거절한 회의', '2026-11-26', '13:00', '14:00', { declined: true }),
        raw('c', '생일', '2026-11-26', '00:00', '00:00', { eventType: 'birthday' }),
        raw('d', '점심', '2026-11-26', '12:00', '13:00'),
        raw('e', '숨긴 일정', '2026-11-27'),
        allDay('f', '휴가', '2026-12-03', '2026-12-05'),
      ],
      { hiddenTitles: ['점심'], hiddenEvents: ['primary/e'] },
    );
    expect(events.map((e) => e.title)).toEqual(['AB Z+ 수집 서버 패치', '휴가']);
    expect(events[0]).toMatchObject({ kind: 'work', client: 'AB Z+', date: '2026-11-26', startTime: '10:00', endTime: '12:00', location: '누리사옥 4층' });
    expect(events[1]).toMatchObject({ kind: 'leave', allDay: true, date: '2026-12-03', endDate: '2026-12-04' });
    // 여러 날 일정은 날마다 걸린다
    expect(eventsOn(events, '2026-12-04').map((e) => e.title)).toEqual(['휴가']);
    expect(eventsOn(events, '2026-12-05')).toEqual([]);
    expect(detectClient('제트플러스 북악사옥 방문')).toBe('AB Z+');
    expect(detectClient('사내 회의')).toBe('');
  });

  it('확인한 뒤 바뀐 일정을 찾는다 — 시각·취소·제목, 지난 일정은 빼고', () => {
    const base = [raw('a', '정기점검', '2026-12-01'), raw('b', '분기 리뷰 회의', '2026-12-03'), raw('c', '지난 회의', '2026-11-20'), raw('d', '그대로', '2026-12-02')];
    const now = [raw('a', '정기점검', '2026-12-01', '14:00', '15:00'), raw('d', '그대로', '2026-12-02'), raw('e', '새 일정', '2026-12-04')];
    expect(diffEvents(base, now, TODAY)).toEqual([
      { key: 'primary/a', title: '정기점검', what: '12/1 10:00 → 14:00' },
      { key: 'primary/b', title: '분기 리뷰 회의', what: '12/3 10:00 취소됨' },
    ]);
    expect(diffEvents(null, now, TODAY)).toEqual([]);
    expect(diffEvents([raw('a', '정기점검', '2026-12-01')], [raw('a', '정기 점검', '2026-12-02')], TODAY)[0].what).toBe('12/1 10:00 → 12/2 10:00 · 제목 바뀜');
  });
});

describe('할 일의 차례 (orderTasks)', () => {
  const names = (drafts: TaskDraft[], order: string[] = []) => {
    const groups = groupTasks(stateOf(drafts).tasks, TODAY);
    return orderTasks(groups, (t) => order.indexOf(t.title)).map((t) => t.title);
  };
  const tasks: TaskDraft[] = [{ title: '기한 없음' }, { title: '다음 주', due: '2026-12-01' }, { title: '오늘 가', due: TODAY }, { title: '오늘 나', due: TODAY }, { title: '지남', due: '2026-11-20' }, { title: '기다림', state: 'waiting' }];

  it('기한이 이른 것부터, 기한 없는 것은 맨 뒤 — 기다리는 것은 들지 않는다', () => {
    expect(names(tasks)).toEqual(['지남', '오늘 가', '오늘 나', '다음 주', '기한 없음']);
  });

  it('브리핑이 첫째로 꼽은 것이 맨 앞이고, 나머지는 기한순 — 기한이 같으면 브리핑의 차례', () => {
    expect(names(tasks, ['다음 주', '오늘 나', '오늘 가'])).toEqual(['다음 주', '지남', '오늘 나', '오늘 가', '기한 없음']);
    // 첫째로 꼽은 것을 이미 끝냈으면 기한순의 첫째가 앞에 선다
    expect(names(tasks, ['끝낸 일', '기한 없음', '오늘 나'])).toEqual(['지남', '오늘 나', '오늘 가', '다음 주', '기한 없음']);
  });
});

describe('2주 띠·다음 일정', () => {
  const events = classifyEvents([
    raw('m', 'MX 주간 미팅', '2026-11-24', '14:00', '15:00'),
    raw('o', '사무실', '2026-11-25', '09:00', '10:00'),
    raw('p', 'AB Z+ 수집 서버 패치', '2026-11-26'),
    allDay('h', '예시 공휴일', '2026-12-02', '2026-12-03', { holiday: true, calendarId: 'holiday' }),
    allDay('v', '휴가', '2026-12-04', '2026-12-05'),
    raw('x', '지난 회의', '2026-11-20'),
  ]);
  const s = stateOf([{ title: '지남', due: '2026-11-20' }, { title: '오늘', due: TODAY }, { title: '수요일', due: '2026-11-25' }, { title: '기다림', due: '2026-11-25', state: 'waiting' }]);
  const open = s.tasks.filter((t: Task) => t.state === 'todo');

  it('날 칸에 근무 위치·휴일·일정·할 일 수가 들어간다', () => {
    const [w1, w2] = buildStrip(TODAY, events, open);
    expect(w1.map((d) => d.date)[0]).toBe('2026-11-23');
    expect(w1[0]).toMatchObject({ today: true, late: 1, due: 1, weekend: false });
    expect(w1[1].events.map((e) => e.title)).toEqual(['MX 주간 미팅']);
    expect(w1[2]).toMatchObject({ place: '사무실', due: 1 });
    expect(w1[2].events).toEqual([]);
    expect(w1[5].weekend).toBe(true);
    expect(w2[2].off).toBe('예시 공휴일');
    expect(w2[4].off).toBe('휴가');
  });


  it('지난 주를 달라고 하면 앞에 한 줄 더 — 그 줄은 모두 지난 날이고, 주지 않으면 전과 같이 두 줄', () => {
    expect(buildStrip(TODAY, [], [])).toHaveLength(2);
    const weeks = buildStrip(TODAY, [], [], 1);
    expect(weeks).toHaveLength(3);
    expect(weeks[0][0].date).toBe(addDays(weeks[1][0].date, -7));
    expect(weeks[0].every((d) => d.past && !d.today)).toBe(true);
    expect(weeks[1].some((d) => d.today)).toBe(true);
  });

  it('휴가·공휴일은 일정이 아니라 그날의 표시(marks)로 실린다 — 미리보기에서 숨기거나 달력으로 갈 수 있게', () => {
    const [w1, w2] = buildStrip(TODAY, events, open);
    expect(w2[2].marks.map((e) => e.title)).toEqual(['예시 공휴일']);
    expect(w2[4].marks.map((e) => e.title)).toEqual(['휴가']);
    expect(w1.flatMap((d) => d.marks)).toEqual([]); // 근무 위치는 여기에도 없다
  });

  it('다음 일정은 앞으로의 첫 회의·작업이다 — 지난 것·근무 위치·휴가·공휴일은 건너뛴다', () => {
    expect(nextEvent(TODAY, events)?.title).toBe('MX 주간 미팅');
    expect(nextEvent('2026-11-25', events)?.title).toBe('AB Z+ 수집 서버 패치');
    expect(nextEvent('2026-11-27', events)).toBeNull(); // 남은 것은 공휴일과 휴가뿐
  });

  it('오늘 일정은 끝난 시각이 지나면 다음 일정이 아니다 — 하는 중이거나 종일이면 남는다', () => {
    const day = classifyEvents([raw('am', '오전 점검', TODAY, '10:00', '11:00'), raw('pm', '오후 회의', TODAY, '14:00', '15:00')]);
    expect(nextEvent(TODAY, day, '10:30')?.title).toBe('오전 점검');
    expect(nextEvent(TODAY, day, '11:00')?.title).toBe('오후 회의');
    expect(nextEvent(TODAY, day, '15:00')).toBeNull();
    expect(nextEvent(TODAY, classifyEvents([allDay('d', '현장 지원', TODAY, addDays(TODAY, 1))]), '23:00')?.title).toBe('현장 지원');
  });
});

describe('일지에 덧붙이기 (worklogWrite.ts)', () => {
  it('끝낸 할 일의 블록 — 일지 사안에서 온 것은 그 사안을 지난 제목 그대로 이어 적는다', () => {
    expect(doneBlock({ title: '백업 절차 확인', origin: { kind: 'worklog', anchor: ANCHOR } })).toBe('■ (홍길동/메일) 수집 누락 원인 문의\n\n▶ 백업 절차 확인 완료');
    expect(doneBlock({ title: '수집 누락 원인 문의', origin: { kind: 'worklog', anchor: { ...ANCHOR, title: '수집 누락 원인 문의 (11/12 문의 후속)', source: '' } } })).toBe('■ 수집 누락 원인 문의\n\n▶ 처리 완료');
    expect(doneBlock({ title: '체크리스트 갱신', origin: { kind: 'manual' } })).toBe('■ 체크리스트 갱신\n\n▶ 처리 완료');
  });

  it('회의 블록 초안과 중복 판정', () => {
    expect(eventBlock({ title: 'MX 주간 미팅', kind: 'meeting' })).toBe('■ MX 주간 미팅 회의 (캘린더 일정)');
    expect(eventBlock({ title: '분기 리뷰 회의', kind: 'meeting' })).toBe('■ 분기 리뷰 회의 (캘린더 일정)');
    expect(eventBlock({ title: 'AB Z+ 수집 서버 패치', kind: 'work' })).toBe('■ AB Z+ 수집 서버 패치 (캘린더 일정)');
    expect(hasEventBlock('[2026-11-20] 점검\n\n■ MX 주간 미팅 회의 (캘린더 일정)\n▶ 참석', '■ MX 주간 미팅 회의 (캘린더 일정)')).toBe(true);
    expect(hasEventBlock('[2026-11-20] 점검\n\n■ MX 주간 미팅 회의 준비', '■ MX 주간 미팅 회의 (캘린더 일정)')).toBe(false);
  });

  function fakeApi(files: Record<string, string>, locked = false) {
    const entry = (name: string): WorklogEntry => ({ folder: 'AB Z+ 작업', name, date: name.slice(1, 11), title: name.slice(13, -4), size: 1, mtimeMs: 1 });
    const save = vi.fn(async (req: WorklogSaveRequest) => {
      if (files[req.name] !== req.base) return { ok: false as const, code: 'changed' as const, disk: files[req.name], mtimeMs: 2, size: 1 };
      files[req.name] = req.text;
      return { ok: true as const, mtimeMs: 2, size: 1 };
    });
    const api = {
      worklogList: async () => ({ ok: true as const, files: Object.keys(files).map(entry) }),
      worklogRead: async (ref: { name: string }) => ({ ok: true as const, text: files[ref.name], mtimeMs: 1, size: 1, bom: false, crlf: false, legacyEncoding: false }),
      worklogSave: save,
      worklogCreate: vi.fn(async (req: { date: string; title: string; text: string }) => {
        const name = `[${req.date}] ${req.title}.txt`;
        files[name] = req.text;
        return { ok: true as const, name, mtimeMs: 1, size: 1 };
      }),
      worklogRename: vi.fn(async (req: { name: string; title: string }) => {
        if (locked) return { ok: false as const, error: '잠긴 파일' };
        const name = `${req.name.slice(0, 12)} ${req.title}.txt`;
        files[name] = files[req.name];
        delete files[req.name];
        return { ok: true as const, name };
      }),
    } as unknown as PlannerApi;
    return { api, save, files };
  }

  it('그날 일지 끝에만 붙인다 — 기존 내용은 앞부분 그대로', async () => {
    const name = '[2026-11-23] 오늘 작업.txt';
    const before = '[2026-11-23] 오늘 작업\n\n■ (홍길동/메신저) 이벤트 설정 문의\n▶ 설정 방법 안내\n';
    const { api, files } = fakeApi({ [name]: before });
    const r = await appendToWorklog(api, { folder: 'AB Z+ 작업', date: TODAY, summary: '', block: '■ 체크리스트 갱신\n▶ 처리 완료' });
    // 붙인 블록의 ■ 줄을 가리키는 닻을 함께 돌려준다 — 할 일을 그 블록에 잇는 데 쓴다 (v0.34.1)
    expect(r).toEqual({ ok: true, name, created: false, anchor: { folder: 'AB Z+ 작업', name, date: TODAY, caseKey: '체크리스트갱신', nth: 0, line: 6, title: '체크리스트 갱신', source: '' } });
    expect(files[name]).toBe(`${before.trimEnd()}\n\n■ 체크리스트 갱신\n▶ 처리 완료\n`);
    expect(files[name].startsWith(before.trimEnd())).toBe(true);
    expect(files[name].split('\n')[5]).toBe('■ 체크리스트 갱신');
  });

  it('그날 일지에 같은 사안이 있으면 그 블록 안에 덧붙인다 — ■ 줄은 하나, 닻은 그 블록 (v0.40.1)', async () => {
    const name = '[2026-11-23] 오늘 작업.txt';
    const before = '[2026-11-23] 오늘 작업\n\n■ (홍길동/메신저) 체크리스트 갱신\n▶ 항목 정리\n\n■ (담당C/메일) 다른 사안\n▶ 안내\n';
    const { api, files } = fakeApi({ [name]: before });
    const req = { folder: 'AB Z+ 작업', date: TODAY, summary: '', block: '■ 체크리스트 갱신\n▶ 처리 완료' };
    const r = await appendToWorklog(api, req);
    expect(r).toMatchObject({ ok: true, name, created: false, merged: true, anchor: { caseKey: '체크리스트갱신', nth: 0, line: 3, source: '홍길동/메신저' } });
    expect(files[name]).toBe('[2026-11-23] 오늘 작업\n\n■ (홍길동/메신저) 체크리스트 갱신\n▶ 항목 정리\n\n▶ 처리 완료\n\n■ (담당C/메일) 다른 사안\n▶ 안내\n');
    // 같은 줄을 두 번 적지 않는다
    expect(await appendToWorklog(api, req)).toMatchObject({ ok: false, duplicate: true });
    expect(files[name].match(/처리 완료/g)).toHaveLength(1);
  });

  it('요약은 첫 줄 제목과 파일 이름 끝에 더한다 — 닻은 바뀐 이름을 가리킨다. 이름을 바꾸지 못해도 적은 것은 남는다 (v0.36.0)', async () => {
    const name = '[2026-11-23] 오늘 작업.txt';
    const req = { folder: 'AB Z+ 작업', date: TODAY, summary: '체크리스트 갱신', block: '■ 체크리스트 갱신\n▶ 처리 완료' };
    const want = '[2026-11-23] 오늘 작업, 체크리스트 갱신\n\n■ 가\n\n■ 체크리스트 갱신\n▶ 처리 완료\n';
    const open = fakeApi({ [name]: '[2026-11-23] 오늘 작업\n\n■ 가\n' });
    const r = await appendToWorklog(open.api, req);
    const renamed = '[2026-11-23] 오늘 작업, 체크리스트 갱신.txt';
    expect(r).toMatchObject({ ok: true, name: renamed, anchor: { name: renamed, line: 5 } });
    expect(open.files).toEqual({ [renamed]: want });
    const shut = fakeApi({ [name]: '[2026-11-23] 오늘 작업\n\n■ 가\n' }, true);
    const kept = await appendToWorklog(shut.api, req);
    expect(kept).toMatchObject({ ok: true, name, notice: expect.stringContaining('잠긴 파일') });
    expect(shut.files).toEqual({ [name]: want });
  });

  it('닻은 방금 붙인 블록을 가리킨다 — 같은 제목의 사안이 앞에 있어도, 블록에 사안이 둘이면 첫 사안', async () => {
    const name = '[2026-11-23] 오늘 작업.txt';
    const before = '[2026-11-23] 오늘 작업\n\n■ 체크리스트 갱신\n▶ 항목 정리\n\n■ (홍길동/메일) 다른 사안\n▶ 안내\n';
    const { api, files } = fakeApi({ [name]: before });
    const r = await appendToWorklog(api, { folder: 'AB Z+ 작업', date: TODAY, summary: '', block: '■ 체크리스트 갱신\n▶ 처리 완료\n\n■ 덧붙인 둘째 사안\n▶ 확인' });
    if (!r.ok) throw new Error(r.error);
    // 같은 제목 가운데 둘째(nth 1) — 앞의 것이 아니라 방금 붙인 것
    expect(r.anchor).toMatchObject({ caseKey: '체크리스트갱신', nth: 1, line: 9, title: '체크리스트 갱신' });
    expect(files[name].split('\n')[8]).toBe('■ 체크리스트 갱신');
    const found = findAnchor(parseWorklog(files[name]), r.anchor as WorklogAnchor);
    expect(found?.startLine).toBe(9);
  });

  it('머리 줄의 요청자·채널과 고객사 표지도 닻에 담긴다. 블록에 ■ 사안이 없으면 닻이 없다', async () => {
    const name = '[2026-11-23] 오늘 작업.txt';
    const { api } = fakeApi({ [name]: '[2026-11-23] 오늘 작업\n\n■ 가\n' });
    const tagged = await appendToWorklog(api, { folder: 'AB Z+ 작업', date: TODAY, summary: '', block: '■ (홍길동/메일) 알림 분류 기준 문의\n▶ 기준 안내' });
    expect(tagged).toMatchObject({ ok: true, anchor: { title: '알림 분류 기준 문의', source: '홍길동/메일', nth: 0 } });
    const none = await appendToWorklog(api, { folder: 'AB Z+ 작업', date: TODAY, summary: '', block: '▶ 머리 줄 없이 적은 줄' });
    expect(none).toMatchObject({ ok: true, anchor: null });
    expect(appendedAnchor({ folder: 'AB Z+ 작업', name, date: TODAY }, '[2026-11-23] 오늘 작업\n', '')).toBeNull();
  });

  it('읽은 뒤 파일이 바뀌었으면 바뀐 내용 뒤에 다시 붙인다', async () => {
    const name = '[2026-11-23] 오늘 작업.txt';
    const { api, save, files } = fakeApi({ [name]: '[2026-11-23] 오늘 작업\n\n■ 가\n' });
    // 읽기와 저장 사이에 루틴이 덧붙임
    save.mockImplementationOnce(async () => {
      files[name] += '\n■ 루틴이 덧붙인 사안\n';
      return { ok: false as const, code: 'changed' as const, disk: files[name], mtimeMs: 3, size: 1 };
    });
    const r = await appendToWorklog(api, { folder: 'AB Z+ 작업', date: TODAY, summary: '', block: '■ 나' });
    expect(r.ok).toBe(true);
    expect(files[name]).toBe('[2026-11-23] 오늘 작업\n\n■ 가\n\n■ 루틴이 덧붙인 사안\n\n■ 나\n');
    // 닻의 줄 번호는 실제로 저장한 글(루틴이 덧붙인 뒤) 기준이다
    expect(r).toMatchObject({ anchor: { title: '나', line: 7 } });
  });

  it('그날 일지가 없으면 그 블록으로 새로 만들고, 같은 회의 블록이 있으면 쓰지 않는다', async () => {
    const { api, files } = fakeApi({});
    const made = await appendToWorklog(api, { folder: 'AB Z+ 작업', date: '2026-11-20', summary: 'MX 주간 미팅', block: '■ MX 주간 미팅 회의 (캘린더 일정)', skipIfEventExists: true });
    expect(made).toMatchObject({ ok: true, name: '[2026-11-20] MX 주간 미팅.txt', created: true, anchor: { name: '[2026-11-20] MX 주간 미팅.txt', date: '2026-11-20', line: 3, nth: 0 } });
    expect(files['[2026-11-20] MX 주간 미팅.txt']).toBe('[2026-11-20] MX 주간 미팅\n\n■ MX 주간 미팅 회의 (캘린더 일정)\n');
    const again = await appendToWorklog(api, { folder: 'AB Z+ 작업', date: '2026-11-20', summary: 'MX 주간 미팅', block: '■ MX 주간 미팅 회의 (캘린더 일정)', skipIfEventExists: true });
    expect(again).toMatchObject({ ok: false, duplicate: true });
  });
});

describe('일지의 ■ 줄 표지 (pins.ts) — 그 사안에 달린 할 일·일정', () => {
  const FILE = { folder: 'AB Z+ 작업', name: '[2026-11-18] 점검.txt' };
  const TEXT = '[2026-11-18] 점검\n\n■ (홍길동/메일) 수집 누락 원인 문의\n▶ 로그 회수\n\n■ 체크리스트 갱신\n▶ 처리 완료\n';
  const doc = parseWorklog(TEXT);
  const SECOND: WorklogAnchor = { ...ANCHOR, caseKey: '체크리스트갱신', line: 6, title: '체크리스트 갱신', source: '' };
  const done = (s: PlannerState, title: string) => applyOp(s, { type: 'task.done', id: s.tasks.find((t) => t.title === title)?.id ?? '', done: true }, ctx).state;

  it('남은 할 일은 기한·상태로, 끝낸 할 일은 옅은 "끝낸 할 일"로 — 끝낸 뒤 일지에 기록한 할 일도 일지에서 찾아간다 (v0.34.1)', () => {
    let s = stateOf([
      { title: '백업 절차 확인', due: '2026-11-27', origin: { kind: 'worklog', anchor: ANCHOR } },
      { title: '체크리스트 갱신', origin: { kind: 'worklog', anchor: SECOND } },
      { title: '일지와 잇지 않은 일' },
    ]);
    s = done(s, '체크리스트 갱신');
    const pins = casePins(s, FILE, doc);
    expect(pins).toEqual([
      { line: 3, id: `task:${s.tasks[0].id}`, label: '11/27 할 일' },
      { line: 6, id: `task:${s.tasks[1].id}`, label: '끝낸 할 일', done: true },
    ]);
  });

  it('한 줄에 남은 것과 끝낸 것이 함께면 남은 것이 앞이고 옅지 않다 — 누르면 남은 할 일로 간다', () => {
    let s = stateOf([
      { title: '먼저 끝낸 일', origin: { kind: 'worklog', anchor: ANCHOR } },
      { title: '회신 기다리는 일', state: 'waiting', waitingOn: '제조사', origin: { kind: 'worklog', anchor: ANCHOR } },
    ]);
    s = done(s, '먼저 끝낸 일');
    expect(casePins(s, FILE, doc)).toEqual([{ line: 3, id: `task:${s.tasks[1].id}`, label: '기다리는 중 외 1' }]);
  });

  it('다른 파일의 사안·직접 입력·찾지 못한 닻에는 표지가 없다. 이어 둔 달력 일정은 그대로 나온다', () => {
    let s = stateOf([
      { title: '다른 날 일지의 일', origin: { kind: 'worklog', anchor: { ...ANCHOR, name: '[2026-11-19] 점검.txt', date: '2026-11-19' } } },
      { title: '직접 넣은 일' },
    ]);
    expect(casePins(s, FILE, doc)).toEqual([]);
    s = applyOp(s, { type: 'link.set', link: { calendarId: 'primary', eventId: 'ev1', anchor: SECOND } }, ctx).state;
    expect(casePins(s, FILE, doc)).toEqual([{ line: 6, id: 'event:primary/ev1', label: '달력 일정' }]);
    expect(casePins(s, FILE, parseWorklog('[2026-11-18] 점검\n'))).toEqual([]);
  });
});

// 2026-11-24 — 설계 §5.4(반차는 시각과 함께)·§5.5(동료 달력은 띠에 옅게)
describe('2주 띠 — 반차와 남의 달력', () => {
  const TODAY = '2026-11-24';
  const raw = (id: string, summary: string, date: string, extra: Partial<RawEvent> = {}): RawEvent => ({
    calendarId: 'primary',
    id,
    summary,
    location: '',
    allDay: false,
    start: new Date(`${date}T10:00:00`).toISOString(),
    end: new Date(`${date}T11:00:00`).toISOString(),
    status: 'confirmed',
    eventType: 'default',
    htmlLink: '',
    meet: false,
    declined: false,
    holiday: false,
    canWrite: true,
    updated: '',
    ...extra,
  });
  const allDay = (date: string) => ({ allDay: true, start: date, end: addDays(date, 1) });

  it('공휴일 달력의 날 가운데 공휴일만 쉬는 날이다 — 기념일은 이름만 따로 싣는다', () => {
    const hol = (id: string, summary: string, date: string, extra: Partial<RawEvent> = {}) => raw(id, summary, date, { ...allDay(date), holiday: true, calendarId: 'holiday', canWrite: false, ...extra });
    const events = classifyEvents([
      hol('n1', '예시 기념일', '2026-11-24', { observance: true }),
      hol('h1', '예시 공휴일', '2026-11-25'),
      // 같은 날에 둘 다 — 쉬는 날이고, 기념일 이름도 남는다
      hol('h2', '예시 공휴일 둘', '2026-11-26'),
      hol('n2', '예시 기념일 둘', '2026-11-26', { observance: true }),
      hol('n3', '예시 기념일 셋', '2026-11-27', { observance: true }),
      hol('n4', '예시 기념일 넷', '2026-11-27', { observance: true }),
    ]);
    expect(events.map((e) => [e.title, e.kind, e.canWrite])).toContainEqual(['예시 기념일', 'observance', false]);
    const [week] = buildStrip(TODAY, events, []);
    const day = (date: string) => week.find((d) => d.date === date);
    expect(day('2026-11-24')).toMatchObject({ off: '', offPart: false, note: '예시 기념일', events: [], others: [] });
    expect(day('2026-11-25')).toMatchObject({ off: '예시 공휴일', offPart: false, note: '' });
    expect(day('2026-11-26')).toMatchObject({ off: '예시 공휴일 둘', note: '예시 기념일 둘' });
    // 같은 날 둘이면 가운뎃점으로 잇는다 — 차례는 일정을 늘어놓는 차례(같은 종일이면 제목순)
    expect(day('2026-11-27')).toMatchObject({ off: '', note: '예시 기념일 넷 · 예시 기념일 셋' });
    expect(day('2026-11-23')).toMatchObject({ off: '', note: '' });
    // 다음 일정에는 들지 않는다. 그날의 표시에는 공휴일과 함께 실리되 종류가 다르다
    expect(nextEvent(TODAY, events)).toBeNull();
    expect(week.flatMap((d) => d.marks.map((e) => `${d.date.slice(8)} ${e.kind}`))).toEqual(['24 observance', '25 holiday', '26 holiday', '26 observance', '27 observance', '27 observance']);
  });

  it('반차는 빨간 줄에 시각과 함께 나오고, 그날을 쉬는 날로 칠하지 않는다', () => {
    const events = classifyEvents([
      raw('half', '오후 반차', '2026-11-25', { start: new Date('2026-11-25T14:00:00').toISOString(), end: new Date('2026-11-25T18:00:00').toISOString() }),
      raw('full', '휴가', '2026-11-26', allDay('2026-11-26')),
    ]);
    const [week] = buildStrip(TODAY, events, []);
    const day = (date: string) => week.find((d) => d.date === date)!;
    expect(day('2026-11-25')).toMatchObject({ off: '14:00 오후 반차', offPart: true });
    expect(day('2026-11-26')).toMatchObject({ off: '휴가', offPart: false });
    expect(day('2026-11-27')).toMatchObject({ off: '', offPart: false });
  });

  it('같은 날 종일 휴가와 반차가 함께 있으면 종일 휴가가 그날의 표시다', () => {
    const events = classifyEvents([
      raw('half', '오전 반차', '2026-11-26', { start: new Date('2026-11-26T09:00:00').toISOString(), end: new Date('2026-11-26T13:00:00').toISOString() }),
      raw('full', '연차', '2026-11-26', allDay('2026-11-26')),
    ]);
    expect(buildStrip(TODAY, events, [])[0].find((d) => d.date === '2026-11-26')).toMatchObject({ off: '휴가', offPart: false });
  });

  it('남의 달력의 일정은 띠에만 옅게 — 내 일정·그날의 표시·다음 일정에는 넣지 않는다', () => {
    const other = { calendarId: 'damdang-a@example.com', other: true, calendarName: '담당A', canWrite: false };
    const events = classifyEvents([
      raw('mine', 'MX 주간 미팅', '2026-11-26'),
      raw('team', '가나스토어 정기점검', '2026-11-25', other),
      raw('team-off', '휴가', '2026-11-27', { ...other, ...allDay('2026-11-27') }),
      raw('team-past', '지난 현장 작업', '2026-11-20', other),
    ]);
    expect(events.find((e) => e.key.endsWith('/team'))).toMatchObject({ other: true, owner: '담당A' });
    expect(events.find((e) => e.key.endsWith('/mine'))).not.toHaveProperty('other');

    const [week] = buildStrip(TODAY, events, []);
    const day = (date: string) => week.find((d) => d.date === date)!;
    expect(day('2026-11-25').events).toEqual([]);
    expect(day('2026-11-25').others.map((e) => `${e.owner} ${e.title}`)).toEqual(['담당A 가나스토어 정기점검']);
    // 동료의 휴가는 내 휴가 표시(빨간 줄)가 되지 않는다
    expect(day('2026-11-27')).toMatchObject({ off: '', offPart: false });
    expect(day('2026-11-27').others.map((e) => e.title)).toEqual(['휴가']);
    expect(day('2026-11-26').events.map((e) => e.title)).toEqual(['MX 주간 미팅']);

    expect(nextEvent(TODAY, events)?.title).toBe('MX 주간 미팅'); // 더 가까운 동료 일정(11/25)이 아니라 내 일정
    expect(week.flatMap((d) => d.marks)).toEqual([]);
  });
});
