/**
 * 홈의 할 일 — 맨 앞의 '먼저 할 것' 한 건만 크게(할 동작까지), 나머지는 한 줄씩 (설계 §6.4, v0.44.0).
 * 순서는 기한 지남 → 오늘 → 뒤 → 기한 없음 → 기다리는 중 → 입력하는 줄 → 끝낸 일. 기한은 줄마다 오른쪽 끝에 적으므로 기한별 묶음 제목은 없다.
 * 줄을 누르면 그 줄 아래로 할 동작과 고치는 칸이 펼쳐진다. 입력칸은 모두 테두리 있는 상자다.
 */
import { Segmented } from '../../components/Segmented';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StickyNote } from 'lucide-react';
import { canAnimate, foldAway } from '../../lib/motion';
import { diffDays, localParts, md, mdw } from '../dates';
import { orderTasks, WAIT_NUDGE_DAYS, waitingDays, type TaskGroups } from '../model';
import type { LogCase } from '../sources/worklog';
import { Marks } from '../../manual/ManualView';
import { titleKey, type BriefingPlan } from '../../routines/Report';
import type { Task, TaskOrigin, TaskPatch } from '../types';
import { cx } from './HomeParts';

export interface TaskActions {
  toggleDone(task: Task): void;
  update(id: string, patch: TaskPatch): void;
  remove(task: Task): void;
  openOrigin(origin: TaskOrigin): void;
  /** 기한을 달력에 올린다 (달력에 쓸 수 있을 때만 단추가 나온다) */
  toCalendar?(task: Task): void;
  /** 메모를 이전 기록·메일과 대조해 오늘 일지에 적는 창을 연다 (작업일지 폴더가 있을 때만 단추가 나온다) */
  logToWorklog?(task: Task): void;
}

interface Props {
  today: string;
  groups: TaskGroups;
  /** 오늘 브리핑이 적은 차례와 할 일마다의 할 동작 */
  plan?: BriefingPlan;
  /** 먼저 할 것에 붙는 브리핑 전문 — 펴는 단추와, 폈으면 할 동작 대신 보일 글 */
  briefing?: { toggle: ReactNode; full: ReactNode };
  /** 그 사안을 일지에 마지막으로 적은 기록 */
  lastLog?(task: Task): LogCase | null;
  /** 일지에 닫힘 기록이 생긴 할 일 → 닫힌 날 */
  closed: Map<string, string>;
  /** 띠에서 고른 날 — 그날이 기한인 것만 또렷이 */
  focus: string | null;
  /** 잠깐 테두리를 둘러 보여 줄 할 일 */
  flash: string | null;
  /** Claude가 고친 뒤 아직 확인하지 않은 할 일 */
  changed?: Set<string>;
  showDone: boolean;
  /** 저장된 할 일을 읽어 왔는가 — 읽어 온 뒤에 끼어드는 줄만 펼쳐지며 나타난다(기본 true) */
  ready?: boolean;
  /** 입력하는 줄 — 남은 할 일의 맨 끝에 선다 */
  children?: ReactNode;
  actions: TaskActions;
}

/** 체크 표시가 바뀐 모습을 이만큼 보인 뒤 줄을 접는다 */
const CHECK_SHOW_MS = 170;
/** 접은 뒤 이만큼 지나도 줄이 남아 있으면(저장하지 못함) 되돌린다 — 저장은 파일에 쓰고 돌아온다 */
const CHECK_STAY_MS = 2500;
/** 메모 표시에 올렸을 때 보이는 앞부분 */
const MEMO_PEEK = 160;

function memoPeek(note: string): string {
  const text = note.trim();
  return text.length > MEMO_PEEK ? `${text.slice(0, MEMO_PEEK)}…` : text;
}

function originLabel(origin: TaskOrigin): string {
  return origin.kind === 'worklog' ? `일지 ${md(origin.anchor.date)}` : '주간보고';
}

export function OriginTag({ origin, onOpen }: { origin: TaskOrigin; onOpen(o: TaskOrigin): void }) {
  // 직접 더한 할 일에는 갈 곳이 없다 — 줄마다 '직접 입력'이라고 적던 것을 뺐다(v0.35.0). 일지나 보고와 이어진 줄만 그 이름을 단다
  if (origin.kind === 'manual') return null;
  const title = origin.kind === 'worklog' ? `작업일지 화면에서 ${origin.anchor.name}의 그 사안을 엽니다` : '주간보고 화면으로 갑니다';
  return (
    <button type="button" className="hm-org" title={title} onClick={() => onOpen(origin)}>
      {originLabel(origin)} ↗
    </button>
  );
}

/** 그 할 일의 사안을 일지에 마지막으로 적은 날과 그때 한 일 — 누르면 그 자리를 연다 */
function LastLog({ task, last, onOpen }: { task: Task; last: LogCase | null; onOpen(o: TaskOrigin): void }) {
  if (task.origin.kind !== 'worklog') return <OriginTag origin={task.origin} onOpen={onOpen} />;
  // 할 일을 이은 사안보다 앞선 기록은 '마지막'이 아니다
  const hit = last && last.anchor.date >= task.origin.anchor.date ? last : null;
  const anchor = hit?.anchor ?? task.origin.anchor;
  return (
    <button type="button" className="hm-org" title={`작업일지 화면에서 ${anchor.name}의 그 사안을 엽니다${hit?.act ? `\n${hit.act}` : ''}`} onClick={() => onOpen({ kind: 'worklog', anchor })}>
      일지 {md(anchor.date)}
      {hit?.act ? ` ${hit.act}` : ''}
    </button>
  );
}

/** 오늘 브리핑이 적은 할 동작 — 하나에 한 줄 */
function Steps({ steps }: { steps: readonly string[] }) {
  return (
    <ul className="hm-steps" title="오늘 브리핑이 적은 할 동작">
      {steps.map((x, i) => (
        <li key={i}>
          <Marks text={x} />
        </li>
      ))}
    </ul>
  );
}

/** 오른쪽 끝 — 언제까지인지, 누구를 얼마나 기다렸는지 */
function When({ t, today }: { t: Task; today: string }) {
  if (t.doneAt) return <div className="hm-when hm-num">{md(localParts(t.doneAt).date)} 끝냄</div>;
  if (t.state === 'waiting') {
    const days = waitingDays(t, today);
    const who = t.waitingOn.trim().replace(/\s*회신$/, '');
    return (
      <div className={cx('hm-when', days > WAIT_NUDGE_DAYS && 'is-nudge')} title={t.waitingOn || undefined}>
        <span>{who ? `${who} 회신 기다림` : '회신 기다림'}</span>
        {days > 0 && <small className="hm-num">{days}일째</small>}
      </div>
    );
  }
  if (!t.due) return <div className="hm-when">기한 없음</div>;
  const n = diffDays(today, t.due);
  return (
    <div className={cx('hm-when hm-num', n < 0 && 'is-late')} title={`기한 ${mdw(t.due)}`}>
      {n < 0 ? `${-n}일 지남` : n === 0 ? '오늘까지' : `${mdw(t.due)}까지`}
    </div>
  );
}

/** 펼친 상자 — 칸을 벗어나거나 Enter를 누르면 바뀐 칸만 저장한다 */
function TaskEditor({ task, actions, onClose }: { task: Task; actions: TaskActions; onClose(): void }) {
  const [title, setTitle] = useState(task.title);
  const [client, setClient] = useState(task.client);
  const [who, setWho] = useState(task.who);
  const [waitingOn, setWaitingOn] = useState(task.waitingOn);
  const [note, setNote] = useState(task.note);
  const first = useRef<HTMLInputElement | null>(null);
  useEffect(() => first.current?.focus(), []);
  const save = (patch: TaskPatch) => actions.update(task.id, patch);
  const commit = (key: 'title' | 'client' | 'who' | 'waitingOn' | 'note', value: string) => {
    const next = value.trim();
    if (next === task[key]) return;
    if (key === 'title' && !next) {
      setTitle(task.title);
      return;
    }
    save({ [key]: next });
  };
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
    if (e.key === 'Escape') onClose();
  };
  return (
    <div className="hm-edit" role="group" aria-label={`${task.title} 고치기`}>
      <label className="is-half">
        제목
        <input ref={first} className="hm-in" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => commit('title', title)} onKeyDown={onEnter} />
      </label>
      <label>
        고객사·구분
        <input className="hm-in" value={client} onChange={(e) => setClient(e.target.value)} onBlur={() => commit('client', client)} onKeyDown={onEnter} />
      </label>
      <label>
        요청자
        <input className="hm-in" value={who} onChange={(e) => setWho(e.target.value)} onBlur={() => commit('who', who)} onKeyDown={onEnter} />
      </label>
      <label>
        기한
        <input
          className="hm-in hm-num"
          type="date"
          value={task.due ?? ''}
          onChange={(e) => save({ due: e.target.value || null })}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
        />
      </label>
      {/* 단추 묶음은 label로 감싸지 않는다 — label은 첫 단추의 이름이 되고, 글자를 눌러도 그 단추가 눌린다 */}
      <div className="hm-field">
        상태
        <Segmented
          label="상태"
          wide
          value={task.state === 'waiting' ? 'waiting' : 'todo'}
          onChange={(state) => state !== task.state && save({ state })}
          options={[
            { value: 'todo', label: '내 차례' },
            { value: 'waiting', label: '기다리는 중', testId: 'task-edit-waiting' },
          ]}
        />
      </div>
      <label className="is-half">
        기다리는 대상
        <input
          className="hm-in"
          value={waitingOn}
          disabled={task.state !== 'waiting'}
          placeholder={task.state === 'waiting' ? '누구의 회신을 기다리는지 (선택)' : '기다리는 중일 때만'}
          onChange={(e) => setWaitingOn(e.target.value)}
          onBlur={() => commit('waitingOn', waitingOn)}
          onKeyDown={onEnter}
        />
      </label>
      <label className="is-wide">
        메모
        <textarea className="hm-in" value={note} rows={2} onChange={(e) => setNote(e.target.value)} onBlur={() => commit('note', note)} />
      </label>
      <div className="hm-acts is-wide">
        {task.due && (
          <button type="button" className="hm-mini" onClick={() => save({ due: null })}>
            기한 없애기
          </button>
        )}
        {actions.toCalendar && task.due && !task.event && (
          <button type="button" className="hm-mini" onClick={() => actions.toCalendar?.(task)} title="기한 날짜에 종일 일정으로 Google 달력에 만듭니다">
            달력에 올리기
          </button>
        )}
        {task.event && <span className="hm-chip">달력에 올림</span>}
        {actions.logToWorklog && (
          <button
            type="button"
            className="hm-mini"
            title="메모를 이 사안의 이전 일지 기록·주고받은 메일과 대조해 오늘 일지에 덧붙일 블록으로 만듭니다"
            onClick={() => {
              // 방금 고친 메모가 창에 그대로 가도록 먼저 남긴다
              commit('note', note);
              actions.logToWorklog?.({ ...task, note: note.trim() });
            }}
          >
            일지에 기록
          </button>
        )}
        <span className="hm-sp" />
        <button type="button" className="hm-mini is-danger" onClick={() => actions.remove(task)}>
          지우기
        </button>
        <button type="button" className="hm-mini" onClick={onClose}>
          닫기
        </button>
      </div>
    </div>
  );
}

export function TaskList({ today, groups, plan, briefing, lastLog, closed, focus, flash, changed, showDone, ready = true, children, actions }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen((cur) => (cur === id ? null : id));
  // 목록이 한 번 그려진 뒤에 끼어드는 줄만 펼쳐지며 나타난다(새 할 일·묶음을 옮긴 것·끝낸 일 펴기) — 화면을 열 때는 바로 놓인다
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!ready) return;
    // 처음 줄들이 한 번 그려진 다음 틀에서 켠다 — 바로 켜면 다른 저장소(루틴)를 읽는 갱신과 겹칠 때 첫 줄들까지 펼쳐지며 나온다
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => setLive(true));
    });
    return () => cancelAnimationFrame(id);
  }, [ready]);

  /**
   * 체크 — 표시가 먼저 바뀌고, 줄이 접혀 들어간 뒤 옮긴다(끝냄 ↔ 끝냄 취소). 누른 것이 어디로 갔는지 보이게.
   * 움직일 수 없으면(테스트·움직임 줄이기) 바로 옮긴다.
   */
  const check = (t: Task, from: HTMLElement) => {
    const item = from.closest<HTMLElement>('.hm-item');
    if (!canAnimate(item)) return actions.toggleDone(t);
    const mark = t.doneAt ? 'is-unchecking' : 'is-checking';
    item.classList.add(mark);
    foldAway(item, () => actions.toggleDone(t), { delay: CHECK_SHOW_MS, stay: CHECK_STAY_MS, onStay: () => item.classList.remove(mark) });
  };

  const mine = orderTasks(groups, plan ? (t) => plan.order.indexOf(titleKey(t.title)) : undefined);

  const row = (t: Task, lead = false) => {
    const done = !!t.doneAt;
    const waiting = !done && t.state === 'waiting';
    const opened = open === t.id;
    const closedOn = closed.get(t.id);
    const steps = done ? undefined : plan?.steps.get(titleKey(t.title));
    const note = t.note.trim();
    const last = <LastLog task={t} last={lastLog?.(t) ?? null} onOpen={actions.openOrigin} />;
    const by = (t.client || t.who) && (
      <span className="hm-by">
        {t.client && <b>{t.client}</b>}
        {t.who && <span>{t.who}</span>}
      </span>
    );
    return (
      <div key={t.id} className={cx('hm-item', lead && 'is-lead')}>
        <div className={cx('hm-row', done && 'is-done', !!focus && t.due !== focus && 'is-dim', flash === t.id && 'is-flash')} data-task={t.id}>
          {/* 기다리는 중도 체크해서 끝낸다 — 전에는 이 자리가 누를 수 없는 표지(…)라, 회신을 받아도 '내 차례'로 바꾼 뒤에야 끝낼 수 있었다(v0.29.2).
              모양도 다른 할 일의 체크 칸과 같다 — 점선으로 그렸더니 누를 수 없는 것으로 읽혔다(v0.34.2) */}
          <button
            type="button"
            className={cx('hm-chk', waiting && 'is-wait')}
            aria-pressed={done}
            aria-label={`${t.title} — ${done ? '끝냄 취소' : '끝냄으로'}`}
            title={waiting ? '기다리는 중 — 회신을 받았으면 체크해 끝냅니다' : undefined}
            onClick={(e) => check(t, e.currentTarget)}
          />
          <div className="hm-body">
            <div className="hm-tl">
              <button type="button" className="hm-ttl" aria-expanded={opened} title={`${t.title} — 눌러서 고치기`} onClick={() => toggle(t.id)}>
                {t.title}
              </button>
              {/* 끝낸 일의 메모는 표시만 — 올리면 앞부분이 보이고, 누르면 아래로 펼친다 */}
              {done && note && (
                <button type="button" className="hm-memo" aria-label={`${t.title} — 메모 보기`} aria-expanded={opened} title={`메모 — ${memoPeek(note)}`} onClick={() => toggle(t.id)}>
                  <StickyNote size={13} aria-hidden="true" />
                </button>
              )}
              {!lead && by}
              {done && <OriginTag origin={t.origin} onOpen={actions.openOrigin} />}
              {changed?.has(t.id) && (
                <span className="hm-tag" title="Claude가 고쳤습니다 — 머리 줄의 [바뀐 기록]에서 되돌릴 수 있습니다">
                  바뀜
                </span>
              )}
              {closedOn && (
                <button type="button" className="hm-mini" title={`작업일지 ${closedOn}에 이 사안의 완료 기록이 있습니다`} onClick={() => actions.toggleDone(t)}>
                  일지에 완료 기록, 끝냄으로
                </button>
              )}
            </div>
            {lead && (
              <div className="hm-tl hm-sub">
                {by}
                {last}
                {briefing?.toggle}
              </div>
            )}
            {lead &&
              (briefing?.full ??
                (steps ? (
                  <Steps steps={steps} />
                ) : (
                  note &&
                  !opened && (
                    <button type="button" className="hm-do" aria-label={`${t.title} — 메모 보기`} title="메모 — 눌러서 고치기" onClick={() => toggle(t.id)}>
                      {note}
                    </button>
                  )
                )))}
          </div>
          <When t={t} today={today} />
        </div>
        {opened && (
          <div className="hm-open">
            {!lead && !done && (steps || t.origin.kind !== 'manual') && (
              <div className="hm-open-h">
                {last}
                {steps && <Steps steps={steps} />}
              </div>
            )}
            <TaskEditor task={t} actions={actions} onClose={() => setOpen(null)} />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="hm-tasks" data-testid="home-tasks" data-live={live ? '' : undefined}>
      {mine.length > 0 && <section data-bucket="open">{mine.map((t, i) => row(t, i === 0))}</section>}
      {ready && mine.length === 0 && (
        <>
          <p className="hm-none" data-testid="tasks-empty">
            {groups.waiting.length > 0 ? '지금 할 일은 없습니다' : '남은 할 일이 없습니다'}
            {briefing?.toggle}
          </p>
          {briefing?.full}
        </>
      )}
      {groups.waiting.length > 0 && (
        <section data-bucket="waiting">
          <div className="hm-cap">기다리는 중</div>
          {groups.waiting.map((t) => row(t))}
        </section>
      )}
      {children}
      {showDone && (
        <section data-bucket="done">
          <div className="hm-cap">끝낸 일</div>
          {groups.done.length === 0 ? <p className="hm-note">아직 끝낸 일이 없습니다.</p> : groups.done.slice(0, 50).map((t) => row(t))}
        </section>
      )}
    </div>
  );
}
