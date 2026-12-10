/**
 * 고르기 단추와 창 (v0.34.0) — 화면 안에 목록 단을 따로 두지 않는다. 지금 연 것의 이름이 적힌 자리가 고르는 단추이고,
 * 누르면 그 아래에 목록이 뜬다. (작업일지 화면에서의 쓰임은 tests/worklog-customers-ui.test.tsx)
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRef, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { Chooser, type ChooserHandle } from '../src/components/Chooser';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

const ITEMS = ['가나 점검', '다라 설치', '마바 회의'];

function Demo({ withSearch = true, handle }: { withSearch?: boolean; handle?: React.RefObject<ChooserHandle> }) {
  const [cur, setCur] = useState(ITEMS[0]);
  const [q, setQ] = useState('');
  return (
    <div className="tb-page">
      <Chooser
        ref={handle}
        label="항목 고르기"
        hint="항목 고르기 — 3개"
        value={cur}
        panel={(close) => (
          <div>
            {withSearch && (
              <input
                data-autofocus=""
                aria-label="찾기"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && q) {
                    e.preventDefault();
                    setQ('');
                  }
                }}
              />
            )}
            <div data-scroll="">
              {ITEMS.filter((i) => i.includes(q)).map((i) => (
                <button
                  key={i}
                  type="button"
                  data-row=""
                  aria-current={i === cur ? 'true' : undefined}
                  onClick={() => {
                    close();
                    setCur(i);
                  }}
                >
                  {i}
                </button>
              ))}
              <select aria-label="등급" defaultValue="A">
                <option>A</option>
                <option>B</option>
              </select>
            </div>
          </div>
        )}
      >
        <span>{cur}</span>
      </Chooser>
      <button type="button">다른 단추</button>
    </div>
  );
}

const button = () => document.querySelector('button[data-chooser]') as HTMLButtonElement;
const panel = () => document.querySelector('[role=dialog][aria-label="항목 고르기"]') as HTMLElement | null;
const rows = () => [...panel()!.querySelectorAll('[data-row]')] as HTMLButtonElement[];
const key = (target: Element, k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(target, { key: k, bubbles: true, cancelable: true, ...init });

describe('고르기 단추', () => {
  it('닫혀 있는 동안에는 목록을 그리지 않는다 — 단추는 지금 고른 것을 보인다', () => {
    render(<Demo />);
    expect(panel()).toBeNull();
    expect(button().textContent).toBe('가나 점검');
    expect(button().dataset.value).toBe('가나 점검');
    expect(button().title).toBe('항목 고르기 — 3개');
    expect(button().getAttribute('aria-haspopup')).toBe('dialog');
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('누르면 창이 body에 뜨고(머리 줄이 잘라 내지 않게) 찾기 칸에 커서가 간다', () => {
    render(<Demo />);
    act(() => button().click());
    const p = panel()!;
    expect(p.parentElement).toBe(document.body);
    expect(p.className).toContain('tb-chooser');
    expect(p.className).toContain('tb-menu'); // 열릴 때의 움직임은 메뉴와 같은 것을 쓴다
    expect(p.style.position === '' || p.style.position === 'fixed').toBe(true);
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(p.querySelector('input'));
    expect(document.querySelector('.fixed.inset-0')).toBeNull(); // 뒤 화면을 가리는 바탕이 없다
  });

  it('찾기 칸이 없으면 data-autofocus가 붙은 줄이나 창에 커서가 간다', () => {
    render(<Demo withSearch={false} />);
    act(() => button().click());
    expect(document.activeElement).toBe(panel());
  });

  it('하나를 고르면 닫히고 단추가 그것을 보인다', () => {
    render(<Demo />);
    act(() => button().click());
    act(() => rows()[2].click());
    expect(panel()).toBeNull();
    expect(button().textContent).toBe('마바 회의');
    act(() => button().click());
    expect(panel()!.querySelector('[aria-current="true"]')!.textContent).toBe('마바 회의');
  });

  it('Esc는 닫고 단추로 돌아간다 — 창 안의 칸이 먼저 쓴 Esc(찾는 낱말 지우기)에는 닫지 않는다', () => {
    render(<Demo />);
    act(() => button().click());
    const input = panel()!.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '설치' } });
    expect(rows()).toHaveLength(1);
    key(input, 'Escape');
    expect(panel()).not.toBeNull();
    expect(rows()).toHaveLength(3);
    key(input, 'Escape');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('밖을 누르면 닫힌다 — 단추와 창 안은 밖이 아니다', () => {
    render(<Demo />);
    act(() => button().click());
    fireEvent.mouseDown(rows()[0]);
    expect(panel()).not.toBeNull();
    fireEvent.mouseDown(button());
    expect(panel()).not.toBeNull();
    fireEvent.mouseDown([...document.querySelectorAll('button')].find((b) => b.textContent === '다른 단추')!);
    expect(panel()).toBeNull();
  });

  it('↑↓는 줄을 오간다 — 고르는 칸(select)에서는 건드리지 않는다', () => {
    render(<Demo />);
    act(() => button().click());
    const input = panel()!.querySelector('input') as HTMLInputElement;
    key(input, 'ArrowDown');
    expect(document.activeElement).toBe(rows()[0]);
    key(rows()[0], 'ArrowDown');
    key(rows()[1], 'ArrowDown');
    key(rows()[2], 'ArrowDown'); // 마지막 줄에서 더 내려가지 않는다
    expect(document.activeElement).toBe(rows()[2]);
    key(rows()[2], 'ArrowUp');
    expect(document.activeElement).toBe(rows()[1]);
    key(rows()[1], 'ArrowUp');
    key(rows()[0], 'ArrowUp');
    expect(document.activeElement).toBe(input);
    const select = panel()!.querySelector('select') as HTMLSelectElement;
    select.focus();
    const e = key(select, 'ArrowDown');
    expect(e).toBe(true); // 기본 동작을 막지 않았다
    expect(document.activeElement).toBe(select);
  });

  it('Tab은 창 안에서 돈다', () => {
    render(<Demo />);
    act(() => button().click());
    const select = panel()!.querySelector('select') as HTMLSelectElement;
    const input = panel()!.querySelector('input') as HTMLInputElement;
    select.focus();
    key(select, 'Tab');
    expect(document.activeElement).toBe(input);
    key(input, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(select);
  });

  it('밖에서 열 수 있다(단축키) — 이미 열려 있으면 커서만 찾기 칸으로', () => {
    const handle = createRef<ChooserHandle>();
    render(<Demo handle={handle} />);
    act(() => handle.current!.open());
    const input = panel()!.querySelector('input') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    rows()[1].focus();
    act(() => handle.current!.open());
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(input);
    act(() => handle.current!.close());
    expect(panel()).toBeNull();
  });
});

describe('고르기 단추 — 모양', () => {
  const css = readFileSync(path.join(process.cwd(), 'src/styles/tokens.css'), 'utf8');
  const rule = (sel: string) => css.match(new RegExp(`${sel.replace(/[.[\]='-]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

  it('단추는 테두리가 있는 칸이고 열리면 테두리가 짙어진다 — 창은 고정 자리 · 왼쪽 위에서 커진다', () => {
    expect(rule('.tb-choose')).toContain('border: 1px solid var(--rule)');
    expect(rule(".tb-choose[aria-expanded='true']")).toContain('border-color: var(--fg)');
    expect(rule('.tb-chooser')).toContain('position: fixed');
    expect(rule('.tb-chooser')).toContain('transform-origin: top left');
  });

  it('지금 연 줄은 가라앉은 바탕과 왼쪽 띠로 보인다 · 끝에 닿은 ‹ ›는 흐리게 두고 올려도 바뀌지 않는다', () => {
    expect(rule(".tb-pick[aria-current='true']")).toContain('inset 2px 0 0 var(--fg)');
    expect(css).toContain(".tb-step[aria-disabled='true'], .tb-step[aria-disabled='true']:hover { background: transparent; color: var(--fg-faint); cursor: default; }");
  });

  it('움직임 줄이기 설정을 따른다', () => {
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    for (const sel of ['.tb-choose', '.tb-choose .cv', '.tb-step']) expect(reduced).toContain(sel);
  });
});
