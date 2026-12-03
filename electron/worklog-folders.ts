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
