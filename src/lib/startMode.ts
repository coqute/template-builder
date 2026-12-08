/**
 * 시작 화면 설정 — 켤 때 늘 홈으로 열지, 마지막으로 보던 화면으로 열지.
 * React에 기대지 않는다: 화면(useDocType)뿐 아니라 창이 뜨기 전의 preload도 읽는다(홈으로 여는 실행인지 보려고).
 */
import { safeSetItem } from './storage';

/** 마지막으로 보던 화면의 id */
export const DOC_TYPE_KEY = 'tb:doc-type';
/** 시작 화면 — 'home'(기본: 켤 때 늘 홈) · 'last'(마지막으로 보던 화면) */
export const START_KEY = 'tb:start:v1';
/** 홈 화면의 id — 사이드바의 로고와 홈 줄이 이 화면으로 간다 */
export const HOME_ID = 'home';

export type StartMode = 'home' | 'last';

export function loadStartMode(): StartMode {
  if (typeof localStorage === 'undefined') return 'home';
  return localStorage.getItem(START_KEY) === 'last' ? 'last' : 'home';
}

export function saveStartMode(mode: StartMode): void {
  safeSetItem(START_KEY, mode);
}

/**
 * 이번 실행이 홈으로 열리는가 — 저장된 값만으로 가린다(useDocType이 처음 화면을 정하는 규칙과 같다):
 * 기본은 늘 홈, "마지막으로 보던 화면"을 골랐으면 그 화면이 홈이거나 없을 때만.
 */
export function startsAtHome(get: (key: string) => string | null): boolean {
  if (get(START_KEY) !== 'last') return true;
  const last = get(DOC_TYPE_KEY);
  return !last || last === HOME_ID;
}
