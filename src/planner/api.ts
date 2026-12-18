/**
 * 홈이 쓰는 main 쪽 통로. 앱에서는 preload가 내놓은 `window.reportApi`, 웹 미리보기(vite dev)처럼 그것이 없으면
 * 합성 데이터로 도는 가짜 통로(sources/preview.ts)를 쓴다 — 화면 확인용이라 저장되지 않는다.
 */
import type {
  WorklogConfig,
  WorklogCreateRequest,
  WorklogCreateResult,
  WorklogEntry,
  WorklogFileRef,
  WorklogFileText,
  WorklogReadResult,
  WorklogRenameResult,
  WorklogSaveRequest,
  WorklogSaveResult,
} from '../../electron/worklog-types';
import { createPreviewApi } from './sources/preview';
import type {
  CalendarDeleteResult,
  CalendarEventsRequest,
  CalendarEventsResult,
  CalendarLastResult,
  CalendarListResult,
  CalendarStatus,
  CalendarWriteResult,
  EventInput,
  EventRef,
  MailSearchRequest,
  MailSearchResult,
  MailStatus,
  MailThreadResult,
  NotionLastResult,
  NotionRecentRequest,
  NotionRecentResult,
  NotionSourcesResult,
  NotionStatus,
  PlannerLogResult,
  PlannerOp,
  PlannerResult,
  PlannerStatResult,
} from './types';

export interface PlannerApi {
  /** 가짜 통로인가 (웹 미리보기) */
  preview: boolean;
  plannerGet(): Promise<PlannerResult>;
  plannerApply(op: PlannerOp): Promise<PlannerResult>;
  /** 저장 파일의 시각 — 바깥(명령줄·MCP 도구)에서 바뀌었는지 본다 */
  plannerStat(): Promise<PlannerStatResult>;
  /** 바뀐 기록 — 최근 것부터 */
  plannerLog(limit?: number): Promise<PlannerLogResult>;
  plannerReveal(): Promise<{ ok: boolean; error?: string }>;
  calendarStatus(): Promise<CalendarStatus>;
  /** 달력 목록 — main이 5분 기억한다. `force`면 지금 것을 읽는다(설정 화면·[새로 고침]) */
  calendarList(req?: { force?: boolean }): Promise<CalendarListResult>;
  calendarEvents(req: CalendarEventsRequest): Promise<CalendarEventsResult>;
  /** 지난번에 읽어 둔 일정(파일) — 앱을 막 켰을 때 새로 읽는 동안 먼저 보인다. 없는 통로(미리보기)도 있다 */
  calendarLast?(req: CalendarEventsRequest): Promise<CalendarLastResult>;
  calendarAck(): Promise<{ ok: boolean }>;
  calendarInsert(input: EventInput): Promise<CalendarWriteResult>;
  calendarPatch(req: { ref: EventRef; patch: Partial<EventInput> }): Promise<CalendarWriteResult>;
  calendarDelete(ref: EventRef): Promise<CalendarDeleteResult>;
  /** Notion — 읽기만. 키는 main에만 있다 */
  notionStatus(): Promise<NotionStatus>;
  notionSetKey(key: string): Promise<{ ok: true } | { ok: false; error: string }>;
  notionClearKey(): Promise<{ ok: boolean }>;
  notionSources(): Promise<NotionSourcesResult>;
  notionResolve(input: string): Promise<NotionSourcesResult>;
  notionRecent(req: NotionRecentRequest): Promise<NotionRecentResult>;
  notionLast?(req: NotionRecentRequest): Promise<NotionLastResult>;
  /** 메일 — 읽기만. 제목만 조회(main이 5분 기억)한 뒤 고른 스레드만 본문을 읽는다 */
  mailStatus(): Promise<MailStatus>;
  mailSearch(req: MailSearchRequest): Promise<MailSearchResult>;
  mailThread(threadId: string): Promise<MailThreadResult>;
  worklogConfig(): Promise<WorklogConfig>;
  worklogList(): Promise<{ ok: true; files: WorklogEntry[] } | { ok: false; error: string }>;
  worklogRead(ref: WorklogFileRef): Promise<WorklogReadResult>;
  worklogSave(req: WorklogSaveRequest): Promise<WorklogSaveResult>;
  worklogCreate(req: WorklogCreateRequest): Promise<WorklogCreateResult>;
  /** 파일 이름의 제목을 바꾼다 — 그 이름을 가리키던 홈의 이음은 main이 함께 옮긴다 */
  worklogRename(req: WorklogFileRef & { title: string }): Promise<WorklogRenameResult>;
  worklogReadAll(range?: { from?: string; to?: string }): Promise<{ ok: true; files: WorklogFileText[] } | { ok: false; error: string }>;
  worklogWeeklyHistory(dirs: string[]): Promise<Array<{ name: string; text: string; path?: string }>>;
  openExternal(url: string): Promise<{ ok: boolean; error?: string }>;
}

let preview: PlannerApi | null = null;

/** 앱의 통로(preload) — 없으면(웹 미리보기) undefined */
function realApi(): PlannerApi | undefined {
  const real = typeof window !== 'undefined' ? (window.reportApi as unknown as Partial<PlannerApi> | undefined) : undefined;
  return real?.plannerGet && real.calendarStatus ? (real as PlannerApi) : undefined;
}

export function plannerApi(): PlannerApi {
  const real = realApi();
  if (real) return { ...real, preview: false };
  preview ??= createPreviewApi();
  return preview;
}

/**
 * 통로의 정체 — `plannerApi()`는 부를 때마다 새 객체를 주므로, 통로마다 하나씩 두는 것
 * (홈이 마지막으로 읽어 기억해 둔 화면 상태)은 이것으로 가린다.
 */
export function plannerApiSource(): object {
  const real = realApi();
  if (real) return real;
  preview ??= createPreviewApi();
  return preview;
}
