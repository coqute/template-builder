/**
 * Google 달력 IPC (main 전용) — 연결 상태·달력 목록(5분 기억)·일정 읽기(5분 기억 + 마지막으로 읽은 결과 보관)·쓰기·켤 때 미리 읽기.
 * 호출과 권한 범위 판정은 calendar-core.ts. 설계: docs/home-schedule-design.md §5.4·§8
 *
 * - 토큰을 어디서 받는지는 `access()` 하나만 안다 — 지금은 Gmail 초안과 같은 자격증명이고, 그 파일은 읽기만 한다.
 *   범위 검사는 여기서 한다(gmail/credentials.ts에는 달력 함수를 더하지 않는다).
 * - 마지막으로 읽은 일정은 앱 데이터 폴더의 `calendar-cache.json`에 둔다. 일정의 설명(본문)은 받지도 저장하지도 않는다.
 * - baseline = 사용자가 마지막으로 [확인]한 때의 일정. renderer가 지금 일정과 견줘 바뀐 것을 찾는다.
 * - 앱을 막 켰을 때는 그 파일의 일정을 먼저 보인다(`calendar:last`) — 기억(5분)은 실행이 끝나면 사라지므로, 다시 켜면
 *   토큰을 새로 받고 일정을 읽는 동안(실측 0.9~1.3초) 화면이 비어 있었다. 새로 읽은 것이 오면 화면이 바꾼다.
 * - 일정은 달력 목록을 기다리지 않고 읽는다: 지난번 목록(기억 또는 `calendar-cache.json`)으로 읽기 시작하고 새 목록은 함께 받는다.
 *   같은 조건의 요청이 겹치면(켤 때 미리 읽기 + 화면의 첫 요청) 한 번만 부른다.
 */
import { app, ipcMain } from 'electron';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { writeFileAtomic } from './atomic';
import { CredError, loadGmailCreds } from './gmail/credentials';
import { getAccessToken, OAuthError } from './gmail/oauth';
import {
  calendarScopes,
  createCalendarListMemo,
  deleteEvent,
  hexColor,
  insertEvent,
  listEventsWithList,
  patchEvent,
  type CalendarDeps,
  type CalendarFailure,
  type CalendarScopes,
} from './calendar-core';
import type {
  CalendarDeleteResult,
  CalendarEventsRequest,
  CalendarEventsResult,
  CalendarInfo,
  CalendarLastResult,
  CalendarListResult,
  CalendarStatus,
  CalendarWriteResult,
  EventInput,
  EventRef,
  PlannerSettings,
  RawEvent,
} from '../src/planner/types';
import { calendarRequest } from '../src/planner/remote';

const MEMO_MS = 5 * 60 * 1000;
const MEMO_MAX = 20;
/** 지금 것을 달라는 읽기([새로 고침]·설정 화면)가 다시 써도 되는 목록의 나이 — 같은 새로 고침 안에서 목록을 두 번 부르지 않을 만큼만 */
const FRESH_MS = 10 * 1000;
const NO_READ = '토큰에 Google 달력 일정을 읽는 권한 범위가 없습니다.';
const NO_LIST = '토큰에 Google 달력 목록을 읽는 권한 범위가 없습니다.';
const NO_WRITE = '토큰에 Google 달력 일정을 만들고 고치는 권한 범위가 없습니다.';

/** calendar-cache.json — 마지막으로 읽은 일정과, 사용자가 마지막으로 확인한 때의 일정 */
interface CacheFile {
  /** 읽은 조건 `from|to|달력 목록` */
  key: string;
  readAt: number;
  events: RawEvent[];
  baseline: RawEvent[] | null;
  baselineAt: number | null;
  /** 마지막으로 읽은 달력 목록 — 앱을 막 켰을 때 새 목록을 기다리지 않고 일정을 읽기 시작하는 데 쓴다 */
  calendars?: CalendarInfo[];
  /** 그때 읽은 달력의 ID(고른 달력 + 공휴일 달력) — 켜자마자 보일 때 함께 준다 */
  read?: string[];
}

/** 5분 기억 — 탭을 오갈 때마다 다시 부르지 않게 */
const memo = new Map<string, { events: RawEvent[]; calendars: string[]; readAt: number }>();
/** 지금 읽고 있는 일정 요청 — 같은 조건으로 겹쳐 들어온 요청은 이 읽기를 함께 기다린다 */
const flying = new Map<string, Promise<CalendarEventsResult>>();
/** 일정을 쓴 횟수 — 쓰기 전에 시작한 읽기가 쓴 뒤에 끝나면 그 결과(바뀌기 전 일정)는 기억하지 않는다 */
let epoch = 0;
/** 달력 목록도 5분 기억한다 — 전에는 홈을 열 때마다 다시 불렀다(실측 약 0.4초, v0.24.2) */
const calendarList = createCalendarListMemo();

/** 토큰을 어디서 받는가 — 이 함수만 안다 */
async function access(): Promise<{ scopes: CalendarScopes; deps: CalendarDeps }> {
  const creds = await loadGmailCreds();
  return { scopes: calendarScopes(creds.scope), deps: { getToken: (force) => getAccessToken(creds, force) } };
}

/** 예외 분류 — gmail:create-draft 핸들러와 같게 */
function classify(err: unknown): CalendarFailure {
  if (err instanceof CredError) return { ok: false, code: 'credentials-missing', message: err.message };
  if (err instanceof OAuthError) return { ok: false, code: err.code, message: err.message };
  return { ok: false, code: 'unknown', message: err instanceof Error ? err.message : '알 수 없는 오류' };
}

function cacheFile(): string {
  return path.join(app.getPath('userData'), 'calendar-cache.json');
}

/** 파일에서 읽은 달력 목록 — 모양이 맞는 것만 받는다(손으로 고쳤거나 옛 파일일 수 있다) */
function cleanList(v: unknown): CalendarInfo[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: CalendarInfo[] = [];
  for (const c of v as Array<Partial<CalendarInfo> | null>) {
    if (!c || typeof c.id !== 'string' || !c.id) continue;
    const color = hexColor(c.color);
    out.push({
      id: c.id,
      summary: typeof c.summary === 'string' ? c.summary : '',
      primary: c.primary === true,
      canWrite: c.canWrite === true,
      holiday: c.holiday === true,
      mine: c.mine === true,
      ...(color ? { color } : {}),
    });
  }
  return out.length ? out : undefined;
}

async function readCache(): Promise<CacheFile | null> {
  try {
    const raw = JSON.parse(await fs.readFile(cacheFile(), 'utf8')) as Partial<CacheFile> | null;
    if (!raw || !Array.isArray(raw.events)) return null;
    return {
      key: typeof raw.key === 'string' ? raw.key : '',
      readAt: typeof raw.readAt === 'number' ? raw.readAt : 0,
      events: raw.events,
      baseline: Array.isArray(raw.baseline) ? raw.baseline : null,
      baselineAt: typeof raw.baselineAt === 'number' ? raw.baselineAt : null,
      ...(cleanList(raw.calendars) ? { calendars: cleanList(raw.calendars) } : {}),
      ...(Array.isArray(raw.read) && raw.read.every((x) => typeof x === 'string') ? { read: raw.read } : {}),
    };
  } catch {
    return null; // 없거나 깨진 캐시 — 다시 읽으면 새로 쓴다
  }
}

async function writeCache(cache: CacheFile): Promise<void> {
  await fs.mkdir(path.dirname(cacheFile()), { recursive: true });
  await writeFileAtomic(cacheFile(), JSON.stringify(cache, null, 1), { prefix: '.tb-calendar-' });
}

// 캐시 파일을 읽고 고쳐 쓰는 일은 줄을 세운다 — 일정 읽기와 [확인]이 겹쳐도 한쪽이 지워지지 않게
let cacheChain: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = cacheChain.then(job);
  cacheChain = run.catch(() => undefined);
  return run;
}

/** 실패 결과에 마지막으로 읽은 일정을 붙인다 — 화면은 그것을 "몇 시에 읽은 내용"으로 보여 준다 */
async function withCached(fail: CalendarFailure): Promise<CalendarEventsResult> {
  const cache = await readCache();
  return cache ? { ...fail, cached: { events: cache.events, readAt: cache.readAt } } : fail;
}

/** 쓰기 공통 — 쓰기 범위 확인, 성공하면 5분 기억을 비운다(다음 읽기가 바뀐 일정을 받게) */
async function writing<T extends { ok: boolean }>(run: (deps: CalendarDeps) => Promise<T | CalendarFailure>): Promise<T | CalendarFailure> {
  try {
    const { scopes, deps } = await access();
    if (!scopes.canWrite) return { ok: false, code: 'scope-missing', message: NO_WRITE };
    const result = await run(deps);
    if (result.ok) {
      memo.clear();
      // 쓰기 전에 시작한 읽기에 합류하지 않게 — 다음 요청은 새로 읽는다
      flying.clear();
      epoch++;
      // 보관해 둔 일정도 바뀌기 전 것이다 — 다음에 켤 때 먼저 보이지 않게 조건을 지운다(읽지 못했을 때 보이는 용도로는 남는다)
      void serial(async () => {
        const cache = await readCache();
        if (cache?.key) await writeCache({ ...cache, key: '' });
      }).catch(() => undefined);
    }
    return result;
  } catch (err) {
    return classify(err);
  }
}

/** 요청을 고르게 하고, 읽는 조건(기억·보관의 열쇠)을 만든다 */
function asked(req: CalendarEventsRequest): { want: CalendarEventsRequest; key: string } {
  const calendars = Array.isArray(req?.calendars) ? req.calendars.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];
  const want: CalendarEventsRequest = {
    from: String(req?.from ?? ''),
    to: String(req?.to ?? ''),
    calendars: calendars.length ? calendars : ['primary'],
    ...(req?.holidays === true ? { holidays: true } : {}),
  };
  return { want, key: `${want.from}|${want.to}|${[...new Set(want.calendars)].sort().join(',')}${want.holidays ? '|+holidays' : ''}` };
}

/**
 * 지난번에 읽어 둔 일정 — 같은 조건으로 읽어 보관한 것만 준다(다른 날·다른 달력의 것은 주지 않는다). 부르지 않는다.
 * 연결을 끊었으면 주지 않는다(자격증명과 범위는 파일 읽기뿐이라 매번 본다).
 */
async function lastEvents(req: CalendarEventsRequest): Promise<CalendarLastResult> {
  try {
    const { scopes } = await access();
    if (!scopes.canRead) return null;
    const { key } = asked(req);
    const cache = await readCache();
    if (!cache || !cache.readAt || cache.key !== key) return null;
    return { events: cache.events, ...(cache.read ? { calendars: cache.read } : {}), readAt: cache.readAt, baseline: cache.baseline };
  } catch {
    return null;
  }
}

/**
 * 일정 읽기 — 5분 안에 같은 조건으로 읽은 것이 있으면 그것을, 같은 조건을 지금 읽는 중이면 그 읽기를 함께 기다린다.
 * `force`([새로 고침])면 기억을 건너뛴다.
 */
async function readEvents(req: CalendarEventsRequest): Promise<CalendarEventsResult> {
  try {
    const { want, key } = asked(req);

    const hit = memo.get(key);
    if (!req?.force && hit && Date.now() - hit.readAt < MEMO_MS) {
      return { ok: true, events: hit.events, calendars: hit.calendars, readAt: hit.readAt, fromCache: true, baseline: (await readCache())?.baseline ?? null };
    }
    const going = flying.get(key);
    if (going) return await going;
    const run: Promise<CalendarEventsResult> = fetchEvents(want, key, req?.force === true).finally(() => {
      if (flying.get(key) === run) flying.delete(key);
    });
    flying.set(key, run);
    return await run;
  } catch (err) {
    return withCached(classify(err));
  }
}

async function fetchEvents(want: CalendarEventsRequest, key: string, force: boolean): Promise<CalendarEventsResult> {
  try {
    const startedAt = epoch;
    const { scopes, deps } = await access();
    if (!scopes.canRead) return await withCached({ ok: false, code: 'scope-missing', message: NO_READ });
    // 달력 목록(쓸 수 있는지·공휴일 달력·색)을 기다리지 않는다 — 지난번 목록으로 읽기 시작하고 새 목록은 함께 받는다.
    // 목록을 읽을 권한이 없으면 목록 없이 읽는다(본인 달력만 쓸 수 있는 것으로 본다).
    const got = await listEventsWithList(
      deps,
      want,
      scopes.canList ? { known: calendarList.peek() ?? (await readCache())?.calendars, readList: () => calendarList.get(deps, force ? FRESH_MS : MEMO_MS) } : {},
    );
    if (!got.ok) return await withCached(got);

    const readAt = Date.now();
    // 읽는 사이에 일정을 썼으면 이 결과는 바뀌기 전 것일 수 있다 — 돌려주기만 하고 기억·보관하지 않는다
    if (startedAt !== epoch) {
      return { ok: true, events: got.events, calendars: got.calendars, readAt, fromCache: false, baseline: (await readCache())?.baseline ?? null };
    }
    if (memo.size >= MEMO_MAX) memo.clear();
    memo.set(key, { events: got.events, calendars: got.calendars, readAt });
    const list = calendarList.peek();
    // 처음 읽었으면 지금 일정이 견줄 기준이 된다(응답의 baseline은 null) — 그 뒤로는 [확인]할 때만 기준이 바뀐다
    const baseline = await serial(async () => {
      const prev = await readCache();
      const kept = prev?.baseline ?? null;
      const calendars = list ?? prev?.calendars;
      await writeCache({
        key,
        readAt,
        events: got.events,
        baseline: kept ?? got.events,
        baselineAt: kept ? (prev?.baselineAt ?? readAt) : readAt,
        ...(calendars ? { calendars } : {}),
        read: got.calendars,
      }).catch(
        () => undefined, // 캐시를 못 써도 읽은 일정은 돌려준다
      );
      return kept;
    });
    return { ok: true, events: got.events, calendars: got.calendars, readAt, fromCache: false, baseline };
  } catch (err) {
    return withCached(classify(err));
  }
}

/**
 * 켤 때 미리 읽기 — 화면이 뜨는 동안(실측 약 0.8초) 일정을 읽어 5분 기억에 채워 둔다.
 * 화면의 첫 요청은 기억해 둔 것을 받거나, 아직 읽는 중이면 그 읽기를 함께 기다린다.
 * 요청은 화면과 같은 함수(calendarRequest)로 만든다. 읽지 못해도 알리지 않는다 — 화면이 다시 읽고 안내한다.
 */
export async function warmCalendar(settings: Pick<PlannerSettings, 'calendars' | 'holidays'>, day: string): Promise<void> {
  try {
    const { scopes } = await access();
    if (!scopes.canRead) return;
    await readEvents(calendarRequest(settings, day, scopes.canList));
  } catch {
    // 자격증명이 없다 — 화면이 연결 안내를 보인다
  }
}

export function registerCalendarIpc(): void {
  ipcMain.handle('calendar:status', async (): Promise<CalendarStatus> => {
    try {
      const { scopes } = await access();
      if (scopes.canRead) return { connected: true, ...scopes };
      return { connected: false, ...scopes, reason: 'scope-missing', message: NO_READ };
    } catch (err) {
      const message = err instanceof Error ? err.message : '알 수 없는 오류';
      return { connected: false, canRead: false, canList: false, canWrite: false, reason: 'credentials-missing', message };
    }
  });

  /** 달력 목록 — 5분 안에 읽은 것이 있으면 그것을 준다. `force`(설정 화면·[새로 고침])면 지금 것을 읽는다 */
  ipcMain.handle('calendar:list', async (_evt, req?: { force?: boolean }): Promise<CalendarListResult> => {
    try {
      // 자격증명과 범위는 매번 본다(파일 읽기뿐이다) — 연결을 끊었는데 기억해 둔 목록이 나오지 않게
      const { scopes, deps } = await access();
      if (!scopes.canList) return { ok: false, code: 'scope-missing', message: NO_LIST };
      return await calendarList.get(deps, req?.force === true ? FRESH_MS : MEMO_MS);
    } catch (err) {
      return classify(err);
    }
  });

  ipcMain.handle('calendar:events', (_evt, req: CalendarEventsRequest): Promise<CalendarEventsResult> => readEvents(req));

  /** 지난번에 읽어 둔 일정 — 앱을 막 켰을 때 화면이 먼저 보인다 */
  ipcMain.handle('calendar:last', (_evt, req: CalendarEventsRequest): Promise<CalendarLastResult> => lastEvents(req));

  /** [확인] — 견줄 기준을 마지막으로 읽은 일정으로 바꾼다 */
  ipcMain.handle('calendar:ack', async (): Promise<{ ok: boolean }> => {
    try {
      return await serial(async () => {
        const cache = await readCache();
        if (!cache) return { ok: false };
        await writeCache({ ...cache, baseline: cache.events, baselineAt: Date.now() });
        return { ok: true };
      });
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('calendar:insert', (_evt, input: EventInput): Promise<CalendarWriteResult> => writing((deps) => insertEvent(deps, input)));

  ipcMain.handle(
    'calendar:patch',
    (_evt, req: { ref: EventRef; patch: Partial<EventInput> }): Promise<CalendarWriteResult> => writing((deps) => patchEvent(deps, req?.ref, req?.patch)),
  );

  ipcMain.handle('calendar:delete', (_evt, ref: EventRef): Promise<CalendarDeleteResult> => writing((deps) => deleteEvent(deps, ref)));
}
