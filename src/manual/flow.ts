/**
 * 확인 절차 매뉴얼의 유형 한 편을 단계와 핵심으로 읽는다 — 화면(ManualView)과 고르기(match) · 도구가 함께 쓰는 한 벌.
 *
 * 핵심 글은 `- **핵심 확인|질문|갈래|원인**:` 줄에서 읽는다. 없으면 상세 줄의 첫 글에서 근거 표기를 떼어 쓴다.
 * 상세 줄의 단계는 이름표로 가른다(`stepKind`).
 */
import { site } from '../core/site-config';
import { itemText, type ListItem, type MdBlock } from './parse';

// ── 줄 안의 서식 · 근거 표기 ───────────────────────────────────────────────

/** 근거 표기로 보는 괄호 안의 낱말 — 사례 번호 · 문서 경로 · 메일 · 메모 파일 · 설치 가이드 절 (+ 사이트 설정의 출처 낱말) */
const REF_WORDS = 'KB |KB$|docs[ .:/]|docs\\.|reference_|메일|가이드 §|§\\d|릴리스 노트|release-notes';
/** `(…근거…)` 괄호 — 한 단계 중첩까지 */
const REF_PAREN = /\((?:[^()]|\([^()]*\))*\)/g;
let refRules: { key: string; words: RegExp; tail: RegExp } | null = null;
/** 근거 판정 규칙 — `words`는 괄호 안의 낱말, `tail`은 줄 끝의 `— KB …` · `— docs …` 꼬리 */
function refRule() {
  const names = site().manualRefWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const key = names.join('|');
  if (refRules?.key !== key) {
    refRules = {
      key,
      words: new RegExp([REF_WORDS, ...names].join('|')),
      tail: new RegExp(`\\s+[—–-]\\s+(?:(?:${['KB', 'docs', ...names].join('|')})\\b|(?:메모리|근거|설치 가이드)(?=\\s)).*$`),
    };
  }
  return refRules;
}

/** 글을 [본문, 근거] 조각으로 */
export function splitRefs(text: string): Array<{ ref: boolean; text: string }> {
  const out: Array<{ ref: boolean; text: string }> = [];
  let body = text;
  let tail = '';
  const { words, tail: tailRe } = refRule();
  const t = tailRe.exec(body);
  if (t) {
    tail = t[0];
    body = body.slice(0, t.index);
  }
  let last = 0;
  for (const m of body.matchAll(REF_PAREN)) {
    if (!words.test(m[0])) continue;
    if (m.index > last) out.push({ ref: false, text: body.slice(last, m.index) });
    out.push({ ref: true, text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < body.length) out.push({ ref: false, text: body.slice(last) });
  if (tail) out.push({ ref: true, text: tail });
  return out;
}

/** 근거 표기를 뗀 글 */
export function stripRefs(text: string): string {
  return splitRefs(text)
    .filter((p) => !p.ref)
    .map((p) => p.text)
    .join('')
    .replace(/\s+([,.)])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** 둘레 따옴표를 뗀 글 */
export function unquote(text: string): string {
  return text.replace(/^["“'‘](.*)["”'’]$/s, '$1').trim();
}

/** 복사할 줄인가 — 이름표에 "문장"이 들어 있다 (예: 첫 회신 문장) */
export function isCopyLabel(label: string | undefined): boolean {
  return !!label && /문장/.test(label);
}

/** 이름표 줄 → 그 내용의 항목들 (글이 없으면 하위 줄이 곧 항목) */
export function expand(items: ListItem[]): ListItem[] {
  return items.flatMap((it) => (it.text ? [{ ...it, label: undefined }] : it.children));
}

// ── 단계 · 핵심 ───────────────────────────────────────────────────────────

export type StepKind = 'core' | 'look' | 'reply' | 'origin' | 'answer' | 'cause' | 'source' | 'other';

/** 이름표 → 단계 */
export function stepKind(label: string): StepKind {
  if (/^핵심/.test(label)) return 'core';
  if (/근거|출처/.test(label)) return 'source';
  if (/원문/.test(label)) return 'origin';
  if (/원인/.test(label)) return 'cause';
  if (/다음 단계|답에 따/.test(label)) return 'answer';
  if (/물을 것|문장|회신에서/.test(label)) return 'reply';
  if (/볼 것|먼저|회신 전/.test(label)) return 'look';
  return 'other';
}

export interface Flow {
  core: ListItem[];
  look: ListItem[];
  reply: ListItem[];
  /** 실제로 보낸 회신의 원문 */
  origin: ListItem[];
  answer: ListItem[];
  cause: ListItem[];
  source: ListItem[];
  other: ListItem[];
  /** 이름표 줄 밖의 글 */
  rest: MdBlock[];
}

/** 카드의 블록 → 단계별 줄. 이름표 줄이 하나도 없으면 null(보통 글로 그린다) */
export function toFlow(blocks: MdBlock[]): Flow | null {
  const flow: Flow = { core: [], look: [], reply: [], origin: [], answer: [], cause: [], source: [], other: [], rest: [] };
  let labeled = 0;
  for (const b of blocks) {
    if (b.kind !== 'list' || !b.items.some((it) => it.label)) {
      flow.rest.push(b);
      continue;
    }
    for (const it of b.items) {
      if (!it.label) {
        flow.other.push(it);
        continue;
      }
      labeled++;
      flow[stepKind(it.label)].push(it);
    }
  }
  return labeled ? flow : null;
}

/** 줄들의 첫 글 — 근거를 떼고 */
function gist(items: ListItem[]): string {
  for (const it of items) {
    const t = stripRefs(unquote(it.text)) || (it.children[0] ? stripRefs(unquote(it.children[0].text)) : '');
    if (t) return t;
  }
  return '';
}

/** 한눈에 보는 네 가지 */
export interface Core {
  look: string;
  ask: string;
  branches: string[];
  cause: string;
  /** 복사할 첫 회신 문장 (없으면 '') */
  say: string;
}

/** 핵심 줄(`핵심 확인|질문|갈래|원인`)에서, 없으면 상세 줄의 첫 글에서 */
export function coreOf(flow: Flow): Core {
  const pick = (word: RegExp) => flow.core.find((it) => word.test(it.label ?? ''));
  const text = (it: ListItem | undefined) => (it ? unquote(it.text) : '');
  const branch = pick(/갈래|답/);
  const sayItem = flow.reply.find((it) => isCopyLabel(it.label));
  const askItems = flow.reply.filter((it) => !isCopyLabel(it.label));
  return {
    look: text(pick(/확인/)) || gist(flow.look),
    ask: text(pick(/질문|물을/)) || gist(askItems),
    branches: branch
      ? branch.children.length
        ? branch.children.map((c) => unquote(c.text))
        : [unquote(branch.text)].filter(Boolean)
      : expand(flow.answer)
          .map((b) => stripRefs(unquote(b.text)))
          .filter(Boolean),
    cause: text(pick(/원인/)) || gist(flow.cause),
    say: sayItem ? itemText(sayItem) : '',
  };
}
