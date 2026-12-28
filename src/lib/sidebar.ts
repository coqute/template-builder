/**
 * 사이드바의 접힘과 본문의 폭 — 앱 틀이 쓴다.
 *
 * - 접으면 사이드바는 떼지 않고 48px의 좁은 띠가 된다(v0.33.0 — 모양은 tokens.css의 `.tb-side[data-rail]`).
 * - 사용자가 접거나 편 적이 있으면 그 값을 따른다. 없으면 창이 좁을 때(AUTO_COLLAPSE_BELOW 아래) 접힌 채로 시작한다
 *   — 가장 작은 창(980px)에서 사이드바 232px를 빼면 편집기와 미리보기가 나란히 놓일 자리가 모자란다.
 * - 본문이 NARROW_BELOW보다 좁으면 머리 줄과 루틴 화면이 좁은 배치가 된다(`[data-narrow]`). 창 폭이 아니라
 *   본문 폭으로 가른다 — 같은 창이라도 사이드바를 펴면 본문이 좁아지기 때문이다.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { safeRemoveItem, safeSetItem } from './storage';

export const SIDEBAR_KEY = 'tb:sidebar';
export const AUTO_COLLAPSE_BELOW = 1100;
/** 본문이 이보다 좁으면 머리 줄의 보조 단추가 아이콘만 남고 루틴 화면이 한 단이 된다. 홈의 두 단은 제 폭(800px)으로 따로 정한다(planner.css) */
export const NARROW_BELOW = 1000;

type Pref = 'open' | 'closed' | null;

function loadPref(): Pref {
  if (typeof localStorage === 'undefined') return null;
  const v = localStorage.getItem(SIDEBAR_KEY);
  return v === 'open' || v === 'closed' ? v : null;
}

const winWidth = () => (typeof window === 'undefined' ? AUTO_COLLAPSE_BELOW : window.innerWidth);

export function useSidebar(): { collapsed: boolean; toggle: () => void } {
  const [pref, setPref] = useState<Pref>(loadPref);
  const [smallWindow, setSmallWindow] = useState(() => winWidth() < AUTO_COLLAPSE_BELOW);

  useEffect(() => {
    const onResize = () => setSmallWindow(winWidth() < AUTO_COLLAPSE_BELOW);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const collapsed = pref ? pref === 'closed' : smallWindow;
  const state = useRef({ collapsed, smallWindow });
  state.current = { collapsed, smallWindow };

  const toggle = useCallback(() => {
    const next = state.current.collapsed ? 'open' : 'closed';
    // 창 크기가 정해 주는 값과 같으면 적어 두지 않는다 — 창을 키우고 줄일 때 다시 스스로 따라가게
    const auto = state.current.smallWindow ? 'closed' : 'open';
    if (next === auto) safeRemoveItem(SIDEBAR_KEY);
    else safeSetItem(SIDEBAR_KEY, next);
    setPref(next === auto ? null : next);
  }, []);

  return { collapsed, toggle };
}

/** 그 요소의 폭이 NARROW_BELOW보다 좁은가 — 폭을 잴 수 없는 환경(테스트)에서는 좁지 않은 것으로 둔다 */
export function useNarrow(): { ref: (el: HTMLElement | null) => void; narrow: boolean } {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      if (w > 0) setNarrow(w < NARROW_BELOW);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return { ref: setEl, narrow };
}
