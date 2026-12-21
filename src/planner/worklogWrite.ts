/**
 * 홈에서 작업일지에 덧붙이기 (설계 §6.7 ②·§12 3단계) — 사용자가 단추를 누를 때만 쓴다.
 * 기존 줄은 건드리지 않고 덧붙이기만 한다 — 그날 일지에 같은 사안의 ■ 블록이 있으면 그 블록 안에, 없으면 **파일 끝에**(placeBlock — 도구 planner_worklog_add와 같은 자리).
 * 그 작업의 요약을 첫 줄 제목과 파일 이름에 더한다(일일 루틴과 같은 규칙). 저장은 작업일지 탭과 같은 통로라
 * "마지막으로 읽은 내용이 디스크와 같을 때만" 쓰이고, 그 사이 바뀌었으면 바뀐 내용 뒤에 다시 붙인다.
 */
import { renderCase } from '../rules';
import { caseTag, tagCases } from '../worklog/customers';
import { caseKey, newWorklogText, parseWorklog } from '../worklog/format';
import { newTitle, summaryOf, titleInName, withSummary } from '../worklog/titleSummary';
import { appendedAnchor, placeBlock, placedAnchor } from './anchor';
import type { PlannerApi } from './api';
import type { HomeEvent } from './classify';
import type { Task, WorklogAnchor } from './types';

/**
 * 끝낸 할 일 → 일지 블록. 일지 사안에서 온 것은 그 사안을 이어 적는다 — 지난 제목 그대로(규칙 worklog.same-title).
 * `tag`는 손으로 넣은 할 일의 고객사 표지(caseTag의 결과) — 기본 고객사가 아닐 때만 `■ [고객사] …`로 적는다.
 */
export function doneBlock(task: Pick<Task, 'title' | 'origin'>, tag = ''): string {
  const anchor = task.origin.kind === 'worklog' ? task.origin.anchor : null;
  const same = !anchor || caseKey({ title: task.title }) === anchor.caseKey;
  const text = `${same ? '처리' : task.title} 완료`;
  return renderCase({ ...(anchor ? { case: anchor } : { title: task.title, client: tag }), notes: [], acts: [{ text, facts: [] }], deliverables: [] });
}

/** 할 일 하나의 요약 — 일지의 제목에 더할 글의 기본값 */
export function taskSummary(task: Pick<Task, 'title' | 'origin'>, tag = ''): string {
  return summaryOf(task.title, task.origin.kind === 'worklog' ? task.origin.anchor.client : tag);
}

/** 그 폴더에 적을 블록에 고객사 표지를 단다 — 그 폴더의 기본 고객사거나 모르는 고객사면 그대로 */
export function tagForFolder(block: string, folder: string, client: string): string {
  return tagCases(block, caseTag(folder, client));
}

/** 지난 달력 일정 → 일지의 회의 블록 초안. 회의는 `■ 제목 회의 (캘린더 일정)`, 그 밖은 `■ 제목 (캘린더 일정)` */
export function eventBlock(e: Pick<HomeEvent, 'title' | 'kind'>, note?: { db: string; title: string }): string {
  const title = e.kind === 'meeting' && !/회의$/.test(e.title) ? `${e.title} 회의` : e.title;
  // 이어진 Notion 회의록이 있으면 일지 루틴이 쓰는 줄과 같은 모양으로 한 줄 — 주소는 넣지 않는다
  const notes = note ? [`회의록: Notion ${note.db ? `${note.db} > ` : ''}${note.title}`] : [];
  return renderCase({ title, calendar: true, notes, acts: [], deliverables: [] });
}

/** 그 일지에 같은 회의 블록이 이미 있는가 — 루틴과 같은 판정(캘린더 표시 + 같은 사안 키), 고객사 표지가 다르면 다른 회의 */
export function hasEventBlock(text: string, block: string): boolean {
  const want = parseWorklog(block).blocks[0];
  if (!want) return false;
  return parseWorklog(text).blocks.some((b) => b.calendar && caseKey(b) === caseKey(want) && (b.client ?? '') === (want.client ?? ''));
}

/**
 * `anchor` — 붙인 블록의 첫 ■ 사안(같은 사안의 블록에 덧붙였으면 그 블록). 할 일·일정을 그 블록에 이을 때 쓴다.
 * `merged` — 그날 일지에 같은 사안이 있어 그 블록 안에 덧붙였다. `notice` — 블록은 적었지만 파일 이름은 바꾸지 못한 까닭
 */
export type AppendResult =
  | { ok: true; name: string; created: boolean; merged?: boolean; anchor: WorklogAnchor | null; notice?: string }
  | { ok: false; error: string; duplicate?: boolean };

export interface AppendRequest {
  folder: string;
  date: string;
  /** 이 작업의 요약 — 새 일지의 제목이 되고, 있는 일지면 첫 줄 제목과 파일 이름 끝에 더한다. ''이면 더하지 않는다 */
  summary: string;
  block: string;
  /** 같은 회의 블록이 이미 있으면 쓰지 않는다 */
  skipIfEventExists?: boolean;
}

/** 그날 일지에 블록을 덧붙인다(같은 사안이 있으면 그 블록 안에, 없으면 끝에) — 일지가 없으면 그 블록으로 새로 만든다 */
export async function appendToWorklog(api: PlannerApi, req: AppendRequest): Promise<AppendResult> {
  const list = await api.worklogList();
  if (!list.ok) return { ok: false, error: list.error };
  const hit = list.files.find((f) => f.folder === req.folder && f.date === req.date);
  const block = req.block.replace(/\s+$/, '');
  if (!hit) {
    const title = newTitle(req.summary, parseWorklog(block).blocks[0]?.title ?? '');
    const text = newWorklogText(req.date, title, block);
    const made = await api.worklogCreate({ folder: req.folder, date: req.date, title, text });
    if (made.ok) return { ok: true, name: made.name, created: true, anchor: appendedAnchor({ folder: req.folder, name: made.name, date: req.date }, text, block) };
    return { ok: false, error: made.code === 'exists' ? '그날 일지가 방금 생겼습니다 — 다시 눌러 주세요.' : made.error };
  }
  const read = await api.worklogRead(hit);
  if (!read.ok) return { ok: false, error: read.error };
  let base = read.text;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (req.skipIfEventExists && hasEventBlock(base, block)) return { ok: false, error: '그 일지에 같은 회의 블록이 이미 있습니다.', duplicate: true };
    const titled = withSummary(base, hit.name, req.summary);
    const placed = placeBlock(titled.text, block, hit.folder);
    if (placed.duplicate) return { ok: false, error: '그 일지의 그 사안에 같은 줄이 이미 있습니다.', duplicate: true };
    const text = placed.text;
    const saved = await api.worklogSave({ folder: hit.folder, name: hit.name, text, base, bom: read.bom, crlf: read.crlf });
    if (saved.ok) {
      // 내용을 쓴 뒤에 이름을 바꾼다 — 바꾸지 못해도 적은 것은 남는다
      const renamed = titled.name === hit.name ? null : await api.worklogRename({ folder: hit.folder, name: hit.name, title: titleInName(titled.name) });
      const name = renamed?.ok ? renamed.name : hit.name;
      return {
        ok: true,
        name,
        created: false,
        ...(placed.merged ? { merged: true } : {}),
        anchor: placedAnchor({ folder: hit.folder, name, date: hit.date }, text, placed, block),
        ...(renamed && !renamed.ok ? { notice: `첫 줄 제목에는 더했지만 파일 이름은 바꾸지 못했습니다: ${renamed.error}` } : {}),
      };
    }
    if (saved.code !== 'changed') return { ok: false, error: saved.error };
    // 읽은 뒤 바뀌었다(루틴이 덧붙였거나 메모장에서 고침) — 바뀐 내용에 다시 놓는다
    base = saved.disk;
  }
  return { ok: false, error: '일지가 계속 바뀌고 있어 쓰지 못했습니다 — 잠시 뒤 다시 눌러 주세요.' };
}
