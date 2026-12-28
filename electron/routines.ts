/**
 * 루틴 IPC (main 전용) — 루틴이 남긴 기록을 화면에 내놓고, 사용자가 처리한 것을 적는다. 설계: docs/routines-design.md
 * 저장은 routine-store.ts, 동작과 검사는 src/routines/model.ts. 루틴을 돌리는 일은 Claude 앱이 한다.
 */
import { app, ipcMain, shell } from 'electron';
import { promises as fs } from 'node:fs';
import { errMsg } from './util';
import { plannerDir } from './planner-store';
import { changeRoutines, isGuidePath, readRoutines, statRoutines } from './routine-store';
import { applyRoutineOp } from '../src/routines/model';
import type { AutoStartStatus, RoutineOp, RoutineResult, RoutineStatResult } from '../src/routines/types';

export function registerRoutinesIpc(): void {
  ipcMain.handle('routines:get', (): Promise<RoutineResult> => readRoutines(plannerDir()));
  ipcMain.handle('routines:stat', (): Promise<RoutineStatResult> => statRoutines(plannerDir()));
  ipcMain.handle('routines:apply', async (_evt, op: RoutineOp): Promise<RoutineResult> => {
    try {
      return { ok: true, state: await changeRoutines(plannerDir(), (s) => applyRoutineOp(s, op, new Date())) };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  /** 지침 파일을 기본 프로그램으로 — 화면은 루틴 이름만 넘기고, 경로는 저장소에 적힌 .md만 연다 */
  ipcMain.handle('routines:open-guide', async (_evt, routine: unknown): Promise<{ ok: boolean; error?: string }> => {
    try {
      const r = await readRoutines(plannerDir());
      if (!r.ok) return r;
      const guide = r.state.routines.find((x) => x.id === routine)?.guide;
      if (!isGuidePath(guide)) throw new Error('지침 파일의 경로를 모릅니다.');
      if (!(await fs.stat(guide).catch(() => null))?.isFile()) throw new Error(`지침 파일이 없습니다: ${guide}`);
      const e = await shell.openPath(guide);
      return e ? { ok: false, error: e } : { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  // Windows에 로그인할 때 앱 켜기 — 설치본만(개발 실행을 등록하면 electron.exe가 켜진다)
  const supported = process.platform === 'win32' && app.isPackaged;
  const status = (): AutoStartStatus => ({ supported, on: supported && app.getLoginItemSettings().openAtLogin });
  ipcMain.handle('autostart:get', (): AutoStartStatus => status());
  ipcMain.handle('autostart:set', (_evt, on: unknown): AutoStartStatus => {
    if (!supported) return { ...status(), error: '설치한 앱에서만 켤 수 있습니다.' };
    app.setLoginItemSettings({ openAtLogin: on === true });
    const now = status();
    return now.on === (on === true) ? now : { ...now, error: 'Windows가 바꾸지 못하게 했습니다 — 작업 관리자의 [시작 앱]에서 확인하세요.' };
  });
}
