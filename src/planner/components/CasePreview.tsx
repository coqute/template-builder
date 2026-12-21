/**
 * 한 건 모아 보기 — 작업일지의 ■ 줄이나 주간보고의 항목에서 연다. 그 건의 일지 기록·할 일·주간보고와, 이슈가 시작된 메일·제조사 문의를 한 창에 놓는다.
 *
 * - 왼쪽은 내가 적은 것(일지 → 할 일 → 주간보고), 오른쪽은 오간 메일(발생 메일 → 문의). 자리는 늘 같다.
 * - 메일은 앱이 뚜렷한 것만 잇는다. 애매하면 "가까운 메일"로만 보이고 [잇기]로 고른다. 잘못 이은 것은 [떼기] — 다시 찾아도 잇지 않는다.
 * - 본문은 거르는 도구를 거친 글이다(가려진 값이 있다). 원문은 Gmail에서 연다. 본문은 이 창이 열려 있는 동안만 들고 있는다.
 * - 읽기만 한다. 일지와 보고서의 글은 바꾸지 않는다.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { formatItemHeader } from '../../core/index';
import { rememberFocus, trapTab } from '../../lib/dialog';
import { fadeIn, growFrom, leave } from '../../lib/motion';
import type { PlannerApi } from '../api';
import { lookCase, type LookResult } from '../caseLook';
import { candidatesFor, refKey, settleMails, type CaseQuery, type FoundMail, type WeeklyMention } from '../caseMail';
import { md, mdw } from '../dates';
import type { RankedThread } from '../mailRank';
import { anchorGroupKey } from '../anchor';
import type { CaseMailLink, CaseProcLink, MailKind, MailMessage, MailThreadResult, PlannerOp, Task, WorklogAnchor } from '../types';
import { CaseProc } from './CaseProc';
import { cx } from './HomeParts';

interface Props {
  api: PlannerApi;
  q: CaseQuery;
  maker: { label: string; address: string };
  tasks: readonly Task[];
  mails: readonly CaseMailLink[];
  /** 사안 ↔ 확인 절차 이음 */
  procs: readonly CaseProcLink[];
  mentions: readonly WeeklyMention[];
  /** 내 이름 — AI에 보낼 글에서 가린다 */
  myName: string;
  /** 창이 커져 나오는 자리 — 누른 표지 */
  from?: DOMRect | null;
  onApply(op: PlannerOp): Promise<unknown>;
  onOpenLog(anchor: WorklogAnchor): void;
  onTask(id: string): void;
  onOpenWeekly?(path: string): void;
  /** 확인 절차 화면에서 그 유형을 연다 */
  onOpenManual(file: string, caseId: string): void;
  onClose(): void;
}

const GMAIL = 'https://mail.google.com/mail/u/0/#all/';

/** 본문의 첫 줄 — 접어 둔 메일에 보인다 */
const firstLine = (s: string): string => s.split('\n').find((l) => l.trim())?.trim() ?? '';

function Message({ m, open: start }: { m: MailMessage; open: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <div className={cx('cp-msg', m.mine && 'is-mine')}>
      <button type="button" className="cp-msg-h" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="hm-num">{md(m.date)}</span>
        <b>{m.mine ? '나' : m.from}</b>
        {!open && <span className="cp-msg-1">{firstLine(m.body)}</span>}
      </button>
      {open && <div className="cp-msg-b">{m.body.trim() || '(본문 없음)'}</div>}
    </div>
  );
}

function Thread({ api, mail, known, onOff }: { api: PlannerApi; mail: FoundMail; known?: RankedThread; onOff(): void }) {
  const [r, setR] = useState<MailThreadResult | null>(null);
  useEffect(() => {
    let alive = true;
    void api
      .mailThread(mail.threadId)
      .catch((e: unknown): MailThreadResult => ({ ok: false, code: 'unknown', message: e instanceof Error ? e.message : '알 수 없는 오류' }))
      .then((x) => alive && setR(x));
    return () => {
      alive = false;
    };
  }, [api, mail.threadId]);
  const subject = r?.ok ? r.subject : (known?.subject ?? '');
  const list = r?.ok ? r.messages : [];
  return (
    <article className="cp-th" data-testid="case-mail" data-thread={mail.threadId} data-kind={mail.kind}>
      <div className="cp-th-h">
        <b>{subject || (r ? '제목을 읽지 못했습니다' : '읽는 중…')}</b>
        <button type="button" className="hm-org" title="Gmail에서 이 스레드를 엽니다 — 가려지지 않은 원문" onClick={() => void api.openExternal(`${GMAIL}${mail.threadId}`)}>
          Gmail ↗
        </button>
        <button type="button" className="hm-org" title="이 건의 메일이 아닙니다 — 다시 찾아도 잇지 않습니다" onClick={onOff}>
          떼기
        </button>
      </div>
      {r && !r.ok && (
        <p className="hm-note" role="alert">
          메일을 읽지 못했습니다 — {r.message}
        </p>
      )}
      {list.map((m, i) => (
        <Message key={i} m={m} open={i === 0 || i === list.length - 1} />
      ))}
      {r?.ok && r.truncated && <p className="cp-nil">메일이 많거나 길어 일부만 보입니다. 전부는 Gmail에서 엽니다.</p>}
    </article>
  );
}

/** 일지에 적힌 글 — 부호에 따라 들여 쓴다. 글은 그대로다 */
function LogText({ text }: { text: string }) {
  return (
    <div className="cp-log">
      {text
        .split('\n')
        .slice(1)
        .filter((l) => l.trim())
        .map((l, i) => {
          const mark = /^\s*([▶※>-])/.exec(l)?.[1];
          return (
            <p key={i} data-mark={mark === '▶' ? 'act' : mark === '-' ? 'fact' : mark === '>' ? 'detail' : mark === '※' ? 'note' : undefined}>
              {l.trim()}
            </p>
          );
        })}
    </div>
  );
}

export function CasePreview({ api, q, maker, tasks, mails, procs, mentions, myName, from, onApply, onOpenLog, onTask, onOpenWeekly, onOpenManual, onClose }: Props) {
  const box = useRef<HTMLDivElement | null>(null);
  const scrim = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    growFrom(box.current, from);
    fadeIn(scrim.current);
    // 처음 열릴 때 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const close = useCallback((after?: () => void) => leave(box.current, scrim.current, from, () => (onClose(), after?.())), [from, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      trapTab(e, box.current);
      if (e.key !== 'Escape') return;
      close();
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  const [restoreFocus] = useState(rememberFocus);
  useEffect(() => {
    box.current?.focus();
    return restoreFocus;
  }, [restoreFocus]);

  // ── 메일 찾기 ──
  const key = refKey(q.ref);
  const [look, setLook] = useState<LookResult | null>(null);
  const run = useCallback(
    async (force: boolean) => {
      setLook(null);
      const s = await api.mailStatus();
      return s.canRead ? lookCase(api, q, maker.address, force) : { ok: false as const, message: s.message ?? 'Gmail을 읽을 수 없습니다.' };
    },
    // 같은 사안이면 글이 조금 바뀌어도 다시 찾지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, key, maker.address],
  );
  const alive = useRef(true);
  const start = useCallback(
    (force: boolean) =>
      void run(force)
        .catch((e: unknown): LookResult => ({ ok: false, message: e instanceof Error ? e.message : '알 수 없는 오류' }))
        .then((r) => alive.current && setLook(r)),
    [run],
  );
  useEffect(() => {
    alive.current = true;
    start(false);
    return () => {
      alive.current = false;
    };
  }, [start]);

  const linked = useMemo(() => settleMails(look?.ok ? look.auto : [], mails, q.ref), [look, mails, q.ref]);
  const more = useMemo(() => (look?.ok ? candidatesFor(q, look.ranked, linked) : { issue: [], maker: [] }), [look, linked, q]);
  const known = useMemo(() => new Map(look?.ok ? [...look.ranked.issue, ...look.ranked.maker].map((t) => [t.threadId, t]) : []), [look]);
  const issue = linked.find((m) => m.kind === 'issue');
  // 이은 발생 메일의 제목 — 확인 절차의 후보를 추리는 데 쓴다
  const subjects = useMemo(() => linked.flatMap((m) => (m.kind === 'issue' && known.get(m.threadId)?.subject ? [known.get(m.threadId)!.subject] : [])), [linked, known]);
  const set = (threadId: string, kind: MailKind, to: 'on' | 'off') => void onApply({ type: 'mail.link', mail: { ...q.ref, threadId, kind }, to });

  const mine = tasks.filter((t) => t.origin.kind === 'worklog' && anchorGroupKey(t.origin.anchor) === key);
  const head = [q.client, [q.who.join(', '), q.channel].filter(Boolean).join('/')].filter(Boolean);

  const section = (kind: MailKind, title: string, empty: string) => {
    const list = linked.filter((m) => m.kind === kind);
    const near = more[kind];
    const taken = mails.some((m) => m.off && m.kind === kind && refKey(m) === key);
    return (
      <section data-group={kind}>
        <div className="hm-cap">
          {title} {list.length > 0 && <i className="hm-num">{list.length}</i>}
        </div>
        {list.map((m) => (
          <Thread key={m.threadId} api={api} mail={m} known={known.get(m.threadId)} onOff={() => set(m.threadId, kind, 'off')} />
        ))}
        {look?.ok && list.length === 0 && <p className="cp-nil">{taken ? '뗀 메일은 다시 잇지 않습니다. 아래에서 [잇기]로 되돌릴 수 있습니다.' : near.length ? '뚜렷한 것이 없어 잇지 않았습니다. 아래에서 고르세요.' : empty}</p>}
        {near.length > 0 && (
          <details className="cp-near" open={list.length === 0}>
            <summary>가까운 메일 {near.length}</summary>
            {near.map((t) => (
              <div className="cp-near-r" key={t.threadId} data-testid="case-near">
                <span className="hm-num">{md(t.date)}</span>
                <span className="hm-pk-n">
                  <b>{t.subject}</b>
                  <small>
                    {t.from} · {t.count}통{t.why.length ? ` · ${t.why[0]}` : ''}
                  </small>
                </span>
                <button type="button" className="hm-mini" onClick={() => set(t.threadId, kind, 'on')}>
                  잇기
                </button>
              </div>
            ))}
          </details>
        )}
      </section>
    );
  };

  return (
    <div ref={scrim} className="hm-pk-scrim cp-scrim" onMouseDown={() => close()}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`${q.title} 모아 보기`} className="hm-pk cp" data-testid="case-preview" onMouseDown={(e) => e.stopPropagation()}>
        <header className="hm-pk-h">
          <div className="hm-pk-top">
            <h2>{q.title}</h2>
            <button type="button" className="hm-pk-nav hm-pk-x" aria-label="메일 다시 찾기" title="메일 다시 찾기" disabled={!look} onClick={() => start(true)}>
              <RefreshCw size={14} />
            </button>
            <button type="button" className="hm-pk-nav" style={{ borderColor: 'transparent' }} aria-label="닫기 (Esc)" onClick={() => close()}>
              <X size={16} />
            </button>
          </div>
          {head.length > 0 && (
            <div className="hm-pk-sum">
              {head.map((h) => (
                <span key={h}>{h}</span>
              ))}
            </div>
          )}
        </header>
        <div className="hm-pk-b cp-g">
          <CaseProc api={api} q={q} procs={procs} issue={issue} subjects={subjects} myName={myName} onApply={onApply} onOpen={(file, caseId) => close(() => onOpenManual(file, caseId))} />
          <div className="hm-pk-col">
            <section data-group="logs">
              <div className="hm-cap">
                작업일지 <i className="hm-num">{q.entries.length}</i>
              </div>
              {q.entries.length === 0 && <p className="cp-nil">일지에서 같은 건을 찾지 못했습니다.</p>}
              {q.entries.map((e) => (
                <article className="cp-day" key={`${e.file.name}:${e.block.startLine}`}>
                  <button type="button" className="hm-org" title="이 일지를 엽니다" onClick={() => close(() => onOpenLog(e.anchor))}>
                    {mdw(e.file.date)} ↗
                  </button>
                  <LogText text={e.text} />
                </article>
              ))}
            </section>
            {mine.length > 0 && (
              <section data-group="tasks">
                <div className="hm-cap">
                  할 일 <i className="hm-num">{mine.length}</i>
                </div>
                {mine.map((t) => (
                  <button type="button" className="hm-pk-r is-btn" key={t.id} onClick={() => close(() => onTask(t.id))}>
                    <span className="hm-pk-n">
                      <b>{t.title}</b>
                      <small>{t.doneAt ? '끝냄' : t.state === 'waiting' ? '기다리는 중' : t.due ? `${md(t.due)}까지` : '기한 없음'}</small>
                    </span>
                    <span className="hm-pk-go">홈 ↗</span>
                  </button>
                ))}
              </section>
            )}
            {mentions.length > 0 && (
              <section data-group="weekly">
                <div className="hm-cap">
                  주간보고 <i className="hm-num">{mentions.length}</i>
                </div>
                {mentions.map((m, i) => (
                  <button type="button" className="hm-pk-r is-btn" key={i} disabled={!m.path || !onOpenWeekly} title={m.name} onClick={() => m.path && close(() => onOpenWeekly?.(m.path as string))}>
                    <span className="hm-pk-n">
                      <b>{formatItemHeader(m.item)}</b>
                      <small>
                        {md(m.week)} 주 보고 · {mdw(m.date)}
                      </small>
                    </span>
                    {m.path && onOpenWeekly && <span className="hm-pk-go">열기 ↗</span>}
                  </button>
                ))}
              </section>
            )}
          </div>
          <div className="hm-pk-col">
            {!look && <p className="cp-nil" role="status">메일을 찾는 중…</p>}
            {look && !look.ok && (
              <p className="hm-note" role="alert">
                메일을 찾지 못했습니다 — {look.message}
              </p>
            )}
            {look?.ok && look.note && (
              <p className="hm-note" role="alert">
                일부를 읽지 못했습니다 — {look.note}
              </p>
            )}
            {(look?.ok || linked.length > 0) && (
              <>
                {section('issue', '발생 메일', q.who.length ? `${q.who.join(', ')} 님과 오간 메일이 없습니다.` : '요청자가 적혀 있지 않아 찾지 못합니다.')}
                {section('maker', maker.label, '이 건으로 보낸 문의를 찾지 못했습니다.')}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
