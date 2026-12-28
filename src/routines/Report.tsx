/** 루틴이 남긴 보고(Markdown)를 그린다 — 제목·문단·목록·표·코드. HTML은 해석하지 않고 글자로 둔다 */
import { Fragment, type ReactNode } from 'react';
import { Marks } from '../manual/ManualView';
import { parseBlocks, type ListItem, type MdBlock } from '../manual/parse';

/** 줄바꿈 자리 — parseBlocks는 이어진 줄을 한 줄로 잇는데, 보고에서는 줄바꿈에 뜻이 있다 */
const BR = '\u0001';
const HEAD = /^#{1,6}\s+(.+?)\s*#*$/;
const BOLD_LINE = /^\*\*([^*]+)\*\*$/;

type Part = { head: string } | { blocks: MdBlock[] };

export function parseReport(md: string): Part[] {
  const out: Part[] = [];
  let chunk: string[] = [];
  const flush = () => {
    if (chunk.some((l) => l.trim())) out.push({ blocks: parseBlocks(chunk) });
    chunk = [];
  };
  let fence = false;
  let prev = '';
  for (const line of md.replace(/\r\n?/g, '\n').replaceAll(BR, '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const head = fence ? null : (HEAD.exec(line) ?? BOLD_LINE.exec(line.trim()));
    if (head) {
      flush();
      out.push({ head: head[1] });
      prev = '';
      continue;
    }
    const plain = !fence && line.trim() !== '' && !/^\s*(\||[-*+]\s|\d+[.)]\s|```|~~~)/.test(line);
    chunk.push(plain && prev.trim() !== '' ? line.replace(/^(\s*)/, `$1${BR}`) : line);
    prev = line;
  }
  flush();
  return out;
}

/** 제목을 견주는 꼴 — 띄어쓰기 차이만 무시한다 */
export const titleKey = (title: string) => title.replace(/\s+/g, ' ').trim();

export interface BriefingPlan {
  /** 번호를 매겨 적은 할 일의 제목(titleKey), 적힌 차례 — 맨 앞이 홈의 '먼저 할 것'. 할 동작이 없어도 있다 */
  order: string[];
  /** 할 일 제목(titleKey) → 할 동작. 차례대로 하나씩 */
  steps: Map<string, string[]>;
}

/**
 * 브리핑의 번호 목록 `1. **할 일** (요청자)` + 아래 줄의 할 동작 → 할 일 제목으로 찾는 표.
 * 홈은 제목이 같은 할 일에 이 글을 놓는다. 제목이 다르면 잇지 않는다(그 할 일의 메모가 보인다).
 * 할 동작은 `가 → 나 → 다`로 적히므로 화살표에서 갈라 한 줄씩 둔다. `코드` 표시는 남긴다.
 */
export function briefingPlan(md: string): BriefingPlan {
  const split = (t: string) => t.replaceAll('**', '').split(/\s*→\s*/);
  const steps = new Map<string, string[]>();
  const order: string[] = [];
  for (const part of parseReport(md)) {
    if ('head' in part) continue;
    for (const b of part.blocks) {
      if (b.kind !== 'list' || !b.ordered) continue;
      for (const it of b.items) {
        const [head, ...rest] = it.text.split(BR);
        const title = /^\s*\*\*(.+?)\*\*/.exec(head)?.[1];
        if (!title) continue;
        order.push(titleKey(title));
        const list = [...rest, ...it.children.map((c) => c.text.replaceAll(BR, ' '))].flatMap(split).map((t) => t.trim()).filter(Boolean);
        if (list.length > 0) steps.set(titleKey(title), list);
      }
    }
  }
  return { order, steps };
}

function Text({ text }: { text: string }): ReactNode {
  return text.split(BR).map((t, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      <Marks text={t.trim()} />
    </Fragment>
  ));
}

function Items({ items, ordered }: { items: ListItem[]; ordered: boolean }) {
  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag>
      {items.map((it, i) => (
        <li key={i}>
          {it.label && <b>{it.label}: </b>}
          <Text text={it.text} />
          {it.children.length > 0 && <Items items={it.children} ordered={!!it.children[0].ordered} />}
        </li>
      ))}
    </Tag>
  );
}

function Block({ b }: { b: MdBlock }) {
  if (b.kind === 'p')
    return (
      <p>
        <Text text={b.text} />
      </p>
    );
  if (b.kind === 'list') return <Items items={b.items} ordered={b.ordered} />;
  if (b.kind === 'code') return <pre>{b.text}</pre>;
  return (
    <div className="rt-table">
      <table>
        <thead>
          <tr>
            {b.head.map((h, i) => (
              <th key={i}>
                <Marks text={h} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {b.rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, k) => (
                <td key={k}>
                  <Marks text={c} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** `skipHead`와 같은 첫 제목은 뺀다 — 카드 머리에 이미 보인다 */
export function Report({ md, skipHead }: { md: string; skipHead?: string }) {
  const parts = parseReport(md);
  const first = parts[0];
  const rest = first && 'head' in first && first.head.replace(/\*/g, '').trim() === skipHead?.trim() ? parts.slice(1) : parts;
  return (
    <div className="rt-report">
      {rest.map((p, i) => ('head' in p ? <h4 key={i}>{p.head}</h4> : p.blocks.map((b, k) => <Block key={`${i}-${k}`} b={b} />)))}
    </div>
  );
}
