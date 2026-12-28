/**
 * 홈에 보이는 루틴 — 먼저 할 것에 붙는 브리핑, 돌지 않은 루틴, 그리고 답이나 확인을 기다리는 것을 모은 상자.
 * 루틴을 돌리는 일은 Claude 앱이 한다. 보일 것이 없으면 아무것도 그리지 않는다.
 */
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { toast } from 'sonner';
import { UNDO_MS } from '../lib/undo';
import { OriginTag } from '../planner/components/TaskList';
import { newTaskId } from '../planner/ops';
import { candidateAge, type Candidate } from '../planner/sources/worklog';
import type { EventChange } from '../planner/classify';
import type { PlannerOp, TaskOrigin } from '../planner/types';
import { checkWeekly } from '../rules/weeklyCheck';
import type { DocIntent } from '../doctypes/DocTypeHost';
import { isSameDay, isTrouble, troubleText, whenLabel } from './labels';
import type { RoutineView } from './model';
import { briefingPlan, Report, type BriefingPlan } from './Report';
import type { RoutineAsk, RoutineKind, RoutineRun } from './types';
import type { UseRoutines } from './useRoutines';
import '../styles/routines.css';

type Navigate = (docType: string, intent?: DocIntent) => void;

const WEEK_MS = 7 * 86_400_000;

/** 주간보고 파일을 지금 다시 검사한다 — 루틴이 만든 뒤 사용자가 고쳤을 수 있다 */
function useWeeklyCheck(path: string | undefined, stamp: string | undefined): string | null {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    setText(null);
    const read = window.reportApi?.readPath;
    if (!path || !read) return;
    let alive = true;
    void read(path).then((f) => {
      if (!alive) return;
      if (!f.ok) return setText('파일을 읽지 못했습니다');
      const c = checkWeekly(f.content);
      const n = c.parseErrors.length + c.validateErrors.length + c.warnings.length + c.style.length + c.size.length;
      setText(n === 0 && c.pass ? '검사 통과' : `고칠 것 ${Math.max(n, 1)}건`);
    });
    return () => {
      alive = false;
    };
  }, [path, stamp]);
  return text;
}

export interface HomeRoutines {
  now: Date;
  /** 오늘 돈 브리핑 */
  briefing: RoutineRun | null;
  /** 브리핑이 적은 할 일의 차례와 할 동작 */
  plan: BriefingPlan;
  trouble: RoutineView[];
  /** 아직 보지 않은 주간보고 초안 */
  report: RoutineRun | null;
  asks: RoutineAsk[];
  /** 브리핑·주간보고가 아닌 루틴의 마지막 실행 — 볼 때까지 */
  others: Array<{ v: RoutineView; run: RoutineRun }>;
  see(run: RoutineRun): void;
}

export function useHomeRoutines({ state, views, now, apply }: UseRoutines): HomeRoutines {
  const done = useMemo(() => [...(state?.runs ?? [])].filter((x) => x.finishedAt).reverse(), [state]);
  const latest = (k: RoutineKind) => done.find((x) => state?.routines.find((r) => r.id === x.routine)?.kind === k);
  const last = latest('briefing');
  const briefing = last && isSameDay(last.startedAt, now) && last.status !== 'failed' ? last : null;
  const plan = useMemo(() => briefingPlan(briefing?.report ?? ''), [briefing?.report]);
  const weekly = latest('weekly');
  const report = weekly && !weekly.seenAt && weekly.files[0] && now.getTime() - Date.parse(weekly.startedAt) < WEEK_MS ? weekly : null;
  return {
    now,
    briefing,
    plan,
    trouble: views.filter((v) => isTrouble(v.health) && !(v.health === 'failed' && v.last?.seenAt)),
    report,
    asks: (state?.asks ?? []).filter((a) => !a.closed),
    others: views.flatMap((v) => (v.last?.finishedAt && !v.last.seenAt && !isTrouble(v.health) && v.info.kind !== 'briefing' && v.last !== report ? [{ v, run: v.last }] : [])),
    see: (run) => void (run.seenAt || apply({ type: 'run.seen', id: run.id, seen: true })),
  };
}

/** 먼저 할 것 아래 줄의 단추 — 브리핑 전문은 눌러야 펴진다. 할 동작은 이미 그 할 일에 붙어 있다 */
export function BriefingToggle({ h, open, onToggle }: { h: HomeRoutines; open: boolean; onToggle(): void }) {
  if (!h.briefing) return null;
  return (
    <button type="button" className="hm-org" data-testid="briefing-toggle" aria-expanded={open} title={`${whenLabel(h.briefing.finishedAt!, h.now)} 브리핑 전문`} onClick={onToggle}>
      {open ? '브리핑 접기' : '브리핑 전문'}
    </button>
  );
}

export function BriefingFull({ h }: { h: HomeRoutines }) {
  if (!h.briefing) return null;
  return (
    <article className="rt-full" aria-label="브리핑 전문" data-testid="routine-briefing">
      <Report md={h.briefing.report} skipHead={h.briefing.headline} />
    </article>
  );
}

/** 돌지 않았거나 실패한 루틴 — 브리핑이 비어 있는 까닭이 되므로 머리 바로 아래에 둔다 */
export function RoutineTrouble({ h, navigate }: { h: HomeRoutines; navigate: Navigate }) {
  return h.trouble.map((v) => (
    <p key={v.info.id} className="rt-bad" role="status" data-testid="routine-trouble">
      <span>{troubleText(v, h.now)}</span>
      <button type="button" className="hm-mini" onClick={() => navigate('routines', { kind: 'routine-open', routine: v.info.id, run: v.last?.id })}>
        루틴 보기
      </button>
      {v.health === 'failed' && v.last && (
        <button type="button" className="hm-mini" onClick={() => h.see(v.last!)}>
          확인
        </button>
      )}
    </p>
  ));
}

/** 한 줄 — 부호 · 글 · 단추. 부호는 작업일지와 같다: ? 는 답이 필요한 것, ※ 는 알림 */
function Item({ mark, title, sub, children, ...rest }: { mark: '?' | '※'; title: ReactNode; sub?: ReactNode; children: ReactNode; [data: `data-${string}`]: string }) {
  return (
    <div className="hm-q" {...rest}>
      <span className="hm-q-m" aria-hidden="true">
        {mark}
      </span>
      <div className="hm-body">
        <p>{title}</p>
        {sub && <small>{sub}</small>}
      </div>
      <div className="hm-q-a">{children}</div>
    </div>
  );
}

interface InboxProps {
  h: HomeRoutines;
  r: UseRoutines;
  today: string;
  candidates: Candidate[];
  /** 띠에서 날을 골랐는가 — 그날과 상관없는 것은 흐리게 */
  dim: boolean;
  /** 지난번 본 뒤 달력에서 바뀐 일정 — 확인을 누를 때까지 */
  events: EventChange[];
  onEventsAck(): void;
  /** Claude가 바꾼 할 일의 제목 — 확인을 누를 때까지 */
  changed: string[];
  onChangedLog(): void;
  onChangedAck(): void;
  /** 할 일 저장소를 고친다 — 저장했으면 true */
  applyTask(op: PlannerOp): Promise<boolean>;
  promote(c: Candidate): void;
  ignoreCandidate(c: Candidate): void;
  openOrigin(o: TaskOrigin): void;
  navigate: Navigate;
}

/** 이만큼까지 바로 보이고 나머지는 접는다 — 이 상자가 길어지면 할 일이 첫 화면 밖으로 밀린다 */
const SHOWN = 4;

/**
 * 확인할 것 — 있을 때만 할 일 위에 테두리 상자로 선다 (v0.44.0, 전에는 할 일 아래의 구역).
 * 주간보고 초안 · 루틴의 물음 · 새 보고 · 바뀐 일정 · Claude가 바꾼 할 일 · 작업일지에서 찾은 후보를 한곳에. 처리하면 줄이 없어진다.
 */
export function HomeInbox({ h, r, today, candidates, dim, events, onEventsAck, changed, onChangedLog, onChangedAck, applyTask, promote, ignoreCandidate, openOrigin, navigate }: InboxProps) {
  const { apply } = r;
  const { report, asks, others, now, see } = h;
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const check = useWeeklyCheck(report?.files[0], report?.finishedAt ?? undefined);

  const act = async (id: string, job: () => Promise<void>) => {
    if (busy) return;
    setBusy(id);
    try {
      await job();
    } finally {
      setBusy(null);
    }
  };
  const toTask = (a: RoutineAsk) =>
    act(a.id, async () => {
      const id = newTaskId();
      const draft = { title: a.task || a.title, client: a.client, who: a.who, note: a.detail, ...(a.anchor ? { origin: { kind: 'worklog' as const, anchor: a.anchor } } : {}) };
      if (!(await applyTask({ type: 'task.add', id, draft }))) return;
      if (!(await apply({ type: 'ask.close', id: a.id, how: 'task', taskId: id }))) return;
      toast.success('할 일에 올렸습니다.', {
        duration: UNDO_MS,
        action: { label: '되돌리기', onClick: () => void applyTask({ type: 'task.remove', id }).then((ok) => ok && apply({ type: 'ask.reopen', id: a.id })) },
      });
    });
  const ignore = (a: RoutineAsk) =>
    act(a.id, async () => {
      if (!(await apply({ type: 'ask.close', id: a.id, how: 'ignore' }))) return;
      toast('무시했습니다. 같은 물음은 2주 동안 올라오지 않습니다.', { duration: UNDO_MS, action: { label: '되돌리기', onClick: () => void apply({ type: 'ask.reopen', id: a.id }) } });
    });

  const items: ReactElement[] = [];
  if (report)
    items.push(
      <Item
        key="weekly"
        mark="?"
        data-testid="routine-weekly"
        title={
          <>
            주간보고 초안을 검토하고 보내세요{check && <em className={check === '검사 통과' ? undefined : 'is-bad'}>{check}</em>}
          </>
        }
        sub={report.headline}
      >
        <button
          type="button"
          className="hm-mini"
          onClick={() => {
            see(report);
            navigate('weekly', { kind: 'weekly-file', path: report.files[0] });
          }}
        >
          주간보고 열기
        </button>
        <button type="button" className="hm-mini" onClick={() => see(report)}>
          확인
        </button>
      </Item>,
    );
  for (const a of asks)
    items.push(
      <Item key={a.id} mark="?" data-ask={a.id} title={a.title} sub={[[a.client, a.who].filter(Boolean).join(' '), a.detail].filter(Boolean).join(': ')}>
        {a.anchor && (
          <button type="button" className="hm-mini" onClick={() => navigate('worklog', { kind: 'worklog-open', anchor: a.anchor! })}>
            일지 열기
          </button>
        )}
        <button type="button" className="hm-mini" disabled={!!busy} onClick={() => void toTask(a)}>
          할 일로
        </button>
        <button type="button" className="hm-mini" disabled={!!busy} onClick={() => void ignore(a)}>
          무시
        </button>
      </Item>,
    );
  for (const { v, run } of others)
    items.push(
      <Item key={run.id} mark="※" data-testid="routine-new" title={`${v.info.name} 보고`} sub={`${whenLabel(run.finishedAt!, now)}, ${run.headline}`}>
        <button type="button" className="hm-mini" onClick={() => navigate('routines', { kind: 'routine-open', routine: v.info.id, run: run.id })}>
          보고 보기
        </button>
        <button type="button" className="hm-mini" onClick={() => see(run)}>
          확인
        </button>
      </Item>,
    );
  if (events.length > 0)
    items.push(
      <Item key="events" mark="※" data-testid="home-event-changes" title={`지난번 본 뒤 바뀐 일정 ${events.length}건`} sub={events.map((c) => `${c.title} ${c.what}`).join(', ')}>
        <button type="button" className="hm-mini" onClick={onEventsAck}>
          확인
        </button>
      </Item>,
    );
  if (changed.length > 0)
    items.push(
      <Item key="claude" mark="※" data-testid="home-claude-changed" title={`Claude가 바꾼 할 일 ${changed.length}건`} sub={changed.join(', ')}>
        <button type="button" className="hm-mini" onClick={onChangedLog}>
          기록 보기
        </button>
        <button type="button" className="hm-mini" onClick={onChangedAck}>
          확인
        </button>
      </Item>,
    );
  for (const c of candidates)
    items.push(
      <Item
        key={c.key}
        mark="?"
        data-candidate={c.key}
        title={c.title}
        sub={
          <>
            작업일지에 <span className="hm-num">{candidateAge(c, today)}일 전</span> ‘{c.phrase}’ {c.anchor && <OriginTag origin={{ kind: 'worklog', anchor: c.anchor }} onOpen={openOrigin} />}
          </>
        }
      >
        <button type="button" className="hm-mini" onClick={() => promote(c)}>
          할 일로
        </button>
        <button type="button" className="hm-mini" onClick={() => ignoreCandidate(c)}>
          무시
        </button>
      </Item>,
    );
  if (items.length === 0) return null;
  // 한 건만 남기고 접지는 않는다 — 접은 줄이 그 한 건만큼 자리를 차지한다
  const fold = items.length > SHOWN + 1;

  return (
    <section className={dim ? 'hm-inbox is-dim' : 'hm-inbox'} aria-label="확인할 것" data-testid="home-inbox">
      {fold && !all ? items.slice(0, SHOWN) : items}
      {fold && (
        <button type="button" className="hm-inbox-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? '접기' : `${items.length - SHOWN}건 더 보기`}
        </button>
      )}
    </section>
  );
}
