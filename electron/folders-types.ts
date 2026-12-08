/**
 * 사이드바의 폴더 — 붙인 폴더와 그 안의 한 층 (main ↔ renderer 공용 타입).
 * 앱은 폴더를 옮기거나 베끼지 않는다. 지금 자리의 폴더를 "붙여" 보이기만 한다.
 */

/** 작업일지 폴더의 열쇠 — 붙인 폴더의 열쇠는 그 폴더의 전체 경로다 */
export const WORK_ROOT_ID = 'work';

export interface FolderRoot {
  /** `work`(작업일지 폴더) 또는 붙인 폴더의 전체 경로 */
  id: string;
  /** 보이는 이름 — 경로의 마지막 이름 */
  name: string;
  /** 전체 경로 (설명 글) */
  path: string;
  /** 작업일지 폴더인가 — 뗄 수 없다(작업일지 화면에서 바꾼다) */
  work: boolean;
  /** 지금은 없는 폴더 — 드라이브가 빠졌거나 지워졌거나 이름이 바뀜 */
  missing?: boolean;
}

export interface FolderEntry {
  name: string;
  dir: boolean;
  /** 폴더일 때 — 안에 보이는 항목 수 (세지 못했으면 없다) */
  count?: number;
}

export type FolderRootsResult = { ok: true; roots: FolderRoot[] } | { ok: false; error: string };

export type FolderListResult =
  /** `more` — 한 층에 보이는 수를 넘어 줄인 항목 수 */
  | { ok: true; entries: FolderEntry[]; more: number }
  | { ok: false; error: string };

export type FolderActionResult = { ok: true } | { ok: false; error: string };

/** 폴더 안의 한 자리 — `rel`은 그 폴더에서의 상대 경로(`/`로 잇는다, 폴더 자체면 '') */
export interface FolderRef {
  root: string;
  rel: string;
}
