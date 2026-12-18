/**
 * 확인 절차 매뉴얼 — .md 한 파일을 화면이 쓰는 모양으로 읽는다.
 *
 * 파일 하나 = 솔루션 하나:
 * ```
 * # 제목 — 한 줄 설명            ← 고르기 단추에 보이는 이름
 * 첫 문단(선택)                   ← 제목 아래 설명
 * ## 절                           ← 화면의 묶음
 * ### 문의 유형                   ← 절 안의 카드 (없으면 절 본문만)
 * - **항목**: 내용                ← 카드의 항목 줄 (이름표 + 내용, 하위 목록은 들여 씀)
 * ```
 * 표(`| a | b |`)·코드 블록(```)·번호 목록·보통 문단도 받는다. 모르는 줄은 문단으로 둔다 — 버리지 않는다.
 */

export interface ListItem {
  /** `**이름표**: 내용` 꼴이면 이름표 */
  label?: string;
  text: string;
  children: ListItem[];
  /** 번호 목록의 항목 (`1.` · `2)`) */
  ordered?: true;
}

export type MdBlock =
  | { kind: 'p'; text: string }
  | { kind: 'list'; ordered: boolean; items: ListItem[] }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'code'; lang: string; text: string };

export interface ManualCase {
  title: string;
  /** 고르기 창·주소에 쓰는 열쇠 — 문서 안에서 하나 */
  id: string;
  blocks: MdBlock[];
}

export interface ManualSection {
  title: string;
  id: string;
  /** 첫 ### 앞의 본문 */
  blocks: MdBlock[];
  cases: ManualCase[];
}

export interface ManualDoc {
  /** 파일 이름 */
  file: string;
  title: string;
  /** 제목 뒤 `—` 다음의 한 줄 설명 (없으면 '') */
  subtitle: string;
  /** 첫 ## 앞의 본문 */
  lead: MdBlock[];
  sections: ManualSection[];
}

const LABEL = /^\*\*(.+?)\*\*\s*[:：]\s*(.*)$/;
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  // `\|`는 칸 안의 글자다
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

/** 들여쓰기 → 단계 (탭은 2칸으로 본다) */
function depthOf(indent: string): number {
  return indent.replace(/\t/g, '  ').length;
}

function toItem(text: string): ListItem {
  const m = LABEL.exec(text.trim());
  return m ? { label: m[1].trim(), text: m[2].trim(), children: [] } : { text: text.trim(), children: [] };
}

/** 줄들을 문단·목록·표·코드 블록으로 */
export function parseBlocks(lines: readonly string[]): MdBlock[] {
  const out: MdBlock[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      flushPara();
      continue;
    }
    const fence = /^\s*(```|~~~)\s*([\w-]*)\s*$/.exec(line);
    if (fence) {
      flushPara();
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith(fence[1])) body.push(lines[j++]);
      out.push({ kind: 'code', lang: fence[2], text: body.join('\n') });
      i = j;
      continue;
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      flushPara();
      const head = cells(line);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith('|')) rows.push(cells(lines[j++]));
      out.push({ kind: 'table', head, rows: rows.map((r) => head.map((_, k) => r[k] ?? '')) });
      i = j - 1;
      continue;
    }
    const li = LIST.exec(line);
    if (li) {
      flushPara();
      const ordered = /\d/.test(li[2]);
      const items: ListItem[] = [];
      // 단계별 부모 — [들여쓰기, 항목]
      const stack: Array<[number, ListItem]> = [];
      let j = i;
      for (; j < lines.length; j++) {
        const l = lines[j];
        if (!l.trim()) {
          // 빈 줄 뒤에 들여 쓴 목록이 이어지면 같은 목록이다
          const next = lines[j + 1];
          if (next !== undefined && LIST.exec(next) && depthOf(LIST.exec(next)![1]) > 0) continue;
          break;
        }
        const m = LIST.exec(l);
        if (!m) {
          // 목록 항목에 이어 쓴 줄(들여 씀) — 앞 항목의 글에 붙인다
          if (stack.length && /^\s+\S/.test(l)) {
            const last = stack[stack.length - 1][1];
            last.text = `${last.text} ${l.trim()}`.trim();
            continue;
          }
          break;
        }
        const d = depthOf(m[1]);
        const item = toItem(m[3]);
        if (/\d/.test(m[2])) item.ordered = true;
        while (stack.length && stack[stack.length - 1][0] >= d) stack.pop();
        if (stack.length) stack[stack.length - 1][1].children.push(item);
        else items.push(item);
        stack.push([d, item]);
      }
      out.push({ kind: 'list', ordered, items });
      i = j - 1;
      continue;
    }
    para.push(line.trim());
  }
  flushPara();
  return out;
}

function slug(text: string, used: Set<string>): string {
  const base = text.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'x';
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

/** 제목 줄 `# 이름 — 설명` → [이름, 설명] */
function splitTitle(t: string): [string, string] {
  const m = /^(.+?)\s+[—–-]{1,2}\s+(.+)$/.exec(t);
  return m ? [m[1].trim(), m[2].trim()] : [t.trim(), ''];
}

export function parseManual(file: string, text: string): ManualDoc {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const used = new Set<string>();
  let title = '';
  let subtitle = '';
  const lead: string[] = [];
  const sections: Array<{ title: string; body: string[]; cases: Array<{ title: string; body: string[] }> }> = [];
  let inCode = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    const h = inCode ? null : /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h && h[1] === '#' && !title) {
      [title, subtitle] = splitTitle(h[2]);
      continue;
    }
    if (h && h[1] === '##') {
      sections.push({ title: h[2], body: [], cases: [] });
      continue;
    }
    if (h && h[1] === '###' && sections.length) {
      sections[sections.length - 1].cases.push({ title: h[2], body: [] });
      continue;
    }
    const sec = sections[sections.length - 1];
    if (!sec) lead.push(line);
    else if (sec.cases.length) sec.cases[sec.cases.length - 1].body.push(line);
    else sec.body.push(line);
  }
  return {
    file,
    title: title || file.replace(/\.md$/i, ''),
    subtitle,
    lead: parseBlocks(lead),
    sections: sections.map((s) => ({
      title: s.title,
      id: slug(s.title, used),
      blocks: parseBlocks(s.body),
      cases: s.cases.map((c) => ({ title: c.title, id: slug(c.title, used), blocks: parseBlocks(c.body) })),
    })),
  };
}

/** 항목 하나를 글로 — 복사할 때 쓴다. 하위 항목은 줄을 바꿔 들여 쓴다 */
export function itemText(item: ListItem, depth = 0): string {
  const own = item.text.replace(/^["“'‘](.*)["”'’]$/s, '$1');
  const lines = own ? [`${'  '.repeat(depth)}${own}`] : [];
  for (const c of item.children) lines.push(itemText(c, own ? depth + 1 : depth));
  return lines.join('\n');
}

/** 찾기에 쓰는 글 — 카드 제목과 본문을 이어 소문자로 */
export function caseSearchText(c: ManualCase): string {
  const parts: string[] = [c.title];
  const walk = (items: ListItem[]) => {
    for (const it of items) {
      parts.push(it.label ?? '', it.text);
      walk(it.children);
    }
  };
  for (const b of c.blocks) {
    if (b.kind === 'p' || b.kind === 'code') parts.push(b.text);
    else if (b.kind === 'list') walk(b.items);
    else parts.push(...b.head, ...b.rows.flat());
  }
  return parts.join(' ').toLowerCase();
}
