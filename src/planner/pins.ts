/**
 * 작업일지 편집기의 ■ 줄 표지 — 그 사안에 달린 할 일·달력 일정 (설계 §6.7 ①). 누르면 홈의 그 항목으로 간다.
 * 화면에만 그리고 파일에는 들어가지 않는다. 순수 함수 — 일지 화면(doctypes/worklog.tsx)이 쓴다.
 */
import type { WlDoc } from '../worklog/format';
import type { LinePin } from '../worklog/editor';
import { anchorFile, findAnchor, hasCase, type AnchorFile } from './anchor';
import { md } from './dates';
import { eventKey } from './ops';
import type { PlannerState, WorklogAnchor } from './types';

/**
 * 그 일지 파일의 표지. 한 줄에 여럿이면 `첫 것 외 N` — 남은 할 일 → 달력 일정 → 끝낸 할 일 순으로 세므로,
 * 누르면 남은 것으로 먼저 간다. 끝낸 할 일만 달린 줄은 옅은 표지(`done`)다.
 *
 * 끝낸 할 일도 표지를 단다(v0.34.1): 전에는 끝내면 표지가 사라져, 끝낸 뒤 일지에 기록한 할 일은 일지에서 찾아갈 길이 없었다.
 */
export function casePins(plan: Pick<PlannerState, 'tasks' | 'links'>, file: { folder: string; name: string }, doc: WlDoc, files: readonly AnchorFile[] = []): LinePin[] {
  // 이름이 바뀐 일지를 가리키는 이음도 이 파일의 것이다(`files` — 지금 있는 일지 목록) — 저장소가 새 이름을 따라오기 전에도 표지가 남는다 (v0.34.5)
  const mine = (a: WorklogAnchor) =>
    a.folder === file.folder && (a.name === file.name || anchorFile(files, a, (f) => f.name === file.name && hasCase(doc, a))?.name === file.name);
  const byLine = new Map<number, { labels: string[]; id: string; done: boolean }>();
  const add = (a: WorklogAnchor, label: string, id: string, done = false) => {
    const line = findAnchor(doc, a)?.startLine;
    if (!line) return;
    const hit = byLine.get(line);
    if (hit) hit.labels.push(label);
    else byLine.set(line, { labels: [label], id, done });
  };
  const here = plan.tasks.flatMap((t) => (t.origin.kind === 'worklog' && mine(t.origin.anchor) ? [{ task: t, anchor: t.origin.anchor }] : []));
  for (const { task, anchor } of here) {
    if (!task.doneAt) add(anchor, task.state === 'waiting' ? '기다리는 중' : task.due ? `${md(task.due)} 할 일` : '할 일', `task:${task.id}`);
  }
  for (const link of plan.links) if (mine(link.anchor)) add(link.anchor, '달력 일정', `event:${eventKey(link)}`);
  for (const { task, anchor } of here) {
    if (task.doneAt) add(anchor, '끝낸 할 일', `task:${task.id}`, true);
  }
  return [...byLine].map(([line, v]) => ({
    line,
    id: v.id,
    label: v.labels.length > 1 ? `${v.labels[0]} 외 ${v.labels.length - 1}` : v.labels[0],
    ...(v.done ? { done: true } : {}),
  }));
}
