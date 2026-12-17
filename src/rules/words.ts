/**
 * 규칙이 쓰는 낱말과 고침 — 호칭, 기다림, 끝맺음, 후속 꼬리, 말한 사람 꼬리, 가린 값의 표식.
 * 전에는 호칭 목록이 네 곳(대화 → 블록 둘, 일지 제안, 주간보고 검증)에 따로 있었다.
 */

/** 직함 — 이름 뒤에 붙는 것 */
export const TITLES = '책임|부장|차장|과장|대리|선임|수석|사원|주임|전임|매니저|팀장|이사|대표|프로';
export const SURNAMES = '김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편용';

const HONORIFIC_TAIL = new RegExp(`\\s*(?:님|${TITLES})$`);

/** 이름에 호칭이 붙어 있는가 — `홍길동 책임`, `홍길동님` */
export function hasHonorific(name: string): boolean {
  return HONORIFIC_TAIL.test(name.replace(/\s+/g, ''));
}

/** 호칭을 뗀 이름들 — `홍길동 대리님, 김철수 책임` → `['홍길동', '김철수']` */
export function plainNames(s: string): string[] {
  return s
    .split(/\s*[,·]\s*/)
    .map((n) => {
      // '대리님'처럼 겹친 호칭까지 — 더 떼어지지 않을 때까지. 소속 꼬리(`/(부장)`)도 뗀다
      let t = n.replace(/\/\([^)]*\)\s*$/, '').trim();
      for (let prev = ''; prev !== t; ) [prev, t] = [t, t.replace(HONORIFIC_TAIL, '').trim()];
      return t;
    })
    .filter(Boolean);
}

// ── 이어지는 사안의 꼬리 ─────────────────────────────────────────────────────

/** ■ 제목 끝의 `(M/D 문의 후속)`·`(후속)`·`(M/D 접수)` */
const FOLLOW_TAIL_RE = /\s*\((?:[^()]*후속|\d{1,2}\/\d{1,2}\s*접수)\)\s*$/;

export function stripFollowTail(title: string): string {
  let t = title.trim();
  for (let prev = ''; prev !== t; ) [prev, t] = [t, t.replace(FOLLOW_TAIL_RE, '').trim()];
  // 꼬리만 있는 제목은 그대로 둔다 — 빈 사안을 만들지 않는다
  return t || title.trim();
}

// ── 기다림·회신 계획 ─────────────────────────────────────────────────────────

/** `응답 대기 시간`·`응답 대기 큐`는 설정 이름이라 기다림이 아니다 */
const WAIT_WORDS = '(?:회신|답변|응답)\\s*(?:대기(?:\\s*중)?(?!\\s*(?:시간|큐|건수|열|스레드|세션))|예정)';
const WAIT_RE = new RegExp(WAIT_WORDS);
/** `… — 제조사지원 회신 대기` — 줄표 뒤에 온 꼬리 */
const WAIT_TAIL_RE = new RegExp(`\\s*[—–]\\s*([^—–\\n]{0,30}?)${WAIT_WORDS}\\s*\\.?\\s*$`);
/** `제조사지원 회신 대기`처럼 그 말뿐인 줄 — 앞에는 기다리는 쪽(두 낱말까지)만 있다 */
const WAIT_ONLY_RE = new RegExp(`^((?:\\S{1,14}\\s+){0,2})${WAIT_WORDS}\\s*\\.?$`);
/** 한 일을 나타내는 낱말 — 이것이 함께 있으면 떼지 않는다(한 일까지 지워지지 않게) */
const DID_RE = /문의|발송|요청|전달|안내|확인|적용|조치|공유|검토|협의|회의|작성|수정|점검/;

/**
 * 기다림·회신 계획 걷어 내기 — 줄표 뒤 꼬리(`원인 확인 중 — 제조사지원 회신 대기`)는 꼬리만 떼고, 그 말뿐인 줄(`제조사지원 회신 대기`)은 ''.
 * 한 일과 섞인 것(`확인 후 회신 예정`)은 뜻을 바꾸지 않고는 뗄 수 없어 그대로 둔다 — `hasWaiting`으로 남았는지 본다.
 */
export function dropWaiting(line: string): string {
  const t = line.trim();
  const tail = WAIT_TAIL_RE.exec(t);
  if (tail && !DID_RE.test(tail[1])) return t.slice(0, tail.index).trim();
  const only = WAIT_ONLY_RE.exec(t);
  if (only && !DID_RE.test(only[1])) return '';
  return t;
}

export function hasWaiting(line: string): boolean {
  return WAIT_RE.test(line);
}

// ── 끝맺음 ───────────────────────────────────────────────────────────────────

/** 알리는 일 — 이 낱말로 줄을 끝낸다. 여기에 `완료`를 붙이지 않는다 */
const TOLD = '(?:안내|전달|회신|공유)';
/** 줄 끝의 상태 꼬리 — `… — 안내 완료`, `… — 고객 안내 완료`, `… — 적용 완료`, `… — 해소` (꼬리는 상태 낱말과 그 앞 한 낱말까지) */
const STATUS_TAIL_RE = new RegExp(`\\s*[—–]\\s*((?:[^\\s—–]{1,8}\\s+)?(?:${TOLD}\\s*완료|${TOLD}|[가-힣]{2,4}\\s?완료|해소|종결|정상 확인))\\s*\\.?\\s*$`);
const TOLD_DONE_RE = new RegExp(`(${TOLD})\\s*완료\\s*\\.?\\s*$`);
const TOLD_STATUS_RE = new RegExp(`${TOLD}(?:\\s*완료)?$`);
const TOLD_END_RE = new RegExp(`${TOLD}$`);
const SENT_RE = /(문의)\s*발송\s*\.?\s*$/;

/**
 * 한 일 줄의 끝맺음 — 줄 끝의 상태 꼬리(`대상 2대 — 적용 완료`)는 줄표를 떼어 한 줄로 잇고, 알리는 일에 붙은 `완료`(`고객 안내 완료`)는 떼고,
 * `문의 발송`은 `문의`로 쓴다. 기준으로 삼은 보고서 38주에 이 꼴이 한 번도 없다(2026-12-04 실측).
 * 끝난 작업의 `완료`(`적용 완료`·`처리 완료`)와 줄 가운데의 줄표는 그대로 둔다.
 */
export function plainEnding(line: string): string {
  let t = line.trim();
  const tail = STATUS_TAIL_RE.exec(t);
  if (tail && tail.index > 0) {
    const body = t.slice(0, tail.index).trim();
    const status = tail[1].trim();
    // 본문이 이미 알리는 낱말로 끝났으면(`패치파일 전달 — 안내 완료`) 꼬리는 같은 말의 되풀이다 — 떼기만 한다
    const repeats = TOLD_STATUS_RE.test(status) && TOLD_END_RE.test(body);
    t = repeats ? body : `${body} ${status}`;
  }
  t = t.replace(TOLD_DONE_RE, '$1').replace(SENT_RE, '$1');
  return t.trim();
}

// ── 말한 사람 꼬리 ───────────────────────────────────────────────────────────

const LAST_PAREN_RE = /\s*\(([^()]+)\)\s*\.?\s*$/;
const SPEAKER_RE = new RegExp(`^(⟦P\\d+⟧|[${SURNAMES}][가-힣]{2})(\\s*(?:${TITLES})님?|\\s*님)?(\\s+(?:[^()]{0,16}\\s)?(?:회신|답변|안내|요청|전달|공유|제보))?$`);

/** 줄 끝 괄호가 말한 사람을 밝히는 꼬리인가 — `(홍길동 회신)`·`(홍길동 책임님)`. 대상을 특정하는 괄호(`(v2.9.13)`·`(IT 인프라)`)는 아니다 */
export function speakerTail(line: string, names: readonly string[] = []): { start: number; text: string } | null {
  const m = LAST_PAREN_RE.exec(line);
  const s = m ? SPEAKER_RE.exec(m[1].trim()) : null;
  if (!m || !s) return null;
  // 이름만 있는 괄호는 낱말(`(전용선)`)일 수 있다 — 아는 이름이나 가린 이름일 때만 사람으로 본다
  if (!s[2] && !s[3] && !s[1].startsWith('⟦') && !names.includes(s[1])) return null;
  return { start: m.index, text: m[0].trim() };
}

/** 말한 사람 꼬리를 뗀 글 */
export function stripSpeakerTail(line: string, names: readonly string[] = []): string {
  const t = speakerTail(line, names);
  return t && t.start > 0 ? line.slice(0, t.start).trim() : line;
}

// ── 그 밖의 낱말 ─────────────────────────────────────────────────────────────

/** 메일을 거르는 도구가 남기는 표식 — 일지에 쓰지 않는다 */
export const SANITIZED_MARK_RE = /\[(?:IP주소|IPv6|MAC주소|사용자|전화번호|호스트명|호스트|내부URL|프로젝트코드|라이선스키|UUID|MASKED|API키|ARN|접속문자열|주민번호|사업자번호|개인키블록)\]/;

/** 주소(가린 주소 포함) */
export const URL_RE = /https?:\/\/|(?<![\w.])www\.|⟦URL\d+⟧/;
/** 마크다운 기호 — 강조·코드·제목·표 */
export const MARKDOWN_RE = /\*\*|`|^#{1,6}\s|\|\s*:?-{3}/;
/** 시각과 요일 */
export const CLOCK_RE = /(?<![\d:.])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])|(?:오전|오후)\s*\d{1,2}\s*시|[월화수목금토일]요일/;
/** 날짜 없는 계획·확인 사항으로 끝난 줄 */
const PLAN_END_RE = /(?:(?:확인|보강|점검|조치)\s*필요|(?:대응|문의|안내|확인|전달|요청|조회|조치|적용)\s*예정)\s*\.?\s*$/;

export function looksGuessed(line: string): boolean {
  return PLAN_END_RE.test(line) && !/\d{1,2}\/\d{1,2}/.test(line);
}

/** 줄 머리에 붙여 온 기호 — 기호는 renderCase가 붙인다 */
export function stripMark(s: string): string {
  return s.trim().replace(/^(?:■|▶|※|-(?=\s)|>(?=\s))\s*/, '');
}
