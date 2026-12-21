/**
 * 작업일지 폴더의 이름 바꾸기 — 작업일지 폴더 바로 아래의 일지 폴더 하나 (fs만 쓴다 — Electron이 없어 테스트가 임시 폴더로 부른다).
 * 고객사가 늘면서 고객사 일지 폴더의 이름을 특정 고객사 이름에서 `고객사 작업`으로 바꿀 때 쓴다(v0.30.0).
 * 홈의 할 일·일정 이음이 가리키는 폴더 이름은 부르는 쪽(worklog.ts)이 함께 옮긴다.
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { FORBIDDEN_NAME_CHARS } from './worklog-types';

/** 지난 주간보고 .md를 두는 폴더 — 일지 폴더로 쓰지 않는다 */
export const WEEKLY_DIR_NAME = '주간보고서';
export const MAX_FOLDER_CHARS = 60;

/** 주간보고 .md 하나 — 이름과 자리, 고친 때 */
export interface WeeklyFileEntry {
  name: string;
  path: string;
  mtimeMs: number;
}

/**
 * 주간보고를 두는 폴더들의 .md 파일 — 이름과 고친 때만 본다(글은 읽지 않는다). 가장 최근에 고친 것이 앞이다.
 * 없는 폴더는 건너뛴다. 너무 큰 파일(주간보고가 아닌 것)은 뺀다. 같은 파일이 두 폴더 이름으로 잡히면 하나로 친다.
 */
export async function listWeeklyFiles(dirs: readonly string[], maxBytes = 512 * 1024): Promise<WeeklyFileEntry[]> {
  const found = new Map<string, WeeklyFileEntry>();
  for (const dir of dirs) {
    try {
      for (const name of await fs.readdir(dir)) {
        if (!name.toLowerCase().endsWith('.md')) continue;
        const file = path.join(dir, name);
        const st = await fs.stat(file);
        if (st.isFile() && st.size < maxBytes) found.set(file.toLowerCase(), { name, path: file, mtimeMs: st.mtimeMs });
      }
    } catch {
      // 없는 폴더
    }
  }
  return [...found.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
}
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** 폴더 이름 다듬기 — 작업일지 폴더 바로 아래에 둘 수 있는 이름 하나만 받는다. 안 되는 이름은 까닭을 던진다 */
export function cleanFolderName(raw: unknown): string {
  const name = (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('폴더 이름을 입력하세요.');
  if (new RegExp(FORBIDDEN_NAME_CHARS.source).test(name) || [...name].some((c) => c.charCodeAt(0) < 32)) {
    throw new Error('폴더 이름에 \\ / : * ? " < > | 는 쓸 수 없습니다.');
  }
  if (name.startsWith('.') || name.endsWith('.')) throw new Error('폴더 이름은 점(.)으로 시작하거나 끝날 수 없습니다.');
  if (RESERVED.test(name)) throw new Error(`'${name}'은 Windows가 쓰는 이름이라 폴더 이름으로 쓸 수 없습니다.`);
  if (name === WEEKLY_DIR_NAME) throw new Error(`'${WEEKLY_DIR_NAME}'는 주간보고 파일을 두는 폴더입니다 — 다른 이름을 쓰세요.`);
  if (name.length > MAX_FOLDER_CHARS) throw new Error(`폴더 이름이 너무 깁니다(${MAX_FOLDER_CHARS}자 이내).`);
  return name;
}

/**
 * 없어진 폴더에 있던 일지 파일들이 지금 어느 폴더에 있는지 — 이름이 바뀐 폴더를 찾는 데 쓴다.
 * `names`(파일 이름) 가운데 하나라도 든 폴더가 한 곳이면 그 폴더. 여러 곳이면 가장 많이 든 폴더가
 * 나머지 폴더에서 찾은 파일을 모두 갖고 있을 때만 그 폴더(같은 이름의 파일이 두 폴더에 있어 가를 수 없으면 null).
 */
export async function findMovedFolder(root: string, names: readonly string[], folders: readonly string[]): Promise<string | null> {
  const want = [...new Set(names.filter(Boolean))];
  if (want.length === 0) return null;
  const hits: Array<{ folder: string; found: Set<string> }> = [];
  for (const folder of folders) {
    if (!folder) continue; // 작업일지 폴더 자체는 "옮겨 간 폴더"가 될 수 없다(이음은 폴더 이름을 가리킨다)
    try {
      const have = new Set(await fs.readdir(path.join(root, folder)));
      const found = new Set(want.filter((n) => have.has(n)));
      if (found.size > 0) hits.push({ folder, found });
    } catch {
      // 읽을 수 없는 폴더는 후보가 아니다
    }
  }
  if (hits.length === 0) return null;
  hits.sort((a, b) => b.found.size - a.found.size);
  const [top, ...rest] = hits;
  if (rest.some((h) => h.found.size === top.found.size || [...h.found].some((n) => !top.found.has(n)))) return null;
  return top.folder;
}

/**
 * 일지 폴더의 이름을 바꾼다 — 같은 이름(대소문자 무시)이 이미 있으면 바꾸지 않는다(합치지 않는다).
 * 돌려주는 값은 새 이름. 안의 파일은 건드리지 않는다.
 */
export async function renameFolder(root: string, from: string, rawTo: unknown): Promise<string> {
  if (!from || /[\\/]/.test(from) || from === '.' || from === '..') throw new Error('이름을 바꿀 수 있는 것은 작업일지 폴더 바로 아래의 폴더뿐입니다.');
  const to = cleanFolderName(rawTo);
  if (to === from) return to;
  const top = await fs.readdir(root, { withFileTypes: true });
  const src = top.find((e) => e.name === from);
  if (!src?.isDirectory()) throw new Error(`폴더가 없습니다: ${from}`);
  const clash = top.find((e) => e.name.toLowerCase() === to.toLowerCase() && e.name !== from);
  if (clash) throw new Error(`같은 이름이 이미 있습니다: ${clash.name}`);
  try {
    await fs.rename(path.join(root, from), path.join(root, to));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code ?? '';
    // 그 폴더(나 안의 파일)를 다른 프로그램이 잡고 있으면 Windows가 막는다
    if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
      throw new Error(`폴더 이름을 바꾸지 못했습니다(${code}) — 그 폴더나 안의 파일을 연 프로그램(탐색기·메모장)을 닫고 다시 해 보세요.`);
    }
    throw err;
  }
  return to;
}
