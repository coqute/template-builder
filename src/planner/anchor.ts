/**
 * 작업일지 사안을 가리키는 닻 (설계 §4.5) — 일지에는 줄마다 번호표가 없어 `사안 키 + 몇 번째`로 가리킨다.
 * 줄은 사용자가 고칠 때와 같은 날 같은 사안의 블록 안에 덧붙일 때(placeBlock) 밀린다 — 그래서 줄 번호가 아니라 사안 키로, 읽을 때마다 다시 찾는다.
 */
import { customerKey } from '../core/customer';
import { caseTag } from '../worklog/customers';
import { appendBlockText, caseKey, parseWorklog, type WlBlock, type WlDoc } from '../worklog/format';
import type { WorklogAnchor } from './types';

export interface AnchorFile {
  folder: string;
  name: string;
  date: string;
}

function cases(doc: WlDoc): WlBlock[] {
  return doc.blocks.filter((b) => b.kind === 'case');
}

export function anchorOf(file: AnchorFile, doc: WlDoc, block: WlBlock): WorklogAnchor {
  const key = caseKey(block);
  // 같은 제목이라도 고객사 표지가 다르면 다른 사안이다
  const tag = caseTag(file.folder, block.client);
  const same = cases(doc).filter((b) => caseKey(b) === key && caseTag(file.folder, b.client) === tag);
  return {
    folder: file.folder,
    name: file.name,
    date: file.date,
    caseKey: key,
    nth: Math.max(0, same.indexOf(block)),
    line: block.startLine,
    title: block.title,
    source: block.source?.raw ?? '',
    ...(tag ? { client: tag } : {}),
  };
}

/**
 * 닻이 가리키는 사안 — 키·고객사 표지와 순번으로, 순번이 어긋나면 그 가운데 첫 사안,
 * 표지가 바뀌었으면(고객사를 고쳐 적음) 같은 키의 첫 사안, 키가 없어졌으면 줄 번호로
 */
export function findAnchor(doc: WlDoc, a: Pick<WorklogAnchor, 'folder' | 'caseKey' | 'nth' | 'line' | 'client'>): WlBlock | null {
  const all = cases(doc);
  const byKey = all.filter((b) => caseKey(b) === a.caseKey);
  const same = byKey.filter((b) => caseTag(a.folder, b.client) === (a.client ?? ''));
  return same[a.nth] ?? same[0] ?? byKey[0] ?? all.find((b) => b.startLine === a.line) ?? null;
}

/** 그 일지에 닻의 사안이 있는가 — 사안 키와 고객사 표지로만 본다(줄 번호로 걸린 다른 사안은 치지 않는다) */
export function hasCase(doc: WlDoc, a: Pick<WorklogAnchor, 'folder' | 'caseKey' | 'client'>): boolean {
  return cases(doc).some((b) => caseKey(b) === a.caseKey && caseTag(a.folder, b.client) === (a.client ?? ''));
}

export function hasAnchorCase(text: string, a: Pick<WorklogAnchor, 'folder' | 'caseKey' | 'client'>): boolean {
  return !!text && hasCase(parseWorklog(text), a);
}

/**
 * 닻이 가리키는 일지 파일 (v0.34.5) — 이름이 같으면 그 파일, 이름이 바뀌었으면 같은 폴더의 같은 날짜 파일.
 *
 * 파일 이름은 `[날짜] 제목.txt`이고 제목은 그날 한 일에 맞춰 고쳐 적는다(1행에 맞추기·탐색기에서 바꾸기) — 날짜는 그대로다.
 * 전에는 이름이 한 글자만 달라져도 홈의 할 일이 그 일지를 열지 못했다(실제 자료에서 이음 18건 가운데 3건).
 * 같은 날짜 파일이 둘 이상이면 그 사안이 든 파일(`holds`)이 하나일 때만 그 파일 — 가를 수 없으면 null(짐작하지 않는다).
 */
export function anchorFile<F extends AnchorFile>(files: readonly F[], a: Pick<WorklogAnchor, 'folder' | 'name' | 'date'>, holds?: (file: F) => boolean): F | null {
  const here = files.filter((f) => f.folder === a.folder);
  const exact = here.find((f) => f.name === a.name);
  if (exact) return exact;
  const same = here.filter((f) => f.date === a.date);
  if (same.length <= 1) return same[0] ?? null;
  if (!holds) return null;
  const withCase = same.filter(holds);
  return withCase.length === 1 ? withCase[0] : null;
}

/** 그 줄이 속한 사안 — ■ 줄부터 다음 ■ 줄 앞까지(사이의 빈 줄 포함) */
export function caseAtLine(doc: WlDoc, line: number): WlBlock | null {
  let hit: WlBlock | null = null;
  for (const b of cases(doc)) {
    if (b.startLine <= line) hit = b;
    else break;
  }
  return hit;
}

/**
 * 같은 사안 판정 — 폴더 + 사안 키 (+ 고객사 표지). 표지 없는 사안의 키는 예전 그대로다(무시해 둔 후보가 그대로 맞는다).
 * `tag`는 caseTag의 결과 — 그 폴더의 기본 고객사면 ''이다.
 */
export function caseGroupKey(folder: string, key: string, tag = ''): string {
  return `${folder}\u0000${key}${tag ? `\u0000${customerKey(tag)}` : ''}`;
}

export function anchorGroupKey(a: Pick<WorklogAnchor, 'folder' | 'caseKey' | 'client'>): string {
  return caseGroupKey(a.folder, a.caseKey, a.client ?? '');
}

/**
 * 방금 끝에 붙인 블록의 첫 ■ 사안을 가리키는 닻 — 저장한 글의 끝에서 센다(같은 제목의 사안이 앞에 있어도 방금 붙인 것을 가리킨다).
 * 블록에 ■ 사안이 없으면 null.
 */
export function appendedAnchor(file: AnchorFile, text: string, block: string): WorklogAnchor | null {
  const added = parseWorklog(block).blocks.filter((b) => b.kind === 'case').length;
  if (added === 0) return null;
  const doc = parseWorklog(text);
  const all = doc.blocks.filter((b) => b.kind === 'case');
  const hit = all[all.length - added];
  return hit ? anchorOf(file, doc, hit) : null;
}

/** 블록을 그날 일지에 놓은 결과 */
export interface Placed {
  text: string;
  /** 같은 사안의 블록 안에 덧붙였다 — ■ 줄을 다시 쓰지 않았다 */
  merged: boolean;
  /** 덧붙인 블록의 ■ 줄(1-based) — 파일 끝에 새 블록으로 붙였으면 0 */
  line: number;
  /** 넣은 글 — 합쳤으면 ■ 줄을 뺀 것 */
  added: string;
  /** 더할 줄이 그 블록에 모두 이미 있다 — text는 받은 그대로다 */
  duplicate: boolean;
}

const trimBlank = (rows: string[]): string[] => {
  let a = 0;
  let b = rows.length;
  while (a < b && !rows[a].trim()) a++;
  while (b > a && !rows[b - 1].trim()) b--;
  return rows.slice(a, b);
};

/**
 * 그날 일지에 사안 블록 하나를 놓는다 (v0.40.1) — 사안 하나는 ■ 하나다(규칙 worklog.one-case).
 * 같은 사안(사안 키 + 고객사 표지)의 블록이 그 일지에 이미 있으면 ■ 줄을 다시 쓰지 않고 그 블록 안에 덧붙인다:
 * ※ 메모는 있던 메모 뒤(첫 ▶ 앞), ▶ 묶음은 있던 ▶ 묶음 뒤(전달물 앞), 전달물(※ 이름 + 원문)은 블록 끝.
 * 이미 적힌 줄은 고치지 않는다. 같은 사안이 없으면 파일 끝에 블록을 붙인다(전과 같다).
 * `at` — 같은 사안의 블록이 여럿일 때 고를 것(그 파일을 가리키는 닻의 nth). 없으면 마지막 것.
 */
export function placeBlock(text: string, block: string, folder: string, at?: Pick<WorklogAnchor, 'nth'>): Placed {
  const piece = block.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  const append = (): Placed => ({ text: appendBlockText(text, piece), merged: false, line: 0, added: piece, duplicate: false });
  const src = parseWorklog(piece);
  const add = src.blocks[0];
  // 사안이 하나인 블록만 합친다 — 여럿이거나 ■ 앞에 글이 있으면 끝에 붙인다
  if (src.blocks.length !== 1 || add.kind !== 'case' || add.startLine !== 1) return append();
  const doc = parseWorklog(text);
  const tag = caseTag(folder, add.client);
  // 회의 블록은 주제가 같은 사안이 있어도 따로 둔다(규칙 worklog.one-case) — 회의는 회의끼리, 사안은 사안끼리만 합친다
  const same = cases(doc).filter((b) => caseKey(b) === caseKey(add) && caseTag(folder, b.client) === tag);
  const picked = at ? same[at.nth] : undefined;
  const target = picked && picked.calendar === add.calendar ? picked : [...same].reverse().find((b) => b.calendar === add.calendar);
  if (!target) return append();

  // 넣을 글을 세 묶음으로 — ■ 아래 첫 ▶ 앞(메모) · ▶ 묶음 · 전달물
  const rows = piece.split('\n');
  const firstAct = add.acts[0]?.line ?? rows.length + 1;
  const firstDel = add.deliverables[0]?.line ?? rows.length + 1;
  const pre = trimBlank(rows.slice(1, Math.min(firstAct, firstDel) - 1));
  const acts = trimBlank(rows.slice(firstAct - 1, firstDel - 1));
  const dels = trimBlank(rows.slice(firstDel - 1));

  const lines = text.split('\n');
  const have = new Set(lines.slice(target.startLine - 1, target.endLine).map((l) => l.trim()));
  const fresh = [...pre, ...acts, ...dels].filter((l) => l.trim());
  if (fresh.every((l) => have.has(l.trim()))) return { text, merged: true, line: target.startLine, added: '', duplicate: true };

  // 자리는 "그 줄 뒤"(1-based 줄 번호 = splice 자리). 아래 것부터 넣어 위의 자리가 밀리지 않게 한다
  const preAt = target.notes.length ? target.notes[target.notes.length - 1].line : target.startLine;
  let actAt = target.endLine;
  if (target.deliverables.length) {
    actAt = target.deliverables[0].line - 1;
    while (actAt > target.startLine && !lines[actAt - 1].trim()) actAt--;
  }
  const out = [...lines];
  if (dels.length) out.splice(target.endLine, 0, '', ...dels);
  if (acts.length) out.splice(actAt, 0, '', ...acts);
  if (pre.length) out.splice(preAt, 0, ...pre);
  const merged = out.join('\n');
  return { text: merged.endsWith('\n') ? merged : `${merged}\n`, merged: true, line: target.startLine, added: [pre, acts, dels].filter((x) => x.length).map((x) => x.join('\n')).join('\n\n'), duplicate: false };
}

/** 놓은 블록의 사안을 가리키는 닻 — 합쳤으면 그 블록, 끝에 붙였으면 방금 붙인 것 */
export function placedAnchor(file: AnchorFile, text: string, placed: Pick<Placed, 'merged' | 'line'>, block: string): WorklogAnchor | null {
  if (!placed.merged) return appendedAnchor(file, text, block);
  const doc = parseWorklog(text);
  const hit = cases(doc).find((b) => b.startLine === placed.line);
  return hit ? anchorOf(file, doc, hit) : null;
}

/** 그 줄에서 시작하는 사안 블록의 글 — 없으면 '' */
export function blockTextAt(text: string, line: number): string {
  const hit = cases(parseWorklog(text)).find((b) => b.startLine === line);
  return hit ? text.split('\n').slice(hit.startLine - 1, hit.endLine).join('\n') : '';
}

/**
 * 사안 안에 일정 줄을 넣는다 — 마지막 ▶ 묶음의 끝(다음 ▶·※ 전달물 앞)에 `- 12/2 … 예정`, ▶가 없으면 ■ 아래 `※ …`.
 * 루틴이 쓰는 날짜 표기(`- M/D … 예정`)와 같아서 주간보고 가져오기에 그대로 실린다.
 */
export function insertScheduleLine(text: string, block: WlBlock, phrase: string): string {
  const lines = text.split('\n');
  const lastAct = block.acts[block.acts.length - 1];
  if (!lastAct) {
    const at = block.notes.length ? block.notes[block.notes.length - 1].line : block.startLine;
    lines.splice(at, 0, `※ ${phrase}`);
    return lines.join('\n');
  }
  let at = lastAct.line;
  for (const f of lastAct.facts) at = Math.max(at, f.line, ...f.details.map((d) => d.line));
  lines.splice(at, 0, `- ${phrase}`);
  return lines.join('\n');
}
