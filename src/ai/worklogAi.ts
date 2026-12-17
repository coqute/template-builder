/**
 * 작업일지 AI — 메신저·카톡 대화를 붙여 넣으면 작업일지 블록(■ ▶ - > ※)으로 정리한다.
 * (이미 쓴 일지의 문장 정돈은 쓰이지 않아 v0.26.0에서 없앴다. 주간보고의 문장 정돈은 weeklyTidy.ts에 그대로 있다.)
 * 형식과 문체의 규칙은 src/rules에 있다 — 일일 루틴과 채팅의 도구도 같은 것을 읽는다. 보내기 전에 IP·URL·메일·전화·키와
 * 사람 이름(일지의 요청자 어휘·내 이름·대화 줄 머리의 화자·직함이나 님이 붙은 이름)을 자리표시로 가리고,
 * 돌아온 글에서 되살린다. 호칭 없이 본문에만 나오는 처음 보는 이름은 알아낼 방법이 없어 그대로 나간다 —
 * 대화상자가 그렇게 안내한다.
 */
import type { AiCompleteRequest, AiModelId } from '../../electron/ai-types';
import { CASE_SCHEMA, isDraftBody, renderCase, type CaseDraft } from '../rules';
import { plainNames, SURNAMES, TITLES } from '../rules/words';
import { site } from '../core/site-config';
import { summaryOf } from '../worklog/titleSummary';
import { Masker } from './mask';
import { aiMeta, settleDraft, type AiMeta, type OkResult } from './result';
import { aiRequest, rulesFor } from './tasks';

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

/** 대화 → 블록의 지침 — 규칙(칸의 뜻·문체·지킬 것)은 src/rules에 있고, 여기에는 이 일에만 있는 설명만 둔다 */
export function blockSystem(company = site().company): string {
  return `당신은 ${company} 기술지원 엔지니어의 작업일지를 정리하는 편집자다. 엔지니어가 메신저·카카오톡 대화나 유선·현장·회의 메모를 붙여 넣으면, 거기서 엔지니어(나)가 실제로 수행한 작업을 작업일지 블록으로 정리한다. 작업일지는 나중에 주간보고와 지식베이스의 근거가 되는 1차 기록이다.

${rulesFor('block')}

돌려줄 것
- blocks: 사안마다 하나(summary도 사안마다).
- questions: 사람이 직접 확인해야 할 점(수행 여부가 불분명한 곳, 빠진 결과 등)만 짧게. 없으면 빈 배열.`;
}

export const BLOCK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['blocks', 'questions'],
  properties: { blocks: { type: 'array', items: CASE_SCHEMA }, questions: { type: 'array', items: { type: 'string' } } },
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
    const name = plainNames(m[1].replace(/\s*\([^)]*\)\s*$/, '')).join(', ');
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
    requester ? `요청자: ${requester} (이 값을 who로 쓴다)` : '요청자: 대화에서 고른다',
    '',
    '아래 대화를 작업일지 블록으로 정리해 JSON으로 돌려줘.',
    '<대화>',
    maskedChat,
    '</대화>',
  ].join('\n');
  return { request: aiRequest('block', { model, system: blockSystem(), user, schema: BLOCK_SCHEMA, size: maskedChat.length }), masker, maskedChat, input };
}

interface BlockResponse {
  blocks: Array<Pick<CaseDraft, 'notes' | 'acts' | 'deliverables'> & { title: string; summary: string; who: string[] }>;
  questions: string[];
}

function isBlockResponse(v: unknown): v is BlockResponse {
  const o = v as BlockResponse;
  return !!o && Array.isArray(o.blocks) && o.blocks.every((b) => typeof b?.title === 'string' && typeof b.summary === 'string' && Array.isArray(b.who) && isDraftBody(b)) && Array.isArray(o.questions);
}

export interface BlockResult extends AiMeta {
  text: string;
  /** 사안마다의 요약 — 일지의 첫 줄 제목과 파일 이름에 더할 글 */
  summaries: string[];
  warnings: string[];
  questions: string[];
  blocks: number;
}

/** 응답 → 작업일지 텍스트 — 초안으로 받아 규칙 검사를 거쳐 글로 만든다(taskLog.ts와 같은 길) */
export function renderBlocks(plan: BlockPlan, res: OkResult): BlockResult {
  if (!isBlockResponse(res.json)) throw new Error('응답 형식이 예상과 다릅니다.');
  const { masker, maskedChat, input } = plan;
  const warnings: string[] = [];
  const out: string[] = [];
  const summaries: string[] = [];
  for (const b of res.json.blocks) {
    if (!b.title.trim()) continue;
    const who = b.who.some((w) => w.trim()) ? b.who : [input.requester];
    const r = settleDraft({ ...b, who, channel: input.channel.trim() || '메신저' }, { masker, sent: maskedChat, src: '대화' });
    for (const w of r.warnings) if (!warnings.includes(w)) warnings.push(w);
    out.push(renderCase(r.draft));
    const summary = r.draft.summary?.trim() || summaryOf(r.draft.title ?? '');
    if (summary) summaries.push(summary);
  }
  return {
    text: out.join('\n\n'),
    summaries,
    warnings,
    questions: res.json.questions.map((q) => masker.unmask(q.trim())).filter(Boolean),
    ...aiMeta(res, masker),
    blocks: out.length,
  };
}
