/**
 * 루틴 — Claude 앱의 예약 루틴이 남긴 실행 기록과 "확인할 것". 설계: docs/routines-design.md
 *
 * 실행은 Claude 앱이 한다. 루틴은 시작할 때와 끝날 때 플래너 도구(planner_routine_start·planner_routine_finish)로 여기에 남기고,
 * 앱은 읽어서 보인다. 할 일 저장소(planner.json)와 파일을 나눈다 — 옛 앱이 모르는 칸을 저장할 때 지우지 않게.
 */
import type { WorklogAnchor } from '../planner/types';

/** 홈에서 보이는 자리를 정한다 — briefing은 맨 위 글, weekly는 주간보고 카드 */
export type RoutineKind = 'briefing' | 'worklog' | 'weekly' | 'other';

export interface RoutineInfo {
  /** Claude 앱의 예약 이름(taskId)과 같다 */
  id: string;
  name: string;
  kind: RoutineKind;
  /** `분 시 * * 요일` — 이 컴퓨터의 시각 */
  cron: string;
  /** Claude 앱에서 켜져 있는가 */
  enabled: boolean;
  /** 시각을 어디에서 읽었나 — claude = Claude 앱의 예약 목록, guide = 지침 목록(routines.json) */
  from: 'claude' | 'guide';
  /** 지침 파일(.md)의 전체 경로 */
  guide: string;
  /** 이 목록에 처음 오른 때 — 그 전의 예약 시각은 "돌지 않음"으로 치지 않는다 */
  since: string;
}

/** running = 시작만 기록됨 */
export type RunStatus = 'running' | 'ok' | 'partial' | 'failed';

export interface RoutineRun {
  id: string;
  routine: string;
  startedAt: string;
  finishedAt: string | null;
  status: RunStatus;
  /** 결과 한 줄 */
  headline: string;
  /** 보고 전문 (Markdown) */
  report: string;
  /** 만들거나 고친 파일의 전체 경로 — 주간보고면 그 .md */
  files: string[];
  /** 사용자가 확인한 때 — 홈의 카드를 접는다 */
  seenAt: string | null;
}

/** task = 할 일로 올림, ignore = 무시, settled = 루틴이 보니 이미 풀렸음 */
export type AskClose = 'task' | 'ignore' | 'settled';

/** 루틴이 사용자에게 묻는 것 */
export interface RoutineAsk {
  id: string;
  routine: string;
  /** 마지막으로 물은 실행 */
  run: string;
  /** 같은 물음을 가리는 값(메일 스레드 등) — 없으면 제목과 고객사로 가린다 */
  key: string;
  title: string;
  detail: string;
  client: string;
  who: string;
  /** 할 일로 올릴 때 쓸 제목 — 없으면 물음을 그대로 쓴다 */
  task: string;
  /** 이어진 일지 사안 */
  anchor: WorklogAnchor | null;
  /** 처음 물은 때 */
  at: string;
  closed: { at: string; how: AskClose; taskId?: string } | null;
}

export interface RoutineState {
  version: 1;
  rev: number;
  routines: RoutineInfo[];
  /** 옛것부터 */
  runs: RoutineRun[];
  asks: RoutineAsk[];
}

/** 루틴이 끝내며 넘기는 물음 */
export interface AskInput {
  title: string;
  detail?: string;
  client?: string;
  who?: string;
  task?: string;
  key?: string;
  anchor?: WorklogAnchor;
  /** 닫은 물음이지만 새 사실이 생겨 다시 묻는다 */
  again?: boolean;
}

/** 앱 화면이 저장소를 고치는 동작 */
export type RoutineOp =
  | { type: 'ask.close'; id: string; how: 'task' | 'ignore'; taskId?: string }
  | { type: 'ask.reopen'; id: string }
  | { type: 'run.seen'; id: string; seen: boolean };

export type RoutineResult = { ok: true; state: RoutineState } | { ok: false; error: string };
export type RoutineStatResult = { ok: true; mtimeMs: number } | { ok: false; error: string };
/** `supported`가 false면 켤 수 없는 실행이다(개발 실행·Windows가 아님) */
export interface AutoStartStatus {
  supported: boolean;
  on: boolean;
  error?: string;
}
