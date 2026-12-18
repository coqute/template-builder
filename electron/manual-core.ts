/**
 * 확인 절차 — 매뉴얼 폴더를 정하고 읽는 순수한 부분 (electron 없이 테스트한다).
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { site } from '../src/core/site-config';
import { plannerDir, readAppInfo } from './planner-store';
import type { ManualFile } from './manual-types';

/** 지금 볼 폴더 — 고른 폴더(app.json `manualFolder`)가 있으면 그것, 없으면 사이트 설정의 기본 폴더(홈 폴더 기준) */
export async function manualFolder(dir = plannerDir(), home = os.homedir()): Promise<{ folder: string; picked: boolean }> {
  const info = await readAppInfo(dir);
  if (info.manualFolder && path.isAbsolute(info.manualFolder)) return { folder: info.manualFolder, picked: true };
  return { folder: path.join(home, ...site().manualDir.split('/')), picked: false };
}

/** 매뉴얼로 읽을 파일인가 — `.md`이고 숨김·임시 파일이 아님 */
export function isManualName(name: string): boolean {
  return /\.md$/i.test(name) && !name.startsWith('.') && !name.startsWith('~$');
}

/** 폴더 바로 아래의 매뉴얼 파일 — 이름순(숫자는 수로 비교) */
export async function readManualFolder(folder: string): Promise<ManualFile[]> {
  const names = (await fs.readdir(folder, { withFileTypes: true })).filter((d) => d.isFile() && isManualName(d.name)).map((d) => d.name);
  names.sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const out: ManualFile[] = [];
  for (const name of names) {
    const file = path.join(folder, name);
    const [text, st] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)]);
    out.push({ name, text: text.replace(/^\uFEFF/, ''), mtime: st.mtimeMs });
  }
  return out;
}
