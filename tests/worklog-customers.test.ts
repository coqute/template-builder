/**
 * 작업일지의 고객사 (v0.30.0) — 모든 고객사의 일지를 한 폴더에 쓰고 사안 줄의 표지 `■ [고객사] …`로 가른다.
 * 값은 모두 합성 값이다(AB Z+·다솜라이프·가람물산·홍길동).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseTolerant, validate } from '@core/index';
import { detectCustomer, knownCustomer } from '../src/core/customer';
import type { WorklogFileText } from '../electron/worklog-types';
import { anchorGroupKey, anchorOf, caseGroupKey, findAnchor, followupHead } from '../src/planner/anchor';
import { applyOp, emptyState, PlannerError, type OpContext } from '../src/planner/ops';
import { scanWorklogs } from '../src/planner/sources/worklog';
import type { EventLink, PlannerState, WorklogAnchor } from '../src/planner/types';
import { doneBlock, eventBlock, hasEventBlock, tagForFolder } from '../src/planner/worklogWrite';
import {
  applyCustomerSettings,
  caseClient,
  caseHead,
  caseTag,
  cleanCustomerName,
  countByClient,
  customerFolderFor,
  customerNames,
  customerSettings,
  customersVersion,
  defaultCustomer,
  folderDefaultClient,
  isCustomerFolder,
  isRegisteredCustomer,
  leadingTag,
  resolveCustomerFolder,
  subscribeCustomers,
  tagCases,
  withCaseTag,
} from '../src/worklog/customers';
import { caseKey, parseCaseHeader, parseWorklog } from '../src/worklog/format';
import { lintWorklog } from '../src/worklog/lint';
import { clientsByFile, fileKey } from '../src/worklog/search';
import { buildWeeklyMd, clientDefault, defaultFolderMaps, learnFromReports, taggedClients } from '../src/worklog/toWeekly';

const FOLDER = '고객사 작업';
const ETC = '기타 작업 내용';

/** 고객사 둘을 등록하고 고객사 일지 폴더를 정해 둔 상태 */
function setup(over: { defaultCustomer?: string; folder?: string | null } = {}) {
  applyCustomerSettings({ names: ['다솜라이프', '가람물산'], defaultCustomer: over.defaultCustomer ?? '', folder: over.folder === undefined ? FOLDER : over.folder });
}

function file(date: string, folder: string, text: string): WorklogFileText {
  return { folder, name: `[${date}] 작업.txt`, date, title: '작업', size: text.length, mtimeMs: 1, text };
}

beforeEach(() => applyCustomerSettings({}));
afterEach(() => applyCustomerSettings({}));

describe('고객사 설정', () => {
  it('이름 다듬기 — 표지·요청자 괄호와 섞이는 글자는 받지 않는다', () => {
    expect(cleanCustomerName('  다솜   라이프 ')).toBe('다솜 라이프');
    for (const bad of ['', '   ', '다솜[라이프]', '다솜(라이프)', '다솜/라이프', 'a'.repeat(31), 12]) {
      expect(() => cleanCustomerName(bad)).toThrow();
    }
  });

  it('등록하면 아는 고객사가 된다 — 앱에 적힌 고객사 뒤에, 등록한 순서대로', () => {
    expect(customerNames()).toEqual(['AB Z+']);
    expect(knownCustomer('다솜라이프')).toBe('');
    setup();
    expect(customerNames()).toEqual(['AB Z+', '다솜라이프', '가람물산']);
    expect(knownCustomer('다솜 라이프')).toBe('다솜라이프'); // 띄어쓰기가 달라도 같은 고객사
    expect(isRegisteredCustomer('다솜라이프')).toBe(true);
    expect(isRegisteredCustomer('AB Z+')).toBe(false); // 앱에 적힌 고객사는 지울 수 없다
  });

  it('앱에 적힌 고객사와 같은 이름·겹친 이름·쓸 수 없는 이름은 등록 목록에서 빠진다', () => {
    const s = applyCustomerSettings({ names: ['ABZ+', '다솜라이프', '다솜 라이프', '가람[물산]', 7] });
    expect(s.names).toEqual(['다솜라이프']);
    expect(customerNames()).toEqual(['AB Z+', '다솜라이프']);
  });

  it('바뀐 것이 있을 때만 알린다', () => {
    const seen = vi.fn();
    const off = subscribeCustomers(seen);
    const v = customersVersion();
    setup();
    expect(customersVersion()).toBe(v + 1);
    setup(); // 같은 값
    expect(customersVersion()).toBe(v + 1);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    applyCustomerSettings({});
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('기본 고객사 — 정하지 않았으면 앱에 적힌 첫 고객사, 지운 고객사를 가리키면 첫 고객사로', () => {
    setup();
    expect(defaultCustomer()).toBe('AB Z+');
    setup({ defaultCustomer: '가람물산' });
    expect(defaultCustomer()).toBe('가람물산');
    applyCustomerSettings({ names: ['다솜라이프'], defaultCustomer: '가람물산', folder: FOLDER });
    expect(defaultCustomer()).toBe('AB Z+');
  });

  it('글에서 고객사 찾기 — 등록한 고객사도 일정 제목·폴더 이름에서 찾는다', () => {
    applyCustomerSettings({ names: ['다솜라이프', 'MX'] });
    expect(detectCustomer('다솜라이프 정기 점검')).toBe('다솜라이프');
    expect(detectCustomer('MX 방문')).toBe('MX');
    expect(detectCustomer('TICKET 정리')).toBe(''); // 짧은 영문 이름은 낱말로 떨어져 있을 때만
    expect(detectCustomer('제트플러스 회의')).toBe('AB Z+');
  });
});

describe('고객사 일지 폴더', () => {
  it('고르기 — 저장한 이름 → 고객사 이름이 든 폴더 → `고객사`가 든 폴더 → 기타·사내가 아닌 첫 폴더', () => {
    expect(resolveCustomerFolder(['AB Z+ 작업', ETC], '고객사 작업')).toBe('AB Z+ 작업'); // 저장한 이름이 없어졌다
    expect(resolveCustomerFolder([ETC, '고객사 작업'], '고객사 작업')).toBe('고객사 작업');
    expect(resolveCustomerFolder([ETC, '고객사 작업'], null)).toBe('고객사 작업');
    expect(resolveCustomerFolder([ETC, '일지'], null)).toBe('일지');
    expect(resolveCustomerFolder([ETC, '사내 자료'], null)).toBeNull();
    expect(resolveCustomerFolder([''], '')).toBe(''); // 작업일지 폴더 자체에 쓰는 경우
  });

  it('설정에 폴더가 있으면 그 폴더만, 없으면 이름으로 짐작한다', () => {
    setup({ folder: null });
    expect(isCustomerFolder('AB Z+ 작업')).toBe(true);
    expect(isCustomerFolder('고객사 작업')).toBe(true);
    expect(isCustomerFolder(ETC)).toBe(false);
    setup({ folder: '일지' });
    expect(isCustomerFolder('일지')).toBe(true);
    expect(isCustomerFolder('AB Z+ 작업')).toBe(false);
    expect(folderDefaultClient('일지')).toBe('AB Z+');
    expect(folderDefaultClient(ETC)).toBe('');
  });

  it('고객사의 일을 적을 폴더 — 아는 고객사는 모두 고객사 일지 폴더', () => {
    setup();
    const folders = [FOLDER, ETC];
    expect(customerFolderFor(folders, '다솜라이프')).toBe(FOLDER);
    expect(customerFolderFor(folders, 'AB Z+')).toBe(FOLDER);
    expect(customerFolderFor(folders, '사내')).toBeNull();
    expect(customerFolderFor(folders, '')).toBeNull();
    expect(customerFolderFor([ETC], '다솜라이프')).toBeNull();
  });
});

describe('사안 줄의 표지', () => {
  beforeEach(() => setup());

  it('등록한 고객사 이름일 때만 표지로 읽는다', () => {
    expect(leadingTag('[다솜라이프] (홍길동/메신저) 접속 오류')).toEqual({ client: '다솜라이프', length: 8 });
    expect(leadingTag('[다솜 라이프]접속 오류')).toEqual({ client: '다솜라이프', length: 8 });
    expect(leadingTag('[긴급] 접속 오류')).toBeNull();
    expect(leadingTag('(홍길동) [다솜라이프] 접속 오류')).toBeNull(); // 맨 앞이 아니다
  });

  it('표지는 사안 제목·사안 키에 들어가지 않는다', () => {
    const tagged = parseCaseHeader('[다솜라이프] (홍길동/메신저) 접속 오류 문의');
    expect(tagged).toMatchObject({ client: '다솜라이프', title: '접속 오류 문의' });
    expect(tagged.source?.names).toEqual(['홍길동']);
    expect(tagged.source?.channel).toBe('메신저');
    const plain = parseCaseHeader('(홍길동/메신저) 접속 오류 문의');
    expect(plain.client).toBeUndefined();
    expect(caseKey(tagged)).toBe(caseKey(plain));
    // 등록하지 않은 대괄호는 사안 글 그대로다
    expect(parseCaseHeader('[긴급] 접속 오류 문의')).toMatchObject({ title: '[긴급] 접속 오류 문의' });
    expect(parseCaseHeader('[긴급] 접속 오류 문의').client).toBeUndefined();
  });

  it('등록을 지우면 그 대괄호는 다시 사안 글로 읽힌다', () => {
    expect(parseWorklog('■ [가람물산] 점검').blocks[0]).toMatchObject({ client: '가람물산', title: '점검' });
    applyCustomerSettings({ names: ['다솜라이프'], folder: FOLDER });
    expect(parseWorklog('■ [가람물산] 점검').blocks[0].title).toBe('[가람물산] 점검');
  });

  it('적을 표지 — 폴더의 기본 고객사·모르는 고객사는 표지 없이', () => {
    expect(caseTag(FOLDER, '다솜라이프')).toBe('다솜라이프');
    expect(caseTag(FOLDER, '다솜 라이프')).toBe('다솜라이프');
    expect(caseTag(FOLDER, 'AB Z+')).toBe('');
    expect(caseTag(FOLDER, 'ABZ+')).toBe(''); // 옛 표기도 기본 고객사다
    expect(caseTag(FOLDER, '모르는곳')).toBe('');
    expect(caseTag(FOLDER, undefined)).toBe('');
    expect(caseTag(ETC, 'AB Z+')).toBe('AB Z+'); // 고객사 폴더가 아니면 기본 고객사도 표지를 단다
    setup({ defaultCustomer: '다솜라이프' });
    expect(caseTag(FOLDER, '다솜라이프')).toBe('');
    expect(caseTag(FOLDER, 'AB Z+')).toBe('AB Z+');
  });

  it('사안의 고객사 — 표지가 있으면 그 고객사, 없으면 폴더의 기본값', () => {
    expect(caseClient(FOLDER, { client: '가람물산' })).toBe('가람물산');
    expect(caseClient(FOLDER, {})).toBe('AB Z+');
    expect(caseClient(ETC, {})).toBe('');
    const doc = parseWorklog('[2026-12-01] 작업\n\n■ 사안 하나\n■ [다솜라이프] 사안 둘\n■ [다솜라이프] 사안 셋\n▶ 처리');
    expect([...countByClient(FOLDER, doc.blocks)]).toEqual([
      ['AB Z+', 1],
      ['다솜라이프', 2],
    ]);
  });

  it('표지 달기·바꾸기·떼기 — 나머지 글은 그대로', () => {
    expect(withCaseTag('■ (홍길동/메신저) 접속 오류', '다솜라이프')).toBe('■ [다솜라이프] (홍길동/메신저) 접속 오류');
    expect(withCaseTag('■ [다솜라이프] (홍길동/메신저) 접속 오류', '가람물산')).toBe('■ [가람물산] (홍길동/메신저) 접속 오류');
    expect(withCaseTag('■ [다솜라이프] (홍길동/메신저) 접속 오류', '')).toBe('■ (홍길동/메신저) 접속 오류');
    expect(withCaseTag('■ [긴급] 접속 오류', '가람물산')).toBe('■ [가람물산] [긴급] 접속 오류'); // 표지가 아닌 대괄호는 사안 글이다
    expect(withCaseTag('▶ 처리', '가람물산')).toBe('▶ 처리');
    expect(tagCases('■ 사안 하나\n▶ 처리\n\n■ (홍길동) 사안 둘\n- 확인', '가람물산')).toBe('■ [가람물산] 사안 하나\n▶ 처리\n\n■ [가람물산] (홍길동) 사안 둘\n- 확인');
    expect(tagCases('■ 사안 하나', '')).toBe('■ 사안 하나');
    expect(caseHead({ tag: '가람물산', source: '홍길동/메일', title: '접속 오류' })).toBe('■ [가람물산] (홍길동/메일) 접속 오류');
    expect(caseHead({ title: '접속 오류' })).toBe('■ 접속 오류');
  });
});

describe('사안을 가리키는 닻', () => {
  beforeEach(() => setup());
  const TEXT = '[2026-12-01] 작업\n\n■ (홍길동/메신저) 접속 오류 문의\n▶ 안내\n\n■ [다솜라이프] (김철수/메일) 접속 오류 문의\n▶ 회신 대기\n\n■ [AB Z+] 정기 점검\n▶ 점검';
  const f = file('2026-12-01', FOLDER, TEXT);
  /** 고객사를 등록한 뒤에 읽어야 표지를 알아본다 — 테스트마다 읽는다 */
  function read() {
    const doc = parseWorklog(TEXT);
    const [mine, theirs, base] = doc.blocks.filter((b) => b.kind === 'case');
    return { doc, mine, theirs, base };
  }

  it('제목이 같아도 고객사 표지가 다르면 다른 사안이다', () => {
    const { doc, mine, theirs } = read();
    const a = anchorOf(f, doc, mine);
    const b = anchorOf(f, doc, theirs);
    expect(a.client).toBeUndefined();
    expect(a.nth).toBe(0);
    expect(b).toMatchObject({ client: '다솜라이프', nth: 0, caseKey: a.caseKey, title: '접속 오류 문의', source: '김철수/메일' });
    expect(anchorGroupKey(a)).not.toBe(anchorGroupKey(b));
    expect(findAnchor(doc, a)).toBe(mine);
    expect(findAnchor(doc, b)).toBe(theirs);
  });

  it('기본 고객사의 표지를 손으로 적은 사안은 표지 없는 사안과 같다', () => {
    const { doc, base } = read();
    expect(anchorOf(f, doc, base).client).toBeUndefined();
    expect(caseGroupKey(FOLDER, 'k', caseTag(FOLDER, 'AB Z+'))).toBe(caseGroupKey(FOLDER, 'k'));
  });

  it('표지 없는 사안의 묶음 키는 예전 그대로다 — 무시해 둔 후보가 그대로 맞는다', () => {
    expect(caseGroupKey(FOLDER, '접속오류문의')).toBe(`${FOLDER}\u0000접속오류문의`);
    expect(caseGroupKey(FOLDER, '접속오류문의', '다솜 라이프')).toBe(`${FOLDER}\u0000접속오류문의\u0000다솜라이프`);
  });

  it('표지를 고쳐 적어 닻과 어긋나면 같은 제목의 첫 사안을 찾는다', () => {
    const { doc, mine, theirs } = read();
    const b = anchorOf(f, doc, theirs);
    const edited = parseWorklog(TEXT.replace('■ [다솜라이프] (김철수/메일)', '■ [가람물산] (김철수/메일)'));
    expect(findAnchor(edited, b)?.startLine).toBe(mine.startLine);
    expect(findAnchor(parseWorklog('■ 다른 사안'), { ...b, line: 1 })?.title).toBe('다른 사안'); // 키가 없어지면 줄 번호로
  });

  it('후속 블록의 머리에도 같은 표지를 단다', () => {
    const { doc, mine, theirs } = read();
    expect(followupHead(anchorOf(f, doc, theirs), '2026-12-03')).toBe('■ [다솜라이프] (김철수/메일) 접속 오류 문의 (12/1 문의 후속)');
    expect(followupHead(anchorOf(f, doc, mine), '2026-12-01')).toBe('■ (홍길동/메신저) 접속 오류 문의 (후속)');
  });
});

describe('홈 — 일지의 열린 사안', () => {
  beforeEach(() => setup());

  it('후보의 고객사는 표지를 따르고, 같은 제목의 다른 고객사 사안은 따로 선다', () => {
    const files = [
      file('2026-12-01', FOLDER, '[2026-12-01] 작업\n\n■ (홍길동/메신저) 접속 오류 문의\n▶ 원인 확인 중\n\n■ [다솜라이프] (김철수/메일) 접속 오류 문의\n▶ 회신 대기'),
      file('2026-12-02', FOLDER, '[2026-12-02] 작업\n\n■ (홍길동/메신저) 접속 오류 문의 (12/1 문의 후속)\n▶ 조치 완료'),
      file('2026-12-02', ETC, '[2026-12-02] 사내\n\n■ 가이드 문서 작성\n▶ 초안 전달 — 회신 대기'),
    ].map((x, i) => ({ ...x, name: `[${x.date}] 작업${i}.txt` }));
    const scan = scanWorklogs(files, { today: '2026-12-03', lookbackDays: 30, clientOf: (folder) => folderDefaultClient(folder) || '사내' });
    // 기본 고객사의 사안은 닫혔고, 다솜라이프의 같은 제목 사안은 열려 있다
    expect(scan.candidates.map((c) => [c.title, c.client])).toEqual([
      ['가이드 문서 작성', '사내'],
      ['접속 오류 문의', '다솜라이프'],
    ]);
    expect(scan.candidates[1].anchor).toMatchObject({ client: '다솜라이프', folder: FOLDER });
    expect([...scan.closed.keys()]).toEqual([caseGroupKey(FOLDER, caseKey({ title: '접속 오류 문의' }))]);
  });
});

describe('홈 — 일지에 적는 블록', () => {
  beforeEach(() => setup());

  it('손으로 넣은 할 일을 끝냈을 때 — 기본 고객사가 아니면 표지를 단다', () => {
    const task = { title: '방화벽 정책 요청', origin: { kind: 'manual' as const } };
    expect(doneBlock(task, '2026-12-03')).toBe('■ 방화벽 정책 요청\n▶ 처리 완료');
    expect(doneBlock(task, '2026-12-03', caseTag(FOLDER, '가람물산'))).toBe('■ [가람물산] 방화벽 정책 요청\n▶ 처리 완료');
    expect(doneBlock(task, '2026-12-03', caseTag(FOLDER, 'AB Z+'))).toBe('■ 방화벽 정책 요청\n▶ 처리 완료');
  });

  it('일지 사안에서 온 할 일은 그 사안의 표지를 따른다', () => {
    const anchor: WorklogAnchor = { folder: FOLDER, name: '[2026-12-01] 작업.txt', date: '2026-12-01', caseKey: '접속오류문의', nth: 0, line: 6, title: '접속 오류 문의', source: '김철수/메일', client: '다솜라이프' };
    expect(doneBlock({ title: '접속 오류 문의', origin: { kind: 'worklog', anchor } }, '2026-12-03')).toBe('■ [다솜라이프] (김철수/메일) 접속 오류 문의 (12/1 문의 후속)\n▶ 처리 완료');
  });

  it('회의 블록 — 다른 고객사의 회의에는 표지를 달고, 표지가 다르면 같은 회의로 보지 않는다', () => {
    const block = eventBlock({ title: '주간 미팅', kind: 'meeting' });
    expect(tagForFolder(block, FOLDER, '가람물산')).toBe('■ [가람물산] 주간 미팅 회의 (캘린더 일정)');
    expect(tagForFolder(block, FOLDER, 'AB Z+')).toBe(block);
    expect(tagForFolder(block, FOLDER, '')).toBe(block);
    const text = `[2026-12-03] 작업\n\n${block}\n▶ 참석`;
    expect(hasEventBlock(text, block)).toBe(true);
    expect(hasEventBlock(text, tagForFolder(block, FOLDER, '가람물산'))).toBe(false);
  });
});

describe('폴더 이름 바꾸기 — 홈의 할 일·일정 이음이 따라간다', () => {
  const ctx: OpContext = { now: '2026-12-03T01:00:00.000Z', today: '2026-12-03', by: 'app', newId: () => 't_1' };
  const anchor = (folder: string): WorklogAnchor => ({ folder, name: '[2026-12-01] 작업.txt', date: '2026-12-01', caseKey: '접속오류문의', nth: 0, line: 3, title: '접속 오류 문의', source: '홍길동/메신저' });

  function seeded(): PlannerState {
    let s = emptyState();
    s = applyOp(s, { type: 'task.add', draft: { title: '접속 오류 문의', origin: { kind: 'worklog', anchor: anchor('AB Z+ 작업') } } }, ctx).state;
    s = applyOp(s, { type: 'task.add', draft: { title: '사내 자료', origin: { kind: 'worklog', anchor: anchor(ETC) } } }, { ...ctx, newId: () => 't_2' }).state;
    s = applyOp(s, { type: 'link.set', link: { calendarId: 'primary', eventId: 'e1', anchor: anchor('AB Z+ 작업') } as EventLink }, ctx).state;
    return { ...s, hiddenCandidates: [`AB Z+ 작업\u0000패치안내@2026-11-30`, `${ETC}\u0000가이드@2026-11-30`] };
  }

  it('그 폴더를 가리키던 할 일·일정 이음·무시한 후보만 새 이름으로', () => {
    const before = seeded();
    const { state, log } = applyOp(before, { type: 'worklog.folder', from: 'AB Z+ 작업', to: '고객사 작업' }, ctx);
    expect(state.tasks.map((t) => (t.origin.kind === 'worklog' ? t.origin.anchor.folder : ''))).toEqual(['고객사 작업', ETC]);
    expect(state.links.map((l) => l.anchor.folder)).toEqual(['고객사 작업']);
    expect(state.hiddenCandidates).toEqual([`고객사 작업\u0000패치안내@2026-11-30`, `${ETC}\u0000가이드@2026-11-30`]);
    expect(state.rev).toBe(before.rev + 1);
    expect(log).toMatchObject({ op: 'worklog.folder', after: { from: 'AB Z+ 작업', to: '고객사 작업' } });
    // 나머지 칸은 그대로
    expect(state.tasks[0]).toMatchObject({ title: '접속 오류 문의', id: before.tasks[0].id });
  });

  it('틀린 이름은 받지 않는다', () => {
    for (const to of ['', '  ', 'AB Z+ 작업', 'a/b', 'a\\b']) {
      expect(() => applyOp(seeded(), { type: 'worklog.folder', from: 'AB Z+ 작업', to }, ctx)).toThrow(PlannerError);
    }
  });
});

describe('형식 제안 — 고객사 표지', () => {
  beforeEach(() => setup());
  const ctxFile = { date: '2026-12-01', title: '작업', folder: FOLDER };
  const lint = (body: string) => lintWorklog(`[2026-12-01] 작업\n\n${body}`, ctxFile).filter((i) => i.code.startsWith('tag-') || i.code === 'dup-case');

  it('등록한 고객사와 한 글자 다른 대괄호 — 고치는 길을 준다', () => {
    const [issue] = lint('■ [다솜라이브] (홍길동/메신저) 접속 오류\n▶ 안내');
    expect(issue).toMatchObject({ code: 'tag-typo', severity: 'warning', line: 3 });
    expect(issue.fixes).toEqual([{ label: '[다솜라이프]로 고치기', fix: { kind: 'replace-line', line: 3, text: '■ [다솜라이프] (홍길동/메신저) 접속 오류' } }]);
  });

  it('등록하지 않은 이름 — 등록하는 길을 준다. 이름으로 쓸 수 없는 글은 알리지 않는다', () => {
    const [issue] = lint('■ [새고객] 접속 오류\n▶ 안내');
    expect(issue).toMatchObject({ code: 'tag-unknown', severity: 'info', line: 3 });
    expect(issue.fixes?.[0].fix).toEqual({ kind: 'add-customer', name: '새고객' });
    expect(lint('■ [1/2 차] 접속 오류\n▶ 안내')).toEqual([]);
    expect(lint('■ [다솜라이프] 접속 오류\n▶ 안내')).toEqual([]);
  });

  it('제목이 같아도 고객사가 다르면 겹친 사안으로 보지 않는다', () => {
    expect(lint('■ 접속 오류\n▶ 안내\n\n■ [다솜라이프] 접속 오류\n▶ 안내')).toEqual([]);
    expect(lint('■ 접속 오류\n▶ 안내\n\n■ [AB Z+] 접속 오류\n▶ 안내').map((i) => i.code)).toEqual(['dup-case']);
    expect(lint('■ [다솜라이프] 접속 오류\n▶ 안내\n\n■ [다솜 라이프] 접속 오류\n▶ 추가 안내').map((i) => i.code)).toEqual(['dup-case']);
  });
});

describe('날마다의 고객사', () => {
  beforeEach(() => setup());

  it('사안이 많은 순으로, 표지 없는 사안은 폴더의 기본 고객사로 센다', () => {
    const a = file('2026-12-01', FOLDER, '[2026-12-01] 작업\n\n■ 사안 하나\n\n■ [다솜라이프] 사안 둘\n\n■ [다솜라이프] 사안 셋');
    const b = file('2026-12-02', ETC, '[2026-12-02] 사내\n\n■ 자료 작성\n\n■ [가람물산] 방문 준비');
    const old = file('2026-11-30', FOLDER, '1. 옛 번호식 일지\n2. 내용');
    const map = clientsByFile([a, b, old]);
    expect(map.get(fileKey(a))).toEqual([
      { client: '다솜라이프', line: 5, count: 2 },
      { client: 'AB Z+', line: 3, count: 1 },
    ]);
    // 기타 폴더의 표지 없는 사안에는 고객사가 없다
    expect(map.get(fileKey(b))).toEqual([{ client: '가람물산', line: 5, count: 1 }]);
    // ■ 없는 옛 일지는 기본 고객사의 날로 둔다
    expect(map.get(fileKey(old))).toEqual([{ client: 'AB Z+', line: 1, count: 0 }]);
  });
});

describe('작업일지 → 주간보고', () => {
  beforeEach(() => setup());
  const history = parseTolerant(`@PREV 2026-11-16 ~ 2026-11-22
@CURRENT 2026-11-23 ~ 2026-11-29
@AUTHOR 홍길동

# 2026-11-16(월)
@LOC 한강 제트플러스 4F
@CUS 한강 SRE
@SUM [AB Z+] (홍길동/메신저) 이벤트 설정
- 안내

# 2026-11-17(화)
@LOC 남산 다솜타워
@CUS 다솜라이프 운영팀
@SUM [다솜라이프] (김철수/메일) 설치 지원
- 지원
`).report;
  const learn = learnFromReports([history]);
  const DAY = '[2026-11-24] 작업\n\n■ (홍길동/메신저) 접속 오류 문의\n▶ 안내\n\n■ [다솜라이프] (박민수/유선) 접속 오류 문의\n▶ 원격 점검\n\n■ [가람물산] 설치 일정 협의\n▶ 일정 확정';

  it('고객사 일지 폴더의 기본값은 기본 고객사 — 폴더 이름에 고객사가 없어도', () => {
    expect(defaultFolderMaps([FOLDER, ETC], learn, '예시IT')).toEqual([
      { folder: FOLDER, client: 'AB Z+', cus: '한강 SRE', loc: '한강 제트플러스 4F' },
      { folder: ETC, client: '사내', cus: '사내 (예시IT)', loc: '한강 제트플러스 4F' },
    ]);
  });

  it('그 주에 표지로 든 고객사 — 처음 나온 순, 폴더의 고객사는 빼고', () => {
    const maps = defaultFolderMaps([FOLDER, ETC], learn, '예시IT');
    expect(taggedClients([file('2026-11-24', FOLDER, DAY), file('2026-12-01', FOLDER, '■ [가람물산] 다음 주 일')], maps, '2026-11-23')).toEqual(['다솜라이프', '가람물산']);
    expect(clientDefault('다솜라이프', learn)).toEqual({ client: '다솜라이프', cus: '다솜라이프 운영팀', loc: '남산 다솜타워' });
    expect(clientDefault('가람물산', learn)).toEqual({ client: '가람물산', cus: '가람물산', loc: '' }); // 처음 보는 고객사
  });

  it('표지 있는 사안은 그 고객사의 항목으로 — @SUM 토큰·@CUS·@LOC가 그 고객사의 값', () => {
    const maps = defaultFolderMaps([FOLDER, ETC], learn, '예시IT');
    const { md, stats } = buildWeeklyMd({
      prevStart: '2026-11-23',
      author: '홍길동',
      files: [file('2026-11-24', FOLDER, DAY)],
      maps,
      clients: [{ client: '가람물산', cus: '가람물산 전산팀', loc: '가람물산 본사' }],
      learn,
    });
    expect(md).toContain(
      [
        '# 2026-11-24(화)',
        '@LOC 한강 제트플러스 4F',
        '@CUS 한강 SRE',
        '@SUM [AB Z+] (홍길동/메신저) 접속 오류 문의',
        '- 안내',
        '',
        '@LOC 남산 다솜타워',
        '@CUS 다솜라이프 운영팀',
        '@SUM [다솜라이프] (박민수/유선) 접속 오류 문의',
        '- 원격 점검',
        '',
        '@LOC 가람물산 본사',
        '@CUS 가람물산 전산팀',
        '@SUM [가람물산] 설치 일정 협의',
        '- 일정 확정',
      ].join('\n'),
    );
    // 제목이 같아도 고객사가 다르면 합치지 않는다
    expect(stats).toMatchObject({ items: 3, merged: 0 });
    const parsed = parseTolerant(md);
    expect([...parsed.diagnostics, ...validate(parsed.report).issues].filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('고객사를 하나도 등록하지 않았으면 전과 같다 — 대괄호는 사안 글', () => {
    applyCustomerSettings({});
    const maps = defaultFolderMaps(['AB Z+ 작업', ETC], learn, '예시IT');
    const { md } = buildWeeklyMd({ prevStart: '2026-11-23', author: '홍길동', files: [file('2026-11-24', 'AB Z+ 작업', DAY)], maps, learn });
    expect(md).toContain('@SUM [AB Z+] (홍길동/메신저) 접속 오류 문의');
    expect(md).toContain('@SUM [AB Z+] [가람물산] 설치 일정 협의');
    expect(customerSettings().names).toEqual([]);
  });
});
