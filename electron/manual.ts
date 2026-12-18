/**
 * 확인 절차 — 매뉴얼 폴더의 .md 파일을 읽어 화면에 넘긴다 (main 전용).
 *
 * - 폴더는 사용자가 고른 것(app.json `manualFolder`)이 먼저, 없으면 사이트 설정의 기본 폴더(홈 폴더 기준 `manualDir`)다.
 * - 앱은 파일을 고치지 않는다. 고치려면 기본 프로그램으로 연다 — 화면은 다시 읽기로 따라간다.
 * - 폴더 바로 아래의 .md만 읽는다(하위 폴더·숨김·임시 파일은 건너뜀).
 */
import { dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import path from 'node:path';
import { errMsg, isDir } from './util';
import { plannerDir, writeAppInfo } from './planner-store';
import { isManualName, manualFolder, readManualFolder } from './manual-core';
import type { ManualActionResult, ManualReadResult } from './manual-types';

export function registerManualIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('manual:read', async (): Promise<ManualReadResult> => {
    try {
      const { folder, picked } = await manualFolder();
      if (!(await isDir(folder))) return { ok: true, folder, picked, exists: false, files: [] };
      return { ok: true, folder, picked, exists: true, files: await readManualFolder(folder) };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  /** 매뉴얼 폴더 고르기 — 그만두면 그대로 */
  ipcMain.handle('manual:pick', async (): Promise<ManualActionResult> => {
    try {
      const win = getWindow();
      const opts: Electron.OpenDialogOptions = { title: '확인 절차 폴더 고르기 — 솔루션별 .md 파일이 있는 폴더', properties: ['openDirectory'] };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (r.canceled || r.filePaths.length === 0) return { ok: true };
      const dir = r.filePaths[0];
      if (!(await isDir(dir))) throw new Error('폴더를 고르세요.');
      if (!(await writeAppInfo(plannerDir(), { manualFolder: dir }))) throw new Error('설정 파일(app.json)에 쓰지 못했습니다.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  /** 파일을 기본 프로그램으로 연다 — 이름 하나만 받는다(폴더 밖으로 나가지 않게) */
  ipcMain.handle('manual:open', async (_evt, name: unknown): Promise<ManualActionResult> => {
    try {
      if (typeof name !== 'string' || name !== path.basename(name) || !isManualName(name)) throw new Error('열 수 없는 파일 이름입니다.');
      const { folder } = await manualFolder();
      const e = await shell.openPath(path.join(folder, name));
      return e ? { ok: false, error: e } : { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  /** 탐색기에서 폴더 보기 */
  ipcMain.handle('manual:reveal', async (): Promise<ManualActionResult> => {
    try {
      const { folder } = await manualFolder();
      if (!(await isDir(folder))) throw new Error('폴더가 없습니다 — 폴더를 고르거나 만들어 주세요.');
      const e = await shell.openPath(folder);
      return e ? { ok: false, error: e } : { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });
}
