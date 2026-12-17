/** 할 일 규칙 — 채팅에서 홈의 할 일을 올리거나 고칠 때 */
import type { Rule } from './types';

const PART = '할 일';

export const TASK_RULES: readonly Rule[] = [
  {
    id: 'task.ask-first',
    scope: 'task',
    part: PART,
    only: 'tool',
    say: '할 일은 사용자가 올리라고 했을 때만 올린다. 예약 루틴은 할 일을 만들거나 고치지 않는다.',
    onTool: 'tell',
    since: '2026-11-24',
  },
  {
    id: 'task.from-case',
    scope: 'task',
    part: PART,
    only: 'tool',
    say: '일지에 적힌 일이면 planner_worklog_find_case로 사안을 찾아 case를 함께 넘긴다 — 고객사와 요청자가 채워지고 홈에서 그 일지가 열린다. 같은 사안의 열린 할 일이 있으면 새로 올리지 않고 planner_task_update로 고친다.',
    onTool: 'reject',
    since: '2026-12-11',
  },
  {
    id: 'task.title',
    scope: 'task',
    part: PART,
    only: 'tool',
    say: 'title은 앞으로 할 일 한 줄, 명사형("패치 적용 일정 확인"). 고객사·요청자·기한은 제목에 넣지 않고 client·who·due에 둔다. 경과와 근거는 note에 쓴다.',
    onTool: 'tell',
    since: '2026-12-17',
  },
  {
    id: 'task.waiting',
    scope: 'task',
    part: PART,
    only: 'tool',
    say: '상대의 답을 기다리는 일은 waiting_on에 기다리는 상대를 적는다. 기다림은 일지가 아니라 여기에만 둔다.',
    onTool: 'tell',
    since: '2026-12-04',
  },
  {
    id: 'task.due',
    scope: 'task',
    part: PART,
    only: 'tool',
    say: 'due는 사용자가 말했거나 근거에 날짜가 적혀 있을 때만 넣는다. 짐작한 기한은 넣지 않는다.',
    onTool: 'tell',
    since: '2026-11-24',
  },
];
