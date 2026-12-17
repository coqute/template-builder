/**
 * 규칙의 입구 — 지침 글은 renderRules, 초안의 검사와 글 만들기는 draft.ts.
 * 앱의 API 지침 네 가지(src/ai/tasks.ts), 플래너 도구(planner_rules), 루틴이 모두 여기서 만든 글을 읽는다.
 */
import { COMMON_RULES } from './common';
import { TASK_RULES } from './task';
import type { Rule, Scope, Voice } from './types';
import { WEEKLY_RULES } from './weekly';
import { CASE_SHAPE, WORKLOG_RULES } from './worklog';

export * from './draft';
export { exampleWeek } from './weekly';
export { EXAMPLE_DRAFTS, FILE_TITLE_MAX, SUMMARY_MAX } from './worklog';
export type { CaseDraft, Finding, LineKind, Rule, Scope, Voice } from './types';

export const RULES: readonly Rule[] = [...WORKLOG_RULES, ...WEEKLY_RULES, ...TASK_RULES, ...COMMON_RULES];

/** 채팅·루틴이 도구로 받을 때의 말 */
export const TOOL_VOICE: Voice = { src: '근거', ask: '완료 보고', to: 'tool' };

const sayOf = (r: Rule, v: Voice): string => {
  const say = typeof r.say === 'function' ? r.say(v) : r.say;
  const quote = (list: readonly string[]) => list.map((x) => `"${x}"`).join(' · ');
  const ex = [r.good?.length ? `좋은 예: ${quote(r.good)}` : '', r.bad?.length ? `쓰지 않는 예: ${quote(r.bad)}` : ''].filter(Boolean).join(' / ');
  const all = ex ? `${say} (${ex})` : say;
  // 도구로 받는 쪽에는 가린 값이 없다 — 예의 자리표시를 이름으로 바꾼다
  return v.to === 'tool' ? all.replace(/⟦P1⟧/g, '홍길동').replace(/⟦P\d+⟧/g, '김철수') : all;
};

/**
 * 지침 글 — 범위의 규칙을 소제목별로. 공통 규칙은 '지킬 것' 끝에 늘 함께 실린다.
 * `omit`은 그 일에 없는 칸의 규칙을 뺀다(예: 할 일 → 일지는 사안 줄을 앱이 정하므로 title이 없다).
 */
export function renderRules(scope: Scope, voice: Voice = TOOL_VOICE, omit: readonly string[] = []): string {
  const shape = scope === 'worklog' ? `일지 블록의 모양 (기호와 빈 줄은 ${voice.to === 'api' ? '앱이' : '도구가'} 붙인다 — 글에 쓰지 않는다)\n${CASE_SHAPE}\n\n` : '';
  const list = RULES.filter((r) => (r.scope === scope || r.scope === 'common') && (!r.only || r.only === voice.to) && !omit.includes(r.id));
  const parts = [...new Set(list.map((r) => r.part))];
  return shape + parts.map((p) => `${p}\n${list.filter((r) => r.part === p).map((r) => `- ${sayOf(r, voice)}`).join('\n')}`).join('\n\n');
}

/** 규칙 판 번호 — 가장 늦게 정한 날 + 글의 지문. 글이 한 자라도 바뀌면 달라진다(손으로 올리지 않는다) */
export function rulesVersion(): string {
  const text = (['worklog', 'weekly', 'task'] as const).map((s) => renderRules(s)).join('\n');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${RULES.map((r) => r.since).sort().pop()}-${h.toString(16).padStart(8, '0')}`;
}
