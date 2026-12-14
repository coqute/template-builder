/**
 * 이름이 바뀐 일지 파일을 가리키는 홈의 이음 바로잡기 (v0.34.5) — fs와 저장소만 쓴다(Electron이 없어 앱·MCP 도구·테스트가 함께 부른다).
 *
 * 할 일·일정 이음은 일지를 `폴더 + 파일 이름`으로 가리킨다. 파일 이름은 `[날짜] 제목.txt`이고, 제목은 그날 한 일에 맞춰
 * 고쳐 적는다 — 앱의 "파일명을 1행에 맞추기"든 탐색기든. 그러면 이음이 옛 이름에 남아 홈에서 그 일지를 열 수 없었다.
 * 찾는 규칙은 화면과 같다(src/planner/anchor.ts의 anchorFile): 같은 폴더의 같은 날짜 파일.
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { applyToStore } from './planner-store';
import { decodeWorklog } from './worklog-codec';
import { WORKLOG_NAME_RE } from './worklog-types';
import { anchorFile, hasAnchorCase, type AnchorFile } from '../src/planner/anchor';
import type { PlannerState, WorklogAnchor } from '../src/planner/types';

const MAX_FILE_BYTES = 2 * 1024 * 1024;

export interface FileMove {
  folder: string;
  from: string;
  to: string;
  /** 그 이름을 가리키던 이음 수 */
  count: number;
}

/** 저장소의 닻 모두 — 할 일의 일지 사안과 일정 이음 */
export function storeAnchors(state: Pick<PlannerState, 'tasks' | 'links'>): WorklogAnchor[] {
  return [...state.tasks.flatMap((t) => (t.origin.kind === 'worklog' ? [t.origin.anchor] : [])), ...state.links.map((l) => l.anchor)];
}

/** 그 폴더의 날짜 파일 — 읽을 수 없는 폴더면 null(이름이 바뀐 폴더는 폴더 쪽 바로잡기가 맡는다) */
async function datedFiles(root: string, folder: string): Promise<AnchorFile[] | null> {
  if (folder === '.' || folder === '..' || /[\\/]/.test(folder)) return null;
  let names: string[];
  try {
    names = (await fs.readdir(path.join(root, folder), { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return null;
  }
  const out: AnchorFile[] = [];
  for (const name of names) {
    const m = WORKLOG_NAME_RE.exec(name);
    if (m) out.push({ folder, name, date: m[1] });
  }
  return out;
}

async function readText(file: string): Promise<string> {
  try {
    if ((await fs.stat(file)).size > MAX_FILE_BYTES) return '';
    return decodeWorklog(await fs.readFile(file)).text;
  } catch {
    return ''; // 읽는 사이 사라졌거나 잠긴 파일 — 그 사안이 든 파일로 치지 않는다
  }
}

/**
 * 없어진 이름을 가리키는 닻이 지금 어느 파일을 가리켜야 하는지 — 옮길 것만 돌려준다.
 * 폴더 목록만 읽고, 본문은 같은 날짜 파일이 둘 이상일 때만 읽는다. 같은 옛 이름을 가리키던 닻들이 서로 다른 파일로 갈리면 옮기지 않는다.
 */
export async function renamedAnchorFiles(root: string, anchors: readonly WorklogAnchor[]): Promise<FileMove[]> {
  const byFolder = new Map<string, WorklogAnchor[]>();
  for (const a of anchors) byFolder.set(a.folder, [...(byFolder.get(a.folder) ?? []), a]);
  const out: FileMove[] = [];
  for (const [folder, list] of byFolder) {
    const files = await datedFiles(root, folder);
    if (!files) continue;
    const have = new Set(files.map((f) => f.name));
    const lost = new Map<string, WorklogAnchor[]>();
    for (const a of list) if (!have.has(a.name)) lost.set(a.name, [...(lost.get(a.name) ?? []), a]);
    for (const [from, group] of lost) {
      const dates = new Set(group.map((a) => a.date));
      const same = files.filter((f) => dates.has(f.date));
      const texts = new Map<string, string>();
      if (same.length > 1) for (const f of same) texts.set(f.name, await readText(path.join(root, folder, f.name)));
      const targets = new Set(group.map((a) => anchorFile(files, a, (f) => hasAnchorCase(texts.get(f.name) ?? '', a))?.name ?? ''));
      const [to] = [...targets];
      if (targets.size === 1 && to) out.push({ folder, from, to, count: group.length });
    }
  }
  return out;
}

/** 이름이 바뀐 일지를 가리키던 이음을 새 이름으로 옮긴다 — 옮긴 이음 수. 옮긴 것은 바뀐 기록에 남는다 */
export async function healFileAnchors(dir: string, root: string, state: Pick<PlannerState, 'tasks' | 'links'>, by: 'app' | 'claude' = 'app'): Promise<number> {
  const anchors = storeAnchors(state);
  if (anchors.length === 0) return 0;
  let moved = 0;
  for (const m of await renamedAnchorFiles(root, anchors)) {
    const r = await applyToStore(dir, { type: 'worklog.file', folder: m.folder, from: m.from, to: m.to }, by);
    if (r.ok) moved += m.count;
  }
  return moved;
}
