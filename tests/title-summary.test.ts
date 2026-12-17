/**
 * 작업 요약을 일지의 첫 줄 제목과 파일 이름에 잇기 (v0.36.0) — 더하기만 하고, 이미 적힌 제목은 바꾸지 않는다.
 */
import { describe, expect, it } from 'vitest';
import { FILE_TITLE_MAX } from '../src/rules';
import { lintWorklog } from '../src/worklog/lint';
import { reconcile } from '../src/worklog/merge';
import { newTitle, summaryOf, withClient, withSummary } from '../src/worklog/titleSummary';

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
