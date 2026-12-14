// @vitest-environment node
/**
 * 외부 읽기를 빠르게 (v0.30.3) — main의 통로에서:
 * 일정 읽기가 달력 목록을 기다리지 않는 것, 같은 조건으로 겹친 요청을 한 번만 부르는 것, 켤 때 미리 읽기(planner:warm),
 * 일정을 쓴 뒤에 쓰기 전의 읽기를 기억하지 않는 것. 그리고 화면과 main이 같은 요청을 만드는 것(src/planner/remote.ts).
 * Electron·자격증명·토큰·Notion 호출은 가짜로 대신하고, Google 달력은 가짜 fetch가 답한다. 값은 모두 합성이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyToStore } from '../electron/planner-store';
import { DOC_TYPE_KEY, START_KEY, startsAtHome } from '../src/lib/startMode';
import { todayIso } from '../src/planner/dates';
import { DEFAULT_SETTINGS } from '../src/planner/ops';
import { calendarRequest, notionRequest } from '../src/planner/remote';
import type { CalendarEventsResult, CalendarLastResult, NotionLastResult, NotionRecentResult, PlannerSettings } from '../src/planner/types';
import { allowSlowDisk, removeDir } from './disk';

allowSlowDisk();

type Handler = (evt: unknown, ...args: unknown[]) => unknown;

const mocks = vi.hoisted(() => ({
  userData: '',
  handlers: new Map<string, (evt: unknown, ...args: unknown[]) => unknown>(),
  listeners: new Map<string, (evt: unknown, ...args: unknown[]) => unknown>(),
  scope: '',
  notionKey: 'ntn_fake' as string | null,
  readRecent: (async () => ({ ok: true, pages: [], failed: [] })) as (...args: unknown[]) => Promise<unknown>,
}));

vi.mock('electron', () => ({
  app: { getPath: () => mocks.userData },
  ipcMain: {
    handle: (channel: string, fn: Handler) => void mocks.handlers.set(channel, fn),
    on: (channel: string, fn: Handler) => void mocks.listeners.set(channel, fn),
  },
  shell: {},
  safeStorage: {},
}));
vi.mock('../electron/gmail/credentials', () => ({
  CredError: class CredError extends Error {},
  loadGmailCreds: async () => ({ clientId: 'c', clientSecret: 's', refreshToken: 'r', tokenUri: 'https://oauth.example/token', scope: mocks.scope }),
}));
vi.mock('../electron/gmail/oauth', () => ({
  OAuthError: class OAuthError extends Error {
    code = 'network';
  },
  getAccessToken: async () => 'tok',
}));
vi.mock('../electron/secure-store', () => ({
  encryptionAvailable: async () => true,
  makeKeyStore: () => ({ read: async () => mocks.notionKey, env: () => null, resolve: async () => mocks.notionKey, write: async () => undefined, clear: async () => undefined }),
}));
vi.mock('../electron/notion-core', () => ({
  listSources: vi.fn(),
  resolveSource: vi.fn(),
  readRecent: (...args: unknown[]) => mocks.readRecent(...args),
}));

const ME = 'me@example.com';
const TEAM = 'damdang-a@example.com';
const HOLIDAY = 'xx.sample#holiday';
const LIST = [
  { id: ME, summary: '홍길동', primary: true, accessRole: 'owner' },
  { id: TEAM, summary: '담당A', accessRole: 'reader' },
  { id: HOLIDAY, summary: '휴일', accessRole: 'reader' },
];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** 붙잡아 둘 수 있는 문 — hold()한 뒤의 응답은 open()할 때까지 기다린다 */
function gate() {
  let waiting: Promise<void> | null = null;
  let release: () => void = () => undefined;
  return {
    hold: () => {
      waiting = new Promise<void>((r) => (release = r));
    },
    open: () => {
      release();
      waiting = null;
    },
    pass: async () => {
      if (waiting) await waiting;
    },
  };
}

/** 가짜 Google 달력 — 부른 것을 'list' 또는 달력 ID로 적는다 */
function google() {
  const calls: string[] = [];
  const list = gate();
  const events = gate();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/calendarList')) {
        calls.push('list');
        await list.pass();
        return json({ items: LIST });
      }
      const id = decodeURIComponent(url.pathname.split('/')[4] ?? '');
      if (init.method === 'POST') {
        calls.push(`write:${id}`);
        return json({ id: 'new1', summary: '새 일정', start: { date: '2026-12-26' }, end: { date: '2026-12-27' }, status: 'confirmed' });
      }
      calls.push(id);
      await events.pass();
      return json({ items: [{ id: `e-${id}`, start: { date: '2026-12-25' }, end: { date: '2026-12-26' } }] });
    }),
  );
  return { calls, list, events, count: (what: string) => calls.filter((c) => c === what).length };
}

let tmp = '';
const call = <T>(channel: string, ...args: unknown[]) => mocks.handlers.get(channel)!(null, ...args) as Promise<T>;
const emit = (channel: string) => void mocks.listeners.get(channel)!(null);

/** 앱을 새로 켠 것처럼 — main의 기억(메모리)은 비고, 앱 데이터 폴더의 파일은 남는다 */
async function boot(): Promise<void> {
  vi.resetModules();
  mocks.handlers.clear();
  mocks.listeners.clear();
  const [{ registerCalendarIpc }, { registerNotionIpc }, { registerPlannerIpc }] = await Promise.all([import('../electron/calendar'), import('../electron/notion'), import('../electron/planner')]);
  registerCalendarIpc();
  registerNotionIpc();
  registerPlannerIpc();
}

const SETTINGS: PlannerSettings = {
  ...DEFAULT_SETTINGS,
  calendars: ['primary', TEAM],
  holidays: true,
  notion: { sources: [{ id: 'ds-support', name: '지원 기록', url: '' }], meetings: 'ds-meeting', loose: false },
};
const REQ = calendarRequest(SETTINGS, todayIso(), true);
const ALL = ['primary', TEAM, HOLIDAY];

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'tb-warm-'));
  mocks.userData = path.join(tmp, 'userData');
  await mkdir(mocks.userData, { recursive: true });
  process.env.TB_PLANNER_DIR = path.join(tmp, 'store');
  mocks.scope = '';
  mocks.notionKey = 'ntn_fake';
  mocks.readRecent = async () => ({ ok: true, pages: [], failed: [] });
  await applyToStore(process.env.TB_PLANNER_DIR, { type: 'settings', patch: { calendars: SETTINGS.calendars, holidays: true, notion: SETTINGS.notion } }, 'app');
});

afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.TB_PLANNER_DIR;
  await removeDir(tmp);
});

describe('화면과 main이 만드는 요청은 같다 (remote.ts · startMode.ts)', () => {
  it('달력 — 지난주 월요일부터 4주 뒤까지, 고른 달력, 공휴일은 켜 두었고 목록을 읽을 수 있을 때만', () => {
    // 2026-12-04는 금요일 — 그 주 월요일은 11-30, 지난주 월요일은 11-23
    expect(calendarRequest(SETTINGS, '2026-12-04', true)).toEqual({ from: '2026-11-23', to: '2027-01-01', calendars: ['primary', TEAM], holidays: true });
    expect(calendarRequest(SETTINGS, '2026-12-04', false).holidays).toBe(false);
    expect(calendarRequest({ ...SETTINGS, holidays: false }, '2026-12-04', true).holidays).toBe(false);
  });

  it('Notion — 홈에 보일 DB와 회의록 DB, 지난주 월요일 0시 이후. 고른 DB가 없으면 부르지 않는다', () => {
    expect(notionRequest(SETTINGS, '2026-12-04')).toEqual({ sources: ['ds-support', 'ds-meeting'], since: new Date(2026, 10, 23).toISOString(), loose: false });
    expect(notionRequest({ notion: { sources: [], meetings: '', loose: true } }, '2026-12-04')).toBeNull();
  });

  it('홈으로 여는 실행인가 — 기본은 늘 홈, "마지막으로 보던 화면"이면 그 화면이 홈이거나 없을 때만', () => {
    const stored = (o: Record<string, string>) => (key: string) => o[key] ?? null;
    expect(startsAtHome(stored({}))).toBe(true);
    expect(startsAtHome(stored({ [DOC_TYPE_KEY]: 'worklog' }))).toBe(true); // 기본 — 마지막 화면과 무관하게 홈
    expect(startsAtHome(stored({ [START_KEY]: 'last', [DOC_TYPE_KEY]: 'worklog' }))).toBe(false);
    expect(startsAtHome(stored({ [START_KEY]: 'last', [DOC_TYPE_KEY]: 'home' }))).toBe(true);
    expect(startsAtHome(stored({ [START_KEY]: 'last' }))).toBe(true);
  });
});

describe('calendar:events — 목록을 기다리지 않는다 · 겹친 요청은 한 번만', () => {
  it('처음에는 목록부터 읽고 그 목록을 남긴다. 다음에 켰을 때는 남겨 둔 목록으로 바로 일정을 읽는다', async () => {
    const first = google();
    await boot();
    const a = await call<CalendarEventsResult>('calendar:events', REQ);
    expect(a).toMatchObject({ ok: true, calendars: ALL, fromCache: false });
    expect(first.calls[0]).toBe('list'); // 공휴일 달력의 ID를 몰라 목록이 먼저다
    const saved = JSON.parse(await readFile(path.join(mocks.userData, 'calendar-cache.json'), 'utf8')) as { calendars?: Array<{ id: string; holiday: boolean }> };
    expect(saved.calendars?.map((c) => [c.id, c.holiday])).toEqual([
      [ME, false],
      [TEAM, false],
      [HOLIDAY, true],
    ]);

    // 앱을 다시 켰다 — 목록 응답이 오지 않아도 공휴일 달력까지 일정을 부른다
    const second = google();
    second.list.hold();
    await boot();
    const reading = call<CalendarEventsResult>('calendar:events', REQ);
    await vi.waitFor(() => expect(ALL.every((id) => second.count(id) === 1)).toBe(true));
    second.list.open();
    expect(await reading).toMatchObject({ ok: true, calendars: ALL });
    expect(second.calls).toHaveLength(4); // 목록 1 + 일정 3 — 목록이 그대로라 다시 읽지 않았다
  });

  it('같은 조건으로 겹쳐 들어온 요청은 한 번만 부르고, 끝난 뒤에는 기억해 둔 것을 준다', async () => {
    const g = google();
    g.events.hold();
    await boot();
    const one = call<CalendarEventsResult>('calendar:events', REQ);
    const two = call<CalendarEventsResult>('calendar:events', REQ);
    await vi.waitFor(() => expect(g.count('primary')).toBe(1));
    g.events.open();
    const [a, b] = await Promise.all([one, two]);
    expect(a.ok && b.ok && a.readAt === b.readAt).toBe(true);
    expect(g.count('list')).toBe(1);
    expect(ALL.map((id) => g.count(id))).toEqual([1, 1, 1]);
    expect(await call<CalendarEventsResult>('calendar:events', REQ)).toMatchObject({ ok: true, fromCache: true, calendars: ALL });
    expect(g.calls).toHaveLength(4);
  });

  it('일정을 쓴 뒤에는 쓰기 전에 시작한 읽기를 기억하지 않는다 — 다음 읽기는 새로 부른다', async () => {
    const g = google();
    await boot();
    await call('calendar:events', REQ); // 목록을 기억해 둔다
    g.events.hold();
    const before = call<CalendarEventsResult>('calendar:events', { ...REQ, force: true });
    await vi.waitFor(() => expect(g.count('primary')).toBe(2));
    expect(await call('calendar:insert', { summary: '새 일정', allDay: true, start: '2026-12-26', end: '2026-12-26' })).toMatchObject({ ok: true });
    g.events.open();
    expect(await before).toMatchObject({ ok: true, fromCache: false });
    const after = await call<CalendarEventsResult>('calendar:events', REQ);
    expect(after).toMatchObject({ ok: true, fromCache: false }); // 쓰기 전 읽기를 기억했다면 fromCache였을 것이다
    expect(g.count('primary')).toBe(3);
  });

  it('일정을 읽을 권한이 없으면 부르지 않는다', async () => {
    const g = google();
    mocks.scope = 'https://www.googleapis.com/auth/gmail.modify';
    await boot();
    expect(await call('calendar:events', REQ)).toMatchObject({ ok: false, code: 'scope-missing' });
    expect(g.calls).toHaveLength(0);
  });
});

describe('planner:warm — 켤 때 미리 읽기', () => {
  it('홈이 읽을 달력·Notion을 미리 읽어 기억에 채운다 — 화면의 같은 요청은 다시 부르지 않는다', async () => {
    const g = google();
    const readRecent = vi.fn(async () => ({ ok: true, pages: [], failed: [] }));
    mocks.readRecent = readRecent;
    await boot();
    emit('planner:warm');
    // 화면이 뜬 뒤의 첫 요청 — 미리 읽기가 아직 읽는 중이면 그 읽기를 함께 기다린다
    const cal = await call<CalendarEventsResult>('calendar:events', REQ);
    const notion = await call<NotionRecentResult>('notion:recent', notionRequest(SETTINGS, todayIso()));
    expect(cal).toMatchObject({ ok: true, calendars: ALL });
    expect(notion).toMatchObject({ ok: true });
    expect(g.count('list')).toBe(1);
    expect(ALL.map((id) => g.count(id))).toEqual([1, 1, 1]);
    expect(readRecent).toHaveBeenCalledTimes(1);
    expect(readRecent.mock.calls[0]).toMatchObject([{ token: 'ntn_fake' }, { sources: ['ds-meeting', 'ds-support'], loose: false }]);
    // 다시 물으면 기억해 둔 것
    expect(await call<CalendarEventsResult>('calendar:events', REQ)).toMatchObject({ ok: true, fromCache: true });
    expect(await call<NotionRecentResult>('notion:recent', notionRequest(SETTINGS, todayIso()))).toMatchObject({ ok: true, fromCache: true });
  });

  it('실행마다 한 번만 한다 — 창을 다시 읽어도 또 부르지 않는다', async () => {
    const g = google();
    const readRecent = vi.fn(async () => ({ ok: true, pages: [], failed: [] }));
    mocks.readRecent = readRecent;
    await boot();
    emit('planner:warm');
    await call('calendar:events', REQ);
    await vi.waitFor(() => expect(readRecent).toHaveBeenCalledTimes(1));
    emit('planner:warm');
    await call('calendar:events', { ...REQ, force: true }); // 뒤따르는 일을 끝까지 기다린다
    expect(g.count('list')).toBeLessThanOrEqual(2);
    expect(g.count('primary')).toBe(2); // 미리 읽기 1 + 방금의 새로 고침 1 — 두 번째 신호는 부르지 않았다
    expect(readRecent).toHaveBeenCalledTimes(1);
  });

  it('연결이 없거나 읽을 것이 없으면 부르지 않는다', async () => {
    const g = google();
    const readRecent = vi.fn(async () => ({ ok: true, pages: [], failed: [] }));
    mocks.readRecent = readRecent;
    mocks.scope = 'https://www.googleapis.com/auth/gmail.modify'; // 달력 권한이 없다
    mocks.notionKey = null; // Notion 키가 없다
    await boot();
    emit('planner:warm');
    expect(await call('notion:recent', notionRequest(SETTINGS, todayIso()))).toMatchObject({ ok: false, code: 'no-key' });
    expect(g.calls).toHaveLength(0);
    expect(readRecent).not.toHaveBeenCalled();
  });
});

describe('calendar:last · notion:last — 다시 켰을 때 지난번에 읽어 둔 것 (v0.34.4)', () => {
  const NOTION_REQ = notionRequest(SETTINGS, todayIso());
  const PAGE = { id: 'p1', sourceId: 'ds-support', title: '합성 지원 기록', createdAt: '2026-12-01T01:00:00.000Z', editedAt: '2026-12-01T02:00:00.000Z', url: 'https://www.notion.so/p1' };
  const notionCache = () => readFile(path.join(mocks.userData, 'notion-cache.json'), 'utf8');

  it('달력 — 읽은 적이 없으면 없다. 읽고 나서 다시 켜면 부르지 않고 그 일정을 준다', async () => {
    const g = google();
    await boot();
    expect(await call('calendar:last', REQ)).toBeNull();
    const read = await call<CalendarEventsResult>('calendar:events', REQ);
    if (!read.ok) throw new Error('읽지 못했다');

    await boot(); // 다시 켰다 — 기억은 비고 파일은 남았다
    const before = g.calls.length;
    const last = await call<CalendarLastResult>('calendar:last', REQ);
    expect(last).toMatchObject({ events: read.events, calendars: ALL, readAt: read.readAt });
    expect(g.calls.length).toBe(before); // 부르지 않았다
  });

  it('달력 — 다른 조건(다른 달력·다른 기간)으로 읽어 둔 것은 주지 않는다', async () => {
    google();
    await boot();
    await call('calendar:events', REQ);
    await boot();
    expect(await call('calendar:last', { ...REQ, calendars: ['primary'] })).toBeNull();
    expect(await call('calendar:last', { ...REQ, to: '2099-01-01' })).toBeNull();
    expect(await call('calendar:last', { ...REQ, holidays: false })).toBeNull();
    expect(await call('calendar:last', REQ)).not.toBeNull();
  });

  it('달력 — 일정을 쓴 뒤에 다시 읽지 못하고 껐으면, 바뀌기 전의 일정을 먼저 보이지 않는다', async () => {
    google();
    await boot();
    await call('calendar:events', REQ);
    expect(await call('calendar:insert', { summary: '새 일정', allDay: true, start: '2026-12-26', end: '2026-12-26' })).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(JSON.parse(await readFile(path.join(mocks.userData, 'calendar-cache.json'), 'utf8')).key).toBe(''));
    await boot();
    expect(await call('calendar:last', REQ)).toBeNull();
    // 다시 읽으면 그때부터는 준다
    await call('calendar:events', REQ);
    await boot();
    expect(await call('calendar:last', REQ)).not.toBeNull();
  });

  it('달력 — 연결을 끊었으면(읽을 권한이 없으면) 남아 있는 파일을 주지 않는다', async () => {
    google();
    await boot();
    await call('calendar:events', REQ);
    mocks.scope = 'https://www.googleapis.com/auth/gmail.modify';
    await boot();
    expect(await call('calendar:last', REQ)).toBeNull();
  });

  it('Notion — 읽은 것을 파일에 남기고, 다시 켜면 부르지 않고 그것을 준다. 다른 조건이면 주지 않는다', async () => {
    const readRecent = vi.fn(async () => ({ ok: true, pages: [PAGE], failed: ['ds-meeting'] }));
    mocks.readRecent = readRecent;
    await boot();
    expect(await call('notion:last', NOTION_REQ)).toBeNull();
    const read = await call<NotionRecentResult>('notion:recent', NOTION_REQ);
    if (!read.ok) throw new Error('읽지 못했다');
    await vi.waitFor(async () => expect(JSON.parse(await notionCache()).readAt).toBe(read.readAt));

    await boot();
    expect(await call<NotionLastResult>('notion:last', NOTION_REQ)).toEqual({ pages: [PAGE], failed: ['ds-meeting'], readAt: read.readAt });
    expect(await call('notion:last', { ...NOTION_REQ, sources: ['ds-support'] })).toBeNull();
    expect(readRecent).toHaveBeenCalledTimes(1);
  });

  it('Notion — 키를 지우거나 바꾸면 남겨 둔 목록도 지운다. 키가 없으면 주지 않는다', async () => {
    mocks.readRecent = async () => ({ ok: true, pages: [PAGE], failed: [] });
    await boot();
    await call('notion:recent', NOTION_REQ);
    await vi.waitFor(async () => expect(JSON.parse(await notionCache()).pages).toHaveLength(1));
    mocks.notionKey = null;
    expect(await call('notion:last', NOTION_REQ)).toBeNull(); // 파일은 있어도 키가 없다
    mocks.notionKey = 'ntn_fake';
    expect(await call('notion:last', NOTION_REQ)).not.toBeNull();

    await call('notion:key-clear');
    expect(await call('notion:last', NOTION_REQ)).toBeNull();
    await expect(notionCache()).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('notion:recent — 겹친 요청은 한 번만', () => {
  it('같은 조건을 읽는 중이면 그 읽기를 함께 기다린다', async () => {
    const held = gate();
    held.hold();
    const readRecent = vi.fn(async () => {
      await held.pass();
      return { ok: true, pages: [], failed: [] };
    });
    mocks.readRecent = readRecent;
    await boot();
    const req = notionRequest(SETTINGS, todayIso());
    const one = call<NotionRecentResult>('notion:recent', req);
    const two = call<NotionRecentResult>('notion:recent', req);
    await vi.waitFor(() => expect(readRecent).toHaveBeenCalledTimes(1));
    held.open();
    const [a, b] = await Promise.all([one, two]);
    expect(a.ok && b.ok && a.readAt === b.readAt).toBe(true);
    expect(readRecent).toHaveBeenCalledTimes(1);
  });
});
