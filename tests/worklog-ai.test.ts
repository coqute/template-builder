import { describe, expect, it } from 'vitest';
import type { AiCompleteResult } from '../electron/ai-types';
import { Masker } from '../src/ai/mask';
import { BLOCK_SCHEMA, BLOCK_SYSTEM, cleanRequester, dropWaiting, followSuffix, hasWaiting, maskNames, planBlockFromChat, plainEnding, renderBlocks, speakerNames, titledNames } from '../src/ai/worklogAi';
import { parseWorklog } from '../src/worklog/format';

type Ok = Extract<AiCompleteResult, { ok: true }>;
const ok = (json: unknown): Ok => ({ ok: true, json, model: 'claude-opus-5-5', usage: { input: 1000, output: 500, cacheRead: 0 }, fallbackUsed: false, ms: 3000 });

// 가명·합성 대화
const CHAT = `[홍길동] [오후 2:31] 192.0.2.40 서버 프로세스 감시 이벤트가 메일로 안 와요
[박민수] [오후 2:40] 이벤트 설정 > 수신 대상에 메일 그룹 추가하시면 됩니다. 버전은 2.5.1 이상이어야 해요
[박민수] [오후 2:41] 조회는 이걸로 하세요
SELECT oid FROM agent WHERE pid = 1234;
[홍길동] [오후 2:50] 됐습니다 감사합니다`;

describe('대화 → 블록', () => {
  const plan = planBlockFromChat(
    { chat: CHAT, channel: '메신저', requester: '', myName: '박민수', date: '2026-10-20', knownNames: ['홍길동', '김철수'] },
    'claude-opus-5-5',
  )!;

  it('알고 있는 이름·내 이름·IP를 가려서 보낸다', () => {
    expect(plan.request.user).not.toMatch(/홍길동|박민수|192\.0\.2\.40/);
    expect(plan.request.user).toContain('대화 속 엔지니어(나): ⟦P');
    expect(plan.masker.summary()).toMatchObject({ P: 2, IP: 1 });
    expect(plan.request.schema).toBeTruthy();
  });

  it('응답 → 작업일지 블록 (이름 되살림·호칭 떼기, 전달물은 원문 그대로일 때만)', () => {
    const p = plan.masker;
    const tokenOf = (name: string) => maskNames(name, ['홍길동', '박민수'], new Masker()) && [...plan.request.user.matchAll(/⟦P\d⟧/g)].map((m) => m[0]).find((t) => p.original(t) === name)!;
    const res = ok({
      blocks: [
        {
          requester: `${tokenOf('홍길동')} 님`,
          title: '프로세스 감시 이벤트 메일 미수신 문의',
          notes: [],
          acts: [{ text: '수신 대상 메일 그룹 추가 방법 안내', facts: [{ text: '에이전트 2.5.1 이상 필요', details: ['⟦IP1⟧ 서버 대상'] }] }],
          deliverables: [
            { name: '에이전트 조회 쿼리', raw: 'SELECT oid FROM agent WHERE pid = 1234;' },
            { name: '바뀐 쿼리', raw: 'SELECT * FROM agent;' },
          ],
        },
      ],
      questions: ['해결 여부 확인'],
    });
    const r = renderBlocks(plan, res);
    expect(r.text).toBe(
      [
        '■ (홍길동/메신저) 프로세스 감시 이벤트 메일 미수신 문의',
        '',
        '▶ 수신 대상 메일 그룹 추가 방법 안내',
        '- 에이전트 2.5.1 이상 필요',
        '  > 192.0.2.40 서버 대상',
        '',
        '※ 에이전트 조회 쿼리',
        'SELECT oid FROM agent WHERE pid = 1234;',
      ].join('\n'),
    );
    expect(r.warnings.join(' ')).toContain('바뀐 쿼리');
    expect(r.questions).toEqual(['해결 여부 확인']);
    expect(r.usd).toBeGreaterThan(0);
  });

  it('대화에 없는 숫자는 경고한다', () => {
    const r = renderBlocks(plan, ok({ blocks: [{ requester: '', title: '패치 3.1.0 적용', notes: [], acts: [], deliverables: [] }], questions: [] }));
    expect(r.text).toBe('■ 패치 3.1.0 적용');
    expect(r.warnings[0]).toContain('3.1.0');
  });

  it('호칭 떼기', () => {
    expect(cleanRequester('홍길동 대리님, 김철수 책임')).toBe('홍길동, 김철수');
  });
});

// v0.13.2 — 요청 내용을 작업일지 루틴 형식(STEP 4·5)과 다시 대조
describe('대화 → 블록: 요청 내용이 지금 일지 형식과 맞는다', () => {
  it('지침에 루틴의 상태 어휘·URL 금지·회의 모양·수행 불명 처리가 있다', () => {
    // 2026-12-04 — 끝맺음은 팀 기준 보고서를 따른다: 알린 일은 그 낱말로 끝내고(… 안내·… 전달), 알리는 일에 '완료'를 붙이거나 줄표 꼬리를 달지 않는다
    expect(BLOCK_SYSTEM).toContain('한 일 줄은 한 일을 가리키는 낱말로 끝낸다');
    for (const w of ['"… 안내"·"… 전달"·"… 회신"·"… 공유"', '"… 요청"·"… 확인 요청"', '"… 적용 완료"·"… 패치 완료"']) {
      expect(BLOCK_SYSTEM).toContain(w);
    }
    expect(BLOCK_SYSTEM).toContain('알리는 일에 "완료"를 붙이지 않는다');
    expect(BLOCK_SYSTEM).toContain('상태 꼬리를 달지 않는다');
    expect(BLOCK_SYSTEM).toContain('"문의 발송"이라고 쓰지 않는다');
    expect(BLOCK_SYSTEM).toContain('"제조사지원 리마인드"로 쓴다');
    expect(BLOCK_SYSTEM).toContain('"전달"로 끝낸다');
    // 전의 상태 어휘(안내 완료·전달 완료·패치 전달)를 쓰라는 말과 꼬리를 붙이라는 말이 남아 있지 않다
    expect(BLOCK_SYSTEM).not.toContain('상태는 한 가지만 쓴다');
    expect(BLOCK_SYSTEM).not.toContain('안내 완료, 전달 완료, 패치 전달');
    expect(BLOCK_SYSTEM).not.toContain('처럼 붙인다');
    expect(BLOCK_SYSTEM).not.toContain('문의 발송, 원인');
    // 2026-11-24 — 루틴과 같이, 대화에 없는 계획·확인 사항을 상태로 지어 붙이지 않는다(홈이 남은 할 일로 읽는다)
    // 2026-12-04 — 기다림·회신 계획(회신 대기·회신 예정)도 쓰지 않는다
    expect(BLOCK_SYSTEM).not.toContain('상태는 두 가지만 쓴다');
    expect(BLOCK_SYSTEM).toContain('기다림과 회신 계획은 쓰지 않는다');
    expect(BLOCK_SYSTEM).toContain('보낸 것까지만 쓴다');
    expect(BLOCK_SYSTEM).not.toContain('아직 답이 없는 것(');
    expect(BLOCK_SYSTEM).toContain('acts와 notes를 비운다');
    expect(BLOCK_SYSTEM).toContain('지어 붙이지 않는다');
    expect(BLOCK_SYSTEM).not.toContain('notes에 상태만 쓴다');
    expect(BLOCK_SYSTEM).not.toContain('패치·설정 안내를 받았을 뿐이면 "현장 적용 여부 확인 필요"');
    expect(BLOCK_SYSTEM).toContain('" — 안내 완료"·" — 제조사지원 회신 대기" 같은 꼬리를 붙이지 않는다');
    expect(BLOCK_SYSTEM).toMatch(/URL을 쓰지 않는다\(전달물 원문 안은 예외\)/);
    expect(BLOCK_SYSTEM).toContain('⟦URL1⟧은 전달물 원문에만 둔다');
    expect(BLOCK_SYSTEM).toContain('{회의명} 회의');
    expect(BLOCK_SYSTEM).toContain('전달물로 남긴 내용은 facts로 다시 요약하지 않는다');
    expect(BLOCK_SYSTEM).toContain('원인 한 줄과 조치 한 줄');
    // v0.30.2 — 루틴의 "받기만 하고 내가 한 일이 없는 사안은 ■ 한 줄만"을 대화에도: 받은 안내에 "확인했습니다"라고 답한 것은 한 일이 아니다
    expect(BLOCK_SYSTEM).toContain('받기만 한 것은 한 일이 아니다');
    expect(BLOCK_SYSTEM).toContain('"안내 확인"·"적용 방법 확인"으로 쓰지 않는다');
    expect(BLOCK_SYSTEM).toContain('안내에 든 설정·명령도 옮기지 않는다');
    // 문의의 답으로 받은 것은 전처럼 내가 한 일로 쓴다(제조사지원 회신 확인 같은 것)
    expect(BLOCK_SYSTEM).toContain('내가 문의했거나 다루던 문제의 답으로 받은 안내·회신은 그것을 받아 내가 한 일로 쓴다');
    expect(BLOCK_SYSTEM).toContain('셋 이상 받았어도 둘까지만');
    // 실제 일지(2026-09 이후 28개)에는 시각·요일이 없고 일정은 M/D로 적혀 있다
    expect(BLOCK_SYSTEM).toContain('날짜를 M/D로 쓴다');
    expect(BLOCK_SYSTEM).toContain('날짜를 계산해 넣지 말고');
    // 지침의 칸 이름이 응답 형식의 칸과 어긋나지 않는다
    const block = BLOCK_SCHEMA.properties.blocks.items;
    for (const key of block.required) expect(BLOCK_SYSTEM).toContain(key);
    expect(block.required).toContain('followup');
  });

  it('지침에 실제 사람 이름·시각이 든 예시가 없다', () => {
    expect(titledNames(BLOCK_SYSTEM)).toEqual([]);
    expect(BLOCK_SYSTEM).not.toMatch(/[가-힣]{2,4}\s?(?:책임|대리|과장|차장|부장)님/);
  });

  it('대화 줄 머리의 화자 이름을 읽는다 (이름 + 시각이 있는 머리만)', () => {
    expect(speakerNames('[윤서준] [오후 2:31] 안녕하세요\n[개발팀 최하늘] [오전 9:05] 네')).toEqual(['윤서준', '개발팀 최하늘', '최하늘']);
    expect(speakerNames('2026년 10월 20일 오후 2:31, 윤서준 : 확인 부탁드립니다')).toEqual(['윤서준']);
    expect(speakerNames('2026. 10. 20. 오후 2:31, 윤서준 대리 : 확인 부탁드립니다')).toEqual(['윤서준']);
    expect(speakerNames('윤서준 대리  오후 2:31\n확인 부탁드립니다')).toEqual(['윤서준']);
    expect(speakerNames('[오후 2:31] 윤서준\n확인 부탁드립니다')).toEqual(['윤서준']);
    // 메모의 머리말·시각 없는 줄은 이름으로 보지 않는다
    expect(speakerNames('원인: 수신 그룹 누락\n조치: 그룹 추가\n재기동 후 14:31 정상')).toEqual([]);
  });

  it('직함·님이 붙은 이름을 읽고, 이어지는 낱말은 이름으로 보지 않는다', () => {
    expect(titledNames('최하늘 책임님께 문의했고 윤서준님이 회신, 박과장님도 확인')).toEqual(['최하늘', '윤서준', '박과장']);
    expect(titledNames('서버의 프로세스 감시, 서울 대리점, 고객의 대표가 요청, 기술팀 팀장 확인, 담당자님 회신')).toEqual([]);
  });

  it('일지에 없는 화자·제3자의 이름도 가려서 보낸다', () => {
    const chat = [
      '[윤서준] [오후 2:31] 192.0.2.40 서버 패치 일정 문의드립니다. 최하늘 책임님께도 공유 부탁드려요',
      '[박민수] [오후 2:40] 내일 적용 예정입니다',
    ].join('\n');
    const p = planBlockFromChat({ chat, channel: '카톡', requester: '', myName: '박민수', date: '2026-11-12', knownNames: [] }, 'claude-opus-5-5')!;
    expect(JSON.stringify(p.request)).not.toMatch(/윤서준|최하늘|박민수|192\.0\.2\.40/);
    expect(p.masker.summary()).toMatchObject({ P: 3, IP: 1 });
  });

  it('후속 표시 — 날짜는 대화에 적혀 있을 때만 쓴다', () => {
    expect(followSuffix('', '10/15 문의 건')).toBe('');
    expect(followSuffix(undefined, '')).toBe('');
    expect(followSuffix('10/15', '10/15에 문의드린 건 관련입니다')).toBe(' (10/15 문의 후속)');
    expect(followSuffix('10/15', '10월 15일에 문의드린 건')).toBe(' (10/15 문의 후속)');
    expect(followSuffix('10/15', '지난번 문의드린 건')).toBe(' (후속)');
    expect(followSuffix('10/15', '에이전트 2.10.15 설치')).toBe(' (후속)');
    expect(followSuffix('후속', '지난번 문의드린 건')).toBe(' (후속)');
  });

  const CHAT2 = [
    '[홍길동] [오후 2:31] 10/15에 문의드린 로그 수집 누락 건, 가이드 https://docs.example.com/log 보고 설정했는데 그대로입니다',
    '[박민수] [오후 2:50] 제조사지원에 다시 문의했습니다. 우선 아래 옵션 넣어 주세요',
    'log.forward.enabled=true',
    '[홍길동] [오후 3:10] 넣었습니다',
  ].join('\n');
  const plan2 = planBlockFromChat({ chat: CHAT2, channel: '메신저', requester: '', myName: '박민수', date: '2026-11-12', knownNames: ['홍길동'] }, 'claude-opus-5-5')!;
  const P = (name: string) => [...plan2.request.user.matchAll(/⟦P\d⟧/g)].map((m) => m[0]).find((t) => plan2.masker.original(t) === name)!;

  it('응답을 일지 형식 그대로 만든다 — 줄 종류·빈 줄·후속 표시·상태 꼬리', () => {
    const r = renderBlocks(
      plan2,
      ok({
        blocks: [
          {
            requester: P('홍길동'),
            title: '로그 수집 누락 문의',
            followup: '10/15',
            notes: ['가이드대로 설정 후에도 동일 증상'],
            acts: [
              { text: '제조사지원 재문의', facts: [{ text: '원인: 확인 중 — 제조사지원 회신 대기', details: [] }] },
              { text: '임시 설정 안내', facts: [{ text: '대상: 로그 수집 에이전트', details: ['적용 후 재기동 필요 여부 미확인'] }] },
            ],
            deliverables: [{ name: '로그 수집 옵션', raw: 'log.forward.enabled=true' }],
          },
        ],
        questions: [],
      }),
    );
    expect(r.text).toBe(
      [
        '■ (홍길동/메신저) 로그 수집 누락 문의 (10/15 문의 후속)',
        '※ 가이드대로 설정 후에도 동일 증상',
        '',
        '▶ 제조사지원 재문의',
        // 모델이 기다림 꼬리를 붙여도 일지에는 들어가지 않는다 (2026-12-04)
        '- 원인: 확인 중',
        '',
        '▶ 임시 설정 안내',
        '- 대상: 로그 수집 에이전트',
        '  > 적용 후 재기동 필요 여부 미확인',
        '',
        '※ 로그 수집 옵션',
        'log.forward.enabled=true',
      ].join('\n'),
    );
    expect(r.warnings).toEqual([]);
    // 일지 형식 해석기가 같은 줄 종류로 읽는다
    const doc = parseWorklog(`[2026-11-12] 제목\n\n${r.text}`);
    expect(doc.lines.map((l) => l.kind).filter((k) => k !== 'blank' && k !== 'title')).toEqual(['case', 'note', 'act', 'fact', 'act', 'fact', 'detail', 'deliverable', 'raw']);
    expect(doc.blocks[0].source?.names).toEqual(['홍길동']);
  });

  it('본문 줄에 URL이 들어오면 한 번 알린다 (전달물 원문 안은 그대로 둔다)', () => {
    const body = renderBlocks(
      plan2,
      ok({
        blocks: [
          {
            requester: '',
            title: '로그 수집 누락 문의',
            followup: '',
            notes: ['⟦URL1⟧ 가이드 참고'],
            acts: [{ text: '설정 안내', facts: [{ text: '가이드 ⟦URL1⟧ 전달', details: [] }] }],
            deliverables: [],
          },
        ],
        questions: [],
      }),
    );
    expect(body.warnings.filter((w) => w.includes('URL'))).toHaveLength(1);
    const raw = renderBlocks(
      plan2,
      ok({
        blocks: [{ requester: '', title: '로그 수집 누락 문의', followup: '', notes: [], acts: [], deliverables: [{ name: '옵션', raw: 'log.forward.enabled=true' }] }],
        questions: [],
      }),
    );
    expect(raw.warnings).toEqual([]);
  });

  it('수행 내용이 없으면 ■와 ※만 남는다', () => {
    const r = renderBlocks(plan2, ok({ blocks: [{ requester: P('홍길동'), title: '로그 수집 누락 문의', followup: '후속', notes: ['대응 예정'], acts: [], deliverables: [] }], questions: [] }));
    expect(r.text).toBe('■ (홍길동/메신저) 로그 수집 누락 문의 (후속)\n※ 대응 예정');
  });
});

// 2026-12-04 — 사용자 지시: 일지에 '회신 예정'·'제조사지원 회신 대기' 같은 기다림을 적지 않는다(일일·주간 루틴과 같은 기준)
describe('기다림·회신 계획은 일지에 넣지 않는다', () => {
  it('줄표 뒤 꼬리는 꼬리만 떼고, 그 말뿐인 줄은 버린다', () => {
    expect(dropWaiting('원인: 확인 중 — 제조사지원 회신 대기')).toBe('원인: 확인 중');
    expect(dropWaiting('패치 파일 전달 – 고객 회신 대기 중.')).toBe('패치 파일 전달');
    expect(dropWaiting('가이드 전달 — 회신 예정')).toBe('가이드 전달');
    expect(dropWaiting('안내 완료 — 조치 방법 — 제조사 답변 대기')).toBe('안내 완료 — 조치 방법');
    for (const only of ['제조사지원 회신 대기', '고객 회신 대기', '회신 대기', '제조사 담당자 회신 예정', '⟦P1⟧ 책임 답변 대기 중']) {
      expect(dropWaiting(only), only).toBe('');
    }
  });

  it('한 일과 섞인 것·기다림이 아닌 것은 건드리지 않는다 (뜻이 바뀌지 않게)', () => {
    for (const keep of ['담당자 확인 후 회신 예정', '기술 문의 발송 후 회신 대기', '원인 확인 — 기술 문의 발송 후 회신 대기', '제조사지원 회신 내용 고객 안내', '회신 대기 건 3개 재확인', '11/18 패치 적용 예정', '안내 완료']) {
      expect(dropWaiting(keep), keep).toBe(keep);
    }
    expect(hasWaiting('담당자 확인 후 회신 예정')).toBe(true);
    expect(hasWaiting('제조사지원 회신 내용 고객 안내')).toBe(false);
    expect(hasWaiting('11/18 패치 적용 예정')).toBe(false);
  });

  it('블록으로 만들 때 — 꼬리·그 말뿐인 ※·사실·부연·▶가 빠지고, 떼지 못한 것은 알린다', () => {
    const plan = planBlockFromChat({ chat: '[홍길동] [오후 2:31] 수집이 안 됩니다\n[박민수] [오후 2:50] 제조사지원에 문의했습니다', channel: '메신저', requester: '홍길동', myName: '박민수', date: '2026-12-04', knownNames: [] }, 'claude-opus-5-5')!;
    const block = (acts: unknown[], notes: string[] = []) => renderBlocks(plan, ok({ blocks: [{ requester: '', title: '수집 누락 문의', followup: '', notes, acts, deliverables: [] }], questions: [] }));
    const r = block(
      [
        { text: '기술 문의 발송 — 제조사지원 회신 대기', facts: [{ text: '대상: 수집 서버 — 고객 회신 대기', details: ['회신 예정', '로그 첨부'] }, { text: '제조사지원 회신 대기', details: ['버려지는 부연'] }] },
        { text: '제조사지원 회신 대기', facts: [] },
      ],
      ['고객 회신 대기', '가이드대로 설정 후에도 동일 증상'],
    );
    expect(r.text).toBe(['■ (홍길동/메신저) 수집 누락 문의', '※ 가이드대로 설정 후에도 동일 증상', '', '▶ 기술 문의', '- 대상: 수집 서버', '  > 로그 첨부'].join('\n'));
    expect(r.warnings).toEqual([]);
    expect(parseWorklog(r.text).blocks[0].acts).toHaveLength(1);
    // ▶가 기다림뿐인데 아래에 사실이 있으면 ▶를 두고 알린다 — 사실 줄을 ▶ 없이 두지 않는다
    const kept = block([{ text: '제조사지원 회신 대기', facts: [{ text: '문의 번호 전달', details: [] }] }]);
    expect(kept.text).toContain('▶ 제조사지원 회신 대기\n- 문의 번호 전달');
    expect(kept.warnings.filter((w) => w.includes('기다림 표현'))).toHaveLength(1);
    const mixed = block([{ text: '담당자 확인 후 회신 예정', facts: [] }]);
    expect(mixed.warnings.filter((w) => w.includes('기다림 표현'))).toHaveLength(1);
  });
});

// 2026-12-04 — 끝맺음 어휘를 팀 기준 보고서에 맞춘다: 그 보고서 38주에 '안내 완료'·'전달 완료'·줄표 꼬리·'문의 발송'이 한 번도 없다
describe('한 일 줄은 한 일의 낱말로 끝낸다 — 상태 꼬리와 알리는 일의 완료를 뗀다', () => {
  it('알리는 일에 붙은 완료를 떼고, 문의 발송은 문의로 쓴다', () => {
    expect(plainEnding('조치 방법 고객 안내 완료')).toBe('조치 방법 고객 안내');
    expect(plainEnding('2.9.5 패치파일 전달완료.')).toBe('2.9.5 패치파일 전달');
    expect(plainEnding('진행 상황 공유 완료')).toBe('진행 상황 공유');
    expect(plainEnding('고객 문의 회신 완료')).toBe('고객 문의 회신');
    expect(plainEnding('기술 문의 발송')).toBe('기술 문의');
    expect(plainEnding('제조사지원 추가 문의 발송.')).toBe('제조사지원 추가 문의');
  });

  it('줄 끝의 상태 꼬리는 줄표를 떼어 한 줄로 잇는다 — 같은 말의 되풀이면 꼬리만 뗀다', () => {
    expect(plainEnding('원인: 수집 스레드 멈춤 — 안내 완료')).toBe('원인: 수집 스레드 멈춤 안내');
    expect(plainEnding('대상: 수집 서버 2대 — 고객 안내 완료')).toBe('대상: 수집 서버 2대 고객 안내');
    expect(plainEnding('수집 서버 2대 — 적용 완료')).toBe('수집 서버 2대 적용 완료');
    expect(plainEnding('수집 누락 증상 – 해소.')).toBe('수집 누락 증상 해소');
    // 본문이 이미 '전달'로 끝났다 — '전달 안내'로 잇지 않는다
    expect(plainEnding('2.9.5 패치 파일 전달 — 안내 완료')).toBe('2.9.5 패치 파일 전달');
    expect(plainEnding('조치 방법 고객 안내 — 전달 완료')).toBe('조치 방법 고객 안내');
  });

  it('끝난 작업의 완료·줄 가운데의 줄표·그 밖의 줄은 그대로 둔다', () => {
    for (const keep of ['2.9.5 패치 적용 완료', '처리 완료', '안내 완료 후 추가 문의 접수', '원인 — 설정 누락으로 수집 중단', '11/18 패치 적용 예정', '제조사지원 회신 내용 고객 안내', '메일 발송', '문의 발송 건 3개 정리', '설정값 확인 필요']) {
      expect(plainEnding(keep), keep).toBe(keep);
    }
  });

  it('블록으로 만들 때 — ▶와 사실 줄에 적용되고, 전달물 원문과 ■ 제목은 건드리지 않는다', () => {
    const chat = '[홍길동] [오후 2:31] 수집이 안 됩니다\n[박민수] [오후 2:50] 원인 안내드리고 패치 파일 전달했습니다 — 안내 완료';
    const plan = planBlockFromChat({ chat, channel: '메신저', requester: '홍길동', myName: '박민수', date: '2026-12-04', knownNames: [] }, 'claude-opus-5-5')!;
    const r = renderBlocks(
      plan,
      ok({
        blocks: [
          {
            requester: '',
            title: '수집 누락 문의 — 안내 완료',
            followup: '',
            notes: [],
            acts: [
              { text: '원인 및 조치 방법 고객 안내 완료', facts: [{ text: '패치 파일 전달 — 안내 완료', details: [] }] },
              { text: '기술 문의 발송', facts: [{ text: '대상: 수집 서버 — 전달 완료', details: [] }] },
            ],
            deliverables: [],
          },
        ],
        questions: [],
      }),
    );
    expect(r.text).toBe(['■ (홍길동/메신저) 수집 누락 문의 — 안내 완료', '', '▶ 원인 및 조치 방법 고객 안내', '- 패치 파일 전달', '', '▶ 기술 문의', '- 대상: 수집 서버 전달'].join('\n'));
  });
});
