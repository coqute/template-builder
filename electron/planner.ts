/**
 * 플래너 IPC (main 전용) — 홈 화면의 할 일 저장소를 renderer에 내놓는다.
 * 읽기·쓰기·잠금·백업은 planner-store.ts, 동작과 입력 검사는 src/planner/ops.ts. 설계: docs/home-schedule-design.md §8·§9
 *
 * - renderer가 저장소를 고치는 길은 `planner:apply`(동작 하나)뿐이다. 경로를 받지 않으므로 밖으로 나갈 길이 없다.
 * - 바깥에서 파일이 바뀌었는지는 renderer가 `planner:stat`으로 파일 시각을 보고 안다.
 * - 켤 때 미리 읽기(`planner:warm`): 홈으로 여는 실행이면 preload가 창이 뜨기 전에 알린다. 그때 달력·Notion을 읽기 시작해
 *   main의 5분 기억에 채워 둔다 — 화면이 뜨는 동안(실측 약 0.8초) 읽어 두면 홈이 처음 요청할 때 기다릴 것이 거의 없다.
 */
import { ipcMain, shell } from 'electron';
import { errMsg } from './util';
import { promises as fs } from 'node:fs';
import { applyToStore, plannerDir, readLog, readStore, statStore } from './planner-store';
import { warmCalendar } from './calendar';
import { warmNotion } from './notion';
import { todayIso } from '../src/planner/dates';
import type { PlannerLogResult, PlannerOp, PlannerResult, PlannerStatResult } from '../src/planner/types';

/** 미리 읽기는 실행마다 한 번 — 창을 다시 읽어도(새로 고침) 또 부르지 않는다 */
let warmed = false;

/** 홈이 읽을 것을 설정대로 미리 읽는다. 무엇을 읽을지는 화면과 같은 함수가 정한다(src/planner/remote.ts) */
async function warmRemote(): Promise<void> {
  try {
    const store = await readStore(plannerDir());
    if (!store.ok) return;
    const day = todayIso();
    await Promise.all([warmCalendar(store.state.settings, day), warmNotion(store.state.settings, day)]);
  } catch {
    // 미리 읽지 못해도 화면이 평소대로 읽는다
  }
}

export function registerPlannerIpc(): void {
  ipcMain.on('planner:warm', () => {
    if (warmed) return;
    warmed = true;
    void warmRemote();
  });

  ipcMain.handle('planner:get', (): Promise<PlannerResult> => readStore(plannerDir()));

  ipcMain.handle('planner:apply', (_evt, op: PlannerOp): Promise<PlannerResult> => applyToStore(plannerDir(), op, 'app'));

  ipcMain.handle('planner:stat', (): Promise<PlannerStatResult> => statStore(plannerDir()));

  /** 바뀐 기록 — 최근 것부터 (앱·명령줄·MCP 도구가 고친 것이 모두 여기에 남는다) */
  ipcMain.handle('planner:log', async (_evt, limit?: unknown): Promise<PlannerLogResult> => {
    try {
      const n = typeof limit === 'number' && limit > 0 ? Math.min(200, Math.round(limit)) : 50;
      return { ok: true, entries: await readLog(plannerDir(), n) };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });

  /** 저장 폴더를 탐색기로 — 아직 아무것도 저장하지 않았으면 폴더부터 만든다 */
  ipcMain.handle('planner:reveal', async (): Promise<{ ok: boolean; error?: string }> => {
    try {
      const dir = plannerDir();
      await fs.mkdir(dir, { recursive: true });
      const e = await shell.openPath(dir);
      return e ? { ok: false, error: e } : { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  });
}
