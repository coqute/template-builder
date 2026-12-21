/**
 * 사안 ↔ 메일 — 작업일지·주간보고의 한 건에 이슈가 시작된 메일(발생 메일)과 제조사에 보낸 문의를 잇는다.
 *
 * 일지에는 메일을 특정할 값이 없으므로 할 일의 메일 찾기와 같은 단서(요청자·사안이 적힌 날·제목의 낱말)로 찾는다.
 *  - 발생 메일: 요청자가 오간 스레드 가운데 뚜렷이 앞서는 하나(mailRank의 confidentPick). 제조사 문의는 먼저 뺀다 —
 *    문의에 요청자의 이름이 함께 들어 있어 둘이 같은 점수가 되곤 했다.
 *  - 제조사 문의: 문의 서식의 받는 사람이 오간 스레드 가운데 사안 제목과 낱말이 셋 이상 겹치는 것(여럿일 수 있다).
 *    실제 자료(사안 23건·스레드 29개)로 재니 맞는 것은 3~8개, 아닌 것은 0~2개가 겹쳤다.
 * 뚜렷하지 않으면 잇지 않고 후보로만 보인다. 사람이 고른 것과 뗀 것은 저장소(planner.json의 mails)에 남고, 그것이 늘 먼저다.
 *
 * 순수 함수 — 부르는 일은 caseLook.ts, 화면은 components/CasePreview.tsx.
 */
import type { WorklogFileText } from '../../electron/worklog-types';
import { sameCustomer, type ClientItem, type WeekReport } from '../core/index';
import { plainNames, stripFollowTail } from '../rules/words';
import { caseClient, caseTag } from '../worklog/customers';
import { caseKey, parseWorklog, type WlBlock, type WlDoc } from '../worklog/format';
import { likeness } from '../worklog/titleSummary';
import { anchorOf, caseGroupKey, type AnchorFile } from './anchor';
import { addDays, diffDays, mondayOf } from './dates';
import { confidentPick, rankThreads, splitLikely, titleHits, type MailHint, type RankedThread } from './mailRank';
import type { CaseMailLink, CaseProcLink, CaseRef, MailKind, MailSearchRequest, MailThreadInfo, WorklogAnchor } from './types';

/** 일지에 적힌 그 사안 하나 */
export interface CaseEntry {
  file: AnchorFile;
  block: WlBlock;
  /** ■ 줄부터 그 블록 끝까지 — 일지에 적힌 그대로 */
  text: string;
  anchor: WorklogAnchor;
}

/** 한 건에 대해 아는 것 — 이것으로 메일을 찾고 창을 그린다 */
export interface CaseQuery {
  ref: CaseRef;
  title: string;
  /** 고객사 (없으면 '') */
  client: string;
  who: string[];
  channel: string;
  /** 일지에 적힌 것 — 날짜순. 일지에서 찾지 못한 주간보고 항목이면 빈 목록 */
  entries: CaseEntry[];
  /** 사안이 적힌 날들 — 주간보고 항목은 그 날도 든다 */
  dates: string[];
}

export interface FoundMail {
  threadId: string;
  kind: MailKind;
  /** 마지막 메일의 날 — 모르면 '' */
  date: string;
}

/** 같은 제목이 몇 달 뒤 다시 나오면 다른 건이다 — 연 날에서 이만큼까지만 한 건으로 본다 */
const SAME_CASE_DAYS = 45;
/** 문의 스레드를 잇는 기준 — 사안 제목과 겹치는 낱말 수 */
export const MAKER_HITS = 3;
/** 주간보고 항목을 그날에서 며칠 앞의 일지까지 찾는가 — 이어진 건은 앞선 날의 일지에만 적혀 있기도 하다 */
const ITEM_DAYS = 10;
/** 주간보고 항목과 일지 사안의 제목이 이만큼 닮았으면 같은 건으로 본다 */
const SAME_ITEM = 0.6;

export const refKey = (r: Pick<CaseRef, 'folder' | 'caseKey' | 'client'>): string => caseGroupKey(r.folder, r.caseKey, r.client ?? '');

// ── 일지에서 사안 모으기 ────────────────────────────────────────────────────

function entryOf(file: AnchorFile, doc: WlDoc, block: WlBlock, lines: readonly string[]): CaseEntry {
  return { file: { folder: file.folder, name: file.name, date: file.date }, block, text: lines.slice(block.startLine - 1, block.endLine).join('\n').trimEnd(), anchor: anchorOf(file, doc, block) };
}

const anchorKey = (a: WorklogAnchor): string => caseGroupKey(a.folder, a.caseKey, a.client ?? '');

/** 글에 든 사안들 — 달력에서 옮겨 온 회의는 뺀다(메일로 시작된 일이 아니다) */
export function entriesIn(file: AnchorFile, text: string, doc: WlDoc = parseWorklog(text)): CaseEntry[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return doc.blocks.filter((b) => b.kind === 'case' && !b.calendar && b.title.trim()).map((b) => entryOf(file, doc, b, lines));
}

export interface CaseIndex {
  all: CaseEntry[];
  byKey: Map<string, CaseEntry[]>;
}

/** 일지들을 사안별로 — 날짜순 */
export function indexCases(files: readonly WorklogFileText[]): CaseIndex {
  const all = [...files].sort((a, b) => a.date.localeCompare(b.date)).flatMap((f) => entriesIn(f, f.text));
  const byKey = new Map<string, CaseEntry[]>();
  for (const e of all) {
    const key = anchorKey(e.anchor);
    const list = byKey.get(key);
    if (list) list.push(e);
    else byKey.set(key, [e]);
  }
  return { all, byKey };
}

const uniq = (list: readonly string[]): string[] => [...new Set(list.map((s) => s.trim()).filter(Boolean))];

/** 그 사안에 대해 아는 것 — 같은 사안이 적힌 다른 날의 일지까지 모은다. `here`는 지금 글(저장 전일 수 있다)이 먼저다 */
export function caseQuery(index: CaseIndex, here: CaseEntry, extra?: { title?: string; who?: readonly string[]; date?: string }): CaseQuery {
  const base = extra?.date ?? here.file.date;
  const others = (index.byKey.get(anchorKey(here.anchor)) ?? []).filter(
    (e) => !(e.file.folder === here.file.folder && e.file.name === here.file.name) && Math.abs(diffDays(base, e.file.date)) <= SAME_CASE_DAYS,
  );
  const entries = [...others, here].sort((a, b) => a.file.date.localeCompare(b.file.date));
  const a = here.anchor;
  return {
    ref: { folder: a.folder, caseKey: a.caseKey, title: stripFollowTail(a.title), ...(a.client ? { client: a.client } : {}) },
    title: stripFollowTail(extra?.title || a.title),
    client: caseClient(a.folder, here.block),
    who: uniq([...entries.flatMap((e) => e.block.source?.names ?? []), ...(extra?.who ?? [])].flatMap((n) => plainNames(n).slice(0, 1))),
    channel: here.block.source?.channel ?? '',
    entries,
    dates: uniq([...entries.map((e) => e.file.date), ...(extra?.date ? [extra.date] : [])]).sort(),
  };
}

// ── 주간보고의 항목 ─────────────────────────────────────────────────────────

export const contactNames = (item: Pick<ClientItem, 'contact'>): string[] => uniq((item.contact ?? '').split('/')[0].split(/\s*[,·]\s*/));

/** 주간보고 항목이 일지의 어느 사안인가 — 그날에 가까운(하루 뒤부터 열흘 앞까지) 사안 가운데 제목이 같거나 닮은 것 */
export function entryOfItem(index: CaseIndex, item: Pick<ClientItem, 'client' | 'contact' | 'workType'>, date: string): CaseEntry | null {
  const title = stripFollowTail(item.workType);
  if (!title.trim()) return null;
  const key = caseKey({ title });
  const names = contactNames(item);
  let best: { e: CaseEntry; score: number } | null = null;
  for (const e of index.all) {
    const gap = diffDays(e.file.date, date);
    if (gap < -1 || gap > ITEM_DAYS) continue;
    const same = e.anchor.caseKey === key;
    const like = same ? 1 : likeness(title, stripFollowTail(e.block.title));
    const asked = names.some((n) => e.block.source?.names.some((x) => x.includes(n) || n.includes(x)));
    if (like < SAME_ITEM && !(asked && like >= SAME_ITEM - 0.2)) continue;
    // 고객사 칸은 가르는 데 쓰지 않는다 — 제조사에 보낸 문의는 보고서에서 칸이 달라진다(같은 건인데 실제 자료에서 빠졌다). 같으면 조금 앞세운다
    const client = caseClient(e.file.folder, e.block);
    const score = like * 10 + (asked ? 2 : 0) + (client && sameCustomer(client, item.client) ? 1 : 0) - Math.abs(gap) * 0.5;
    if (!best || score > best.score) best = { e, score };
  }
  return best?.e ?? null;
}

/** 주간보고 항목 하나에 대해 아는 것 — 일지에 있으면 그 사안으로(이음을 함께 쓴다), 없으면 항목만으로 */
export function itemQuery(index: CaseIndex, item: ClientItem, date: string): CaseQuery | null {
  const title = stripFollowTail(item.workType);
  if (!title.trim()) return null;
  const hit = entryOfItem(index, item, date);
  if (hit) return caseQuery(index, hit, { title, who: contactNames(item), date });
  const client = item.client.trim();
  return {
    ref: { folder: '', caseKey: caseKey({ title }), title, ...(caseTag('', client) ? { client: caseTag('', client) } : {}) },
    title,
    client,
    who: contactNames(item),
    channel: item.channel ?? '',
    entries: [],
    dates: [date],
  };
}

export interface WeeklyMention {
  /** 보고 주의 월요일 */
  week: string;
  date: string;
  item: ClientItem;
  name: string;
  path?: string;
}

/** 이 사안이 실린 주간보고 — 최근 것부터. 같은 주의 파일이 여럿이면 앞의 것(최근에 고친 것)만 */
export function weeklyMentions(reports: ReadonlyArray<{ report: WeekReport; name: string; path?: string }>, q: CaseQuery): WeeklyMention[] {
  const out: WeeklyMention[] = [];
  const seen = new Set<string>();
  const index: CaseIndex = { all: q.entries, byKey: new Map() };
  for (const r of reports) {
    const week = r.report.prevWeekRange.start;
    if (seen.has(week)) continue;
    seen.add(week);
    for (const day of r.report.days) {
      for (const item of day.blocks.flatMap((b) => b.items)) {
        const same = q.entries.length ? !!entryOfItem(index, item, day.date) : caseKey({ title: stripFollowTail(item.workType) }) === q.ref.caseKey;
        if (same) out.push({ week, date: day.date, item, name: r.name, ...(r.path ? { path: r.path } : {}) });
      }
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// ── 찾을 조건과 고르기 ──────────────────────────────────────────────────────

/** 찾는 범위 — 첫 날의 그 주 월요일에서 두 주 앞부터 마지막 날의 그 주에서 두 주 뒤까지. 주 단위라 같은 주의 사안들이 조회를 함께 쓴다 */
export function searchRange(dates: readonly string[]): { since: string; until: string } {
  const sorted = [...dates].sort();
  return { since: addDays(mondayOf(sorted[0]), -14), until: addDays(mondayOf(sorted[sorted.length - 1]), 6 + 14) };
}

/** 이 건을 찾는 조회 둘 — 요청자(없으면 null)와 제조사 주소(없으면 null) */
export function requestsFor(q: CaseQuery, maker: string): { issue: MailSearchRequest | null; maker: MailSearchRequest | null } {
  const range = searchRange(q.dates);
  return {
    issue: q.who.length ? { who: q.who.slice(0, 3).join(','), ...range } : null,
    maker: maker ? { who: maker, ...range, max: 50 } : null,
  };
}

export interface Ranked {
  issue: RankedThread[];
  maker: RankedThread[];
}

export function rankFor(q: CaseQuery, threads: { issue: readonly MailThreadInfo[]; maker: readonly MailThreadInfo[] }, today: string): Ranked {
  const hint: MailHint = { titles: [q.title, q.ref.title], notes: q.entries.map((e) => e.text), client: q.client, who: q.who, caseDates: q.dates, today };
  const asked = new Set(threads.maker.map((t) => t.threadId));
  return { issue: rankThreads(threads.issue.filter((t) => !asked.has(t.threadId)), hint), maker: rankThreads(threads.maker, hint) };
}

const hitsOf = (q: CaseQuery, t: MailThreadInfo): number => titleHits(t.subject, [q.title, q.ref.title]);

/** 앱이 스스로 잇는 것 — 뚜렷한 것만 */
export function autoPick(q: CaseQuery, ranked: Ranked): FoundMail[] {
  const issue = confidentPick(ranked.issue);
  return [
    ...(issue ? [{ threadId: issue.threadId, kind: 'issue' as const, date: issue.date }] : []),
    ...ranked.maker.filter((t) => hitsOf(q, t) >= MAKER_HITS).map((t) => ({ threadId: t.threadId, kind: 'maker' as const, date: t.date })),
  ];
}

/** 이어지지 않은 것 가운데 고를 만한 것 — 발생 메일은 사안과 가까운 것, 문의는 제목의 낱말이 하나라도 겹치는 것 */
export function candidatesFor(q: CaseQuery, ranked: Ranked, linked: readonly FoundMail[]): { issue: RankedThread[]; maker: RankedThread[] } {
  const used = new Set(linked.map((m) => m.threadId));
  const likely = splitLikely(ranked.issue).likely;
  return {
    issue: (likely.length ? likely : ranked.issue).filter((t) => !used.has(t.threadId)).slice(0, 5),
    maker: ranked.maker.filter((t) => !used.has(t.threadId) && hitsOf(q, t) > 0).slice(0, 5),
  };
}

/** 앱이 찾은 것에 사람이 고르고 뗀 것을 얹는다 — 발생 메일이 먼저, 그다음 문의 */
export function settleMails(auto: readonly FoundMail[], mails: readonly CaseMailLink[], ref: CaseRef): FoundMail[] {
  const key = refKey(ref);
  const mine = mails.filter((m) => refKey(m) === key);
  const decided = new Set(mine.map((m) => m.threadId));
  const dateOf = new Map(auto.map((m) => [m.threadId, m.date]));
  const on = mine.filter((m) => !m.off).map((m) => ({ threadId: m.threadId, kind: m.kind, date: dateOf.get(m.threadId) ?? '' }));
  const all = [...on, ...auto.filter((m) => !decided.has(m.threadId))];
  return [...all.filter((m) => m.kind === 'issue'), ...all.filter((m) => m.kind === 'maker')];
}

/** 줄 끝 표지에 적을 말 — 이어진 것이 없으면 '' */
export function mailLabel(found: readonly FoundMail[], maker: string, proc = false): string {
  const has = (k: MailKind) => found.some((m) => m.kind === k);
  return [has('issue') && '메일', has('maker') && maker, proc && '절차'].filter(Boolean).join(' · ');
}

/** 확인 절차를 이은 사안들의 열쇠 — '맞는 절차 없음'으로 정한 것은 표지를 달지 않는다 */
export function procKeys(procs: readonly CaseProcLink[] | undefined): ReadonlySet<string> {
  return new Set((procs ?? []).filter((p) => p.file).map(refKey));
}
