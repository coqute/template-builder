/**
 * 붙인 폴더 읽기의 알맹이 — fs만 쓴다(Electron이 없어 테스트가 임시 폴더로 부른다).
 *
 * - 읽기만 한다. 만들기·지우기·옮기기는 여기에 없다.
 * - 화면이 준 상대 경로는 붙인 폴더 밖으로 나가지 못한다(`..`·다른 드라이브·절대 경로를 막는다).
 * - 숨김 파일(점으로 시작)·Office 임시 파일(~$)·바로 가기는 보이지 않는다.
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { FolderEntry, FolderRoot } from './folders-types';

/** 붙일 수 있는 폴더 수 */
export const MAX_ROOTS = 12;
/** 한 층에 보이는 항목 수 — 넘으면 줄이고 몇 개가 더 있는지 알린다 */
export const MAX_ENTRIES = 500;
const COUNT_PARALLEL = 8;

const SYSTEM_NAMES = /^(desktop\.ini|thumbs\.db)$/i;
/** 누르면 프로그램이 도는 파일 — 앱에서 열지 않는다(탐색기에서 보기만) */
const RUNNABLE = /\.(exe|com|bat|cmd|msi|msp|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|scr|pif|reg|hta|cpl|jar|lnk|url|appref-ms|application)$/i;

export function hiddenName(name: string): boolean {
  return name.startsWith('.') || name.startsWith('~$') || SYSTEM_NAMES.test(name);
}

export function runnableName(name: string): boolean {
  return RUNNABLE.test(name);
}

const sameKey = (p: string) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();

/** 설정에서 읽은 붙인 폴더 목록 다듬기 — 전체 경로만, 같은 폴더는 한 번만, 정해진 수까지 */
export function cleanAttached(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (typeof x !== 'string' || !x.trim() || !path.isAbsolute(x)) continue;
    const key = sameKey(x);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(path.resolve(x));
    if (out.length >= MAX_ROOTS) break;
  }
  return out;
}

/** 붙인 목록에 하나 더하기 — 이미 있거나 꽉 찼으면 까닭을 던진다 */
export function addAttached(list: readonly string[], dir: string): string[] {
  const key = sameKey(dir);
  if (list.some((p) => sameKey(p) === key)) throw new Error('이미 붙인 폴더입니다.');
  if (list.length >= MAX_ROOTS) throw new Error(`폴더는 ${MAX_ROOTS}개까지 붙일 수 있습니다 — 쓰지 않는 폴더를 뗀 뒤 다시 해 보세요.`);
  return [...list, path.resolve(dir)];
}

export function removeAttached(list: readonly string[], dir: string): string[] {
  const key = sameKey(dir);
  return list.filter((p) => sameKey(p) !== key);
}

async function exists(dir: string): Promise<boolean> {
  try {
    return (await fs.stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/** 작업일지 폴더 안(또는 그 폴더 자체)이면 거기서의 상대 경로, 밖이면 undefined */
function relInWork(workRoot: string, dir: string): string | undefined {
  if (!workRoot) return undefined;
  const back = path.relative(path.resolve(workRoot), path.resolve(dir));
  if (back === '..' || back.startsWith(`..${path.sep}`) || path.isAbsolute(back)) return undefined;
  return back.split(path.sep).filter(Boolean).join('/');
}

/**
 * 사이드바에 보일 폴더들 — 붙인 순서 그대로.
 * 작업일지 폴더는 스스로 넣지 않는다(v0.33.0) — 그 안의 일지는 작업일지 화면이 이미 보여 준다.
 * 붙인 폴더가 작업일지 폴더 안에 있으면 그 자리를 달아 준다(`workRel`) — 그 안의 일지를 작업일지 화면에서 열 수 있게.
 */
export async function buildRoots(workRoot: string, attached: readonly string[]): Promise<FolderRoot[]> {
  const out: FolderRoot[] = attached.map((p) => {
    const workRel = relInWork(workRoot, p);
    return { id: p, name: path.basename(p) || p, path: p, ...(workRel === undefined ? {} : { workRel }) };
  });
  await Promise.all(
    out.map(async (r) => {
      if (!(await exists(r.path))) r.missing = true;
    }),
  );
  return out;
}

/** 붙인 폴더 안의 실제 경로 — 밖으로 나가면 던진다 */
export function resolveInside(rootPath: string, rel: unknown): string {
  if (typeof rel !== 'string') throw new Error('경로가 올바르지 않습니다.');
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.' || /[:*?"<>|]/.test(p))) throw new Error('붙인 폴더 밖은 열 수 없습니다.');
  const abs = path.resolve(rootPath, ...parts);
  const back = path.relative(rootPath, abs);
  if (back.startsWith('..') || path.isAbsolute(back)) throw new Error('붙인 폴더 밖은 열 수 없습니다.');
  return abs;
}

async function mapLimit<T, R>(list: readonly T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(list.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, list.length) }, async () => {
      while (next < list.length) {
        const i = next++;
        out[i] = await fn(list[i]);
      }
    }),
  );
  return out;
}

const byName = (a: string, b: string) => a.localeCompare(b, 'ko', { numeric: true, sensitivity: 'base' });

/**
 * 폴더의 한 층 — 폴더 먼저, 그다음 파일(이름순). 폴더에는 안에 보이는 항목 수를 단다.
 * 숨김·임시·바로 가기(symlink·junction)는 뺀다.
 */
export async function listDir(dir: string): Promise<{ entries: FolderEntry[]; more: number }> {
  const raw = await fs.readdir(dir, { withFileTypes: true });
  const shown = raw.filter((e) => !hiddenName(e.name) && (e.isDirectory() || e.isFile()));
  const dirs = shown.filter((e) => e.isDirectory()).map((e) => e.name).sort(byName);
  const files = shown.filter((e) => e.isFile()).map((e) => e.name).sort(byName);
  const names: Array<{ name: string; dir: boolean }> = [...dirs.map((name) => ({ name, dir: true })), ...files.map((name) => ({ name, dir: false }))];
  const kept = names.slice(0, MAX_ENTRIES);
  const entries = await mapLimit(kept, COUNT_PARALLEL, async (e): Promise<FolderEntry> => {
    if (!e.dir) return e;
    try {
      const inner = await fs.readdir(path.join(dir, e.name), { withFileTypes: true });
      return { ...e, count: inner.filter((x) => !hiddenName(x.name) && (x.isDirectory() || x.isFile())).length };
    } catch {
      return e; // 읽지 못한 폴더 — 수 없이 보인다
    }
  });
  return { entries, more: names.length - kept.length };
}
