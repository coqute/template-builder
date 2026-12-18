/**
 * 작업 요약을 일지의 제목에 잇는다 — 첫 줄 `[날짜] 제목`과 파일 이름 `[날짜] 제목.txt` 양쪽 끝에 쉼표로 (v0.36.0).
 * 일지에 사안을 적는 길(플래너 도구·홈·작업일지 화면의 대화 → 블록)이 모두 이 파일을 쓴다. 규칙은 src/rules의 worklog.summary·worklog.file-title.
 *
 * 더하기만 한다: 이미 적힌 제목은 한 글자도 바꾸지 않고, 그 작업이 제목에 이미 있으면 그대로 둔다.
 *
 * 요약은 누가 적은 사안이든 제목에 있어야 한다(v0.37.0) — 손으로 적은 사안처럼 요약 없이 들어온 것은 `untitledCases`가 찾고,
 * 앱은 편집을 벗어날 때 `fillTitle`로, 플래너 도구는 planner_worklog_title로 채운다.
 */
import { stripFollowTail } from '../rules/words';
import { FILE_TITLE_MAX } from '../rules/worklog';
import { caseTag } from './customers';
import { caseKey, parseWorklog, toFileTitle, type WlBlock } from './format';

const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();
const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '');

/** 사안·할 일 제목에서 만든 요약 — 경위 꼬리와 끝 괄호를 뗀다. 기본 고객사가 아니면 고객사 이름으로 시작한다 */
export function summaryOf(title: string, client = ''): string {
  const t = clean(stripFollowTail(title));
  const core = clean(t.replace(/\s*\([^()]*\)\s*$/, '')) || t;
  // "… 미적용 - 버튼 이름 그대로 조회되는 이슈" — 줄표 뒤의 풀이는 뺀다. 앞이 너무 짧으면 풀이가 아니라 이름의 일부다
  const head = clean(core.split(/\s[-–—]\s/)[0]);
  return withClient(head.length >= 8 ? head : core, client);
}

/** 요약 앞에 고객사 이름 — 이미 들어 있으면 그대로 */
export function withClient(summary: string, client: string): string {
  const s = clean(summary);
  return !s || !client || squash(s).includes(squash(client)) ? s : `${client} ${s}`;
}

/** 제목에 그 작업이 이미 있는가 */
export function hasSummary(title: string, summary: string): boolean {
  return squash(title).includes(squash(clean(summary)));
}

/** 제목 끝에 요약을 잇는다 — 앞의 글은 그대로 */
function join(title: string, summary: string): string {
  const s = clean(summary);
  if (!s || hasSummary(title, s)) return title;
  const head = title.trimEnd();
  return head ? `${head}, ${s}` : s;
}

export interface Titled {
  text: string;
  name: string;
  /** 요약을 더하지 못한 자리 — title: 첫 줄에 `[날짜] 제목`이 없다 · name: 파일 이름이 너무 길어진다 */
  skipped: Array<'title' | 'name'>;
}

/** 일지 본문의 첫 줄과 파일 이름에 요약을 더한 모습 — 쓰지는 않는다 */
export function withSummary(text: string, name: string, summary: string): Titled {
  const s = clean(summary);
  const out: Titled = { text, name, skipped: [] };
  if (!s) return out;

  const { titleLine } = parseWorklog(text);
  if (!titleLine) out.skipped.push('title');
  else if (!hasSummary(titleLine.title, s)) {
    const end = text.indexOf('\n');
    const line = end < 0 ? text : text.slice(0, end);
    out.text = `${line.trimEnd()}${titleLine.title ? ', ' : ' '}${s}${end < 0 ? '' : text.slice(end)}`;
  }

  const m = /^(\[\d{4}-\d{2}-\d{2}\])(\s*)(.*?)(\.txt)$/i.exec(name);
  if (!m) return out;
  const next = join(m[3], toFileTitle(s));
  if (next === m[3]) return out;
  if (next.length > FILE_TITLE_MAX) out.skipped.push('name');
  else out.name = `${m[1]}${m[2] || ' '}${next}${m[4]}`;
  return out;
}

/** 파일 이름에서 제목만 — `[날짜] 제목.txt` */
export function titleInName(name: string): string {
  return /^\[\d{4}-\d{2}-\d{2}\]\s*(.*?)\.txt$/i.exec(name)?.[1] ?? '';
}

/** 새 일지의 제목 — 파일 이름에 쓸 수 있게 다듬고 길이를 맞춘다 */
export function newTitle(summary: string, fallback: string): string {
  return toFileTitle(clean(summary) || summaryOf(fallback)).slice(0, FILE_TITLE_MAX).trim() || '작업';
}

// ── 제목에 없는 사안 찾기 ──────────────────────────────────────────────────

/** 어느 사안에나 붙는 말 — 이 말만 같은 것은 닮은 것으로 크게 치지 않는다 */
const COMMON = new Set(
  '문의 요청 확인 관련 등록 적용 안내 작업 회의 이슈 대응 설정 수정 변경 추가 점검 정리 수행 및 건 후속 테스트 패치 설치'.split(' '),
);
/** 이만큼 닮은 조각이 있으면 한 조각이 두 사안을 함께 말한 것으로 본다 */
const COVERED = 0.5;

const tokens = (s: string) => [...new Set((s.toLowerCase().match(/[a-z0-9_.]+|[가-힣]+/g) ?? []).filter((t) => t.length > 1 || /[a-z]/.test(t)))];
const near = (a: string, b: string) => a === b || (a.length > 1 && b.length > 1 && (a.startsWith(b) || b.startsWith(a)));
const weight = (t: string) => (COMMON.has(t) ? 0.3 : 1);

function share(from: readonly string[], to: readonly string[]): number {
  const sum = (l: readonly string[]) => l.reduce((n, t) => n + weight(t), 0);
  const all = sum(from);
  return all ? sum(from.filter((t) => to.some((x) => near(t, x)))) / all : 0;
}

/** 두 글이 같은 작업을 말하는 정도(0~1) — 한쪽이 짧게 줄인 글이어도 높게 나온다 */
export function likeness(a: string, b: string): number {
  if (hasSummary(a, b) || hasSummary(b, a)) return 1;
  const x = tokens(a);
  const y = tokens(b);
  return Math.max(share(x, y), share(y, x));
}

/** 제목의 조각 — 괄호 밖의 쉼표로 나눈다 */
export function titleParts(title: string): string[] {
  const out = [''];
  let depth = 0;
  for (const c of title) {
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    if (c === ',' && depth === 0) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map((p) => p.trim()).filter(Boolean);
}

/**
 * 제목에 요약이 없는 사안 — 조각 수가 사안 수보다 적을 때만 찾는다. 닮은 것끼리 하나씩 짝지어 보고, 짝이 없이 남은 사안이 빠진 것이다.
 * 제목은 사안 이름과 다른 말로 줄여 쓰기도 해서 글자만으로는 있고 없음을 가를 수 없다(2026-12-17 지난 일지 92개로 잼).
 */
export function untitledCases(text: string): WlBlock[] {
  const doc = parseWorklog(text);
  if (!doc.titleLine) return [];
  const seen = new Set<string>();
  const cases = doc.blocks.filter((b) => {
    const key = caseKey(b);
    if (b.kind !== 'case' || !key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const parts = titleParts(doc.titleLine.title);
  if (parts.length >= cases.length) return [];
  const pairs = cases.flatMap((b, c) => parts.map((p, i) => ({ c, i, score: likeness(b.title, p) }))).sort((a, b) => b.score - a.score || a.c - b.c || a.i - b.i);
  const usedCase = new Set<number>();
  const usedPart = new Set<number>();
  for (const { c, i } of pairs) {
    if (usedCase.has(c) || usedPart.has(i)) continue;
    usedCase.add(c);
    usedPart.add(i);
  }
  return cases.filter((b, c) => !usedCase.has(c) && !parts.some((p) => likeness(b.title, p) >= COVERED));
}

/** 이미 살핀 사안 — `added`는 앱이 그 사안으로 제목에 더한 요약(더하지 않았으면 '') */
export interface TitledCase {
  key: string;
  added: string;
}

export interface Filled {
  text: string;
  name: string;
  /** 다음에 넘길 "이미 살핀 사안" */
  seen: TitledCase[];
}

/** 첫 줄 제목과 파일 이름에서 조각 하나를 바꾼다 — 앱이 더했던 요약에만 쓴다 */
function swapPart(text: string, name: string, from: string, to: string): { text: string; name: string } {
  const at = text.indexOf('\n') < 0 ? text.length : text.indexOf('\n');
  const swap = (line: string, a: string, b: string) => {
    const i = line.lastIndexOf(a);
    return i < 0 ? line : line.slice(0, i) + b + line.slice(i + a.length);
  };
  return { text: swap(text.slice(0, at), from, to) + text.slice(at), name: swap(name, toFileTitle(from), toFileTitle(to)) };
}

/**
 * 손으로 적은 사안의 요약을 제목에 채운다 — 사안마다 한 번만 살핀다. 그래서 사용자가 제목에서 지운 요약을 다시 넣지 않는다.
 * 앱이 요약을 더한 뒤 사안 줄을 고쳐 적었으면 더했던 요약만 새 글로 바꾼다(사람이 적은 제목은 그대로).
 * `skipLine`은 아직 쓰는 중인 ■ 줄(1부터) — 그 사안은 다음에 살핀다.
 */
export function fillTitle(text: string, name: string, folder: string, seen: readonly TitledCase[], skipLine = 0): Filled {
  const cases = parseWorklog(text).blocks.filter((b) => b.kind === 'case' && caseKey(b));
  const keys = new Set(cases.map(caseKey));
  const known = new Set(seen.map((s) => s.key));
  const ready = cases.filter((b) => b.startLine !== skipLine && !known.has(caseKey(b)));
  const left = seen.filter((s) => s.added && !keys.has(s.key));
  const summary = (b: WlBlock) => summaryOf(b.title, caseTag(folder, b.client));
  const added = new Map<string, string>();
  let next = { text, name };

  for (const b of ready) {
    const old = left.filter((s) => hasSummary(next.text.split('\n', 1)[0], s.added)).sort((x, y) => likeness(y.added, b.title) - likeness(x.added, b.title))[0];
    if (!old || likeness(old.added, b.title) < COVERED) continue;
    const s = summary(b);
    next = swapPart(next.text, next.name, old.added, s);
    left.splice(left.indexOf(old), 1);
    added.set(caseKey(b), s);
  }
  const missing = new Set(untitledCases(next.text).map(caseKey));
  for (const b of ready) {
    const key = caseKey(b);
    if (!missing.has(key) || added.has(key)) continue;
    const s = summary(b);
    const r = withSummary(next.text, next.name, s);
    if (r.text !== next.text) added.set(key, s);
    next = r;
  }
  return {
    text: next.text,
    name: next.name,
    seen: [...seen.filter((s) => keys.has(s.key) || left.includes(s)), ...ready.map((b) => ({ key: caseKey(b), added: added.get(caseKey(b)) ?? '' }))].filter(
      (s, i, all) => all.findIndex((x) => x.key === s.key) === i,
    ),
  };
}
