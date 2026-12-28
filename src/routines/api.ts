/**
 * 루틴 화면과 홈이 쓰는 main 쪽 통로. 앱에서는 preload의 `window.reportApi`,
 * 웹 미리보기(vite dev)처럼 그것이 없으면 합성 데이터로 도는 가짜 통로를 쓴다 — 화면 확인용이다.
 */
import { applyRoutineOp, finishRun, startRun, syncRoutines, emptyRoutines, type RoutineDef } from './model';
import type { AutoStartStatus, RoutineOp, RoutineResult, RoutineState, RoutineStatResult } from './types';

export interface RoutinesApi {
  preview: boolean;
  routinesGet(): Promise<RoutineResult>;
  routinesStat(): Promise<RoutineStatResult>;
  routinesApply(op: RoutineOp): Promise<RoutineResult>;
  routinesOpenGuide(routine: string): Promise<{ ok: boolean; error?: string }>;
  autoStartGet(): Promise<AutoStartStatus>;
  autoStartSet(on: boolean): Promise<AutoStartStatus>;
}

const SAMPLE_DEFS: RoutineDef[] = [
  { id: 'morning', name: '아침 브리핑', kind: 'briefing', cron: '0 9 * * 1-5', guide: 'C:/guides/morning.md' },
  { id: 'worklog', name: '작업 기록', kind: 'worklog', cron: '20 17 * * 1-5', guide: 'C:/guides/worklog.md' },
  { id: 'weekly', name: '주간보고', kind: 'weekly', cron: '0 9 * * 1', guide: 'C:/guides/weekly.md' },
];

/** 합성 기록 — 미리보기·테스트용 (실제 고객·사람 이름을 쓰지 않는다) */
export function sampleRoutines(now: Date): RoutineState {
  const back = (days: number, h: number, m: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, h, m);
  let n = 0;
  const id = () => `q${++n}`;
  let s = syncRoutines(emptyRoutines(), SAMPLE_DEFS, null, back(20, 8, 0));
  const run = (rid: string, routine: string, at: Date, more: Omit<Parameters<typeof finishRun>[1], 'run'>) => {
    s = startRun(s, { id: rid, routine }, at);
    s = finishRun(s, { run: rid, ...more }, new Date(at.getTime() + 3 * 60_000), id).state;
  };
  run('r1', 'weekly', back(1, 9, 2), {
    status: 'ok',
    headline: '7일치 초안 — 비어 있는 평일 1일',
    report: '**만든 파일**\n- 지난주 주간보고 초안\n\n**직접 채울 날**\n- 수요일 — 메일과 일지가 모두 없음',
    files: ['C:/reports/예시-주간보고.md'],
  });
  run('r2', 'worklog', back(1, 17, 24), {
    status: 'partial',
    headline: '일지 사안 3건 · 할 일 2건 올림 · 메일 1건은 읽지 못함',
    report: '**남은 일**\n- 새 버전 적용 결과 회신 — 홍길동, 예시IT\n\n**일지**\n| 폴더 | 사안 |\n|---|---|\n| 예시IT | 2 |\n| 가나스토어 | 1 |',
    asks: [
      {
        title: '예시IT 점검을 어제 하셨나요?',
        detail: '일정은 있는데 결과가 메일에 없습니다.',
        client: '예시IT',
        who: '홍길동',
        task: '예시IT 점검 결과를 일지에 적기',
        anchor: { folder: '예시IT', name: '[2026-11-23] 정기 점검.txt', date: '2026-11-23', caseKey: '정기 점검', nth: 0, line: 1, title: '정기 점검', source: '홍길동/메일' },
      },
      { title: '가나스토어 견적 문의는 우리가 답하나요?', detail: '받는 사람이 두 팀입니다.', client: '가나스토어' },
    ],
  });
  // 아침 9시 전에 미리보기를 열면 자정 직후로 둔다 — 앞날의 기록이 되지 않게
  const nine = back(0, 9, 1);
  run('r3', 'morning', now.getTime() > nine.getTime() + 5 * 60_000 ? nine : back(0, 0, 1), {
    status: 'ok',
    headline: '먼저 할 것: 에이전트 로그 회수 후 원인 정리 — 그 밖에 1건',
    report: [
      '**먼저 할 것: 에이전트 로그 회수 후 원인 정리 — 그 밖에 1건**',
      '',
      '1. **에이전트 로그 회수 후 원인 정리** (예시IT, 기한 지남)',
      '   수집 서버 2대에서 어제 02시대 로그를 받아 시각을 맞춰 보고, 원인을 정리해 홍길동에게 회신',
      '2. **알림 분류 개선 요청 회신** (홍길동, AB Z+, 기한 오늘)',
      '   - 요청한 분류 세 가지가 되는지 확인',
      '   - 되는 것과 안 되는 것을 나눠 회신',
      '',
      '**오늘 일정**',
      '- 14:00 정기 회의',
      '',
      '**답을 기다리는 것**',
      '- 접속 오류 로그 — 가나스토어, 11/20부터',
    ].join('\n'),
  });
  return s;
}

function createPreview(): RoutinesApi {
  let state = sampleRoutines(new Date());
  return {
    preview: true,
    routinesGet: async () => ({ ok: true, state }),
    routinesStat: async () => ({ ok: true, mtimeMs: state.rev }),
    routinesApply: async (op) => {
      try {
        state = applyRoutineOp(state, op, new Date());
        return { ok: true, state };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    routinesOpenGuide: async () => ({ ok: false, error: '파일 열기는 데스크톱 앱에서만 됩니다.' }),
    autoStartGet: async () => ({ supported: false, on: false }),
    autoStartSet: async () => ({ supported: false, on: false }),
  };
}

let preview: RoutinesApi | null = null;

/** 앱이면 진짜 통로, 아니면 합성 데이터. 통로가 있는데 루틴 부분만 없으면(옛 preload) null */
export function routinesApi(): RoutinesApi | null {
  const real = typeof window === 'undefined' ? undefined : (window.reportApi as unknown as Partial<RoutinesApi> | undefined);
  if (real) return typeof real.routinesGet === 'function' ? ({ ...real, preview: false } as RoutinesApi) : null;
  return (preview ??= createPreview());
}
