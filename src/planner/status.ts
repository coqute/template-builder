/**
 * 작업일지 줄의 상태 낱말 — 홈의 후보 찾기가 쓰는 어휘 표 (설계 §4.3).
 *
 * 이 낱말로 끝나는 줄은 **사람이 적었거나 메일·대화에 그렇게 적혀 있던 것**이어야 한다.
 * 일일 작업일지 루틴과 `src/ai/worklogAi.ts`의 지침은 `done`(한 일의 결과)만 스스로 붙인다 — 2026-11-24부터 `todo` 쪽 낱말(확인 필요·~ 예정)을,
 * 2026-12-04부터 `wait` 쪽 낱말(회신 대기·회신 예정)도 적지 않는다(앱은 `dropWaiting`으로 걷어 낸다). 전에는 루틴이 "현장 적용 여부 확인 필요"·
 * "대응 예정"·"제조사지원 회신 대기"를 붙였고 홈이 그것을 남은 할 일 후보로 읽었다. 이 표는 사람이 손으로 적은 줄과 옛 일지를 읽기 위한 것이다. 어휘나 그 규칙을 바꾸면 루틴 지침(절대 규칙 5)·`worklogAi.ts`와 함께 고친다. 특정 지원팀·고객사 이름은 여기에 적지 않는다 — `회신 대기` 하나로 같은 줄이 잡히고,
 * 누구를 기다리는지는 그 앞 낱말을 그대로 가져온다.
 *
 * `done`의 `안내`·`전달`·`회신`·`공유`(2026-12-04): 루틴과 앱 지침이 알리는 일을 `… 안내 완료`·` — 안내 완료` 꼬리 대신 그 낱말로 끝내게 됐다
 * (팀 기준 보고서 38주에 `안내 완료`·`전달 완료`가 0회, 한 일 줄의 20%가 `… 안내`로 끝난다). 닫는 낱말이 줄 끝에서 사라지므로, 알린 일로 끝난 줄도 닫힘으로 읽는다 —
 * 그러지 않으면 뒤에 안내·전달까지 한 사안이 홈에 열린 후보로 남는다. `안내 완료`·`전달 완료`·`패치 전달`은 옛 일지를 읽으려고 남겨 둔다.
 */

export type StatusClass = 'wait' | 'todo' | 'done';

export const STATUS_WORDS: Record<StatusClass, readonly string[]> = {
  wait: ['회신 대기', '답변 대기', '확인 대기', '대기 중'],
  todo: ['적용 여부 확인 필요', '확인 필요', '대응 예정', '문의 예정', '조회 요청 예정', '안내 예정', '전달 예정', '회신 예정', '보강'],
  done: ['안내 완료', '전달 완료', '패치 전달', '완료', '해소', '종결', '정상 확인', '안내', '전달', '회신', '공유'],
};

/** 낱말 바로 앞에 붙으면 뜻이 뒤집히는 글자 — `미전달`·`미완료`·`미안내`는 닫힘이 아니다 */
const NEGATED = /미$/u;

export interface LineStatus {
  cls: StatusClass;
  word: string;
  /** 낱말이 시작하는 자리 */
  at: number;
}

/**
 * 줄의 상태 — 줄 **끝**에 있는 상태 낱말만 본다(뒤에 닫는 괄호·마침표만 허용).
 * `… 확인 필요한 항목 정리`처럼 문장 중간에 있는 것은 상태가 아니라 서술이다(실측: 32줄 중 6줄).
 * 한 줄에 여럿이면 마지막 낱말, 같은 자리에서 끝나면 긴 낱말이 그 줄의 상태다.
 */
export function lineStatus(text: string): LineStatus | null {
  const body = text.replace(/[\s.)\]。]+$/u, '');
  let best: LineStatus | null = null;
  for (const cls of ['wait', 'todo', 'done'] as const) {
    for (const word of STATUS_WORDS[cls]) {
      if (!body.endsWith(word)) continue;
      if (cls === 'done' && NEGATED.test(body.slice(0, body.length - word.length))) continue;
      if (!best || word.length > best.word.length) best = { cls, word, at: body.length - word.length };
    }
  }
  return best;
}

/** 기다리는 대상 — `… — 고객 회신 대기`의 `고객`. 줄머리이거나 줄표 뒤에 온 한 낱말만 가져온다 */
export function waitingOnOf(text: string, status: LineStatus): string {
  if (status.cls !== 'wait') return '';
  const before = text.slice(0, status.at).trimEnd();
  const m = /(?:^|[—–-]\s*)([^\s—–-]{1,12})$/u.exec(before);
  return m ? m[1] : '';
}
