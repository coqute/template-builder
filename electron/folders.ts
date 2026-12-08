/**
 * 사이드바의 폴더 — 붙인 폴더를 보이고, 그 안의 파일을 연다 (main 전용).
 *
 * - 붙인 폴더 목록은 사용자 폴더의 app.json(`attachedFolders`)에 둔다. 작업일지 폴더는 늘 맨 위에 있고 여기서 떼지 않는다.
 * - 앱은 폴더를 옮기거나 베끼지 않는다 — 떼어도 디스크의 폴더는 그대로다.
 * - 파일은 그 종류의 기본 프로그램으로 연다. 누르면 프로그램이 도는 파일은 열지 않는다(탐색기에서 보기만).
 */
import { dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import path from 'node:path';
import { errMsg, isDir } from './util';
import { plannerDir, readAppInfo, writeAppInfo } from './planner-store';
import { addAttached, buildRoots, cleanAttached, listDir, removeAttached, resolveInside, runnableName } from './folders-core';
import { WORK_ROOT_ID, type FolderActionResult, type FolderListResult, type FolderRef, type FolderRootsResult } from './folders-types';

export function registerFoldersIpc(getWindow: () => BrowserWindow | null, getWorkRoot: () => Promise<string>): void {
  const attached = async () => cleanAttached((await readAppInfo(plannerDir())).attachedFolders);
  const roots = async () => buildRoots(await getWorkRoot(), await attached());

  /** 화면이 준 열쇠 → 그 폴더의 경로. 지금 붙어 있는 폴더만 받는다 */
  const rootPath = async (id: unknown): Promise<string> => {
    const hit = (await roots()).find((r) => r.id === id);
    if (!hit) throw new Error('붙어 있지 않은 폴더입니다.');
    return hit.path;
  };
  const target = async (ref: FolderRef | undefined) => resolveInside(await rootPath(ref?.root), ref?.rel ?? '');

  ipcMain.handle('folders:roots', async (): Promise<FolderRootsResult> => {
    try {
      return { ok: true, roots: await roots() };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  /** 폴더 붙이기 — 고르기 창을 띄운다. 그만두면 목록을 그대로 돌려준다 */
  ipcMain.handle('folders:attach', async (): Promise<FolderRootsResult> => {
    try {
      const win = getWindow();
      const opts: Electron.OpenDialogOptions = { title: '붙일 폴더 고르기 — 폴더는 지금 자리에 그대로 있습니다', properties: ['openDirectory'] };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (r.canceled || r.filePaths.length === 0) return { ok: true, roots: await roots() };
      const dir = r.filePaths[0];
      if (!(await isDir(dir))) throw new Error('폴더를 고르세요.');
      const next = addAttached(await attached(), await getWorkRoot(), dir);
      if (!(await writeAppInfo(plannerDir(), { attachedFolders: next }))) throw new Error('설정 파일(app.json)에 쓰지 못했습니다.');
      return { ok: true, roots: await roots() };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  /** 폴더 떼기 — 목록에서만 뺀다 */
  ipcMain.handle('folders:detach', async (_evt, id: unknown): Promise<FolderRootsResult> => {
    try {
      if (id === WORK_ROOT_ID || typeof id !== 'string') throw new Error('작업일지 폴더는 뗄 수 없습니다 — 작업일지 화면의 [작업일지 폴더 바꾸기]로 바꿉니다.');
      const next = removeAttached(await attached(), id);
      if (!(await writeAppInfo(plannerDir(), { attachedFolders: next }))) throw new Error('설정 파일(app.json)에 쓰지 못했습니다.');
      return { ok: true, roots: await roots() };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  ipcMain.handle('folders:list', async (_evt, ref?: FolderRef): Promise<FolderListResult> => {
    try {
      return { ok: true, ...(await listDir(await target(ref))) };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code ?? '';
      return { ok: false, error: code === 'ENOENT' ? '폴더가 없습니다 — 이름이 바뀌었거나 지워졌습니다.' : errMsg(err) };
    }
  });

  /** 파일을 기본 프로그램으로 연다 */
  ipcMain.handle('folders:open', async (_evt, ref?: FolderRef): Promise<FolderActionResult> => {
    try {
      const file = await target(ref);
      if (runnableName(path.basename(file))) throw new Error('실행 파일·바로 가기는 앱에서 열지 않습니다 — 탐색기에서 보기로 여세요.');
      const e = await shell.openPath(file);
      return e ? { ok: false, error: e } : { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  /** 탐색기에서 보기 — 폴더는 열고, 파일은 그 자리를 짚는다 */
  ipcMain.handle('folders:reveal', async (_evt, ref?: FolderRef): Promise<FolderActionResult> => {
    try {
      const file = await target(ref);
      if (await isDir(file)) {
        const e = await shell.openPath(file);
        return e ? { ok: false, error: e } : { ok: true };
      }
      shell.showItemInFolder(file);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });
}
