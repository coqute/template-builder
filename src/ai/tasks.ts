/**
 * 앱이 Claude에 보내는 일 다섯 가지 — 어떤 규칙을 싣고, 얼마나 생각하고, 얼마나 길게 답하게 할지를 이 표 하나에 둔다.
 *
 * 지침 글 = 그 일에만 있는 설명 + 규칙(src/rules). 규칙 문장은 각 일의 파일에 적지 않는다 — 같은 규칙을 채팅의 도구와 루틴도 읽는다.
 * 모델은 AI 설정이 정하고(settings.ts), 실제 호출은 main(electron/ai-core.ts) 한 곳이다.
 */
import type { AiCompleteRequest, AiModelId } from '../../electron/ai-types';
import { renderRules, type Scope, type Voice } from '../rules';

export interface AiTask {
  /** 화면에서 부르는 이름 */
  name: string;
  /** 싣는 규칙의 범위 — 글을 쓰지 않고 고르기만 하는 일은 null(규칙을 싣지 않는다) */
  scope: Scope | null;
  voice: Voice;
  /** 그 일에 없는 칸의 규칙 */
  omit: readonly string[];
  effort: AiCompleteRequest['effort'];
  /** 출력 한도 = min(max, base + 보낸 글자 × per) */
  tokens: { base: number; per: number; max: number };
}

const api = (src: string, ask: string): Voice => ({ src, ask, to: 'api' });

export const AI_TASKS = {
  block: { name: '대화 → 블록', scope: 'worklog', voice: api('대화', 'questions'), omit: [], effort: 'medium', tokens: { base: 3000, per: 1.2, max: 16000 } },
  // 사안 줄은 앱이 정한다(할 일이 이어진 사안) — 사안·요청자 칸의 규칙은 뺀다
  taskLog: {
    name: '할 일 → 일지',
    scope: 'worklog',
    voice: api('메모·메일', 'questions'),
    omit: ['worklog.title', 'worklog.who-name', 'worklog.one-case', 'worklog.same-title'],
    effort: 'medium',
    tokens: { base: 3000, per: 0.5, max: 16000 },
  },
  weekly: { name: '주간보고 정돈', scope: 'weekly', voice: api('원문', 'notes'), omit: [], effort: 'medium', tokens: { base: 4000, per: 1.5, max: 32000 } },
  // 문의 메일의 모양은 서식 파일이 정한다 — 모든 글에 함께 쓰는 규칙만 싣는다
  compose: { name: '서술 → 문의', scope: 'common', voice: api('서술', 'questions'), omit: [], effort: 'medium', tokens: { base: 4000, per: 1.5, max: 16000 } },
  // 유형 목록에서 하나를 고르는 일 — 글을 쓰지 않으므로 규칙을 싣지 않는다. 답은 번호 둘과 한 문장
  procPick: { name: '확인 절차 고르기', scope: null, voice: api('문의', 'why'), omit: [], effort: 'low', tokens: { base: 800, per: 0, max: 800 } },
} as const satisfies Record<string, AiTask>;

export type AiTaskId = keyof typeof AI_TASKS;

/** 그 일의 규칙 글 — 지침의 가운데에 끼운다 */
export function rulesFor(id: AiTaskId): string {
  const t: AiTask = AI_TASKS[id];
  return t.scope ? renderRules(t.scope, t.voice, t.omit) : '';
}

/** 요청 하나 — `size`는 출력 길이를 어림할 글자 수(주지 않으면 보낸 글 전체) */
export function aiRequest(id: AiTaskId, o: { model: AiModelId; system: string; user: string; schema: object; size?: number }): AiCompleteRequest {
  const t: AiTask = AI_TASKS[id];
  return {
    model: o.model,
    system: o.system,
    user: o.user,
    schema: o.schema as Record<string, unknown>,
    effort: t.effort,
    maxTokens: Math.min(t.tokens.max, t.tokens.base + Math.ceil((o.size ?? o.user.length) * t.tokens.per)),
  };
}
