/**
 * 홈 — 남은 작업·앞으로 할 작업(할 일)과 이미 정해진 일정을 한 화면에 (설계 docs/home-schedule-design.md).
 * 켜면 먼저 보이는 화면이다. 원본(작업일지·Google 달력)은 읽기만 하고, 사용자가 단추를 누를 때만 쓴다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { UNDO_MS } from '../lib/undo';
import { createPortal } from 'react-dom';
import { CalendarDays, EyeOff, FolderOpen, History, Home, ListChecks, Plus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { sameCustomer } from '@core/index';
import { BTN_GHOST, BTN_SOLID, Modal, SOLID_STYLE } from '../components/Modal';
import { Btn, IconBar } from '../components/ToolbarButton';
import { foldAway } from '../lib/motion';
import { safeSetItem } from '../lib/storage';
import { Agenda, type EventActions } from '../planner/components/Agenda';
import { EventDialog, eventPatch } from '../planner/components/EventDialog';
import { DayPreview } from '../planner/components/DayPreview';
import { ChangeBanner, EmptyBox, SummaryBar, WeekStrip } from '../planner/components/HomeParts';
import { TaskList, type TaskActions } from '../planner/components/TaskList';
import { TaskDialog } from '../planner/components/TaskDialog';
import { TaskLogDialog } from '../planner/components/TaskLogDialog';
import type { HomeEvent } from '../planner/classify';
import { clock, mdw, parseQuickAdd } from '../planner/dates';
import { DEFAULT_NOTION, eventKey, undoOps } from '../planner/ops';
import type { Candidate } from '../planner/sources/worklog';
import type { EventInput, PlannerLogEntry, Task, TaskDraft, TaskOrigin } from '../planner/types';
import { folderClient, usePlanner } from '../planner/usePlanner';
import { appendToWorklog, doneBlock, eventBlock, tagForFolder, taskSummary } from '../planner/worklogWrite';
import { caseTag, customerFolderFor } from '../worklog/customers';
import { summaryOf } from '../worklog/titleSummary';
import '../styles/planner.css';
import { useDocTypeHost, useRegisterDocTypeHandlers } from './DocTypeHost';
import type { DocTypeModule, DocTypeWorkspaceProps } from './registry';

const CALENDAR_URL = 'https://calendar.google.com/calendar/';

const OP_LABEL: Record<PlannerLogEntry['op'], string> = {
  'task.add': '더함',
  'task.update': '고침',
  'task.done': '끝냄',
  'task.link': '일지에 이음',
  'task.remove': '지움',
  'task.restore': '되살림',
  'candidate.hide': '후보 무시',
  'event.hide': '일정 숨김',
  'title.hide': '제목 숨김',
  'mail.link': '메일 이음',
  'proc.link': '확인 절차 이음',
  'link.set': '일정 ↔ 일지 이음',
  'link.remove': '이음 끊음',
  'worklog.folder': '일지 폴더 이름 바꿈',
  'worklog.file': '일지 파일 이름 따라감',
  settings: '설정',
};

/** 기록 한 줄 → 화면에 보일 말 */
function logLine(e: PlannerLogEntry): { when: string; what: string; title: string } {
  const after = (e.after ?? {}) as { title?: string; doneAt?: string | null; hidden?: boolean; key?: string; to?: string };
  const before = (e.before ?? {}) as { title?: string };
  const d = new Date(e.at);
  const p2 = (n: number) => String(n).padStart(2, '0');
  const when = Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  let what = OP_LABEL[e.op] ?? e.op;
  if (e.op === 'task.done' && !after.doneAt) what = '끝냄 취소';
  if (e.op === 'mail.link' && after.to !== 'on') what = after.to === 'off' ? '메일 뗌' : '메일 이음 거둠';
  if (e.op === 'proc.link' && after.to !== 'on') what = after.to === 'none' ? '맞는 확인 절차 없음' : '확인 절차 이음 거둠';
  if ((e.op === 'candidate.hide' || e.op === 'event.hide' || e.op === 'title.hide') && after.hidden === false) what = '되살림';
  return { when, what, title: after.title ?? before.title ?? '' };
}

/**
 * 아래 목록의 그 할 일·일정 줄로 간다. 줄이 아직 없으면 그려질 때까지 잠깐(최대 1.5초) 기다린다 —
 * 홈은 마지막으로 읽은 내용으로 먼저 그려지므로, 다른 화면에서 방금 만든 할 일·일정의 줄은 다시 읽은 뒤에야 생긴다.
 */
function goToRow(root: () => HTMLElement | null, key: string, tries = 25): void {
  window.setTimeout(() => {
    const box = root();
    if (!box) return; // 화면을 떠났다
    const hit = [...box.querySelectorAll('[data-task], [data-event]')].find((el) => el.getAttribute('data-task') === key || el.getAttribute('data-event') === key);
    if (hit) hit.scrollIntoView({ block: 'center' });
    else if (tries > 0) goToRow(root, key, tries - 1);
  }, 60);
}

/** 끝낸 일을 펴 두었는가 — 이 PC에 적어 둔다 */
const SHOW_DONE_KEY = 'tb:home-done';
function loadShowDone(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SHOW_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

function HomeWorkspace({ profile }: DocTypeWorkspaceProps) {
  const { toolbarSlot, navigate, intent, clearIntent } = useDocTypeHost();
  const p = usePlanner();
  const { api, today, state, apply } = p;
  const [draft, setDraft] = useState('');
  /** 일지에 기록하는 창을 연 할 일 */
  const [logTask, setLogTask] = useState<{ id: string; note?: string } | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  /** 다른 화면에서 보여 달라고 넘어온 할 일 — 끝낸 일이면 그 묶음을 편다 */
  const [wanted, setWanted] = useState<string | null>(null);
  // 끝낸 일 — 켜 둔 채로 남는다(전에는 화면을 열 때마다 꺼져 있어, 끝낸 일의 메모를 보려면 매번 메뉴에서 켜야 했다)
  const [showDone, setShowDone] = useState(loadShowDone);
  const listRef = useRef<HTMLElement | null>(null);
  const flipDone = () => {
    const set = (next: boolean) => {
      safeSetItem(SHOW_DONE_KEY, next ? '1' : '0');
      setShowDone(next);
    };
    // 접을 때는 묶음이 접혀 들어간 뒤 뗀다
    if (showDone) foldAway(listRef.current?.querySelector<HTMLElement>("[data-bucket='done']") ?? null, () => set(false));
    else set(true);
  };
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [log, setLog] = useState<PlannerLogEntry[] | null>(null);
  const [eventDialog, setEventDialog] = useState<{ event: HomeEvent | null; date?: string } | null>(null);
  const [removing, setRemoving] = useState<HomeEvent | null>(null);
  const [writing, setWriting] = useState(false);
  /** 할 일 추가 창 — 열 때의 처음 값(입력칸에 적어 둔 글) */
  const [taskDialog, setTaskDialog] = useState<{ title: string; due: string | null } | null>(null);
  const [adding, setAdding] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);
  const canWrite = !!p.cal.status?.canWrite;

  // 다른 화면에서 "이 항목을 보여 달라"고 넘어온 경우 — 목록이 그려진 뒤 그 줄로 가서 잠깐 테두리를 두른다
  const loaded = !!state;
  useEffect(() => {
    if (intent?.kind !== 'home-focus' || !loaded) return;
    const key = intent.taskId ?? intent.eventKey ?? null;
    if (intent.taskId) setWanted(intent.taskId);
    clearIntent();
    setFlash(key);
    if (!key) return;
    goToRow(() => mainRef.current, key);
    window.setTimeout(() => setFlash((cur) => (cur === key ? null : cur)), 2600);
  }, [intent, loaded, clearIntent]);

  // 넘어온 할 일이 끝낸 일이면 끝낸 일 묶음을 펴야 그 줄이 있다 — 일지의 "끝낸 할 일" 표지에서 올 때.
  // 이번에만 편다(켜 둔 것으로 적어 두지 않는다). 저장소를 다시 읽기 전이라 그 할 일이 아직 없으면 읽은 뒤에 본다
  useEffect(() => {
    if (!wanted || !state) return;
    const hit = state.tasks.find((t) => t.id === wanted);
    if (!hit) return;
    setWanted(null);
    if (hit.doneAt) setShowDone(true);
  }, [wanted, state]);

  /** 아래 목록에서 그 할 일·일정 줄로 가서 잠깐 테두리를 두른다 */
  const reveal = useCallback((key: string) => {
    setFlash(key);
    goToRow(() => mainRef.current, key);
    window.setTimeout(() => setFlash((cur) => (cur === key ? null : cur)), 2600);
  }, []);

  /**
   * 머리 줄의 [할 일 추가]·Ctrl+N — 추가하는 창을 연다. 입력칸에 적어 둔 글이 있으면 그 글(과 끝의 M/D 기한)로 시작한다.
   * 전에는 아래 입력칸으로 커서만 옮겨, 눌러도 화면에 아무것도 나오지 않았다 (v0.29.1)
   */
  const openAdd = () => setTaskDialog(parseQuickAdd(draft, today));

  const addTask = async () => {
    const { title, due } = parseQuickAdd(draft, today);
    if (!title) return;
    if (await apply({ type: 'task.add', draft: { title, due } })) setDraft('');
  };

  /** 창에서 [추가] — 저장되면 창을 닫고, 더한 줄로 가서 잠깐 테두리를 두른다. 실패하면 창을 그대로 둔다(알림은 apply가 띄운다) */
  const submitTask = async (taskDraft: TaskDraft) => {
    setAdding(true);
    const next = await apply({ type: 'task.add', draft: taskDraft });
    setAdding(false);
    if (!next) return;
    setTaskDialog(null);
    setDraft('');
    const added = next.tasks[next.tasks.length - 1];
    if (added) window.setTimeout(() => reveal(added.id), 0); // 목록이 다시 그려진 뒤에
  };

  /** 그 고객사의 일을 적을 작업일지 폴더 — 아는 고객사는 고객사 일지 폴더(한 폴더에 모은다), 없으면 파일이 가장 많은 폴더 */
  const folderFor = useCallback(
    (client: string): string => customerFolderFor(p.wl.folders, client) ?? p.wl.folders.find((f) => !!client && sameCustomer(folderClient(f), client)) ?? p.wl.folders[0] ?? '',
    [p.wl.folders],
  );
  /** 손으로 넣은 할 일을 일지에 적을 때의 고객사 표지 — 그 폴더의 기본 고객사면 ''. 일지 사안에서 온 할 일은 사안의 표지를 따른다 */
  const tagFor = (task: Task): string => (task.origin.kind === 'worklog' ? '' : caseTag(folderFor(task.client), task.client));

  /**
   * 그 블록을 오늘 일지에(같은 사안이 있으면 그 블록 안, 없으면 끝) — 일지 사안에서 온 할 일은 그 사안의 폴더에.
   * 손으로 넣은 할 일은 방금 적은 블록에 잇는다: 홈의 줄은 `일지 M/D ↗`로 그 블록을 열고, 일지의 그 ■ 줄에는 이 할 일로 오는 표지가 붙는다.
   * 전에는 기록한 뒤에도 "직접 입력"으로 남아 어느 쪽에서도 서로를 열 수 없었다 (v0.34.1)
   */
  const logBlock = async (task: Task, block: string, summary: string): Promise<boolean> => {
    const folder = task.origin.kind === 'worklog' ? task.origin.anchor.folder : folderFor(task.client);
    const r = await appendToWorklog(api, { folder, date: today, summary, block });
    if (!r.ok) {
      toast.error(`일지에 기록하지 못했습니다: ${r.error}`);
      return false;
    }
    const anchor = r.anchor;
    // 잇지 못해도 일지에는 이미 적혔다 — 까닭은 apply가 알린다
    const linked = !!anchor && task.origin.kind === 'manual' && !!(await apply({ type: 'task.link', id: task.id, anchor }));
    toast.success(`${r.created ? '오늘 일지를 만들어 기록했습니다' : r.merged ? '오늘 일지의 그 사안에 덧붙였습니다' : '오늘 일지 끝에 기록했습니다'}: ${r.name}${linked ? ' — 이 할 일과 이었습니다' : ''}`, {
      duration: UNDO_MS,
      action: anchor ? { label: '일지에서 보기', onClick: () => navigate('worklog', { kind: 'worklog-open', anchor }) } : undefined,
    });
    if (r.notice) toast.info(r.notice);
    return true;
  };

  /** 창에 넘길 할 일 — 저장소의 지금 값(끝냄 여부·메모가 그 사이 바뀌었을 수 있다) */
  const logFound = logTask ? (state?.tasks.find((t) => t.id === logTask.id) ?? null) : null;
  // 펼친 상자에서 방금 고친 메모는 저장이 끝나기 전일 수 있다 — 넘겨받은 메모를 먼저 쓴다
  const logTarget = logFound && logTask ? { ...logFound, note: logTask.note ?? logFound.note } : null;
  /** 가릴 이름 — 할 일과 후보의 요청자 */
  const knownNames = useMemo(() => [...new Set([...(state?.tasks ?? []).map((t) => t.who), ...p.candidates.map((c) => c.who)].filter(Boolean))], [state?.tasks, p.candidates]);

  const taskActions: TaskActions = {
    toggleDone: async (task) => {
      const done = !task.doneAt;
      if (!(await apply({ type: 'task.done', id: task.id, done })) || !done) return;
      toast.success(`끝냄 — ${task.title}`, {
        duration: UNDO_MS,
        action: { label: '되돌리기', onClick: () => void apply({ type: 'task.done', id: task.id, done: false }) },
        // 메모·이전 기록·메일로 블록을 만드는 창을 연다 — 전에는 "처리 완료" 한 줄을 바로 적었다(창의 [완료만 기록]으로 남아 있다)
        cancel: p.wl.ready ? { label: '오늘 일지에 기록', onClick: () => setLogTask({ id: task.id }) } : undefined,
      });
    },
    logToWorklog: p.wl.ready ? (task) => setLogTask({ id: task.id, note: task.note }) : undefined,
    update: (id, patch) => void apply({ type: 'task.update', id, patch }),
    remove: async (task) => {
      if (!(await apply({ type: 'task.remove', id: task.id }))) return;
      toast.success(`지움 — ${task.title}`, { duration: UNDO_MS, action: { label: '되돌리기', onClick: () => void apply({ type: 'task.restore', task }) } });
    },
    openOrigin: (origin: TaskOrigin) => {
      if (origin.kind === 'worklog') navigate('worklog', { kind: 'worklog-open', anchor: origin.anchor });
      // 주간보고에서 올린 옛 할 일(v0.26.0까지) — 주간보고 탭으로만 간다
      else if (origin.kind === 'weekly') navigate('weekly');
    },
    promote: async (c: Candidate) => {
      const origin: TaskOrigin = c.anchor ? { kind: 'worklog', anchor: c.anchor } : { kind: 'manual' };
      const s = await apply({
        type: 'task.add',
        draft: { title: c.title, client: c.client, who: c.who, due: c.due, state: c.cls === 'wait' ? 'waiting' : 'todo', waitingOn: c.waitingOn, note: c.phrase, origin },
      });
      if (s) toast.success(c.cls === 'wait' ? '기다리는 중으로 올렸습니다.' : '할 일로 올렸습니다.');
    },
    ignore: async (c: Candidate) => {
      if (!(await apply({ type: 'candidate.hide', key: c.key, hidden: true }))) return;
      toast.success(`후보에서 뺐습니다 — ${c.title}`, { duration: UNDO_MS, action: { label: '되돌리기', onClick: () => void apply({ type: 'candidate.hide', key: c.key, hidden: false }) } });
    },
    toCalendar: canWrite
      ? async (task) => {
          if (!task.due) return;
          const r = await api.calendarInsert({ summary: task.title, allDay: true, start: task.due, end: task.due });
          if (!r.ok) return void toast.error(`달력에 올리지 못했습니다: ${r.message}`);
          await apply({ type: 'task.update', id: task.id, patch: { event: { calendarId: r.event.calendarId, eventId: r.event.id } } });
          await p.reloadCalendar();
          toast.success(`${mdw(task.due)} 종일 일정으로 달력에 올렸습니다.`);
        }
      : undefined,
  };

  const linked = useMemo(() => new Set((state?.links ?? []).map(eventKey)), [state?.links]);
  const notionSettings = state?.settings.notion ?? DEFAULT_NOTION;
  /** Notion 회의록이 이어진 일정 — 2주 띠의 조각 끝에 표지를 붙인다 */
  const noted = useMemo(() => new Set(p.notes.byEvent.keys()), [p.notes]);
  /** 날짜 → 그날 Notion에 쓴 것 — 띠의 날 칸에 보인다 */
  const wrote = useMemo(() => new Map(p.notionDays.map((d) => [d.date, d.items])), [p.notionDays]);
  /** 고른 날 — 띠 아래에 그날의 일정·할 일·Notion을 펼쳐 보인다 */
  const focusDay = useMemo(() => (focus ? (p.strip.flat().find((d) => d.date === focus) ?? null) : null), [focus, p.strip]);
  const stripDays = useMemo(() => p.strip.flat(), [p.strip]);
  /** 그날에 든 것의 수 — 미리보기의 날 줄에 보인다 */
  const dayCount = useCallback(
    (date: string) => {
      const d = stripDays.find((x) => x.date === date);
      return d ? d.events.length + d.others.length + d.due + d.late + (wrote.get(date)?.length ?? 0) : 0;
    },
    [stripDays, wrote],
  );
  const focusTasks = useMemo(
    () => (focus ? (state?.tasks ?? []).filter((t) => !t.doneAt && t.state === 'todo' && !!t.due && (t.due === focus || (focus === today && t.due < today))) : []),
    [focus, state?.tasks, today],
  );
  const claudeIds = useMemo(() => new Set(p.claudeChanged.map((t) => t.id)), [p.claudeChanged]);

  const openLog = async () => setLog(await p.readLog());
  const undoEntry = async (entry: PlannerLogEntry) => {
    if (await p.undo(entry)) {
      toast.success('되돌렸습니다.');
      setLog(await p.readLog());
    } else toast.error('되돌리지 못했습니다 — 그 뒤에 다시 바뀌었을 수 있습니다.');
  };

  /** 바깥 브라우저로 연다 — 열지 못하면 알린다(전에는 조용히 아무 일도 없었다) */
  const openOutside = async (url: string, what: string) => {
    const r = await api.openExternal(url);
    if (!r.ok) toast.error(`${what} 열지 못했습니다${r.error ? ` — ${r.error}` : '.'}`);
  };

  const eventActions: EventActions = {
    open: (e) => void (e.htmlLink && openOutside(e.htmlLink, '달력에서 이 일정을')),
    hide: async (e, byTitle) => {
      if (!e.ref) return;
      const on = (hidden: boolean) => (byTitle ? apply({ type: 'title.hide', title: e.title, hidden }) : apply({ type: 'event.hide', ref: e.ref!, hidden }));
      if (!(await on(true))) return;
      toast.success(byTitle ? `'${e.title}' 제목의 일정을 늘 숨깁니다.` : `숨겼습니다 — ${e.title}`, { duration: UNDO_MS, action: { label: '되돌리기', onClick: () => void on(false) } });
    },
    openCase: (e) => {
      const link = state?.links.find((l) => eventKey(l) === e.key);
      if (link) navigate('worklog', { kind: 'worklog-open', anchor: link.anchor });
    },
    openNote: (n) => void openOutside(n.url, 'Notion 회의록을'),
    toWorklog: async (e) => {
      // 이어진 Notion 회의록이 있으면 일지 루틴과 같은 `※ 회의록:` 줄을 함께 넣는다
      const note = p.notes.byEvent.get(e.key)?.[0];
      const db = notionSettings.sources.find((s) => s.id === notionSettings.meetings)?.name ?? '';
      const folder = folderFor(e.client);
      // 기본 고객사가 아닌 고객사의 회의는 `■ [고객사] …`로 적는다
      const block = tagForFolder(eventBlock(e, note ? { db, title: note.title } : undefined), folder, e.client);
      const r = await appendToWorklog(api, { folder, date: e.date, summary: summaryOf(e.title, caseTag(folder, e.client)), block, skipIfEventExists: true });
      if (r.ok && r.notice) toast.info(r.notice);
      if (r.ok) toast.success(r.created ? `${mdw(e.date)} 일지를 만들어 회의 블록을 넣었습니다.` : `${mdw(e.date)} 일지 끝에 회의 블록을 덧붙였습니다.`);
      else if (r.duplicate) toast.info(r.error);
      else toast.error(`일지에 쓰지 못했습니다: ${r.error}`);
    },
    edit: canWrite ? (e) => setEventDialog({ event: e }) : undefined,
    remove: canWrite ? (e) => setRemoving(e) : undefined,
  };

  const submitEvent = async (input: EventInput) => {
    const target = eventDialog?.event ?? null;
    // 고칠 때는 바뀐 칸만 보낸다 — 제목만 고쳤는데 시각까지 다시 쓰지 않는다
    const patch = target?.ref ? eventPatch(target, input) : null;
    if (patch && Object.keys(patch).length === 0) {
      setEventDialog(null);
      return void toast.info('바뀐 것이 없어 달력에 쓰지 않았습니다.');
    }
    setWriting(true);
    const r = target?.ref && patch ? await api.calendarPatch({ ref: target.ref, patch }) : await api.calendarInsert(input);
    setWriting(false);
    if (!r.ok) return void toast.error(`달력에 쓰지 못했습니다: ${r.message}`);
    setEventDialog(null);
    await p.reloadCalendar(target ? [target.key] : []);
    toast.success(target ? '일정을 고쳤습니다.' : '일정을 달력에 만들었습니다.');
  };

  const confirmRemove = async () => {
    const e = removing;
    if (!e?.ref) return;
    setWriting(true);
    const r = await api.calendarDelete(e.ref);
    setWriting(false);
    setRemoving(null);
    if (!r.ok) return void toast.error(`지우지 못했습니다: ${r.message}`);
    if (state?.links.some((l) => eventKey(l) === e.key)) await apply({ type: 'link.remove', ref: e.ref });
    // 이 일정으로 달력에 올려 둔 할 일은 표시를 지운다 — 다시 [달력에 올리기]를 쓸 수 있게
    for (const t of state?.tasks ?? []) if (t.event && eventKey(t.event) === e.key) await apply({ type: 'task.update', id: t.id, patch: { event: null } });
    await p.reloadCalendar([e.key]);
    toast.success(`달력에서 지웠습니다 — ${e.title}`);
  };

  const jump = (target: 'late' | 'today' | 'week' | 'agenda' | 'waiting') => {
    const sel = target === 'agenda' ? '[data-testid="home-agenda"]' : `[data-bucket="${target}"]`;
    mainRef.current?.querySelector(sel)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  useRegisterDocTypeHandlers({
    menu: { 'menu:new': openAdd },
    shortcut: (combo) => {
      if (combo === 'n') {
        openAdd();
        return true;
      }
      return false;
    },
  });

  const openTasks = p.groups.buckets.late.length + p.groups.buckets.today.length + p.groups.buckets.week.length + p.groups.buckets.later.length + p.groups.buckets.none.length;
  const nothing = !!state && openTasks === 0 && p.groups.waiting.length === 0 && p.candidates.length === 0 && !showDone;
  const hiddenCount = (state?.hiddenCandidates.length ?? 0) + (state?.hiddenEvents.length ?? 0) + (state?.hiddenTitles.length ?? 0);

  return (
    <>
      {toolbarSlot &&
        createPortal(
          <>
            <Btn label="할 일 추가" testId="task-add" shortcut="Ctrl+N" icon={<Plus size={14} />} primary onClick={openAdd} />
            <Btn label="새로 고침" shortcut="작업일지·달력을 다시 읽음" icon={<RefreshCw size={14} />} disabled={p.busy} onClick={() => void p.refresh(true)} />
            {/* 끝낸 일 보기는 여기에 없다 — 할 일 구역의 머리에 있다(그 목록을 바꾸는 단추라서) */}
            <IconBar
              items={[
                {
                  label: '무시한 후보·숨긴 일정',
                  icon: <EyeOff size={15} />,
                  badge: hiddenCount,
                  disabled: hiddenCount === 0,
                  hint: hiddenCount === 0 ? '숨긴 것이 없습니다' : `${hiddenCount}건 — 다시 보이게 할 수 있습니다`,
                  onClick: () => setHiddenOpen(true),
                },
                { label: '바뀐 기록', testId: 'planner-log-open', icon: <History size={15} />, hint: '앱·명령줄·Claude가 고친 것 — 되돌릴 수 있습니다', onClick: () => void openLog() },
                { label: 'Google 달력 열기', icon: <CalendarDays size={15} />, hint: '브라우저에서 엽니다', gap: true, onClick: () => void openOutside(CALENDAR_URL, 'Google 달력을') },
                { label: '저장 폴더 열기', icon: <FolderOpen size={15} />, hint: p.storePath, onClick: () => void api.plannerReveal() },
              ]}
            />
          </>,
          toolbarSlot,
        )}
      {focusDay && !eventDialog && (
        <DayPreview
          today={today}
          day={focusDay}
          days={stripDays}
          countOf={dayCount}
          tasks={focusTasks}
          notion={wrote.get(focusDay.date) ?? []}
          notes={p.notes.byEvent}
          linked={linked}
          onOpenEvent={(e) => eventActions.open(e)}
          onOpenCase={(e) => eventActions.openCase(e)}
          onOpenUrl={(url, what) => void openOutside(url, what)}
          onTask={(id) => {
            setFocus(null);
            reveal(id);
          }}
          onMove={setFocus}
          onAddEvent={canWrite ? () => setEventDialog({ event: null, date: focusDay.date }) : undefined}
          onClose={() => setFocus(null)}
        />
      )}
      {logTarget && (
        <TaskLogDialog
          key={logTarget.id}
          task={logTarget}
          today={today}
          api={api}
          myName={profile.name}
          knownNames={knownNames}
          tag={tagFor(logTarget)}
          onAppend={(block, summary) => logBlock(logTarget, block, summary)}
          onPlainDone={
            logTarget.doneAt
              ? () => {
                  setLogTask(null);
                  void logBlock(logTarget, doneBlock(logTarget, tagFor(logTarget)), taskSummary(logTarget, tagFor(logTarget)));
                }
              : undefined
          }
          onMemo={(note) => void apply({ type: 'task.update', id: logTarget.id, patch: { note } })}
          onClose={() => setLogTask(null)}
        />
      )}
      {taskDialog && <TaskDialog initial={taskDialog} busy={adding} onSubmit={(d) => void submitTask(d)} onClose={() => setTaskDialog(null)} />}
      {eventDialog && <EventDialog event={eventDialog.event} date={eventDialog.date ?? focus ?? today} busy={writing} onSubmit={(input) => void submitEvent(input)} onClose={() => setEventDialog(null)} />}
      {removing && (
        <Modal
          title="이 일정을 달력에서 지웁니다"
          subtitle={`${removing.title} · ${mdw(removing.date)}${removing.startTime ? ` ${removing.startTime}` : ''}`}
          width={420}
          onClose={() => setRemoving(null)}
          footer={
            <>
              <span className="flex-1" />
              <button type="button" className={BTN_GHOST} onClick={() => setRemoving(null)}>
                취소
              </button>
              <button type="button" className={BTN_SOLID} style={SOLID_STYLE} disabled={writing} onClick={() => void confirmRemove()}>
                {writing ? '지우는 중…' : '지우기'}
              </button>
            </>
          }
        >
          <p className="text-body leading-relaxed text-fg-soft">
            {removing.recurring ? '반복 일정의 이번 회차만 Google 달력에서 없어집니다. ' : 'Google 달력에서 이 일정이 없어집니다. '}
            홈에서만 가리려면 [이 일정 숨기기]를 쓰세요.
          </p>
        </Modal>
      )}
      {log && (
        <Modal title="바뀐 기록" testId="planner-log" subtitle="앱·명령줄·Claude가 할 일 저장소를 고친 것 — 최근 것부터. 할 일마다 가장 최근 기록을 되돌릴 수 있습니다." width={620} onClose={() => setLog(null)}>
          {log.length === 0 && <p className="text-body text-fg-muted">아직 기록이 없습니다.</p>}
          {log.map((e, i) => {
            const line = logLine(e);
            // 할 일 기록은 그 할 일의 가장 최근 것만 되돌린다 — 옛 기록을 되돌리면 그 뒤에 고친 것까지 함께 돌아간다
            const newest = !e.id || log.findIndex((x) => x.id === e.id) === i;
            return (
              <div className="hm-row" key={`${e.rev}:${e.at}`}>
                <span className="hm-when hm-num" style={{ width: 84, textAlign: 'left' }}>
                  {line.when}
                </span>
                <span className={e.by === 'claude' ? 'hm-tag' : 'hm-chip'}>{e.by === 'claude' ? 'Claude' : '앱'}</span>
                <span className="hm-chip">{line.what}</span>
                <span className="hm-ttl" style={{ cursor: 'default' }} title={line.title}>
                  {line.title}
                </span>
                <span className="hm-sp" />
                {newest && undoOps(e) && (
                  <button type="button" className="hm-mini" data-testid="log-undo" onClick={() => void undoEntry(e)}>
                    되돌리기
                  </button>
                )}
              </div>
            );
          })}
        </Modal>
      )}
      {hiddenOpen && state && (
        <Modal title="무시한 후보 · 숨긴 일정" subtitle="되살리면 다시 홈에 나옵니다. 달력과 작업일지는 바뀌지 않습니다." width={520} onClose={() => setHiddenOpen(false)}>
          {hiddenCount === 0 && <p className="text-body text-fg-muted">숨긴 것이 없습니다.</p>}
          {state.hiddenTitles.map((title) => (
            <div className="hm-row" key={`t:${title}`}>
              <span className="hm-chip">제목</span>
              <span className="hm-ttl" style={{ cursor: 'default' }}>
                {title}
              </span>
              <span className="hm-sp" />
              <button type="button" className="hm-mini" onClick={() => void apply({ type: 'title.hide', title, hidden: false })}>
                되살리기
              </button>
            </div>
          ))}
          {state.hiddenEvents.map((key) => {
            const [calendarId, ...rest] = key.split('/');
            const raw = p.cal.raw.find((e) => `${e.calendarId}/${e.id}` === key);
            return (
              <div className="hm-row" key={`e:${key}`}>
                <span className="hm-chip">일정</span>
                <span className="hm-ttl" style={{ cursor: 'default' }}>
                  {raw?.summary || '(지금 읽는 범위 밖의 일정)'}
                </span>
                <span className="hm-sp" />
                <button type="button" className="hm-mini" onClick={() => void apply({ type: 'event.hide', ref: { calendarId, eventId: rest.join('/') }, hidden: false })}>
                  되살리기
                </button>
              </div>
            );
          })}
          {state.hiddenCandidates.map((key) => (
            <div className="hm-row" key={`c:${key}`}>
              <span className="hm-chip">후보</span>
              <span className="hm-ttl" style={{ cursor: 'default' }} title={key.replace(/\u0000/g, ' · ')}>
                {key.split('\u0000').slice(1).join(' · ')}
              </span>
              <span className="hm-sp" />
              <button type="button" className="hm-mini" onClick={() => void apply({ type: 'candidate.hide', key, hidden: false })}>
                되살리기
              </button>
            </div>
          ))}
        </Modal>
      )}
      <div className="flex h-full flex-col">
        <main className="hm min-h-0 flex-1" ref={mainRef}>
          <SummaryBar today={today} summary={p.summary} calendar={!!p.cal.status?.canRead} onJump={jump} />
          <WeekStrip weeks={p.strip} focus={focus} onFocus={setFocus} noted={noted} notion={wrote} />
          {p.notion.status?.connected && (p.notion.error || p.notion.failed.length > 0 || notionSettings.sources.length === 0) && (
            <p className="hm-note" role="status" data-testid="home-notion-note">
              {notionSettings.sources.length === 0
                ? 'Notion에서 볼 DB를 아직 고르지 않았습니다.'
                : p.notion.error
                  ? `Notion을 읽지 못했습니다 — ${p.notion.error}`
                  : `Notion에서 읽지 못한 DB ${p.notion.failed.length}개 — 그 DB에 이 연결을 더했는지 확인하세요.`}{' '}
              {notionSettings.sources.length === 0 ? (
                <button type="button" className="hm-mini" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' }))}>
                  설정에서 DB 고르기
                </button>
              ) : (
                <button type="button" className="hm-mini" onClick={() => void p.reloadNotion()}>
                  다시 읽기
                </button>
              )}
            </p>
          )}
          <div className="hm-cols">
            <section aria-label="할 일" data-testid="home-task-section" ref={listRef}>
              <div className="hm-h">
                <h2>할 일</h2>
                <button type="button" className="hm-tgl hm-r" aria-label="끝낸 일 보기" aria-pressed={showDone} title="끝낸 일 보기 — 끝낸 할 일과 그 메모를 목록 아래에 펼칩니다" onClick={flipDone}>
                  <ListChecks size={13} aria-hidden="true" />
                  끝낸 일 <i className="hm-num">{p.groups.done.length}</i>
                </button>
              </div>
              <input
                className="hm-in"
                value={draft}
                aria-label="할 일 추가"
                data-testid="task-quick-add"
                placeholder="할 일을 적고 Enter. 끝에 12/27을 붙이면 기한이 됩니다"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) void addTask();
                  if (e.key === 'Escape') setDraft('');
                }}
              />
              {p.storeError && (
                <p className="hm-note" role="alert">
                  할 일 저장 파일을 읽지 못했습니다: {p.storeError}
                </p>
              )}
              {p.claudeChanged.length > 0 && (
                <div className="hm-chg" role="status" style={{ marginTop: 8 }}>
                  <b>Claude가 바꾼 할 일 {p.claudeChanged.length}건</b>
                  <span title={p.claudeChanged.map((t) => t.title).join('\n')}>{p.claudeChanged.map((t) => t.title).join(' · ')}</span>
                  <button type="button" className="hm-mini" onClick={() => void openLog()}>
                    기록 보기
                  </button>
                  <button type="button" className="hm-mini" onClick={p.ackClaude}>
                    확인
                  </button>
                </div>
              )}
              {nothing ? (
                <div style={{ marginTop: 10 }}>
                  <EmptyBox title="남은 할 일이 없습니다" action={{ label: '할 일 추가', onClick: openAdd }}>
                    위 입력칸에 바로 적거나, 작업일지에 ‘회신 대기’·‘확인 필요’ 같은 상태를 적어 두면 여기에 후보로 올라옵니다.
                    {!p.wl.ready && ' 작업일지 폴더는 작업일지 화면에서 고릅니다.'}
                  </EmptyBox>
                </div>
              ) : (
                <TaskList
                  today={today}
                  groups={p.groups}
                  candidates={p.candidates}
                  olderCandidates={p.olderCandidates}
                  lookbackDays={state?.settings.lookbackDays ?? 30}
                  closed={p.closed}
                  focus={focus}
                  flash={flash}
                  changed={claudeIds}
                  showDone={showDone}
                  ready={!!state}
                  actions={taskActions}
                />
              )}
            </section>
            <section aria-label="확정 일정">
              <div className="hm-h">
                <h2>확정 일정</h2>
                <small>앞으로 2주</small>
              </div>
              <ChangeBanner changes={p.changes} onAck={() => void p.ackChanges()} />
              <Agenda
                today={today}
                days={p.agenda}
                past={p.past}
                cal={p.cal}
                changes={p.changes}
                linked={linked}
                notes={p.notes.byEvent}
                focus={focus}
                flash={flash}
                canLog={p.wl.ready}
                nextKey={p.summary.next?.key}
                actions={eventActions}
                onRetry={() => void p.reloadCalendar()}
                onHelp={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' }))}
              />
            </section>
          </div>
        </main>
        <footer className="hm-sb" data-testid="home-status">
          <span data-testid="home-calendar-status" data-read-at={p.cal.readAt ?? undefined}>
            <i className={p.cal.status?.canRead && !p.cal.error ? 'is-on' : undefined} />
            {!p.cal.status
              ? '달력 확인 중'
              : !p.cal.status.canRead
                ? 'Google 달력 미연결'
                : p.cal.error
                  ? '달력을 읽지 못함'
                  : `Google 달력 연결됨${canWrite ? '' : ' (읽기만)'}${p.cal.readAt ? `, ${clock(p.cal.readAt)}에 읽음` : ''}`}
          </span>
          {p.notion.status?.connected && (
            <span data-testid="home-notion-status" data-read-at={p.notion.readAt ?? undefined}>
              <i className={!p.notion.error && p.notion.readAt ? 'is-on' : undefined} />
              {p.notion.error ? 'Notion을 읽지 못함' : p.notion.readAt ? `Notion 연결됨, ${clock(p.notion.readAt)}에 읽음` : notionSettings.sources.length ? 'Notion 확인 중' : 'Notion에서 볼 DB를 고르지 않음'}
            </span>
          )}
          <span className="hm-r">
            {api.preview ? '미리보기 — 합성 데이터, 저장되지 않음' : p.wl.ready ? `작업일지 ${p.wl.scan?.files ?? 0}개 읽음 (최근 ${state?.settings.lookbackDays ?? 30}일)` : '작업일지 폴더 없음'}
          </span>
        </footer>
      </div>
    </>
  );
}

export const homeModule: DocTypeModule = {
  id: 'home',
  label: '홈',
  switchIcon: <Home size={12} />,
  switchHint: '남은 작업과 정해진 일정 — 켜면 먼저 보이는 화면',
  Workspace: HomeWorkspace,
};
