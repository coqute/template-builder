import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { trapTab } from '../lib/dialog';

export interface ChooserHandle {
  /** 고르기 창을 열고 찾기 칸에 커서를 둔다 — 이미 열려 있으면 커서만 옮긴다 */
  open(): void;
  close(): void;
}

interface Props {
  /** 창의 이름 — "일지 고르기" */
  label: string;
  /** 단추의 말풍선 — `이름 — 설명 (단축키)` */
  hint?: string;
  /** 단추에 보이는 것 — 지금 연 것의 이름 */
  children: React.ReactNode;
  /** 창의 내용. 하나를 골랐으면 close를 부른다(초점은 고른 쪽이 정한다) */
  panel: (close: () => void) => React.ReactNode;
  /** 창의 폭 — 창이 좁으면 그만큼 줄어든다 */
  width?: number;
  /** 창의 높이 — 주면 그 높이로 고정한다(찾는 동안 결과 수에 따라 출렁이지 않게). 주지 않으면 내용만큼, 넘치면 스크롤 */
  height?: number;
  /** 지금 연 것 — 단추의 data-value에 싣는다(테스트·점검 도구가 읽는다) */
  value?: string;
  disabled?: boolean;
}

const GAP = 4;
const EDGE = 8;
const MAX_HEIGHT = 640;
const MIN_HEIGHT = 180;

interface Place {
  top: number;
  left: number;
  width: number;
  room: number;
}

/**
 * 고르기 단추와 창(v0.34.0) — 화면 안에 목록 단을 따로 두지 않는다. 지금 연 것의 이름이 적힌 자리가 곧 고르는 단추이고,
 * 누르면 그 아래에 목록이 뜬다. 하나를 고르거나 밖을 누르거나 Esc를 누르면 닫힌다.
 *
 * - 창은 문서 맨 위(body)에 띄운다 — 머리 줄이 넘치는 것을 잘라서, 그 안에 펼치면 잘린다.
 * - 뒤 화면을 가리지 않는다(어두운 바탕 없음). 편집하던 글이 그대로 보인다.
 * - 키보드: 열리면 `data-autofocus` 칸에 커서, ↑↓로 `data-row` 줄을 오가고, Tab은 창 안에서 돈다.
 * - 열릴 때 지금 연 것(`aria-current="true"`)이 `data-scroll` 칸의 가운데에 오게 한다.
 */
export const Chooser = forwardRef<ChooserHandle, Props>(function Chooser({ label, hint, children, panel, width = 440, height, value, disabled }, ref) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const focusFirst = useCallback(() => {
    const root = panelRef.current;
    if (!root) return;
    const first = root.querySelector<HTMLElement>('[data-autofocus]') ?? root;
    first.focus();
    if (first instanceof HTMLInputElement) first.select();
  }, []);

  const close = useCallback(() => setOpen(false), []);
  useImperativeHandle(
    ref,
    () => ({
      open: () => {
        if (disabled) return;
        setOpen(true);
        focusFirst();
      },
      close,
    }),
    [disabled, close, focusFirst],
  );

  useLayoutEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    const put = () => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(width, window.innerWidth - EDGE * 2);
      const top = Math.round(r.bottom + GAP);
      const next = {
        top,
        left: Math.round(Math.max(EDGE, Math.min(r.left, window.innerWidth - w - EDGE))),
        width: w,
        room: Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, window.innerHeight - top - EDGE)),
      };
      setPlace((cur) => (cur && cur.top === next.top && cur.left === next.left && cur.width === next.width && cur.room === next.room ? cur : next));
    };
    put();
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchorRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      // 창 안의 칸이 먼저 쓴 Esc(찾는 낱말 지우기)는 닫지 않는다
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setOpen(false);
      anchorRef.current?.focus();
    };
    window.addEventListener('resize', put);
    window.addEventListener('mousedown', outside);
    window.addEventListener('keydown', esc);
    // 사이드바를 접고 펴면 단추가 옆으로 옮겨 간다 — 본문 폭이 바뀌는 동안 따라간다
    const frame = anchorRef.current?.closest('.tb-page') ?? null;
    const watch = frame && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(put) : null;
    if (frame) watch?.observe(frame);
    return () => {
      window.removeEventListener('resize', put);
      window.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', esc);
      watch?.disconnect();
    };
  }, [open, width]);

  // 열렸을 때 한 번 — 커서를 찾기 칸에 두고, 지금 연 것을 목록 가운데에 놓는다
  const shown = open && place !== null;
  useEffect(() => {
    if (!shown) return;
    focusFirst();
    const root = panelRef.current;
    const cur = root?.querySelector<HTMLElement>('[aria-current="true"]');
    const box = cur?.closest<HTMLElement>('[data-scroll]');
    if (cur && box) box.scrollTop += cur.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2 + cur.offsetHeight / 2;
  }, [shown, focusFirst]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    trapTab(e.nativeEvent, panelRef.current);
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const root = panelRef.current;
    const at = document.activeElement as HTMLElement | null;
    if (!root || !at) return;
    const input = root.querySelector<HTMLElement>('[data-autofocus]');
    const onRow = at.hasAttribute('data-row');
    // 고르는 칸(select)에서는 화살표가 그 칸의 값을 바꾼다 — 건드리지 않는다
    if (!onRow && at !== input) return;
    const rows = [...root.querySelectorAll<HTMLElement>('[data-row]:not([disabled])')];
    if (rows.length === 0) return;
    e.preventDefault();
    const i = rows.indexOf(at);
    if (e.key === 'ArrowDown') rows[Math.min(i + 1, rows.length - 1)].focus();
    else if (i <= 0) (input ?? rows[0]).focus();
    else rows[i - 1].focus();
  };

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className="tb-choose"
        data-chooser=""
        data-value={value}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={hint}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="in">{children}</span>
        <ChevronDown size={13} className="cv" aria-hidden="true" />
      </button>
      {shown &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={label}
            tabIndex={-1}
            className="tb-menu tb-chooser"
            style={{ top: place.top, left: place.left, width: place.width, ...(height ? { height: Math.min(height, place.room) } : { maxHeight: place.room }) }}
            onKeyDown={onKeyDown}
          >
            {panel(close)}
          </div>,
          document.body,
        )}
    </>
  );
});
