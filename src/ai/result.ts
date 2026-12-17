/**
 * AI 결과에 붙는 공통 정보와 검증 — 주간보고 정돈·대화 → 블록·서술 → 글이 같은 것을 따로 조립하고 있었다(v0.27.0에서 하나로).
 */
import type { AiCompleteResult, AiUsage } from '../../electron/ai-types';
import { checkDraft, draftLines, mapDraft, warningsOf, type CaseDraft } from '../rules';
import { SANITIZED_MARK_RE } from '../rules/words';
import { missingFacts, tokensOf, type Masker } from './mask';
import { estimateUsd } from './settings';

/** 성공한 응답 */
export type OkResult = Extract<AiCompleteResult, { ok: true }>;

/** 확인 창·결과 창에 보여 주는 정보 — 어떤 모델이 얼마에 몇 초 걸려 답했고, 보내기 전에 무엇을 가렸나 */
export interface AiMeta {
  model: string;
  usage: AiUsage;
  usd: number;
  ms: number;
  /** 고른 모델이 거부해 대체 모델이 이어 받았다 */
  fallbackUsed: boolean;
  /** 종류별 가린 개수 */
  masked: Record<string, number>;
}

export function aiMeta(res: OkResult, masker: Masker): AiMeta {
  return { model: res.model, usage: res.usage, usd: estimateUsd(res.model, res.usage), ms: res.ms, fallbackUsed: res.fallbackUsed, masked: masker.summary() };
}

/**
 * 돌아온 글이 보낸 글에 없는 것을 지어냈는가 — 보낸 글에 없는 숫자·버전과, 보낸 적 없는 자리표시.
 * 경고 문구는 쓰는 쪽이 만든다(무엇을 "대화"·"서술"이라 부르는지가 다르다).
 */
export function inventedIn(text: string, sent: string, known: ReadonlySet<string>): { numbers: string[]; tokens: string[] } {
  return { numbers: missingFacts(text, sent), tokens: [...new Set(tokensOf(text).filter((t) => !known.has(t)))] };
}

const squash = (s: string) => s.replace(/\s+/g, '');

/**
 * 일지로 들어갈 응답의 마무리 — 규칙 검사(src/rules) → 보낸 글에 없는 값 찾기 → 전달물 원문 대조 → 가린 값 되살리기.
 * 대화 → 블록과 할 일 → 일지가 같은 길을 쓴다. `sent`는 보낸 글(가린 뒤), `src`는 그 글을 부르는 말("대화", "메모·메일").
 */
export function settleDraft(d: CaseDraft, o: { masker: Masker; sent: string; src: string }): { draft: CaseDraft; warnings: string[] } {
  const known = new Set(tokensOf(o.sent));
  const { draft, findings } = checkDraft(d);
  const warnings = warningsOf(findings);
  for (const { mark, text } of draftLines(draft)) {
    const { numbers, tokens } = inventedIn(text, o.sent, known);
    if (numbers.length) warnings.push(`${mark}: ${o.src}에 없는 숫자·버전 ${numbers.slice(0, 3).join(', ')} — 확인하세요.`);
    if (tokens.length) warnings.push(`${mark}: 알 수 없는 자리표시 ${tokens.join(', ')}`);
  }
  // 전달물은 원문 그대로여야 한다 — 보낸 글 안에 글자 그대로 없으면 넣지 않는다
  const deliverables = draft.deliverables.filter((x) => {
    if (squash(o.sent).includes(squash(x.raw))) return true;
    warnings.push(`전달물 "${o.masker.unmask(x.name.trim())}"은 ${o.src}의 원문과 달라 넣지 않았습니다 — 원문을 직접 붙여 넣으세요.`);
    return false;
  });
  if (deliverables.some((x) => SANITIZED_MARK_RE.test(x.raw))) warnings.push('전달물 원문에 가려진 값의 표식([IP주소]·[사용자] 등)이 들어 있습니다 — 실제 값으로 바꾸세요.');
  return { draft: mapDraft({ ...draft, deliverables }, (s) => o.masker.unmask(s)), warnings };
}
