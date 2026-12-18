/**
 * 작업 요약을 일지의 첫 줄 제목과 파일 이름에 잇기 (v0.36.0) — 더하기만 하고, 이미 적힌 제목은 바꾸지 않는다.
 */
import { describe, expect, it } from 'vitest';
import { FILE_TITLE_MAX } from '../src/rules';
import { lintWorklog } from '../src/worklog/lint';
import { reconcile } from '../src/worklog/merge';
import { fillTitle, newTitle, summaryOf, titleParts, untitledCases, withClient, withSummary } from '../src/worklog/titleSummary';

const NAME = '[2026-11-23] 수집 서버 점검.txt';
const TEXT = '[2026-11-23] 수집 서버 점검\n\n■ 수집 서버 점검\n';

describe('제목에 요약 잇기', () => {
  it('첫 줄과 파일 이름 끝에 쉼표로 — 본문은 그대로', () => {
    expect(withSummary(TEXT, NAME, '  알림 설정 문의, ')).toEqual({
      text: TEXT.replace('점검\n', '점검, 알림 설정 문의\n'),
      name: '[2026-11-23] 수집 서버 점검, 알림 설정 문의.txt',
      skipped: [],
    });
  });

  it('이미 있는 작업·빈 요약이면 그대로 — 띄어쓰기가 달라도 같은 것으로 본다', () => {
    for (const s of ['', '  ', '수집서버 점검']) expect(withSummary(TEXT, NAME, s)).toEqual({ text: TEXT, name: NAME, skipped: [] });
  });

  it('사람이 적은 제목은 한 글자도 바꾸지 않는다 — 첫 줄과 파일 이름이 서로 달라도 각각의 끝에만', () => {
    const r = withSummary('[2026-11-23]  오늘  한 일 \n본문', '[2026-11-23]점검.TXT', 'A/B 확인');
    expect(r.text).toBe('[2026-11-23]  오늘  한 일, A/B 확인\n본문');
    expect(r.name).toBe('[2026-11-23] 점검, A·B 확인.TXT'); // 파일 이름에 쓸 수 없는 글자는 가운뎃점
  });

  it('더할 수 없는 자리는 건너뛰고 알린다 — 첫 줄이 제목이 아니거나, 파일 이름이 너무 길어지거나', () => {
    expect(withSummary('■ 바로 시작한 일지', NAME, '패치')).toMatchObject({ text: '■ 바로 시작한 일지', skipped: ['title'] });
    const long = withSummary(TEXT, NAME, '가'.repeat(FILE_TITLE_MAX));
    expect(long).toMatchObject({ name: NAME, skipped: ['name'] });
    // 길어서 파일 이름에 다 쓰지 못한 제목은 "파일명과 다릅니다"로 다시 묻지 않는다
    const codes = lintWorklog(long.text, { date: '2026-11-23', title: '수집 서버 점검', folder: '' }).map((i) => i.code);
    expect(codes).not.toContain('title-name');
  });

  it('사안 제목에서 만든 요약 — 경위 꼬리와 끝 괄호를 떼고, 기본 고객사가 아니면 고객사 이름으로 시작한다', () => {
    expect(summaryOf('알림 분류 기준 문의 (11/18 문의 후속)')).toBe('알림 분류 기준 문의');
    expect(summaryOf('v1.1.6 패치 적용 (알림 구조 재편)', '가나은행')).toBe('가나은행 v1.1.6 패치 적용');
    expect(withClient('가나 은행 점검', '가나은행')).toBe('가나 은행 점검');
    expect(withClient('', '가나은행')).toBe('');
    expect(newTitle('', '알림 문의 (후속)')).toBe('알림 문의');
    expect(newTitle('', '')).toBe('작업');
  });
});

describe('열어 둔 일지와 합치기', () => {
  const added = TEXT.replace('점검\n', '점검, 패치\n');
  it('제목 끝에 더해진 것은 충돌이 아니다 — 편집 중인 내용에도 더한다', () => {
    expect(reconcile(TEXT, TEXT, `${added}\n■ 패치\n`)).toEqual({ kind: 'reload', text: `${added}\n■ 패치\n` });
    expect(reconcile(TEXT, `${TEXT}- 내 줄`, `${added}\n■ 패치\n`)).toMatchObject({ kind: 'appended', text: `${added}- 내 줄\n\n■ 패치\n` });
    // 내가 첫 줄을 고치던 중이면 내 글 끝에
    expect(reconcile(TEXT, TEXT.replace('점검\n', '정기 점검\n'), added)).toMatchObject({ kind: 'appended', text: added.replace('점검, 패치', '정기 점검, 패치') });
  });

  it('제목이 다르게 바뀌었거나 본문 줄이 바뀐 것은 여전히 묻는다', () => {
    expect(reconcile(TEXT, TEXT, TEXT.replace('수집 서버 점검\n\n', '다른 제목\n\n')).kind).toBe('conflict');
    expect(reconcile(TEXT, TEXT, added.replace('■ 수집', '■ 다른')).kind).toBe('conflict');
  });
});

describe('제목에 없는 사안 채우기 (v0.37.0)', () => {
  const D = '2026-11-23';
  const log = (title: string, ...cases: string[]) => `[${D}] ${title}\n\n${cases.map((c) => `■ ${c}\n\n▶ 확인\n`).join('\n')}`;
  const titles = (text: string) => untitledCases(text).map((b) => b.title);
  const fill = (text: string, title: string, seen: Parameters<typeof fillTitle>[3] = [], skip = 0) => fillTitle(text, `[${D}] ${title}.txt`, '', seen, skip);

  it('조각이 모자랄 때만, 가장 안 닮은 사안을 빠진 것으로 본다', () => {
    const title = '서원SRE BMS JOB 등록, 특정 주소 대역 수집·에러 제외 방법 확인';
    const cases = ['(홍길동/메일) MSG QUEUE 처리 지연확인 스크립트 JOB 등록', '(이순신/메일) RUM 사용자 액션 입력 수집 제외 요청', '(김철수/메일) 특정 주소·주소 대역 트랜잭션 수집 제외 및 에러 감지 제외 가능 여부 문의'];
    expect(titles(log(title, ...cases))).toEqual(['RUM 사용자 액션 입력 수집 제외 요청']);
    // 사람이 다른 말로 적은 제목 — 수가 맞으면 빠진 것이 없다
    expect(titles(log('점검', '(홍길동/메일) 알림이 오지 않는 원인 문의'))).toEqual([]);
    // 한 조각이 두 사안을 함께 말한 제목
    expect(titles(log('수집 서버 패치 및 알림 설정', '수집 서버 패치', '알림 설정 변경'))).toEqual([]);
    expect(titles('■ 제목 줄이 없는 일지\n\n■ 둘째\n')).toEqual([]);
  });

  it('괄호 안의 쉼표는 조각을 나누지 않는다', () => {
    expect(titleParts('패치 적용 (알림, 화면), 회의')).toEqual(['패치 적용 (알림, 화면)', '회의']);
  });

  it('첫 줄과 파일 이름에 함께 채우고, 두 번째부터는 그대로 둔다 — 제목에서 지운 것도 다시 넣지 않는다', () => {
    const text = log('수집 서버 패치', '수집 서버 패치', '(홍길동/메신저) 보고서 화면 오류 문의 - 표가 비어 보이는 이슈');
    const a = fill(text, '수집 서버 패치');
    expect(a.text.split('\n')[0]).toBe(`[${D}] 수집 서버 패치, 보고서 화면 오류 문의`);
    expect(a.name).toBe(`[${D}] 수집 서버 패치, 보고서 화면 오류 문의.txt`);
    expect(a.text.split('\n').slice(1)).toEqual(text.split('\n').slice(1));
    expect(fillTitle(a.text, a.name, '', a.seen)).toEqual(a);
    const trimmed = fill(text, '수집 서버 패치', a.seen);
    expect(trimmed.text).toBe(text);
  });

  it('쓰는 중인 ■ 줄은 건너뛰고, 다 적은 뒤에 채운다', () => {
    const half = `${log('수집 서버 패치', '수집 서버 패치')}\n■ (홍길동/메`;
    const line = half.split('\n').length;
    const a = fill(half, '수집 서버 패치', [], line);
    expect(a.text).toBe(half);
    const b = fill(`${half}일) 보고서 화면 오류 문의\n\n▶ 확인\n`, '수집 서버 패치', a.seen);
    expect(b.text.split('\n')[0]).toBe(`[${D}] 수집 서버 패치, 보고서 화면 오류 문의`);
  });

  it('요약을 더한 뒤 사안 줄을 고쳐 적으면 더했던 요약만 새 글로 바꾼다', () => {
    const a = fill(log('수집 서버 패치', '수집 서버 패치', '보고서 화면 문의'), '수집 서버 패치');
    const b = fillTitle(a.text.replace('■ 보고서 화면 문의', '■ (홍길동/메일) 보고서 화면 표 누락 문의'), a.name, '', a.seen);
    expect(b.text.split('\n')[0]).toBe(`[${D}] 수집 서버 패치, 보고서 화면 표 누락 문의`);
    expect(b.name).toBe(`[${D}] 수집 서버 패치, 보고서 화면 표 누락 문의.txt`);
  });
});
