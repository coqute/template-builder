/**
 * 확인 절차 매뉴얼 한 편을 그린다 — 한눈에 보는 것이 먼저다(v0.39.0).
 *
 *   [한눈에 보기] 표 — 유형마다 한 줄: 먼저 확인 · 첫 회신에서 물을 것 · 흔한 원인 (누르면 그 유형으로)
 *   유형 카드      — ① 먼저 확인 → ② 첫 회신 → ③ 답에 따라 ┄ 흔한 원인 (네 칸, 핵심 글을 자르지 않음) + 첫 회신 문장(복사)
 *   자세히         — 칸의 머리를 누르면 그 칸의 상세만 아래에 열린다. 한 번에 한 칸.
 *                    문장은 사실 하나에 한 줄, 근거는 항목 아래 작은 줄, 갈래는 조건 | 조치, 실제 회신은 인용 블록.
 *   그 밖의 절      — 유형이 없는 절(구성 · 명령 · 문형 · 확인 못 한 것)은 접어 둔다.
 *
 * 핵심 글은 `- **핵심 확인|질문|갈래|원인**:` 줄에서 읽는다. 없으면 상세 줄의 첫 글에서 근거 표기를 떼어 쓴다.
 * 상세 줄의 단계는 이름표로 가른다(`stepKind`). 이름표 줄이 없는 유형은 보통 글로 그린다.
 */
import { Fragment, useState, type ReactNode } from 'react';
import { ChevronDown, Copy, X } from 'lucide-react';
import { toast } from 'sonner';
import { type ListItem, type ManualCase, type ManualDoc, type ManualSection, type MdBlock } from './parse';
import { coreOf, expand, isCopyLabel, splitRefs, toFlow, unquote, type Core, type Flow } from './flow';

export { coreOf, isCopyLabel, splitRefs, stepKind, stripRefs, toFlow, type Core, type Flow, type StepKind } from './flow';

/** 코드(`…`) · 인용("…") · 괄호 안을 가려 두고 나눈 뒤 되돌린다 — 그 안의 기호로는 나누지 않는다(괄호가 두 줄로 갈라지지 않게) */
function splitOutside(text: string, by: RegExp): string[] {
  const kept: string[] = [];
  const masked = text.replace(/`[^`]*`|["“][^"”]*["”]|\((?:[^()]|\([^()]*\))*\)/g, (m) => {
    kept.push(m);
    return `\u0001${kept.length - 1}\u0001`;
  });
  return masked.split(by).map((p) => p.replace(/\u0001(\d+)\u0001/g, (_, i: string) => kept[Number(i)]));
}

/** 줄을 나누는 자리 — ` — `(부연)과 한글 문장의 끝 */
const LINE_BREAK = /\s+—\s+|(?<=[가-힣)\]'’\u0001])\.\s+(?=\S)/;

/**
 * 읽기 좋게 — 사실 하나에 한 줄, 근거는 따로.
 * 근거 괄호와 줄 끝의 근거 꼬리를 떼어 `refs`로 모으고, 남은 글은 ` — `와 문장 끝에서 줄을 나눈다.
 */
export function readable(text: string): { lines: string[]; refs: string[] } {
  const parts = splitRefs(text);
  const refs = parts
    .filter((p) => p.ref)
    .map((p) => p.text.trim().replace(/^[—–-]\s*/, '').replace(/^\((.*)\)$/s, '$1').trim())
    .filter(Boolean);
  const body = parts
    .filter((p) => !p.ref)
    .map((p) => p.text)
    .join('')
    .replace(/\s+([,.)])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const lines = splitOutside(body, LINE_BREAK)
    .map((l) => l.trim().replace(/\.$/, ''))
    .filter(Boolean);
  return { lines, refs };
}

/** 실제 회신 원문 → 인용문과 그 뒤의 덧말(날짜 · 제목) */
export function quotesOf(text: string): Array<{ quote: string; meta: string }> {
  const ms = [...text.matchAll(/["“]([^"”]{4,})["”]/g)];
  return ms.map((m, i) => {
    const end = m.index + m[0].length;
    const next = i + 1 < ms.length ? ms[i + 1].index : text.length;
    const meta = text
      .slice(end, next)
      .replace(/^[\s/+—–\-·,…]+|[\s/+—–\-·,…]+$/g, '')
      .replace(/^\((.*)\)$/s, '$1')
      .trim();
    return { quote: m[1].trim(), meta };
  });
}

/** 줄 안의 `코드`·**굵게**·[글](주소) */
export function Marks({ text }: { text: string }): ReactNode {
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

/** 표 칸 · 문단 — 근거 괄호는 흐리게 */
export function Inline({ text }: { text: string }): ReactNode {
  return (
    <>
      {splitRefs(text).map((p, i) =>
        p.ref ? (
          <span key={i} className="mn-ref">
            <Marks text={p.text} />
          </span>
        ) : (
          <Marks key={i} text={p.text} />
        ),
      )}
    </>
  );
}

/** 서식 기호와 둘레 따옴표를 뗀 글 */
export function plain(text: string): string {
  return unquote(
    text
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1'),
  );
}

function copy(text: string) {
  void navigator.clipboard
    ?.writeText(text)
    .then(() => toast.success('문장을 복사했습니다 — 회신 메일에 붙여 넣으세요.'))
    .catch(() => toast.error('복사하지 못했습니다.'));
}

/** `조건 → 조치` → [조건, 조치] — 화살표가 없으면 [글, ''] */
export function splitBranch(text: string): [string, string] {
  const m = /^(.{2,}?)\s*(?:→|->|⇒)\s*(.*)$/s.exec(text);
  return m ? [m[1].trim(), m[2].trim()] : [text.trim(), ''];
}

const HAS_ARROW = /→|->|⇒/;

// ── 읽기 좋은 목록 ────────────────────────────────────────────────────────

/** 항목 하나 — 첫 줄(요지) · 이어지는 줄 · 근거 줄 · 하위 항목 */
function DItem({ item, arrow }: { item: ListItem; arrow?: boolean }) {
  const { lines, refs } = readable(item.text);
  const [when, then] = arrow && lines[0] && HAS_ARROW.test(lines[0]) ? splitBranch(lines[0]) : ['', ''];
  return (
    <li className="mn-d-item">
      {item.label && <div className="mn-d-label">{item.label}</div>}
      {lines.map((l, i) =>
        i === 0 && when ? (
          <p key={i} className="mn-d-main">
            <b className="mn-when">
              <Marks text={when} />
            </b>
            {then && (
              <>
                <span className="mn-to" aria-label="이면">
                  →
                </span>
                <Marks text={then} />
              </>
            )}
          </p>
        ) : (
          <p key={i} className={i === 0 ? 'mn-d-main' : 'mn-d-sub'}>
            <Marks text={l} />
          </p>
        ),
      )}
      <Refs refs={refs} />
      {item.children.length > 0 && <DList items={item.children} nested arrow={arrow} />}
    </li>
  );
}

function Refs({ refs }: { refs: string[] }) {
  if (!refs.length) return null;
  return (
    <p className="mn-d-refs">
      <span>근거</span>
      {refs.map((r, i) => (
        <Fragment key={i}>
          {i > 0 && ', '}
          <Marks text={r} />
        </Fragment>
      ))}
    </p>
  );
}

export function DList({ items, nested, arrow }: { items: ListItem[]; nested?: boolean; arrow?: boolean }) {
  const ordered = items.length > 0 && items.every((it) => it.ordered);
  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag className={`mn-d-list${nested ? ' mn-d-nested' : ''}${ordered ? ' mn-d-ol' : ''}`}>
      {items.map((it, i) => (
        <DItem key={i} item={it} arrow={arrow} />
      ))}
    </Tag>
  );
}

/** 답에 따른 다음 단계 — 조건 | 조치 두 칸 */
function Branches({ items }: { items: ListItem[] }) {
  return (
    <div className="mn-br">
      {expand(items).map((b, k) => {
        const { lines, refs } = readable(b.text);
        const first = lines[0] ?? '';
        const arrow = HAS_ARROW.test(first);
        const [when, then] = arrow ? splitBranch(first) : ['', first];
        const rest = [then, ...lines.slice(1)].filter(Boolean);
        return (
          <div key={k} className="mn-br-row" data-plain={arrow ? undefined : ''}>
            {arrow && (
              <div className="mn-br-when">
                <Marks text={when} />
              </div>
            )}
            <div className="mn-br-then">
              {rest.map((l, i) => (
                <p key={i} className={i === 0 ? 'mn-d-main' : 'mn-d-sub'}>
                  <Marks text={l} />
                </p>
              ))}
              <Refs refs={refs} />
              {b.children.length > 0 && <DList items={b.children} nested arrow />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** 실제로 보낸 회신 — 인용 블록과 그 아래 덧말 */
function Quotes({ items }: { items: ListItem[] }) {
  return (
    <div className="mn-qs">
      {items.map((it, k) => {
        const qs = quotesOf(it.text);
        if (!qs.length) return <DList key={k} items={[{ ...it, label: undefined }]} />;
        return qs.map((q, i) => (
          <figure key={`${k}-${i}`} className="mn-q">
            <blockquote>{q.quote}</blockquote>
            {q.meta && (
              <figcaption>
                <Marks text={q.meta} />
              </figcaption>
            )}
          </figure>
        ));
      })}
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
        return <DList key={i} items={b.items} />;
      })}
    </>
  );
}

// ── 한눈에 보기 ───────────────────────────────────────────────────────────

/** 핵심 글 — ` · `로 이은 것은 줄을 나눠 보인다 */
export function Lines({ text }: { text: string }): ReactNode {
  if (!text) return '—';
  const parts = text.split(/\s+·\s+/).filter(Boolean);
  if (parts.length < 2) return <Marks text={text} />;
  return (
    <ul className="mn-lines">
      {parts.map((p, i) => (
        <li key={i}>
          <Marks text={p} />
        </li>
      ))}
    </ul>
  );
}

export interface GlanceRow {
  c: ManualCase;
  core: Core;
}

export function glanceRows(doc: ManualDoc): GlanceRow[] {
  return doc.sections.flatMap((s) =>
    s.cases.flatMap((c) => {
      const flow = toFlow(c.blocks);
      return flow ? [{ c, core: coreOf(flow) }] : [];
    }),
  );
}

function Glance({ rows, onPick }: { rows: GlanceRow[]; onPick: (caseId: string) => void }) {
  return (
    <section className="mn-glance" aria-labelledby="mn-glance-h">
      <h2 id="mn-glance-h" className="mn-sec-h">
        한눈에 보기
      </h2>
      <div className="mn-table-wrap">
        <table className="mn-glance-t">
          <thead>
            <tr>
              <th>문의 유형</th>
              <th>① 먼저 확인</th>
              <th>② 첫 회신에서 물을 것</th>
              <th>흔한 원인</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ c, core }) => (
              <tr key={c.id} data-glance={c.id}>
                <th scope="row">
                  <button type="button" className="mn-glance-go" onClick={() => onPick(c.id)} title="이 유형으로 가기">
                    {c.title}
                  </button>
                </th>
                <td>
                  <Lines text={core.look} />
                </td>
                <td>
                  <Lines text={core.ask} />
                </td>
                <td>
                  <Lines text={core.cause} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── 유형 카드 ─────────────────────────────────────────────────────────────

type Part = 'look' | 'reply' | 'answer' | 'cause';
const PARTS: Record<Part, { n?: string; title: string }> = {
  look: { n: '1', title: '먼저 확인' },
  reply: { n: '2', title: '첫 회신에서 물을 것' },
  answer: { n: '3', title: '답에 따라' },
  cause: { title: '흔한 원인' },
};

function PartTitle({ part }: { part: Part }) {
  const p = PARTS[part];
  return (
    <>
      {p.n && <span className="mn-num">{p.n}</span>}
      <span>{p.title}</span>
    </>
  );
}

/** 흐름의 한 칸 — 머리를 누르면 그 칸의 상세가 아래에 열린다 */
function StepBox({ part, open, can, panel, onToggle, children }: { part: Part; open: boolean; can: boolean; panel: string; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="mn-stepbox" data-step={part} data-open={open || undefined}>
      {can ? (
        <button type="button" className="mn-stepbox-h" aria-expanded={open} aria-controls={panel} title={`${PARTS[part].title} — 자세히 ${open ? '닫기' : '보기'}`} onClick={onToggle}>
          <PartTitle part={part} />
          <span className="mn-stepbox-more">
            자세히
            <ChevronDown size={13} aria-hidden="true" className="mn-fold-i" />
          </span>
        </button>
      ) : (
        <div className="mn-stepbox-h">
          <PartTitle part={part} />
        </div>
      )}
      <div className="mn-stepbox-b">{children}</div>
    </div>
  );
}

/** 핵심 네 칸 — 먼저 확인 → 첫 회신에서 물을 것 → 답에 따라 ┄ 흔한 원인. `box`를 주지 않으면 누를 수 없는 칸으로 그린다(다른 화면에 끼워 보일 때) */
export function CoreSteps({ core, box }: { core: Core; box?: (part: Part, body: ReactNode) => ReactNode }) {
  const cell =
    box ??
    ((part: Part, body: ReactNode) => (
      <StepBox part={part} open={false} can={false} panel="" onToggle={() => undefined}>
        {body}
      </StepBox>
    ));
  return (
    <div className="mn-steps">
      {cell('look', <Lines text={core.look} />)}
      <span className="mn-arrow" aria-hidden="true" />
      {cell('reply', <Lines text={core.ask} />)}
      <span className="mn-arrow" aria-hidden="true" />
      {cell(
        'answer',
        core.branches.length ? (
          <ul className="mn-branches">
            {core.branches.map((b, k) => {
              const [when, then] = splitBranch(b);
              return (
                <li key={k}>
                  <span className="mn-when">
                    <Marks text={when} />
                  </span>
                  {then && (
                    <>
                      <span className="mn-to" aria-label="이면">
                        →
                      </span>
                      <span>
                        <Marks text={then} />
                      </span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          '—'
        ),
      )}
      <span className="mn-arrow mn-arrow-loose" aria-hidden="true" />
      {cell('cause', <Lines text={core.cause} />)}
    </div>
  );
}

/** 첫 회신 문장 — 그대로 복사해 쓴다 */
export function SayLine({ say }: { say: string }) {
  if (!say) return null;
  return (
    <div className="mn-say">
      <span className="mn-say-k">첫 회신 문장</span>
      <p className="min-w-0 flex-1 whitespace-pre-wrap">{say}</p>
      <button type="button" className="mn-copy" aria-label="첫 회신 문장 복사" data-testid="manual-copy" onClick={() => copy(say)}>
        <Copy size={13} aria-hidden="true" />
        복사
      </button>
    </div>
  );
}

function CaseCard({ c, flow, active }: { c: ManualCase; flow: Flow; active: boolean }) {
  const [open, setOpen] = useState<Part | null>(null);
  const core = coreOf(flow);
  const askItems = flow.reply.filter((it) => !isCopyLabel(it.label));
  const can: Record<Part, boolean> = {
    look: flow.look.length > 0,
    reply: askItems.length + flow.origin.length > 0,
    answer: flow.answer.length > 0,
    cause: flow.cause.length + flow.other.length + flow.source.length + flow.rest.length > 0,
  };
  const panel = `mn-${c.id}-detail`;
  const box = (part: Part, body: ReactNode) => (
    <StepBox part={part} open={open === part} can={can[part]} panel={panel} onToggle={() => setOpen((v) => (v === part ? null : part))}>
      {body}
    </StepBox>
  );
  return (
    <section id={`mn-${c.id}`} className="mn-case" data-case={c.id} data-active={active || undefined} aria-labelledby={`mn-${c.id}-h`}>
      <h3 id={`mn-${c.id}-h`} className="mn-case-h">
        <span aria-hidden="true">■</span> {c.title}
      </h3>
      <CoreSteps core={core} box={box} />
      <SayLine say={core.say} />
      {open && (
        <div id={panel} className="mn-detail" data-detail={open} data-testid="manual-detail" role="region" aria-label={`${PARTS[open].title} 자세히`}>
          <div className="mn-detail-h">
            <span className="mn-detail-t">
              <PartTitle part={open} />
            </span>
            <button type="button" className="mn-detail-x" aria-label="자세히 닫기" title="자세히 닫기" onClick={() => setOpen(null)}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          {open === 'look' && <DList items={expand(flow.look)} />}
          {open === 'reply' && (
            <>
              {askItems.length > 0 && <DList items={expand(askItems)} />}
              {flow.origin.length > 0 && (
                <>
                  <h4 className="mn-d-h">실제로 보낸 회신</h4>
                  <Quotes items={flow.origin} />
                </>
              )}
            </>
          )}
          {open === 'answer' && <Branches items={flow.answer} />}
          {open === 'cause' && (
            <>
              {flow.cause.length > 0 && <DList items={expand(flow.cause)} />}
              {flow.other.map((it, k) => (
                <Fragment key={k}>
                  <h4 className="mn-d-h">{it.label ?? '참고'}</h4>
                  <DList items={expand([it])} />
                </Fragment>
              ))}
              {flow.source.length > 0 && (
                <>
                  <h4 className="mn-d-h">근거</h4>
                  <DList items={expand(flow.source)} />
                </>
              )}
              {flow.rest.length > 0 && <Blocks blocks={flow.rest} />}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function PlainCase({ c, active }: { c: ManualCase; active: boolean }) {
  return (
    <section id={`mn-${c.id}`} className="mn-case" data-case={c.id} data-active={active || undefined} aria-labelledby={`mn-${c.id}-h`}>
      <h3 id={`mn-${c.id}-h`} className="mn-case-h">
        <span aria-hidden="true">■</span> {c.title}
      </h3>
      <Blocks blocks={c.blocks} />
    </section>
  );
}

/** 유형이 없는 절(구성 · 명령 · 문형 · 확인 못 한 것) — 찾아볼 때만 편다 */
function FoldSection({ s }: { s: ManualSection }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="mn-fold" data-section={s.id}>
      <h2 id={`mn-${s.id}`} className="mn-fold-h">
        <button type="button" aria-expanded={open} aria-controls={`mn-${s.id}-b`} onClick={() => setOpen((v) => !v)}>
          <ChevronDown size={15} aria-hidden="true" className="mn-fold-i" />
          {s.title}
        </button>
      </h2>
      {open && (
        <div id={`mn-${s.id}-b`} className="mn-fold-b">
          <Blocks blocks={s.blocks} />
        </div>
      )}
    </section>
  );
}

export function ManualView({ doc, activeCase, onPickCase }: { doc: ManualDoc; activeCase?: string | null; onPickCase?: (caseId: string) => void }) {
  const rows = glanceRows(doc);
  return (
    <article className="mn-doc" data-testid="manual-doc" data-file={doc.file}>
      <header className="mn-head">
        <h1 className="text-title font-semibold leading-6 text-fg">{doc.title}</h1>
        {doc.subtitle && <p className="mt-1 text-note text-fg-muted">{doc.subtitle}</p>}
      </header>
      {rows.length > 0 && <Glance rows={rows} onPick={(id) => onPickCase?.(id)} />}
      {doc.lead.length > 0 && (
        <div className="mn-lead">
          <Blocks blocks={doc.lead} />
        </div>
      )}
      {doc.sections.map((s) =>
        s.cases.length === 0 ? (
          <FoldSection key={s.id} s={s} />
        ) : (
          <Fragment key={s.id}>
            <h2 id={`mn-${s.id}`} className="mn-sec-h">
              {s.title}
            </h2>
            {s.blocks.length > 0 && (
              <div className="mn-lead">
                <Blocks blocks={s.blocks} />
              </div>
            )}
            {s.cases.map((c) => {
              const flow = toFlow(c.blocks);
              return flow ? <CaseCard key={c.id} c={c} flow={flow} active={activeCase === c.id} /> : <PlainCase key={c.id} c={c} active={activeCase === c.id} />;
            })}
          </Fragment>
        ),
      )}
    </article>
  );
}
