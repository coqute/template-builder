/**
 * 사이드바의 폴더가 쓰는 main 쪽 통로. 앱에서는 preload가 내놓은 `window.reportApi`,
 * 웹 미리보기(vite dev)처럼 그것이 없으면 합성 폴더로 도는 가짜 통로(preview.ts)를 쓴다 — 화면 확인용이다.
 */
import type { FolderActionResult, FolderListResult, FolderRef, FolderRootsResult } from '../../electron/folders-types';
import { createFoldersPreview } from './preview';

export interface FoldersApi {
  /** 가짜 통로인가 (웹 미리보기) */
  preview: boolean;
  roots(): Promise<FolderRootsResult>;
  /** 폴더 고르기 창을 띄워 붙인다 — 그만두면 목록 그대로 */
  attach(): Promise<FolderRootsResult>;
  /** 목록에서만 뺀다 — 디스크의 폴더는 그대로 */
  detach(id: string): Promise<FolderRootsResult>;
  list(ref: FolderRef): Promise<FolderListResult>;
  /** 기본 프로그램으로 열기 */
  open(ref: FolderRef): Promise<FolderActionResult>;
  /** 탐색기에서 보기 */
  reveal(ref: FolderRef): Promise<FolderActionResult>;
}

let preview: FoldersApi | null = null;

export function foldersApi(): FoldersApi {
  const api = typeof window === 'undefined' ? undefined : window.reportApi;
  if (api?.foldersRoots) {
    return {
      preview: false,
      roots: () => api.foldersRoots(),
      attach: () => api.foldersAttach(),
      detach: (id) => api.foldersDetach(id),
      list: (ref) => api.foldersList(ref),
      open: (ref) => api.foldersOpen(ref),
      reveal: (ref) => api.foldersReveal(ref),
    };
  }
  preview ??= createFoldersPreview();
  return preview;
}
