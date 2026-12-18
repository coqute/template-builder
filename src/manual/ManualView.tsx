/**
 * 확인 절차 매뉴얼 한 편을 그린다.
 *
 * 문의 유형(###)은 흐름도로 — 상자(위에 종류, 아래에 내용 두 줄)를 화살표로 잇는다. 오브젝트 맵처럼:
 *   [문의] → [먼저 확인] → [첫 회신] →•→ ┌ 답에 따라 ┐ ┄┄ [흔한 원인]
 *                                         │ 경우 1    │
 *                                         │ 경우 2    │
 *                                         └───────────┘
 * 상자를 누르면 그 단계의 전체 글이 아래에 열린다(첫 회신이면 복사 단추가 달린 문장).
 * 어느 단계인지는 `**이름표**: 내용` 줄의 이름표로 가른다 — 이름표 줄이 없는 유형·절 본문은 보통 글로 그린다.
 */
import { Fragment, useState, type CSSProperties, type ReactNode } from 'react';
import { Copy, Lightbulb, MessageSquareText, Reply, ScanSearch, Split, StickyNote } from 'lucide-react';
import { toast } from 'sonner';
import { itemText, type ListItem, type ManualCase, type ManualDoc, type MdBlock } from './parse';

/** 줄 안의 `코드`·**굵게**·[글](주소) */
export function Inline({ text }: { text: string }): ReactNode {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<code key={k++} className="mn-code">{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<b key={k++} className="font-semibold text-fg">{m[2]}</b>);
    else out.push(<span key={k++} className="underline decoration-rule-strong underline-offset-2" title={m[4]}>{m[3]}</span>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/** 서식 기호를 뗀 글 — 상자의 두 줄 요약에 쓴다 */
export function plain(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/^["“'‘](.*)["”'’]$/s, '$1')
    .trim();
}

/** 복사할 줄인가 — 이름표에 "문장"이 들어 있다 (예: 첫 회신 문장) */
export function isCopyLabel(label: string | undefined): boolean {
  return !!label && /문장/.test(label);
}

function copy(text: string) {
  void navigator.clipboard
    ?.writeText(text)
    .then(() => toast.success('문장을 복사했습니다 — 회신 메일에 붙여 넣으세요.'))
    .catch(() => toast.error('복사하지 못했습니다.'));
}

function Items({ items, ordered }: { items: ListItem[]; ordered?: boolean }) {
  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag className={ordered ? 'mn-ol' : 'mn-ul'}>
      {items.map((it, i) => (
        <li key={i}>
          {it.label && <b className="font-semibold text-fg">{it.label}: </b>}
          <Inline text={it.text} />
          {it.children.length > 0 && <Items items={it.children} />}
        </li>
      ))}
    </Tag>
  );
}

/** 이름표 줄의 내용 — 글과 하위 목록 */
function ItemBody({ item }: { item: ListItem }) {
  return (
    <>
      {item.text && (
        <p>
          <Inline text={item.text} />
        </p>
      )}
      {item.children.length > 0 && <Items items={item.children} />}
    </>
  );
}

/** 첫 회신 문장 — 회신 메일에 그대로 붙여 넣는 글 */
function Say({ item }: { item: ListItem }) {
  const text = itemText(item);
  return (
    <div className="mn-say">
      <p className="min-w-0 flex-1 whitespace-pre-wrap">{text}</p>
      <button type="button" className="tb-ib shrink-0" aria-label="문장 복사" title="문장 복사 — 회신 메일에 붙여 넣기" data-testid="manual-copy" onClick={() => copy(text)}>
        <Copy size={14} />
      </button>
    </div>
  );
}

export function Blocks({ blocks }: { blocks: MdBlock[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        if (b.kind === 'p')
          return (
            <p key={i} className="mn-p">
              <Inline text={b.text} />
            </p>
          );
        if (b.kind === 'code')
          return (
            <pre key={i} className="mn-pre">
              <code>{b.text}</code>
            </pre>
          );
        if (b.kind === 'table')
          return (
            <div key={i} className="mn-table-wrap">
              <table className="mn-table">
                <thead>
                  <tr>
                    {b.head.map((h, k) => (
                      <th key={k}>
                        <Inline text={h} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r, k) => (
                    <tr key={k}>
                      {r.map((c, n) => (
                        <td key={n}>
                          <Inline text={c} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        return <Items key={i} items={b.items} ordered={b.ordered} />;
      })}
    </>
  );
}

// ── 흐름도 ───────────────────────────────────────────────────────────────

export type StepKind = 'look' | 'reply' | 'origin' | 'answer' | 'cause' | 'source' | 'other';

/** 이름표 → 단계 */
export function stepKind(label: string): StepKind {
  if (/근거|출처/.test(label)) return 'source';
  if (/원문/.test(label)) return 'origin';
  if (/원인/.test(label)) return 'cause';
  if (/다음 단계|답에 따/.test(label)) return 'answer';
  if (/물을 것|문장|회신에서/.test(label)) return 'reply';
  if (/볼 것|먼저|회신 전/.test(label)) return 'look';
  return 'other';
}

export interface Flow {
  look: ListItem[];
  reply: ListItem[];
  /** 실제로 보낸 회신의 원문 — 첫 회신 상자의 글 아래에 함께 */
  origin: ListItem[];
  answer: ListItem[];
  cause: ListItem[];
  source: ListItem[];
  other: ListItem[];
  /** 이름표 줄 밖의 글 — 흐름도 아래에 보통 글로 */
  rest: MdBlock[];
}

/** 카드의 블록 → 단계별 줄. 이름표 줄이 하나도 없으면 null(보통 글로 그린다) */
export function toFlow(blocks: MdBlock[]): Flow | null {
  const flow: Flow = { look: [], reply: [], origin: [], answer: [], cause: [], source: [], other: [], rest: [] };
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

/** 상자에 적을 두 줄 — 줄들의 첫 글(없으면 첫 하위 줄) */
function gist(items: ListItem[]): string {
  for (const it of items) {
    const t = plain(it.text) || (it.children[0] ? plain(it.children[0].text) : '');
    if (t) return t;
  }
  return '';
}

/** 갈래 상자에 적을 말 — `조건 → 조치`이면 조건만(조치는 누르면 아래에) */
export function branchName(text: string): string {
  const t = plain(text);
  const m = /^(.{2,}?)\s*(?:→|->|⇒)\s*/.exec(t);
  return m ? m[1] : t;
}

interface FlowNode {
  id: string;
  /** 상자 위의 작은 글 — 무슨 단계인가 */
  kind: string;
  /** 상자의 굵은 두 줄 */
  name: string;
  icon: ReactNode;
  detail: ReactNode;
}

const ICON = 15;

function Node({ n, on, onPick, style }: { n: FlowNode; on: boolean; onPick: (id: string) => void; style?: CSSProperties }) {
  return (
    <button type="button" className="mn-node" data-node={n.id} aria-pressed={on} title={`${n.kind} — ${n.name}`} style={style} onClick={() => onPick(n.id)}>
      <span className="mn-node-ic" aria-hidden="true">
        {n.icon}
      </span>
      <span className="mn-node-t">
        <small>{n.kind}</small>
        <b>{n.name || '—'}</b>
      </span>
    </button>
  );
}

/** 상자 사이의 선 — `wait`이면 가운데에 점(고객 답을 기다리는 자리), `loose`면 점선(꼭 이어지지는 않음) */
function Link({ i, wait, loose }: { i: number; wait?: boolean; loose?: boolean }) {
  return (
    <span className="mn-link" data-loose={loose || undefined} style={{ '--i': i } as CSSProperties} aria-hidden="true">
      {wait && <span className="mn-link-dot" title="고객의 답을 기다리는 자리" />}
    </span>
  );
}

function FlowCase({ c, flow, active }: { c: ManualCase; flow: Flow; active: boolean }) {
  const say = flow.reply.filter((it) => isCopyLabel(it.label));
  const ask = flow.reply.filter((it) => !isCopyLabel(it.label));
  // 답의 갈래 — 하위 줄이 있으면 그것이 갈래, 없으면 글 하나
  const branches = flow.answer.flatMap((it) => (it.children.length ? it.children : [it]));

  const nodes: FlowNode[] = [
    { id: 'ask', kind: '고객 문의', name: c.title, icon: <MessageSquareText size={ICON} />, detail: <p className="text-fg">{c.title}</p> },
  ];
  if (flow.look.length)
    nodes.push({
      id: 'look',
      kind: '먼저 확인',
      name: gist(flow.look),
      icon: <ScanSearch size={ICON} />,
      detail: flow.look.map((it, k) => <ItemBody key={k} item={it} />),
    });
  if (flow.reply.length || flow.origin.length)
    nodes.push({
      id: 'reply',
      kind: '첫 회신',
      name: gist(ask.length ? ask : say.length ? say : flow.origin),
      icon: <Reply size={ICON} />,
      detail: (
        <>
          {ask.map((it, k) => (
            <ItemBody key={k} item={it} />
          ))}
          {say.map((it, k) => (
            <Say key={k} item={it} />
          ))}
          {flow.origin.length > 0 && (
            <div className="mn-origin">
              <div className="mn-origin-h">실제로 보낸 회신</div>
              {flow.origin.map((it, k) => (
                <ItemBody key={k} item={it} />
              ))}
            </div>
          )}
        </>
      ),
    });
  for (const [k, it] of flow.other.entries())
    nodes.push({ id: `other-${k}`, kind: it.label ?? '참고', name: gist([it]), icon: <StickyNote size={ICON} />, detail: <ItemBody item={{ ...it, label: undefined }} /> });
  const branchNodes: FlowNode[] = branches.map((b, k) => ({
    id: `branch-${k}`,
    kind: `경우 ${k + 1}`,
    name: branchName(gist([b])),
    icon: <Split size={ICON} />,
    detail: <ItemBody item={b} />,
  }));
  const causeNode: FlowNode | null = flow.cause.length
    ? { id: 'cause', kind: '흔한 원인', name: gist(flow.cause), icon: <Lightbulb size={ICON} />, detail: flow.cause.map((it, k) => <ItemBody key={k} item={it} />) }
    : null;

  const all = [...nodes, ...branchNodes, ...(causeNode ? [causeNode] : [])];
  // 처음 열린 상자 — 먼저 확인할 것이 있으면 그것
  const [picked, setPicked] = useState<string>(nodes[1]?.id ?? nodes[0].id);
  const shown = all.find((n) => n.id === picked) ?? all[0];
  let i = 0;
  return (
    <section id={`mn-${c.id}`} className="mn-case mn-flowcase" data-case={c.id} data-active={active || undefined} aria-labelledby={`mn-${c.id}-h`}>
      <h3 id={`mn-${c.id}-h`} className="sr-only">
        {c.title}
      </h3>
      <div className="mn-flow" role="group" aria-label={`${c.title} — 확인 흐름`}>
        {nodes.map((n, k) => (
          <Fragment key={n.id}>
            {k > 0 && <Link i={i++} />}
            <Node n={n} on={n.id === shown.id} onPick={setPicked} />
          </Fragment>
        ))}
        {branchNodes.length > 0 && (
          <>
            <Link i={i++} wait />
            <div className="mn-group" role="group" aria-label="답에 따라">
              <span className="mn-group-name">답에 따라</span>
              {branchNodes.map((n) => (
                <Node key={n.id} n={n} on={n.id === shown.id} onPick={setPicked} />
              ))}
            </div>
          </>
        )}
        {causeNode && (
          <>
            <Link i={i++} loose />
            <Node n={causeNode} on={causeNode.id === shown.id} onPick={setPicked} />
          </>
        )}
      </div>
      <div className="mn-detail" data-detail={shown.id}>
        <div className="mn-detail-kind">{shown.kind}</div>
        <div className="mn-detail-body">{shown.detail}</div>
      </div>
      {flow.source.length > 0 && (
        <div className="mn-source">
          <span>근거 </span>
          {flow.source.map((it, k) => (
            <Fragment key={k}>
              {it.text && <Inline text={it.text} />}
              {it.children.length > 0 && <Items items={it.children} />}
            </Fragment>
          ))}
        </div>
      )}
      {flow.rest.length > 0 && <Blocks blocks={flow.rest} />}
    </section>
  );
}

function CaseCard({ c, active }: { c: ManualCase; active: boolean }) {
  const flow = toFlow(c.blocks);
  if (flow) return <FlowCase c={c} flow={flow} active={active} />;
  return (
    <section id={`mn-${c.id}`} className="mn-case" data-case={c.id} data-active={active || undefined} aria-labelledby={`mn-${c.id}-h`}>
      <h3 id={`mn-${c.id}-h`} className="mn-case-h">
        <span aria-hidden="true">■</span> {c.title}
      </h3>
      <Blocks blocks={c.blocks} />
    </section>
  );
}

export function ManualView({ doc, activeCase }: { doc: ManualDoc; activeCase?: string | null }) {
  return (
    <article className="mn-doc" data-testid="manual-doc" data-file={doc.file}>
      <header className="mn-head">
        <h1 className="text-title font-semibold leading-6 text-fg">{doc.title}</h1>
        {doc.subtitle && <p className="mt-1 text-note text-fg-muted">{doc.subtitle}</p>}
        {doc.lead.length > 0 && (
          <div className="mt-2">
            <Blocks blocks={doc.lead} />
          </div>
        )}
      </header>
      {doc.sections.map((s) => (
        <Fragment key={s.id}>
          <h2 id={`mn-${s.id}`} className="mn-sec-h">
            {s.title}
          </h2>
          <Blocks blocks={s.blocks} />
          {s.cases.map((c) => (
            // 고르기 창에서 이 유형을 고르면 다시 그려 선이 한 번 그어진다
            <CaseCard key={`${c.id}${activeCase === c.id ? ':on' : ''}`} c={c} active={activeCase === c.id} />
          ))}
        </Fragment>
      ))}
    </article>
  );
}
