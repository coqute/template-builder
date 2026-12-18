/**
 * 확인 절차 — 기본 문의를 받았을 때 솔루션별로 먼저 볼 것을 적은 매뉴얼 폴더 (main ↔ renderer 공용 타입).
 * 앱은 폴더의 .md 파일을 읽기만 한다. 고치는 일은 파일에서 한다(기본 프로그램으로 열기).
 */

export interface ManualFile {
  /** 파일 이름 (`01-앱.md`) — 고르기 순서는 이 이름 순 */
  name: string;
  text: string;
  /** 마지막으로 고친 때 (ms) */
  mtime: number;
}

export type ManualReadResult =
  | {
      ok: true;
      /** 읽은 폴더의 전체 경로 */
      folder: string;
      /** 사용자가 고른 폴더인가 — 아니면 기본 폴더 */
      picked: boolean;
      /** 폴더가 없으면 false — 그때 files는 비어 있다 */
      exists: boolean;
      files: ManualFile[];
    }
  | { ok: false; error: string };

export type ManualActionResult = { ok: true } | { ok: false; error: string };
