/** 모든 글에 함께 쓰는 규칙 — 일지·주간보고·할 일, 그리고 서술 → 문의(메일)도 이 묶음은 함께 쓴다 */
import type { Rule } from './types';

const KEEP = '지킬 것';

export const COMMON_RULES: readonly Rule[] = [
  {
    id: 'common.no-invent',
    scope: 'common',
    part: KEEP,
    say: (v) =>
      `${v.src}에 없는 사실·원인·결과·날짜·수치를 만들지 않는다 — 적힌 수로 계산한 수도 새로 적지 않는다(12개 중 2개를 고쳤다면 나머지는 "나머지"로만). 버전·파일명·서버명·제품명·고객사명·pid·Job명·명령어·경로·설정값·수치는 글자 그대로 쓴다.`,
    onTool: 'tell',
    since: '2026-09-11',
  },
  {
    id: 'common.mask-token',
    scope: 'common',
    part: KEEP,
    only: 'api',
    say: '⟦IP1⟧ ⟦URL1⟧ ⟦MAIL1⟧ ⟦TEL1⟧ ⟦KEY1⟧ ⟦P1⟧ 같은 자리표시는 가린 값이다(⟦P⟧는 사람 이름). 필요한 곳에 글자 그대로 쓰고, 새로 만들지 않는다.',
    onTool: 'tell',
    since: '2026-11-13',
  },
];
