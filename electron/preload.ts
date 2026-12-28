import { contextBridge, ipcRenderer } from 'electron';
import type { DraftPayload, GmailDraftResult } from './gmail/types';
import type { AiCompleteRequest, AiCompleteResult, AiKeyStatus, AiModelsResult, AiProgress } from './ai-types';
import type {
  WorklogConfig,
  WorklogCreateRequest,
  WorklogCreateResult,
  WorklogCustomersRequest,
  WorklogCustomersResult,
  WorklogEntry,
  WorklogFileRef,
  WorklogFileText,
  WorklogFolderRenameRequest,
  WorklogFolderRenameResult,
  WorklogReadResult,
  WorklogRenameResult,
  WorklogSaveRequest,
  WorklogSaveResult,
  WorklogStatResult,
} from './worklog-types';
import type { FolderActionResult, FolderListResult, FolderRef, FolderRootsResult } from './folders-types';
import type { ManualActionResult, ManualReadResult } from './manual-types';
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
  PlannerOp,
  PlannerResult,
  PlannerLogResult,
  PlannerStatResult,
  NotionLastResult,
  NotionRecentRequest,
  NotionRecentResult,
  NotionSourcesResult,
  NotionStatus,
  MailSearchRequest,
  MailSearchResult,
  MailStatus,
  MailThreadResult,
} from '../src/planner/types';
import type { AutoStartStatus, RoutineOp, RoutineResult, RoutineStatResult } from '../src/routines/types';
import { startsAtHome } from '../src/lib/startMode';

type SaveKind = 'md' | 'html' | 'json';

const api = {
  // canceled:true 배리언트의 error — 사용자 취소가 아닌 I/O 실패(권한·잠금·삭제). 호출부가 toast로 안내
  openMd: () =>
    ipcRenderer.invoke('dialog:open-md') as Promise<
      | { canceled: true; error?: string }
      | { canceled: false; filePath: string; content: string }
    >,
  openMdMulti: () =>
    ipcRenderer.invoke('dialog:open-md-multi') as Promise<
      | { canceled: true; error?: string }
      | { canceled: false; files: Array<{ filePath: string; content: string }>; errors: string[] }
    >,
  openJson: () =>
    ipcRenderer.invoke('dialog:open-json') as Promise<
      | { canceled: true; error?: string }
      | { canceled: false; filePath: string; content: string }
    >,
  save: (payload: { defaultName: string; content: string; kind: SaveKind }) =>
    ipcRenderer.invoke('dialog:save', payload) as Promise<
      { canceled: true; error?: string } | { canceled: false; filePath: string }
    >,
  saveToPath: (filePath: string, content: string) =>
    ipcRenderer.invoke('file:save-to-path', { filePath, content }) as Promise<
      { ok: true; filePath: string } | { ok: false; error: string }
    >,
  readPath: (filePath: string) =>
    ipcRenderer.invoke('file:read-path', filePath) as Promise<
      { ok: true; content: string } | { ok: false; error: string }
    >,
  setDirty: (dirty: boolean) => {
    ipcRenderer.send('app:set-dirty', dirty);
  },
  /** 지금 화면이 처리하는 메뉴 채널 — main이 나머지 메뉴 항목을 끈다 */
  setMenuChannels: (channels: string[]) => {
    ipcRenderer.send('app:menu-channels', channels);
  },
  copyHtml: (html: string, plain: string) =>
    ipcRenderer.invoke('clipboard:write-html', { html, plain }) as Promise<
      { ok: true } | { ok: false; error: string }
    >,
  loadTemplates: (teamDir?: string) =>
    ipcRenderer.invoke('templates:load', teamDir) as Promise<{
      team: Array<{ name: string; raw: unknown }>;
      personal: Array<{ name: string; raw: unknown }>;
      errors: string[];
    }>,
  openTemplatesDir: () =>
    ipcRenderer.invoke('templates:open-dir') as Promise<{ ok: boolean; dir: string; error?: string }>,
  openExternal: (url: string) =>
    ipcRenderer.invoke('shell:open-external', url) as Promise<{ ok: boolean; error?: string }>,
  createGmailDraft: (payload: DraftPayload) =>
    ipcRenderer.invoke('gmail:create-draft', payload) as Promise<GmailDraftResult>,
  loadSample: () => ipcRenderer.invoke('asset:load-sample') as Promise<string | null>,
  // AI 기능 — 키는 main에만 저장되고 다시 읽어 오지 않는다(상태만)
  aiKeyStatus: () => ipcRenderer.invoke('ai:key-status') as Promise<AiKeyStatus>,
  aiSetKey: (key: string) =>
    ipcRenderer.invoke('ai:key-set', key) as Promise<{ ok: true } | { ok: false; error: string }>,
  aiClearKey: () => ipcRenderer.invoke('ai:key-clear') as Promise<{ ok: boolean }>,
  // 연결 확인 겸 모델 목록 — 이 키에서 열린 모델(Models API, 토큰 비용 없음)
  aiModels: () => ipcRenderer.invoke('ai:models') as Promise<AiModelsResult>,
  aiComplete: (req: AiCompleteRequest) => ipcRenderer.invoke('ai:complete', req) as Promise<AiCompleteResult>,
  // req.id로 묶인 요청을 멈춘다 — 스트림을 끊으므로 그 뒤 생성분은 과금되지 않는다
  aiCancel: (id: string) => ipcRenderer.invoke('ai:cancel', id) as Promise<{ ok: boolean }>,
  onAiProgress: (handler: (p: AiProgress) => void): (() => void) => {
    const fn = (_evt: unknown, p: AiProgress) => handler(p);
    ipcRenderer.on('ai:progress', fn);
    return () => {
      ipcRenderer.removeListener('ai:progress', fn);
    };
  },
  // 작업일지 — 작업일지 폴더 안의 [YYYY-MM-DD] 제목.txt만 (main이 경로를 검증)
  worklogConfig: () => ipcRenderer.invoke('worklog:config') as Promise<WorklogConfig>,
  worklogPickRoot: () => ipcRenderer.invoke('worklog:pick-root') as Promise<WorklogConfig>,
  worklogSetCustomers: (req: WorklogCustomersRequest) =>
    ipcRenderer.invoke('worklog:set-customers', req) as Promise<WorklogCustomersResult>,
  worklogRenameFolder: (req: WorklogFolderRenameRequest) =>
    ipcRenderer.invoke('worklog:rename-folder', req) as Promise<WorklogFolderRenameResult>,
  worklogList: () =>
    ipcRenderer.invoke('worklog:list') as Promise<{ ok: true; files: WorklogEntry[] } | { ok: false; error: string }>,
  worklogRead: (ref: WorklogFileRef) => ipcRenderer.invoke('worklog:read', ref) as Promise<WorklogReadResult>,
  worklogStat: (ref: WorklogFileRef) => ipcRenderer.invoke('worklog:stat', ref) as Promise<WorklogStatResult>,
  worklogSave: (req: WorklogSaveRequest) => ipcRenderer.invoke('worklog:save', req) as Promise<WorklogSaveResult>,
  worklogCreate: (req: WorklogCreateRequest) => ipcRenderer.invoke('worklog:create', req) as Promise<WorklogCreateResult>,
  worklogRename: (req: WorklogFileRef & { title: string }) =>
    ipcRenderer.invoke('worklog:rename', req) as Promise<WorklogRenameResult>,
  worklogReadAll: (range?: { from?: string; to?: string }) =>
    ipcRenderer.invoke('worklog:read-all', range) as Promise<
      { ok: true; files: WorklogFileText[] } | { ok: false; error: string }
    >,
  worklogWeeklyHistory: (dirs: string[]) =>
    ipcRenderer.invoke('worklog:weekly-history', dirs) as Promise<Array<{ name: string; text: string; path: string }>>,
  worklogWeeklyFiles: (dirs: string[]) =>
    ipcRenderer.invoke('worklog:weekly-files', dirs) as Promise<Array<{ name: string; path: string; mtimeMs: number }>>,
  worklogReveal: (ref?: WorklogFileRef) =>
    ipcRenderer.invoke('worklog:reveal', ref) as Promise<{ ok: boolean; error?: string }>,
  // 사이드바의 폴더 — 붙인 폴더의 한 층을 읽고, 파일을 기본 프로그램·탐색기로 연다 (폴더는 옮기지 않는다)
  foldersRoots: () => ipcRenderer.invoke('folders:roots') as Promise<FolderRootsResult>,
  foldersAttach: () => ipcRenderer.invoke('folders:attach') as Promise<FolderRootsResult>,
  foldersDetach: (id: string) => ipcRenderer.invoke('folders:detach', id) as Promise<FolderRootsResult>,
  foldersList: (ref: FolderRef) => ipcRenderer.invoke('folders:list', ref) as Promise<FolderListResult>,
  foldersOpen: (ref: FolderRef) => ipcRenderer.invoke('folders:open', ref) as Promise<FolderActionResult>,
  foldersReveal: (ref: FolderRef) => ipcRenderer.invoke('folders:reveal', ref) as Promise<FolderActionResult>,
  // 확인 절차 — 매뉴얼 폴더의 .md를 읽는다. 고치는 일은 기본 프로그램으로 연 파일에서
  manualRead: () => ipcRenderer.invoke('manual:read') as Promise<ManualReadResult>,
  manualPick: () => ipcRenderer.invoke('manual:pick') as Promise<ManualActionResult>,
  manualOpen: (name: string) => ipcRenderer.invoke('manual:open', name) as Promise<ManualActionResult>,
  manualReveal: () => ipcRenderer.invoke('manual:reveal') as Promise<ManualActionResult>,
  // 플래너 — 홈 화면의 할 일 저장소. 고치는 길은 plannerApply(동작 하나)뿐이다
  plannerGet: () => ipcRenderer.invoke('planner:get') as Promise<PlannerResult>,
  plannerApply: (op: PlannerOp) => ipcRenderer.invoke('planner:apply', op) as Promise<PlannerResult>,
  plannerStat: () => ipcRenderer.invoke('planner:stat') as Promise<PlannerStatResult>,
  plannerLog: (limit?: number) => ipcRenderer.invoke('planner:log', limit) as Promise<PlannerLogResult>,
  plannerReveal: () => ipcRenderer.invoke('planner:reveal') as Promise<{ ok: boolean; error?: string }>,
  // 루틴 — Claude 앱의 예약 루틴이 남긴 실행 기록과 확인할 것. 실행은 Claude 앱이 한다
  routinesGet: () => ipcRenderer.invoke('routines:get') as Promise<RoutineResult>,
  routinesStat: () => ipcRenderer.invoke('routines:stat') as Promise<RoutineStatResult>,
  routinesApply: (op: RoutineOp) => ipcRenderer.invoke('routines:apply', op) as Promise<RoutineResult>,
  routinesOpenGuide: (routine: string) => ipcRenderer.invoke('routines:open-guide', routine) as Promise<{ ok: boolean; error?: string }>,
  // Windows에 로그인할 때 앱 켜기
  autoStartGet: () => ipcRenderer.invoke('autostart:get') as Promise<AutoStartStatus>,
  autoStartSet: (on: boolean) => ipcRenderer.invoke('autostart:set', on) as Promise<AutoStartStatus>,
  // Google 달력 — 토큰의 권한 범위 안에서 읽기·쓰기 (일정의 설명은 받지 않는다)
  calendarStatus: () => ipcRenderer.invoke('calendar:status') as Promise<CalendarStatus>,
  calendarList: (req?: { force?: boolean }) => ipcRenderer.invoke('calendar:list', req) as Promise<CalendarListResult>,
  calendarEvents: (req: CalendarEventsRequest) => ipcRenderer.invoke('calendar:events', req) as Promise<CalendarEventsResult>,
  /** 지난번에 읽어 둔 일정 — 앱을 막 켰을 때 새로 읽는 동안 먼저 보인다 */
  calendarLast: (req: CalendarEventsRequest) => ipcRenderer.invoke('calendar:last', req) as Promise<CalendarLastResult>,
  // [확인] — 바뀐 일정을 견주는 기준을 마지막으로 읽은 일정으로 바꾼다
  calendarAck: () => ipcRenderer.invoke('calendar:ack') as Promise<{ ok: boolean }>,
  calendarInsert: (input: EventInput) => ipcRenderer.invoke('calendar:insert', input) as Promise<CalendarWriteResult>,
  calendarPatch: (req: { ref: EventRef; patch: Partial<EventInput> }) =>
    ipcRenderer.invoke('calendar:patch', req) as Promise<CalendarWriteResult>,
  calendarDelete: (ref: EventRef) => ipcRenderer.invoke('calendar:delete', ref) as Promise<CalendarDeleteResult>,
  // Notion — 읽기만 한다. 키는 main에만 저장되고 다시 읽어 오지 않는다(상태만)
  notionStatus: () => ipcRenderer.invoke('notion:status') as Promise<NotionStatus>,
  notionSetKey: (key: string) => ipcRenderer.invoke('notion:key-set', key) as Promise<{ ok: true } | { ok: false; error: string }>,
  notionClearKey: () => ipcRenderer.invoke('notion:key-clear') as Promise<{ ok: boolean }>,
  notionSources: () => ipcRenderer.invoke('notion:sources') as Promise<NotionSourcesResult>,
  notionResolve: (input: string) => ipcRenderer.invoke('notion:resolve', input) as Promise<NotionSourcesResult>,
  notionRecent: (req: NotionRecentRequest) => ipcRenderer.invoke('notion:recent', req) as Promise<NotionRecentResult>,
  notionLast: (req: NotionRecentRequest) => ipcRenderer.invoke('notion:last', req) as Promise<NotionLastResult>,
  // 메일 읽기 — 제목만 조회한 뒤 고른 스레드만 읽는다 (읽기만, 내용은 저장하지 않는다)
  mailStatus: () => ipcRenderer.invoke('mail:status') as Promise<MailStatus>,
  mailSearch: (req: MailSearchRequest) => ipcRenderer.invoke('mail:search', req) as Promise<MailSearchResult>,
  mailThread: (threadId: string) => ipcRenderer.invoke('mail:thread', threadId) as Promise<MailThreadResult>,
  onMenu: (handler: (channel: string) => void) => {
    const events = [
      'menu:new',
      'menu:load-sample',
      'menu:open',
      'menu:save',
      'menu:import-gmail',
      'menu:copy-html',
      'menu:draft',
      'menu:help',
    ] as const;
    const listeners: Array<{ ch: string; fn: () => void }> = [];
    events.forEach((ch) => {
      const fn = () => handler(ch);
      ipcRenderer.on(ch, fn);
      listeners.push({ ch, fn });
    });
    return () => {
      listeners.forEach(({ ch, fn }) => ipcRenderer.removeListener(ch, fn));
    };
  },
};

contextBridge.exposeInMainWorld('reportApi', api);

// 켤 때 미리 읽기 — 이번 실행이 홈으로 열리면, 화면 코드가 뜨기 전에(여기가 가장 이른 때다) main에 알린다.
// main은 그때 달력·Notion을 읽기 시작해 기억해 두고, 홈의 첫 요청은 그것을 받는다(electron/planner.ts).
// "마지막으로 보던 화면"으로 여는 설정이고 그 화면이 홈이 아니면 알리지 않는다 — 쓰지 않을 것을 읽지 않는다.
try {
  if (startsAtHome((key) => window.localStorage.getItem(key))) ipcRenderer.send('planner:warm');
} catch {
  // 저장된 설정을 읽지 못하면 미리 읽지 않는다 — 화면이 평소대로 읽는다
}

export type ReportApi = typeof api;
