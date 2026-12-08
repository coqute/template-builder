/**
 * 폴더 나무의 한 층을 보이는 순서로 놓는다 — 화면 없이 도는 계산만 둔다.
 *
 * - 폴더 먼저. 그다음 날짜가 붙은 파일(일지 `[YYYY-MM-DD] …`, 주간보고 `[YYYY.MM.DD ~ …`)을 새것부터.
 * - 날짜 파일이 많으면 달로 묶는다(가장 새 달만 펴 둔다) — 백 개가 넘는 일지를 한 줄로 늘어놓지 않게.
 * - 나머지 파일은 받은 순서(이름순) 그대로.
 */
import type { FolderEntry } from '../../electron/folders-types';
import type { WorklogFileRef } from '../../electron/worklog-types';
import { dowOf } from '../lib/dates';

const LOG_RE = /^\[(\d{4}-\d{2}-\d{2})\]\s*(.*?)\.txt$/i;
const DATED_RE = /^\[(\d{4})[-.](\d{2})[-.](\d{2})/;
/** 날짜 파일이 이보다 많으면 달로 묶는다 */
export const GROUP_OVER = 12;

export interface FileRow {
  kind: 'file';
  name: string;
  /** 보이는 글 — 일지는 `12-04 금 · 제목`, 그 밖에는 파일 이름 */
  label: string;
}
export interface MonthRow {
  kind: 'month';
  /** `2026-12` */
  ym: string;
  /** `2026. 12월` */
  label: string;
  files: FileRow[];
}
export interface DirRow {
  kind: 'dir';
  name: string;
  count?: number;
}
export type TreeRow = DirRow | MonthRow | FileRow;

/** 일지 파일 이름에서 날짜와 제목 */
export function logName(name: string): { date: string; title: string } | null {
  const m = LOG_RE.exec(name);
  return m ? { date: m[1], title: m[2].trim() } : null;
}

function fileRow(name: string): FileRow {
  const log = logName(name);
  return { kind: 'file', name, label: log ? `${log.date.slice(5)} ${dowOf(log.date)}${log.title ? ` · ${log.title}` : ''}` : name };
}

export function arrange(entries: readonly FolderEntry[]): TreeRow[] {
  const dirs: DirRow[] = entries.filter((e) => e.dir).map((e) => ({ kind: 'dir', name: e.name, ...(e.count === undefined ? {} : { count: e.count }) }));
  const dated: Array<{ key: string; name: string }> = [];
  const rest: FileRow[] = [];
  for (const e of entries) {
    if (e.dir) continue;
    const m = DATED_RE.exec(e.name);
    if (m) dated.push({ key: `${m[1]}-${m[2]}-${m[3]}`, name: e.name });
    else rest.push(fileRow(e.name));
  }
  dated.sort((a, b) => (a.key === b.key ? a.name.localeCompare(b.name, 'ko') : a.key < b.key ? 1 : -1));
  if (dated.length <= GROUP_OVER) return [...dirs, ...dated.map((d) => fileRow(d.name)), ...rest];
  const months: MonthRow[] = [];
  for (const d of dated) {
    const ym = d.key.slice(0, 7);
    let cur = months[months.length - 1];
    if (!cur || cur.ym !== ym) {
      cur = { kind: 'month', ym, label: `${ym.slice(0, 4)}. ${Number(ym.slice(5))}월`, files: [] };
      months.push(cur);
    }
    cur.files.push(fileRow(d.name));
  }
  return [...dirs, ...months, ...rest];
}

export function joinRel(rel: string, name: string): string {
  return rel ? `${rel}/${name}` : name;
}

/**
 * 작업일지 폴더 안의 그 자리가 작업일지 화면이 여는 일지인가 — 폴더 바로 아래이거나 한 층 아래의 날짜 파일만.
 * 맞으면 그 화면이 쓰는 이름(폴더·파일)으로 돌려준다.
 */
export function worklogRef(rel: string): WorklogFileRef | null {
  const parts = rel.split('/').filter(Boolean);
  if (parts.length === 0 || parts.length > 2) return null;
  const name = parts[parts.length - 1];
  if (!logName(name)) return null;
  return { folder: parts.length === 2 ? parts[0] : '', name };
}

export const dirKey = (root: string, rel: string) => `${root}|${rel}`;
export const monthKey = (root: string, rel: string, ym: string) => `${root}|${rel}|@${ym}`;
