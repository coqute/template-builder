/**
 * 문의 ↔ 확인 절차 — 사안의 글에서 가까운 유형을 점수로 추린다 (화면 · 도구가 함께 쓰는 순수한 부분).
 *
 * 점수는 후보를 줄 세우는 데만 쓴다. 낱말이 겹치는 정도로는 맞는 유형을 가리지 못하는 사안이 많아
 * (실제 일지 사안에서 1위가 맞는 유형인 것은 3건에 1건쯤) 스스로 잇지 않는다 — 잇는 것은 사람 · Claude · AI가 고른 것뿐이다.
 *
 * 낱말은 매뉴얼 파일에서만 나온다(제품 · 기능 이름을 여기 적지 않는다):
 *   솔루션 — 문서 제목 줄의 낱말 + 몇 문서에만 나오는 낱말
 *   유형   — 유형 제목의 낱말 · `- **문의 낱말**:` 줄의 낱말(제목만큼 무겁다) · 핵심 줄의 낱말
 * 점수 값은 실제 사안에 대 보며 정한 것이다(.ai-live/manual-match-check.ts로 다시 잰다).
 */
import { coreOf, toFlow, unquote, type Core } from './flow';
import type { ListItem, ManualDoc } from './parse';

export interface ProcType {
  /** 매뉴얼 파일 이름 (`01-….md`) */
  file: string;
  /** 문서 제목 — 솔루션 이름 */
  solution: string;
  /** 화면에서 그 유형으로 가는 열쇠 */
  caseId: string;
  /** 유형 제목 — `###` 줄 글자 그대로 */
  type: string;
  core: Core;
  /** `문의 낱말` 줄에 적은 낱말 */
  alias: string[];
}

/** 유형을 가리키는 열쇠 — 파일 이름 + 유형 제목 */
export interface ProcRef {
  file: string;
  type: string;
}

const ALIAS = /문의 낱말|별칭|키워드/;

/** 제목 끝의 건수 표기 `(약 14건)` · 공백 차이를 지운 글 — 제목을 조금 고쳐도 이음이 따라가게 */
export function typeKey(title: string): string {
  return title
    .replace(/\s*\((?:약\s*)?\d+건[^)]*\)\s*$/, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/** 유형 제목에서 건수 표기를 뗀 글 — 화면에 보일 이름 */
export function typeLabel(title: string): string {
  return title.replace(/\s*\((?:약\s*)?\d+건[^)]*\)\s*$/, '').trim();
}

/** 매뉴얼의 유형을 한 줄로 편다 — 이름표 줄이 있는 유형만(구성 · 명령 같은 절은 유형이 아니다) */
export function procTypes(docs: readonly ManualDoc[]): ProcType[] {
  const out: ProcType[] = [];
  for (const d of docs) {
    for (const s of d.sections) {
      for (const c of s.cases) {
        const flow = toFlow(c.blocks);
        if (!flow) continue;
        const aliasItems: ListItem[] = [...flow.other, ...flow.core].filter((it) => ALIAS.test(it.label ?? ''));
        const alias = aliasItems.flatMap((it) =>
          unquote(it.text)
            .split(/\s*[·,、/]\s*|\s{2,}/)
            .map((w) => w.trim())
            .filter(Boolean),
        );
        out.push({ file: d.file, solution: d.title, caseId: c.id, type: c.title, core: coreOf(flow), alias });
      }
    }
  }
  return out;
}

/** 이은 절차를 지금 매뉴얼에서 찾는다 — 제목이 조금 바뀌었으면 건수 표기 · 공백을 지우고 다시 본다. 없으면 null */
export function findProc(types: readonly ProcType[], ref: ProcRef): ProcType | null {
  const inFile = types.filter((t) => t.file === ref.file);
  return inFile.find((t) => t.type === ref.type) ?? inFile.find((t) => typeKey(t.type) === typeKey(ref.type)) ?? null;
}

// ── 낱말 ──────────────────────────────────────────────────────────────────

/** 어느 문의에나 나오는 말 — 가르는 힘이 없다 */
const COMMON = new Set(
  '문의 요청 확인 관련 여부 가능 방법 후속 추가 대한 위한 하는 있는 없음 일부 특정 설정 적용 경우 대상 발생 이슈 문제 안내 전달 작성 진행 사용 필요 기준 이후 현재 해당 부탁 내용 사항 처리 완료 예정 회신 검토 답변'.split(' '),
);

/** 글 → 낱말(소문자). 영문 · 숫자 낱말은 2자 이상, 한글은 2자 이상의 덩이 */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const w of text.toLowerCase().match(/[a-z][a-z0-9_]+|[가-힣]{2,}/g) ?? []) {
    if (!COMMON.has(w)) out.push(w);
  }
  return out;
}

/** 문의의 낱말 `w`가 매뉴얼의 낱말 `v`인가 — 한글은 조사가 붙은 꼴(뒤에 2자까지)도 같은 낱말로 본다 */
function same(w: string, v: string): boolean {
  if (w === v) return true;
  return /^[가-힣]/.test(v) && w.length > v.length && w.length - v.length <= 2 && w.startsWith(v);
}

export interface ProcQuery {
  /** 사안 제목 */
  title: string;
  /** 이어진 메일의 제목들 */
  mails?: readonly string[];
  /** 사안의 본문(배경 · 한 일) */
  body?: string;
}

export interface ProcHit {
  proc: ProcType;
  score: number;
  /** 유형의 낱말에서 얻은 몫 — 이것이 낮으면 솔루션만 맞은 것이다 */
  own: number;
}

/** 문의 글의 자리별 무게 — 제목이 가장 무겁고 본문은 가볍다(본문은 낱말이 많아 엉뚱한 유형을 끌어온다) */
const FIELD = { title: 1, mails: 0.7, body: 0.35 } as const;

interface Index {
  types: readonly ProcType[];
  /** 유형마다: 제목 · 문의 낱말 / 핵심 줄 */
  heads: Array<Set<string>>;
  bodies: Array<Set<string>>;
  /** 낱말 → 그 낱말이 나오는 유형 수 */
  df: Map<string, number>;
  /** 파일 → 문서 제목의 낱말 / 문서 전체의 낱말 */
  solHead: Map<string, Set<string>>;
  solAll: Map<string, Set<string>>;
  /** 낱말 → 그 낱말이 나오는 문서 수 */
  solDf: Map<string, number>;
  files: number;
}

const kept = new WeakMap<readonly ProcType[], Index>();

function indexOf(types: readonly ProcType[]): Index {
  const had = kept.get(types);
  if (had) return had;
  const heads: Array<Set<string>> = [];
  const bodies: Array<Set<string>> = [];
  const df = new Map<string, number>();
  const solHead = new Map<string, Set<string>>();
  const solAll = new Map<string, Set<string>>();
  for (const t of types) {
    const head = new Set([...wordsOf(typeLabel(t.type)), ...t.alias.flatMap(wordsOf)]);
    const body = new Set(wordsOf([t.core.look, t.core.ask, t.core.cause, t.core.say, ...t.core.branches].join(' ')));
    for (const w of head) body.delete(w);
    heads.push(head);
    bodies.push(body);
    for (const w of new Set([...head, ...body])) df.set(w, (df.get(w) ?? 0) + 1);
    if (!solHead.has(t.file)) solHead.set(t.file, new Set(wordsOf(t.solution)));
    const all = solAll.get(t.file) ?? new Set<string>();
    for (const w of [...head, ...body]) all.add(w);
    solAll.set(t.file, all);
  }
  const solDf = new Map<string, number>();
  for (const [file, all] of solAll) {
    for (const w of new Set([...all, ...(solHead.get(file) ?? [])])) solDf.set(w, (solDf.get(w) ?? 0) + 1);
  }
  const index: Index = { types, heads, bodies, df, solHead, solAll, solDf, files: solAll.size };
  kept.set(types, index);
  return index;
}

/** 문의의 낱말마다 가장 무거운 자리의 무게 */
function weigh(q: ProcQuery): Map<string, number> {
  const out = new Map<string, number>();
  const put = (text: string, w: number) => {
    for (const word of wordsOf(text)) if ((out.get(word) ?? 0) < w) out.set(word, w);
  };
  put(q.title, FIELD.title);
  for (const m of q.mails ?? []) put(m, FIELD.mails);
  if (q.body) put(q.body, FIELD.body);
  return out;
}

/** 매뉴얼의 낱말 `v`가 문의에 있으면 그 무게, 없으면 0 */
function hit(query: Map<string, number>, v: string): number {
  let best = query.get(v) ?? 0;
  if (best < 1 && /^[가-힣]/.test(v)) {
    for (const [w, weight] of query) if (weight > best && same(w, v)) best = weight;
  }
  return best;
}

/** 가까운 유형을 점수순으로 — 점수가 0인 것은 뺀다 */
export function rankProcs(q: ProcQuery, types: readonly ProcType[]): ProcHit[] {
  if (!types.length) return [];
  const ix = indexOf(types);
  const query = weigh(q);
  if (!query.size) return [];
  const n = types.length;
  const idf = (w: string) => Math.log(1 + n / (ix.df.get(w) ?? 1));
  const sol = new Map<string, number>();
  for (const [file, all] of ix.solAll) {
    let s = 0;
    for (const v of ix.solHead.get(file) ?? []) s += 3 * hit(query, v);
    for (const v of all) {
      const d = ix.solDf.get(v) ?? 1;
      // 몇 문서에만 나오는 낱말만 솔루션을 가른다
      if (d <= 3 && ix.files > 1) s += hit(query, v) * (Math.log(1 + ix.files / d) - Math.log(2));
    }
    sol.set(file, s);
  }
  const out: ProcHit[] = [];
  types.forEach((proc, i) => {
    let own = 0;
    for (const v of ix.heads[i]) own += 3 * idf(v) * hit(query, v);
    for (const v of ix.bodies[i]) own += idf(v) * hit(query, v);
    const score = own + 2 * (sol.get(proc.file) ?? 0);
    if (score > 0) out.push({ proc, score, own });
  });
  return out.sort((a, b) => b.score - a.score || a.proc.file.localeCompare(b.proc.file));
}

/** 뚜렷하다고 보는 선 — 유형의 낱말에서 얻은 몫과 2위와의 차 */
export const CLEAR = { own: 14, lead: 7, near: 8 } as const;

export interface ProcPick {
  /** 1위가 뚜렷이 앞서면 그것 — 펴 보이기만 하고 이은 것으로 치지 않는다 */
  top: ProcHit | null;
  /** 가까운 후보 (top을 빼고 셋까지) */
  near: ProcHit[];
}

export function pickProc(hits: readonly ProcHit[]): ProcPick {
  const [first, second] = hits;
  const clear = !!first && first.own >= CLEAR.own && first.score - (second?.score ?? 0) >= CLEAR.lead;
  const rest = hits.filter((h) => h.score >= CLEAR.near && (!clear || h !== first));
  return { top: clear ? first : null, near: rest.slice(0, 3) };
}
