/**
 * 일지 초안 → 검사 → 글. 일지에 쓰는 길은 모두 여기를 지난다 —
 * 기호(■ ▶ - > ※)·빈 줄·고객사 표지를 붙이는 곳도, 어긋난 줄을 고치거나 돌려보내는 곳도 이 파일뿐이다.
 */
import { caseHead } from '../worklog/customers';
import type { CaseDraft, DraftAct, Finding, LineKind, RuleContext } from './types';
import { plainNames, stripFollowTail, stripMark } from './words';
import { WORKLOG_RULES } from './worklog';

/** 사안 줄에 쓸 제목·출처·표지 — 이어지는 사안이면 지난 일지의 것을 그대로(경위 꼬리는 뗀다) */
export type HeadDraft = Pick<CaseDraft, 'case' | 'title' | 'who' | 'channel' | 'client' | 'calendar'>;

/** `■ [고객사] (요청자/채널) 사안` */
export function headOf(d: HeadDraft): string {
  const calendar = d.calendar ? ' (캘린더 일정)' : '';
  if (d.case) return caseHead({ tag: d.case.client, source: d.case.source, title: stripFollowTail(d.case.title) + calendar });
  const who = (d.who ?? []).flatMap(plainNames).join(', ');
  const channel = d.channel?.trim() ?? '';
  return caseHead({ tag: d.client, source: who && !calendar ? `${who}${channel ? `/${channel}` : ''}` : '', title: stripFollowTail(d.title ?? '') + calendar });
}

/** 초안 → 일지 글. 사안·▶ 묶음·전달물 사이에는 빈 줄 하나 */
export function renderCase(d: CaseDraft): string {
  const lines = [headOf(d), ...d.notes.map((n) => `※ ${n}`)];
  for (const a of d.acts) {
    lines.push('', `▶ ${a.text}`);
    for (const f of a.facts) {
      lines.push(`- ${f.text}`);
      for (const x of f.details) lines.push(`  > ${x}`);
    }
  }
  for (const x of d.deliverables) lines.push('', `※ ${x.name}`, x.raw.replace(/\r\n/g, '\n').replace(/\s+$/, ''));
  return lines.join('\n');
}

const RULES = WORKLOG_RULES.filter((r) => r.lines && (r.fix || r.check));

/**
 * 한 줄에 그 줄의 규칙을 모두 댄다 — 고친 글과 걸린 것들. 고치기를 먼저, 더 바뀌지 않을 때까지 한다:
 * 꼬리 하나를 떼면 그 앞의 끝맺음이 드러난다("문의 발송 — 회신 대기" → "문의 발송" → "문의").
 */
export function checkLine(kind: LineKind, line: string, ctx: RuleContext = { names: [] }): { text: string; findings: Finding[] } {
  const rules = RULES.filter((r) => r.lines!.includes(kind));
  const findings: Finding[] = [];
  let text = kind === 'who' ? line.trim() : stripMark(line);
  for (let again = true; again; ) {
    again = false;
    for (const r of rules) {
      const next = r.fix?.(text, ctx) ?? text;
      if (next === text) continue;
      findings.push({ rule: r.id, action: 'fixed', kind, line: text, now: next });
      text = next;
      if (!text) return { text, findings };
      again = true;
    }
  }
  for (const r of rules) {
    const why = r.check?.(text, ctx);
    if (why) findings.push({ rule: r.id, action: r.onTool, kind, line: text, why });
  }
  return { text, findings };
}

export interface Checked {
  draft: CaseDraft;
  findings: Finding[];
}

/**
 * 초안 검사 — 고칠 것은 고쳐 돌려주고, 걸린 것을 알린다. 전달물 원문과 이어지는 사안의 지난 제목은 검사하지 않는다(이미 적힌 글이다).
 * 기다림뿐인 줄은 버린다(그 줄의 부연도 함께). 아래에 사실이 있는 ▶가 기다림뿐이면 ▶를 지울 수 없으므로 그대로 두고 알린다.
 */
export function checkDraft(d: CaseDraft, names: readonly string[] = []): Checked {
  const findings: Finding[] = [];
  const ctx: RuleContext = { names: [...new Set([...names, ...(d.who ?? []).flatMap(plainNames), ...plainNames((d.case?.source ?? '').split('/')[0])])] };
  const one = (kind: LineKind, line: string): string => {
    const r = checkLine(kind, line, ctx);
    findings.push(...r.findings);
    return r.text;
  };
  const many = (kind: LineKind, list: readonly string[]): string[] => list.map((x) => one(kind, x)).filter(Boolean);

  const who = d.who ? many('who', d.who.flatMap((w) => w.split(/\s*[,·]\s*/))) : undefined;
  const title = d.case || d.title === undefined ? undefined : one('case', d.title);
  const summary = d.summary?.trim() ? one('summary', d.summary) : d.summary;
  const notes = many('note', d.notes);
  const acts: DraftAct[] = [];
  for (const a of d.acts) {
    const facts = a.facts.map((f) => ({ text: one('fact', f.text), raw: f.details })).filter((f) => f.text).map((f) => ({ text: f.text, details: many('detail', f.raw) }));
    const r = checkLine('act', a.text, ctx);
    const keep = !r.text && facts.length > 0;
    findings.push(...(keep ? [{ rule: 'worklog.no-waiting', action: 'reject' as const, kind: 'act' as const, line: stripMark(a.text), why: '▶가 기다림뿐입니다 — 그 아래 사실에 맞는 한 일을 쓰세요.' }] : r.findings));
    const text = keep ? stripMark(a.text) : r.text;
    if (text) acts.push({ text, facts });
  }
  return {
    draft: { ...d, ...(who ? { who } : {}), ...(title !== undefined ? { title } : {}), ...(summary !== undefined ? { summary } : {}), notes, acts, deliverables: d.deliverables.filter((x) => x.raw.trim()) },
    findings,
  };
}

/** 초안의 모든 본문 글(사안·전달물 제외)을 바꾼다 — 가린 값을 되살릴 때 쓴다 */
export function mapDraft(d: CaseDraft, f: (s: string) => string): CaseDraft {
  return {
    ...d,
    ...(d.title !== undefined ? { title: f(d.title) } : {}),
    ...(d.summary !== undefined ? { summary: f(d.summary) } : {}),
    ...(d.who ? { who: d.who.map(f) } : {}),
    notes: d.notes.map(f),
    acts: d.acts.map((a) => ({ text: f(a.text), facts: a.facts.map((x) => ({ text: f(x.text), details: x.details.map(f) })) })),
    deliverables: d.deliverables.map((x) => ({ name: f(x.name), raw: f(x.raw) })),
  };
}

/** 글을 차례로 — 사안, 제목에 더할 요약, 배경, 한 일, 사실, 부연 */
export function draftLines(d: CaseDraft): Array<{ mark: string; text: string }> {
  return [
    ...(d.title ? [{ mark: '사안', text: d.title }] : []),
    ...(d.summary ? [{ mark: '요약', text: d.summary }] : []),
    ...d.notes.map((text) => ({ mark: '※', text })),
    ...d.acts.flatMap((a) => [{ mark: '▶', text: a.text }, ...a.facts.flatMap((f) => [{ mark: '-', text: f.text }, ...f.details.map((text) => ({ mark: '>', text }))])]),
  ];
}

/** 앱 화면의 알림 — 규칙마다 한 번씩만 */
export function warningsOf(findings: readonly Finding[]): string[] {
  const out = new Map<string, string>();
  for (const f of findings) {
    if (f.action === 'fixed' || out.has(f.rule)) continue;
    const warn = WORKLOG_RULES.find((r) => r.id === f.rule)?.warn;
    out.set(f.rule, warn ?? `"${f.line.length > 40 ? `${f.line.slice(0, 40)}…` : f.line}" — ${f.why}`);
  }
  return [...out.values()];
}

// ── 응답·인자의 모양 ─────────────────────────────────────────────────────────

const strings = { type: 'array', items: { type: 'string' } } as const;
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, required, properties }) as const;

/** 초안의 본문 칸 — 앱의 API 응답 두 가지와 플래너 도구의 인자가 같은 모양을 쓴다 */
export const DRAFT_BODY_SCHEMA = {
  notes: strings,
  acts: { type: 'array', items: object({ text: { type: 'string' }, facts: { type: 'array', items: object({ text: { type: 'string' }, details: strings }) } }) },
  deliverables: { type: 'array', items: object({ name: { type: 'string' }, raw: { type: 'string' } }) },
} as const;

export const CASE_SCHEMA = object({ title: { type: 'string' }, summary: { type: 'string' }, who: strings, ...DRAFT_BODY_SCHEMA });

/** 응답에서 온 본문이 초안 모양인가 */
export function isDraftBody(v: unknown): v is Pick<CaseDraft, 'notes' | 'acts' | 'deliverables'> {
  const o = v as Partial<CaseDraft> | null;
  return (
    !!o &&
    Array.isArray(o.notes) &&
    Array.isArray(o.acts) &&
    o.acts.every((a) => typeof a?.text === 'string' && Array.isArray(a.facts) && a.facts.every((f) => typeof f?.text === 'string' && Array.isArray(f.details))) &&
    Array.isArray(o.deliverables) &&
    o.deliverables.every((x) => typeof x?.name === 'string' && typeof x?.raw === 'string')
  );
}
