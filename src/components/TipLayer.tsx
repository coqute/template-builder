import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * 말풍선 — 단추·아이콘에 마우스를 올리거나 키보드로 오면 곧바로 뜨는 이름표 (v0.32.0).
 *
 * 머리 줄의 아이콘 띠는 글자가 없다. 아이콘이 무엇을 하는지는 이 말풍선이 바로 알려 준다
 * (OS의 말풍선은 1초쯤 기다려야 뜨고, 단축키와 설명을 가르지 못한다).
 *
 * - 요소의 `title`을 그대로 읽는다 — 부르는 쪽은 고칠 것이 없고, 테스트도 `title`로 찾던 그대로다.
 * - 떠 있는 동안에는 `title`을 잠깐 떼어 OS의 말풍선이 겹쳐 뜨지 않게 하고, 떠나면 되돌린다.
 * - 글은 `이름 — 설명 (단축키 · 설명)` 꼴을 이름·단축키·설명으로 갈라 보인다. 꼴이 아니면 통째로 보인다.
 */

export interface TipText {
  label: string;
  hint?: string;
  keys?: string;
}

const KEY = /^(Ctrl|Alt|Shift|Cmd|F\d{1,2}|Esc|Enter|Del|Tab)(\b|\+)/;

/** `title` 글을 이름·단축키·설명으로 가른다 */
export function parseTip(text: string): TipText {
  let label = text.trim();
  let hint: string | undefined;
  let keys: string | undefined;
  const paren = /\s*\(([^()]*)\)$/.exec(label);
  if (paren) {
    const parts = paren[1].split(' · ');
    // 괄호 안이 단축키로 시작할 때만 가른다 — "새 일지 (날짜 고르기)" 같은 이름은 그대로 둔다
    if (KEY.test(parts[0])) {
      keys = parts[0];
      hint = parts.slice(1).join(' · ') || undefined;
      label = label.slice(0, paren.index);
    }
  }
  const dash = label.indexOf(' — ');
  if (dash > 0) {
    const tail = label.slice(dash + 3).trim();
    hint = hint ? `${tail}\n${hint}` : tail || undefined;
    label = label.slice(0, dash);
  }
  return { label: label.trim(), hint, keys };
}

interface Shown extends TipText {
  rect: DOMRect;
  side: 'below' | 'right';
  warm: boolean;
}

/** 누르는 것 — 올리면 바로 뜬다. 그 밖(잘린 글의 전체 보기 등)은 잠깐 머물러야 뜬다 */
const QUICK = 'button, a, summary, input, select, textarea, [role="button"], [role="tab"], [role="radio"], [role="menuitem"]';
const WAIT_QUICK = 140;
const WAIT_TEXT = 520;
/** 방금까지 말풍선이 떠 있었으면 옆 단추에서는 기다리지 않는다 */
const WARM_MS = 450;
const GAP = 7;
const EDGE = 6;

export function TipLayer() {
  const [tip, setTip] = useState<Shown | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let anchor: HTMLElement | null = null;
    /** 떼어 둔 title — 키보드로 왔을 때는 떼지 않는다(OS 말풍선은 마우스에만 뜬다) */
    let stash: string | null = null;
    let timer = 0;
    let watch = 0;
    let lastShown = -Infinity;
    let visible = false;

    const watcher = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
      // 올려 둔 사이에 화면이 title을 다시 달았다(켜고 끄는 단추의 이름이 바뀜) — 다시 떼고 글을 갈아 준다
      const t = anchor?.getAttribute('title');
      if (!anchor || stash === null || t === null || t === undefined) return;
      stash = t;
      anchor.removeAttribute('title');
      const next = parseTip(t);
      if (visible) setTip((cur) => (cur ? { ...cur, label: next.label, hint: next.hint, keys: next.keys } : cur));
    });

    const drop = () => {
      window.clearTimeout(timer);
      window.clearInterval(watch);
      watcher?.disconnect();
      if (anchor && stash !== null && anchor.isConnected && !anchor.hasAttribute('title')) anchor.setAttribute('title', stash);
      if (visible) lastShown = performance.now();
      anchor = null;
      stash = null;
      visible = false;
      setTip(null);
    };

    /** 말풍선만 걷는다 — 올려 둔 채 눌렀을 때. title은 떠날 때까지 떼어 둔다(OS 말풍선이 뒤늦게 뜨지 않게) */
    const hush = () => {
      window.clearTimeout(timer);
      if (visible) lastShown = performance.now();
      visible = false;
      setTip(null);
    };

    const show = (el: HTMLElement, byKeyboard: boolean) => {
      if (el === anchor) return;
      drop();
      const text = el.getAttribute('title');
      if (!text || !text.trim()) return;
      anchor = el;
      if (!byKeyboard) {
        stash = text;
        el.removeAttribute('title');
        watcher?.observe(el, { attributes: true, attributeFilter: ['title'] });
      }
      const warm = performance.now() - lastShown < WARM_MS;
      const wait = byKeyboard || warm ? 0 : el.matches(QUICK) ? WAIT_QUICK : WAIT_TEXT;
      timer = window.setTimeout(() => {
        if (anchor !== el || !el.isConnected) return drop();
        visible = true;
        setTip({ ...parseTip(text), rect: el.getBoundingClientRect(), side: el.closest('[data-tip-side]')?.getAttribute('data-tip-side') === 'right' ? 'right' : 'below', warm });
        // 올려 둔 것이 화면에서 사라지면(창이 닫힘) 떠날 때를 알 수 없다 — 가끔 살핀다
        window.clearInterval(watch);
        watch = window.setInterval(() => {
          if (!anchor?.isConnected) drop();
        }, 300);
      }, wait);
    };

    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const target = e.target instanceof Element ? e.target : null;
      if (anchor && target && anchor.contains(target)) {
        // 올려 둔 것 안에서 움직였다 — 안쪽에 따로 이름표가 달린 것이 있으면 그쪽으로
        const inner = target.closest<HTMLElement>('[title]');
        if (inner && inner !== anchor && anchor.contains(inner)) show(inner, false);
        return;
      }
      const el = target?.closest<HTMLElement>('[title]') ?? null;
      if (el) show(el, false);
      else if (anchor) drop();
    };
    const focusIn = (e: FocusEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (!el || !el.hasAttribute('title')) return;
      let keyboard = false;
      try {
        keyboard = el.matches(':focus-visible');
      } catch {
        // 선택자를 모르는 엔진
      }
      // 글을 쓰는 칸은 키보드 초점에 띄우지 않는다 — 쓰는 글을 가린다
      if (keyboard && !el.matches('input, textarea, select, [contenteditable="true"]')) show(el, true);
    };
    const focusOut = (e: FocusEvent) => {
      if (anchor && e.target === anchor && stash === null) drop();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Tab' || e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
      if (stash === null) drop();
      else hush();
    };

    document.addEventListener('pointerover', over);
    document.addEventListener('pointerdown', hush);
    document.addEventListener('focusin', focusIn);
    document.addEventListener('focusout', focusOut);
    document.addEventListener('keydown', key);
    document.addEventListener('scroll', hush, true);
    document.documentElement.addEventListener('pointerleave', drop);
    window.addEventListener('blur', drop);
    return () => {
      drop();
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerdown', hush);
      document.removeEventListener('focusin', focusIn);
      document.removeEventListener('focusout', focusOut);
      document.removeEventListener('keydown', key);
      document.removeEventListener('scroll', hush, true);
      document.documentElement.removeEventListener('pointerleave', drop);
      window.removeEventListener('blur', drop);
    };
  }, []);

  // 자리 — 그린 뒤 크기를 재어 놓는다. 아래(가운데 맞춤)가 기본이고, 사이드바의 것은 오른쪽에 둔다. 창 밖으로 나가지 않게 당긴다
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || !tip) return;
    const { rect, side } = tip;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left: number;
    let top: number;
    if (side === 'right' && rect.right + GAP + w <= vw - EDGE) {
      left = rect.right + GAP;
      top = rect.top + rect.height / 2 - h / 2;
    } else {
      left = rect.left + rect.width / 2 - w / 2;
      top = rect.bottom + GAP;
      if (top + h > vh - EDGE) top = rect.top - GAP - h;
    }
    left = Math.max(EDGE, Math.min(left, vw - EDGE - w));
    top = Math.max(EDGE, Math.min(top, vh - EDGE - h));
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;
  }, [tip]);

  if (!tip || typeof document === 'undefined') return null;
  return createPortal(
    <div ref={boxRef} className="tb-tip" role="tooltip" data-side={tip.side} data-warm={tip.warm ? '' : undefined}>
      <b>{tip.label}</b>
      {tip.keys && <kbd>{tip.keys}</kbd>}
      {tip.hint && <span>{tip.hint}</span>}
    </div>,
    document.body,
  );
}
