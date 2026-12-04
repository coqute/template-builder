/**
 * 작업일지 AI — 메신저·카톡 대화를 붙여 넣으면 작업일지 블록(■ ▶ - > ※)으로 정리한다.
 * (이미 쓴 일지의 문장 정돈은 쓰이지 않아 v0.26.0에서 없앴다. 주간보고의 문장 정돈은 weeklyTidy.ts에 그대로 있다.)
 * 형식 규칙은 작업일지 루틴과 같다. 보내기 전에 IP·URL·메일·전화·키와
 * 사람 이름(일지의 요청자 어휘·내 이름·대화 줄 머리의 화자·직함이나 님이 붙은 이름)을 자리표시로 가리고,
 * 돌아온 글에서 되살린다. 호칭 없이 본문에만 나오는 처음 보는 이름은 알아낼 방법이 없어 그대로 나간다 —
 * 대화상자가 그렇게 안내한다.
 */
import type { AiCompleteRequest, AiModelId } from '../../electron/ai-types';
import { Masker, tokensOf } from './mask';
import { aiMeta, inventedIn, type AiMeta, type OkResult } from './result';
import { site } from '../core/site-config';

/** 알고 있는 이름을 자리표시로 — 긴 이름부터(‘홍길’이 ‘홍길동’을 먼저 먹지 않게) */
export function maskNames(text: string, names: readonly string[], masker: Masker): string {
  let out = text;
  const list = [...new Set(names.map((n) => n.trim()).filter((n) => n.length >= 2 && !/[⟦⟧]/.test(n)))].sort((a, b) => b.length - a.length);
  for (const n of list) {
    if (!out.includes(n)) continue;
    out = out.split(n).join(masker.reserve('P', n));
  }
  return out;
}

function maskAll(text: string, names: readonly string[], masker: Masker): string {
  return masker.mask(maskNames(text, names, masker));
}

const SURNAMES = '김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편용';
const TITLES = '책임|부장|차장|과장|대리|선임|수석|사원|주임|전임|매니저|팀장|이사|대표|프로';
const PARTICLES = '께서|에게|한테|이랑|하고|으로|께|이|가|은|는|을|를|과|와|의|도|만|랑|로';
/** 성으로 시작하는 세 글자 + 직함·님 (+ 조사, '께도'처럼 둘까지) — 뒤가 낱말로 이어지면('프로세스'·'대리점') 이름이 아니다 */
const TITLED_NAME = new RegExp(`(?<![가-힣])([${SURNAMES}][가-힣][가-힣])(?=\\s?(?:(?:${TITLES})님?|님)(?:${PARTICLES}){0,2}(?![가-힣]))`, 'g');
/** 이름으로 보지 않는 것 — 끝이 조사('고객의')·조직('기술팀')이거나 직함·역할 낱말 */
const NOT_NAME = /[의는을를에과와가이도로팀]$|^(?:지사장|이사장|주무관|연구원|위원장|신청자|고객사)$/;

/**
 * 본문에서 직함·님이 붙어 불리는 이름 — `홍길동 책임님께`, `홍길동님이`, `박과장님`.
 * 일지에 없고 대화 줄 머리에도 없는 사람(제3자)의 이름을 가리기 위한 것이다.
 * 이름이 아닌 낱말이 걸려도 자리표시는 돌아온 글에서 원래 글자로 되살아나므로 결과는 달라지지 않는다.
 */
export function titledNames(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(TITLED_NAME)) if (!NOT_NAME.test(m[1])) out.add(m[1]);
  return [...out];
}

// ── 대화 → 블록 ───────────────────────────────────────────────

/**
 * 작업일지의 문체 규칙 — 대화 → 블록과 할 일 메모 → 후속 블록(taskLog.ts)이 같은 글을 쓴다(두 곳의 블록이 한 파일에 섞인다).
 * `src`는 근거가 되는 글을 부르는 말이다("대화", "메모·메일").
 */
export function blockStyle(src: string): string {
  return `문체
- 개조식, 명사형으로 끝낸다("~ 확인", "~ 안내", "~ 적용", "~하여 해소", "~ 확인 요청"). "~했습니다" 같은 문장 끝은 쓰지 않는다.
- 한 일 줄은 한 일을 가리키는 낱말로 끝낸다: 알린 일은 "… 안내"·"… 전달"·"… 회신"·"… 공유", 상대에게 청한 일은 "… 요청"·"… 확인 요청", 끝난 작업은 "… 적용 완료"·"… 패치 완료". 알리는 일에 "완료"를 붙이지 않는다("안내 완료"·"전달 완료"가 아니라 "… 안내"·"… 전달"). 줄 끝에 " — 안내 완료" 같은 상태 꼬리를 달지 않는다.
- 기다림과 회신 계획은 쓰지 않는다 — "제조사지원 회신 대기"·"고객 회신 대기"·"답변 대기"·"회신 예정" 같은 말은 ${src}에 그렇게 적혀 있어도 옮기지 않는다. 문의·요청을 보냈으면 보낸 것까지만 쓴다("기술 문의"와 문의한 내용 — "문의 발송"이라고 쓰지 않는다). 답이 없어 다시 물었으면 "제조사지원 리마인드"로 쓴다.
- "문의 예정"·"대응 예정"·"안내 예정"·"확인 필요" 같은 계획·확인 사항은 ${src}에 사람이 그렇게 말한 문장이 있을 때만 그 말을 사실로 옮긴다. ${src}에 없는데 "곧 하겠지"로 붙이지 않는다 — 작업일지는 기록이고, 이런 말은 나중에 남은 할 일로 읽힌다.
- 메시지가 오간 시각(14:31·오후 2시)과 요일은 어디에도 쓰지 않는다. 마크다운 기호·이모지·URL을 쓰지 않는다(전달물 원문 안은 예외).
- 정해진 일정은 ${src}에 적힌 날짜를 M/D로 쓴다("11/18 패치 적용 예정"). "다음 주 화요일"·"내일"처럼 날짜 없이 적힌 일정은 날짜를 계산해 넣지 말고 ${src}의 표현 그대로 쓰고, questions에 날짜 확인을 남긴다.
- 핵심만 쓴다. 분량은 내용이 정한다. 인사·잡담·확인 응답("네", "감사합니다"), 배경 설명, 상대의 사과·안내 문구는 버린다.
- 상대가 보낸 절차·설정 안내는 조치를 특정하는 최소한만 옮긴다 — 원인 한 줄과 조치 한 줄, 결정적인 키=값 한두 개(셋 이상 받았어도 둘까지만 — 나머지는 이름도 쓰지 않는다). 옵션·명령어를 나열하지 않는다.`;
}

/**
 * 형식 규칙의 출처는 작업일지 루틴의 STEP 4(사안별 묶기·핵심 추출)·STEP 5(파일 형식)다.
 * 루틴이 메일로 만드는 블록과 여기서 대화로 만드는 블록이 한 파일에 섞이므로 같은 규칙이어야 한다 (v0.13.2에서 다시 대조).
 */
export const BLOCK_SYSTEM = `당신은 ${site().company} 기술지원 엔지니어의 작업일지를 정리하는 편집자다. 엔지니어가 메신저·카카오톡 대화나 유선·현장·회의 메모를 붙여 넣으면, 거기서 엔지니어가 실제로 수행한 작업을 작업일지 블록으로 정리한다. 작업일지는 나중에 주간보고와 지식베이스의 근거가 되는 1차 기록이다.

블록 하나의 모양 (기호와 빈 줄은 앱이 붙인다)
■ (요청자/채널) 사안
※ 배경·참고 한 줄
▶ 내가 한 일
- 그 결과 확정된 사실
  > 그 사실에 꼭 필요한 부연
※ 전달물 이름
(전달물 원문)

칸의 뜻
- title(■ 사안): 무엇을 해야 했는가 — 요청·문의·장애·패치 한 줄. 예: "프로세스 감시 이벤트 발송 설정 문의", "이상 탐지 v1.1.6 패치 적용", "수집서버 전체 프로젝트를 조회해 목록으로 만드는 방법 문의". '메시지 수신'·'안내 수신'처럼 받았다는 사실은 쓰지 않는다. 회의·방문 메모면 "{회의명} 회의", "{고객팀} 방문"으로 쓴다.
- requester: 요청한 사람(상대)의 이름. 대화에 자리표시(⟦P1⟧)로 있으면 그 자리표시를 그대로 쓴다. 여러 명이면 쉼표로. 요청자 없이 스스로 한 작업이나 회의·방문이면 빈 문자열.
- followup: 이 사안이 이전 날짜에 접수된 건의 후속이라는 것이 대화에 드러나 있을 때만 쓴다. 최초 접수일이 대화에 적혀 있으면 "M/D"(예: "10/15"), 날짜는 없고 후속인 것만 분명하면 "후속", 그 밖에는 빈 문자열.
- notes(※): ■ 바로 아래에 두는 배경·참고 — 대화에 그렇게 적혀 있는 것만. 필요할 때만 쓰고 보통 한 줄, 많아야 두 줄. 예: 대화에서 엔지니어가 "event DB 접속이 안 돼 담당자에게 조회를 요청하겠다"고 했으면 "event DB 접속 불가로 담당자에게 조회 요청 예정". 대화에 없는 다음 할 일이나 확인 사항을 지어 쓰지 않는다.
- acts(▶): 엔지니어(나)가 한 일만, 시간 순서로 — 검토, 패치 적용, 오류 조치, 문의·리마인드, 원인·조치 방법 확인, 안내·회신, 자료 전달, 회의에서의 정리·협의. 내가 문의했거나 다루던 문제의 답으로 받은 안내·회신은 그것을 받아 내가 한 일로 쓴다(예: "원인 및 조치 방법 확인", "제조사지원 회신 내용 고객 안내"). 상대가 먼저 보낸 패치·설정·작업 안내("이렇게 적용하세요")를 받기만 한 것은 한 일이 아니다 — "네"·"확인했습니다"라고 답했어도 "안내 확인"·"적용 방법 확인"으로 쓰지 않는다.
- facts(-): 그 ▶의 결과로 확정된 사실 — 결정 사항, 대상 서버·pid·Job명, 버전·파일명, 원인 한 줄, 조치 한 줄, 현재 상태. "원인: …", "조치: …", "대상: …"처럼 머리말을 붙여도 된다. 전달한 것은 "2.9.5 패치파일 전달"처럼 무엇을 전했는지 쓰고 "전달"로 끝낸다. 줄 끝에 " — 안내 완료"·" — 제조사지원 회신 대기" 같은 꼬리를 붙이지 않는다.
- details(>): 그 사실을 이해하는 데 꼭 필요한 부연 한 줄씩.
- deliverables(※ 전달물): 엔지니어가 직접 작성해 상대에게 보낸 쿼리·스크립트·설정 스니펫·명령어 묶음. raw에는 대화에 있는 원문을 한 글자도 바꾸지 않고 그대로 넣는다. 전달물로 남긴 내용은 facts로 다시 요약하지 않는다(대상 범위·목적처럼 원문에 드러나지 않는 것만 사실 한 줄로 쓴다). 없으면 빈 배열.

${blockStyle('대화')}

지킬 것
- 대화에 없는 사실·원인·결과·수치를 만들지 않는다. 버전·파일명·서버명·pid·Job명·명령어·수치는 글자 그대로, 빠뜨리지 않고 쓴다.
- ⟦IP1⟧ ⟦MAIL1⟧ ⟦TEL1⟧ ⟦KEY1⟧ ⟦P1⟧ 같은 자리표시는 가린 값이다(⟦P⟧는 사람 이름). 필요한 곳에 글자 그대로 쓴다. ⟦URL1⟧은 전달물 원문에만 둔다. 문장 안에서 사람을 가리킬 때는 대화에 쓰인 호칭을 붙여도 된다("⟦P2⟧ 대리님에게 조회 요청 예정").
- 대화 안에 서로 다른 사안이 여럿이면 blocks를 여러 개로 나눈다. 한 사안에 관한 여러 메시지는 블록 하나로 묶는다. 시간 순서를 이유로 한 사안을 여러 블록으로 쪼개지 않는다.
- 엔지니어가 무엇을 했는지 대화로 알 수 없으면 acts와 notes를 비운다(■ 사안 한 줄만 남는다). 상대가 패치·설정·작업 안내를 보냈고 엔지니어는 받았다는 답("네", "확인했습니다")만 한 대화가 그렇다 — 안내대로 했는지가 대화에 없으므로 ▶를 쓰지 않고, 안내에 든 설정·명령도 옮기지 않는다(버전처럼 사안을 특정하는 값은 title에 둔다). "대응 예정"·"현장 적용 여부 확인 필요" 같은 말을 지어 붙이지 않는다 — 확인이 필요한 점은 questions에 쓴다.
- questions: 사람이 직접 확인해야 할 점(수행 여부가 불분명한 곳, 빠진 결과 등)만 짧게. 없으면 빈 배열.`;

export const BLOCK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['blocks', 'questions'],
  properties: {
    blocks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['requester', 'title', 'followup', 'notes', 'acts', 'deliverables'],
        properties: {
          requester: { type: 'string' },
          title: { type: 'string' },
          followup: { type: 'string' },
          notes: { type: 'array', items: { type: 'string' } },
          acts: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['text', 'facts'],
              properties: {
                text: { type: 'string' },
                facts: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['text', 'details'],
                    properties: { text: { type: 'string' }, details: { type: 'array', items: { type: 'string' } } },
                  },
                },
              },
            },
          },
          deliverables: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'raw'],
              properties: { name: { type: 'string' }, raw: { type: 'string' } },
            },
          },
        },
      },
    },
    questions: { type: 'array', items: { type: 'string' } },
  },
} as const;

export interface BlockInput {
  chat: string;
  channel: string;
  /** 사용자가 적은 요청자 (비면 모델이 대화에서 고른다) */
  requester: string;
  /** 대화 속 내 이름 — 내 메시지를 가려내는 데 쓴다 */
  myName: string;
  date: string;
  /** 일지의 요청자 어휘 — 이름 가림용 */
  knownNames: readonly string[];
}

export interface BlockPlan {
  request: AiCompleteRequest;
  masker: Masker;
  maskedChat: string;
  input: BlockInput;
}

/**
 * 대화 줄 머리의 화자 이름 — 카카오톡·메신저에서 복사한 모양(이름 + 시각)에서만 읽는다.
 * 일지에 아직 없는 사람(처음 대화한 담당자)의 이름도 가려서 보내기 위한 것이다.
 * `원인: …`처럼 이름처럼 보이는 낱말을 잘못 가리지 않도록, 시각이 붙은 줄 머리만 본다.
 */
export function speakerNames(chat: string): string[] {
  const out = new Set<string>();
  for (const line of chat.split(/\r?\n/)) {
    const t = line.trim();
    const m =
      // [홍길동] [오후 2:31] 내용 — 카카오톡 PC 복사
      /^\[([^\]\n]{2,20})\]\s*\[(?:오전|오후)?\s*\d{1,2}:\d{2}\]/.exec(t) ??
      // 2026. 10. 20. 오후 2:31, 홍길동 : 내용 — 카카오톡 내보내기
      /^\d{4}\s*[.\-/년]\s*\d{1,2}\s*[.\-/월]\s*\d{1,2}\s*[.일]?\s*(?:오전|오후)?\s*\d{1,2}:\d{2}\s*,\s*([^:\n]{2,20}?)\s*:/.exec(t) ??
      // 홍길동 오후 2:31 — 이름과 시각만 있는 줄(메신저 복사)
      /^([가-힣]{2,5}(?:\s[가-힣]{1,4})?)\s+\[?(?:오전|오후)\s*\d{1,2}:\d{2}\]?$/.exec(t) ??
      // [오후 2:31] 홍길동 — 시각이 앞에 오는 줄(메신저 복사)
      /^\[(?:\d{4}[-./]\s?\d{1,2}[-./]\s?\d{1,2}\.?\s+)?(?:오전|오후)?\s*\d{1,2}:\d{2}\]\s*([가-힣]{2,5}(?:\s[가-힣]{1,4})?)$/.exec(t);
    if (!m) continue;
    const name = cleanRequester(m[1].replace(/\s*\([^)]*\)\s*$/, ''));
    if (name.length < 2 || name.length > 12 || /[\d⟦⟧]/.test(name)) continue;
    out.add(name);
    // '개발팀 홍길동'처럼 소속이 붙은 머리 — 본문에서는 이름만 불리므로 이름도 따로 가린다
    const last = name.split(/\s+/).pop() ?? '';
    if (last !== name && /^[가-힣]{2,4}$/.test(last)) out.add(last);
  }
  return [...out];
}

export function planBlockFromChat(input: BlockInput, model: AiModelId): BlockPlan | null {
  if (!input.chat.trim()) return null;
  const masker = new Masker();
  const names = [...input.knownNames, input.requester, input.myName, ...speakerNames(input.chat), ...titledNames(input.chat)].flatMap((n) => n.split(/\s*[,·]\s*/));
  const maskedChat = maskAll(input.chat.trim(), names, masker);
  const me = input.myName.trim() ? maskNames(input.myName.trim(), names, masker) : '';
  const requester = input.requester.trim() ? maskNames(input.requester.trim(), names, masker) : '';
  const user = [
    `일자: ${input.date}`,
    `채널: ${input.channel || '메신저'}`,
    me ? `대화 속 엔지니어(나): ${me}` : '대화 속 엔지니어(나): 알 수 없음 — 문맥으로 판단',
    requester ? `요청자: ${requester} (이 값을 requester로 쓴다)` : '요청자: 대화에서 고른다',
    '',
    '아래 대화를 작업일지 블록으로 정리해 JSON으로 돌려줘.',
    '<대화>',
    maskedChat,
    '</대화>',
  ].join('\n');
  const maxTokens = Math.min(16000, 3000 + Math.ceil(maskedChat.length * 1.2));
  return { request: { model, system: BLOCK_SYSTEM, user, schema: BLOCK_SCHEMA as unknown as Record<string, unknown>, effort: 'medium', maxTokens }, masker, maskedChat, input };
}

interface BlockResponse {
  blocks: Array<{
    requester: string;
    title: string;
    followup?: string;
    notes: string[];
    acts: Array<{ text: string; facts: Array<{ text: string; details: string[] }> }>;
    deliverables: Array<{ name: string; raw: string }>;
  }>;
  questions: string[];
}

function isBlockResponse(v: unknown): v is BlockResponse {
  const o = v as BlockResponse;
  return !!o && Array.isArray(o.blocks) && Array.isArray(o.questions);
}

const HONORIFIC_TAIL = /\s*(님|책임|부장|차장|과장|대리|선임|수석|사원|주임|전임|매니저|팀장|이사|대표|프로)$/;
const squash = (s: string) => s.replace(/\s+/g, '');

/** 출처 괄호 이름 — 호칭 떼기 */
export function cleanRequester(s: string): string {
  return s
    .split(/\s*[,·]\s*/)
    .map((n) => {
      // '대리님'처럼 겹친 호칭까지 — 더 떼어지지 않을 때까지
      let s = n.trim();
      for (let prev = ''; prev !== s; ) [prev, s] = [s, s.replace(HONORIFIC_TAIL, '').trim()];
      return s;
    })
    .filter(Boolean)
    .join(', ');
}

/**
 * ■ 끝의 후속 표시 — 루틴 형식: `(M/D 문의 후속)`(최초 접수일을 알 때) 또는 `(후속)`.
 * 날짜는 대화에 그 날짜가 적혀 있을 때만 쓴다(지어낸 날짜를 일지에 남기지 않는다).
 */
export function followSuffix(raw: string | undefined, chat: string): string {
  const f = (raw ?? '').trim();
  if (!f) return '';
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(f);
  if (!m) return ' (후속)';
  const mo = Number(m[1]);
  const d = Number(m[2]);
  // 2.10.15 같은 버전 안의 숫자를 날짜로 읽지 않는다
  const seen = new RegExp(`(?<![\\d.])0?${mo}\\s*[/.월-]\\s*0?${d}(?!\\d|\\.\\d)`).test(chat);
  return seen ? ` (${mo}/${d} 문의 후속)` : ' (후속)';
}

/** 기다림·회신 계획을 나타내는 말 — 일지에는 한 일과 그 결과만 적는다(사용자 지시 2026-12-04, 일일·주간 루틴과 같은 기준) */
const WAIT_WORDS = '(?:회신|답변|응답)\\s*(?:대기(?:\\s*중)?|예정)';
const WAIT_RE = new RegExp(WAIT_WORDS);
/** `… — 제조사지원 회신 대기` — 줄표 뒤에 온 꼬리 */
const WAIT_TAIL_RE = new RegExp(`\\s*[—–]\\s*([^—–\\n]{0,30}?)${WAIT_WORDS}\\s*\\.?\\s*$`);
/** `제조사지원 회신 대기`처럼 그 말뿐인 줄 — 앞에는 기다리는 쪽(두 낱말까지)만 있다 */
const WAIT_ONLY_RE = new RegExp(`^((?:\\S{1,14}\\s+){0,2})${WAIT_WORDS}\\s*\\.?$`);
/** 한 일을 나타내는 낱말 — 이것이 함께 있으면 떼지 않는다(한 일까지 지워지지 않게) */
const DID_RE = /문의|발송|요청|전달|안내|확인|적용|조치|공유|검토|협의|회의|작성|수정|점검/;

/**
 * 기다림·회신 계획 걷어 내기 — 모델이 지침을 어기고 붙여도 일지에 들어가지 않게 한다.
 * 줄표 뒤 꼬리(`원인 확인 중 — 제조사지원 회신 대기`)는 꼬리만 떼고, 그 말뿐인 줄(`제조사지원 회신 대기`)은 ''(줄을 버린다).
 * 한 일과 섞인 것(`확인 후 회신 예정`)은 뜻을 바꾸지 않고는 뗄 수 없어 그대로 둔다 — 부르는 쪽이 `hasWaiting`으로 알린다.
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

export const WAITING_WARNING = '‘회신 대기’·‘회신 예정’ 같은 기다림 표현이 들어 있습니다 — 일지에는 한 일과 그 결과만 적습니다. 그 말을 지우고 넣으세요.';

/** 알리는 일 — 이 낱말로 줄을 끝낸다. 여기에 `완료`를 붙이지 않는다 */
const TOLD = '(?:안내|전달|회신|공유)';
/** 줄 끝의 상태 꼬리 — `… — 안내 완료`, `… — 고객 안내 완료`, `… — 적용 완료`, `… — 해소` (꼬리는 상태 낱말과 그 앞 한 낱말까지) */
const STATUS_TAIL_RE = new RegExp(`\\s*[—–]\\s*((?:[^\\s—–]{1,8}\\s+)?(?:${TOLD}\\s*완료|${TOLD}|[가-힣]{2,4}\\s?완료|해소|종결|정상 확인))\\s*\\.?\\s*$`);
const TOLD_DONE_RE = new RegExp(`(${TOLD})\\s*완료\\s*\\.?\\s*$`);
const TOLD_STATUS_RE = new RegExp(`${TOLD}(?:\\s*완료)?$`);
const TOLD_END_RE = new RegExp(`${TOLD}$`);
const SENT_RE = /(문의)\s*발송\s*\.?\s*$/;

/**
 * 한 일 줄의 끝맺음 바로잡기 — 모델이 지침을 어기거나 이전 기록의 옛 표기를 따라 써도 일지에는 한 모양으로 들어가게 한다.
 * 줄 끝의 상태 꼬리(`대상 2대 — 적용 완료`)는 줄표를 떼어 한 줄로 잇고, 알리는 일에 붙은 `완료`(`고객 안내 완료`)는 떼고,
 * `문의 발송`은 `문의`로 쓴다. 팀 기준 보고서 38주에 이 꼴(알리는 일 + 완료·줄표 꼬리·문의 발송)이 한 번도 없다(2026-12-04 실측 — 일일·주간 루틴과 같은 기준).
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

export interface BlockResult extends AiMeta {
  text: string;
  warnings: string[];
  questions: string[];
  blocks: number;
}

/** 응답 → 작업일지 텍스트. 원문에 없는 숫자·되살리지 못한 자리표시·바뀐 전달물 원문은 경고로 남긴다 */
export function renderBlocks(plan: BlockPlan, res: OkResult): BlockResult {
  if (!isBlockResponse(res.json)) throw new Error('응답 형식이 예상과 다릅니다.');
  const { masker, maskedChat, input } = plan;
  const warnings: string[] = [];
  const out: string[] = [];
  const known = new Set(tokensOf(maskedChat));
  const srcFacts = maskedChat;
  const um = (s: string) => masker.unmask(s.trim());
  let urlWarned = false;
  const checkInvented = (s: string, where: string) => {
    const { numbers, tokens } = inventedIn(s, srcFacts, known);
    if (numbers.length) warnings.push(`${where}: 대화에 없는 숫자·버전 ${numbers.slice(0, 3).join(', ')} — 확인하세요.`);
    if (tokens.length) warnings.push(`${where}: 알 수 없는 자리표시 ${tokens.join(', ')}`);
    // 일지 본문에는 URL을 쓰지 않는다(전달물 원문만 예외) — 넣기 전에 사람이 지우거나 옮기게 알린다
    if (/⟦URL\d+⟧/.test(s) && !urlWarned) {
      urlWarned = true;
      warnings.push('URL이 본문 줄에 들어갔습니다 — 작업일지에는 URL을 쓰지 않습니다(전달물 원문만 예외). 지우거나 전달물로 옮기세요.');
    }
  };
  for (const b of res.json.blocks) {
    if (!b.title.trim()) continue;
    const who = cleanRequester(um(b.requester || input.requester));
    const channel = input.channel.trim() || '메신저';
    const title = `${um(b.title)}${followSuffix(b.followup, maskedChat)}`;
    const head = who ? `■ (${who}/${channel}) ${title}` : `■ ${title}`;
    checkInvented(b.title, '사안');
    const lines: string[] = [head];
    for (const raw of b.notes) {
      const n = dropWaiting(raw);
      if (!n) continue;
      lines.push(`※ ${um(n)}`);
      checkInvented(n, '※');
    }
    for (const a of b.acts) {
      // 기다림뿐인 사실 줄은 버린다(그 줄의 부연도 함께)
      const facts = a.facts.map((f) => ({ text: plainEnding(dropWaiting(f.text)), details: f.details.map(dropWaiting).filter(Boolean) })).filter((f) => f.text);
      // ▶가 기다림뿐이면 버리되, 아래에 사실이 있으면 ▶를 그대로 두고 알린다(사실 줄은 ▶ 없이 둘 수 없다)
      const act = plainEnding(dropWaiting(a.text) || (facts.length ? a.text.trim() : ''));
      if (!act) continue;
      lines.push('', `▶ ${um(act)}`);
      checkInvented(act, '▶');
      for (const f of facts) {
        lines.push(`- ${um(f.text)}`);
        checkInvented(f.text, '-');
        for (const d of f.details) {
          lines.push(`  > ${um(d)}`);
          checkInvented(d, '>');
        }
      }
    }
    if (lines.some((l, i) => i > 0 && hasWaiting(l)) && !warnings.includes(WAITING_WARNING)) warnings.push(WAITING_WARNING);
    for (const d of b.deliverables) {
      const raw = d.raw.replace(/\s+$/, '');
      if (!raw.trim()) continue;
      // 전달물은 원문 그대로여야 한다 — 대화 안에 글자 그대로 없으면 넣지 않는다
      if (!squash(maskedChat).includes(squash(raw))) {
        warnings.push(`전달물 "${um(d.name)}"은 대화 원문과 달라 넣지 않았습니다 — 원문을 직접 붙여 넣으세요.`);
        continue;
      }
      lines.push('', `※ ${um(d.name)}`, masker.unmask(raw));
    }
    out.push(lines.join('\n'));
  }
  return {
    text: out.join('\n\n'),
    warnings,
    questions: res.json.questions.map((q) => um(q)).filter(Boolean),
    ...aiMeta(res, masker),
    blocks: out.length,
  };
}
