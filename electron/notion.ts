/**
 * Notion IPC (main 전용) — 키 보관, DB 찾기, 최근에 바뀐 페이지 읽기(5분 기억)·켤 때 미리 읽기. 호출과 응답 해석은 notion-core.ts.
 * 설계: docs/home-schedule-design.md §19.10
 *
 * - 읽기만 한다. Notion에 쓰는 통로는 없다.
 * - 키는 OS 암호화(safeStorage)로 앱 데이터 폴더의 `notion-key.bin`에 두고 renderer로 돌려주지 않는다(상태만).
 *   어떤 DB를 볼지는 플래너 설정(planner.json)에 있다 — 코드에는 DB 주소·ID를 적지 않는다.
 */
import { ipcMain } from 'electron';
import { encryptionAvailable, makeKeyStore } from './secure-store';
import { listSources, readRecent, resolveSource } from './notion-core';
import { notionRequest } from '../src/planner/remote';
import type { NotionFailure, NotionPage, NotionRecentRequest, NotionRecentResult, NotionSourcesResult, NotionStatus, PlannerSettings } from '../src/planner/types';

/** Notion 연결(통합)의 키 — 새 키는 `ntn_`, 예전 키는 `secret_`로 시작한다 */
const KEY_RE = /^(?:ntn_|secret_)[A-Za-z0-9_-]{20,}$/;
const MEMO_MS = 5 * 60 * 1000;
const MEMO_MAX = 10;
const NO_KEY: NotionFailure = { ok: false, code: 'no-key', message: 'Notion 키가 없습니다 — 설정(F1)의 Notion 칸에서 저장하세요.' };

const memo = new Map<string, { pages: NotionPage[]; failed: string[]; readAt: number }>();
/** 지금 읽고 있는 요청 — 같은 조건으로 겹쳐 들어온 요청(켤 때 미리 읽기 + 화면의 첫 요청)은 이 읽기를 함께 기다린다 */
const flying = new Map<string, Promise<NotionRecentResult>>();
/** 키를 바꾼 횟수 — 바꾸기 전에 시작한 읽기의 결과는 기억하지 않는다 */
let epoch = 0;

const keys = makeKeyStore('notion-key.bin', 'NOTION_TOKEN');

const unknown = (err: unknown): NotionFailure => ({ ok: false, code: 'unknown', message: err instanceof Error ? err.message : '알 수 없는 오류' });

/** 키가 바뀌었다 — 기억해 둔 것과 읽고 있던 것을 버린다 */
function forget(): void {
  memo.clear();
  flying.clear();
  epoch++;
}

/**
 * 최근에 바뀐 페이지 — 5분 안에 같은 조건으로 읽은 것이 있으면 그것을, 같은 조건을 지금 읽는 중이면 그 읽기를 함께 기다린다.
 * `force`([새로 고침])면 기억을 건너뛴다.
 */
async function recent(req: NotionRecentRequest): Promise<NotionRecentResult> {
  try {
    const sources = Array.isArray(req?.sources) ? [...new Set(req.sources.filter((x): x is string => typeof x === 'string' && x.trim() !== ''))].sort() : [];
    const since = String(req?.since ?? '');
    const want: NotionRecentRequest = { sources, since, loose: req?.loose === true };
    const key = `${since}|${want.loose ? 1 : 0}|${sources.join(',')}`;
    const hit = memo.get(key);
    if (!req?.force && hit && Date.now() - hit.readAt < MEMO_MS) return { ok: true, pages: hit.pages, failed: hit.failed, readAt: hit.readAt, fromCache: true };
    const going = flying.get(key);
    if (going) return await going;
    const run: Promise<NotionRecentResult> = fetchRecent(want, key).finally(() => {
      if (flying.get(key) === run) flying.delete(key);
    });
    flying.set(key, run);
    return await run;
  } catch (err) {
    return unknown(err);
  }
}

async function fetchRecent(want: NotionRecentRequest, key: string): Promise<NotionRecentResult> {
  try {
    const startedAt = epoch;
    const token = await keys.resolve();
    if (!token) return NO_KEY;
    const got = await readRecent({ token }, want);
    if (!got.ok) return got;
    const readAt = Date.now();
    if (startedAt === epoch) {
      if (memo.size >= MEMO_MAX) memo.clear();
      memo.set(key, { pages: got.pages, failed: got.failed, readAt });
    }
    return { ok: true, pages: got.pages, failed: got.failed, readAt, fromCache: false };
  } catch (err) {
    return unknown(err);
  }
}

/**
 * 켤 때 미리 읽기 — 화면이 뜨는 동안 읽어 5분 기억에 채워 둔다. 화면의 첫 요청은 그것을 받거나 그 읽기를 함께 기다린다.
 * 요청은 화면과 같은 함수(notionRequest)로 만든다. 키가 없거나 고른 DB가 없으면 부르지 않고, 읽지 못해도 알리지 않는다.
 */
export async function warmNotion(settings: Pick<PlannerSettings, 'notion'>, day: string): Promise<void> {
  try {
    const req = notionRequest(settings, day);
    if (req) await recent(req);
  } catch {
    // 화면이 다시 읽고 안내한다
  }
}

export function registerNotionIpc(): void {
  ipcMain.handle('notion:status', async (): Promise<NotionStatus> => {
    const stored = (await keys.read()) !== null;
    return { connected: stored || keys.env() !== null, stored, encryption: await encryptionAvailable() };
  });

  ipcMain.handle('notion:key-set', async (_evt, raw: unknown): Promise<{ ok: true } | { ok: false; error: string }> => {
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (!KEY_RE.test(key)) return { ok: false, error: 'ntn_ 또는 secret_ 으로 시작하는 Notion 연결 키가 아닙니다.' };
    if (!(await encryptionAvailable())) return { ok: false, error: '이 PC에서는 키를 암호화해 저장할 수 없습니다.' };
    try {
      await keys.write(key);
      forget();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('notion:key-clear', async (): Promise<{ ok: boolean }> => {
    await keys.clear();
    forget();
    return { ok: true };
  });

  /** 이 연결이 볼 수 있는 DB — 연결 확인을 겸한다 */
  ipcMain.handle('notion:sources', async (): Promise<NotionSourcesResult> => {
    try {
      const token = await keys.resolve();
      return token ? await listSources({ token }) : NO_KEY;
    } catch (err) {
      return unknown(err);
    }
  });

  /** 주소로 DB 하나 찾기 — 검색에 나오지 않은 DB를 더할 때 */
  ipcMain.handle('notion:resolve', async (_evt, input: unknown): Promise<NotionSourcesResult> => {
    try {
      const token = await keys.resolve();
      return token ? await resolveSource({ token }, input) : NO_KEY;
    } catch (err) {
      return unknown(err);
    }
  });

  ipcMain.handle('notion:recent', (_evt, req: NotionRecentRequest): Promise<NotionRecentResult> => recent(req));
}
