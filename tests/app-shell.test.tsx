/**
 * 앱 틀 — 왼쪽 사이드바(화면·폴더)와 본문 위의 머리 줄 (v0.31.0).
 * 화면 사이를 오가는 길은 사이드바에 있다: 로고(홈 단추)·화면 줄·설정. 머리 줄에는 화면 이름과 그 화면의 단추만 있다.
 * 사이드바를 접으면 로고·설정이 머리 줄로 올라온다. 화면(워크스페이스)과 폴더 통로는 가짜로 바꿔 틀의 동작만 본다.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Node 22+의 실험적 localStorage가 happy-dom 것을 가린다 — 인메모리 스텁
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
});

vi.mock('../src/doctypes', () => {
  const mk = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ id, label, ...extra, Workspace: () => <div data-testid={`ws-${id}`}>{label} 화면</div> });
  const mods = [mk('home', '홈', { switchHint: '남은 작업과 정해진 일정' }), mk('weekly', '주간보고서'), mk('email', '이메일'), mk('worklog', '작업일지', { nav: 'top' })];
  return { DOC_TYPE_MODULES: mods, getDocTypeModule: (id: string) => mods.find((m) => m.id === id) ?? mods[0] };
});

// 폴더 나무는 따로 본다(tests/folders-ui.test.tsx) — 여기서는 빈 목록
vi.mock('../src/folders/api', () => ({
  foldersApi: () => ({
    preview: false,
    roots: async () => ({ ok: true, roots: [] }),
    attach: async () => ({ ok: true, roots: [] }),
    detach: async () => ({ ok: true, roots: [] }),
    list: async () => ({ ok: true, entries: [], more: 0 }),
    open: async () => ({ ok: true }),
    reveal: async () => ({ ok: true }),
  }),
}));

import { App } from '../src/App';
import { AppSidebar } from '../src/components/AppSidebar';
import { Toolbar } from '../src/components/Toolbar';
import { SIDEBAR_KEY } from '../src/lib/sidebar';

const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });
const header = () => document.querySelector('header') as HTMLElement;
// 도움말 서랍도 aside다(늘 실려 있다) — 사이드바는 이름표로 찾는다
const side = () => document.querySelector('aside[aria-label="사이드바"]') as HTMLElement | null;
const nav = () => within(side() as HTMLElement).getByRole('navigation', { name: '화면' });
const line = (name: string) => within(nav()).getByRole('button', { name: new RegExp(`^${name}`) });
// 사이드바에는 "홈" 단추가 둘이다(로고·홈 줄) — 로고는 표지로 찾는다
const logo = (where: HTMLElement) => within(where).getByTestId('home-logo');
const title = () => screen.getByTestId('screen-title').textContent;

describe('앱 틀 — 사이드바와 머리 줄', () => {
  beforeEach(() => {
    store.clear();
    setWidth(1280);
  });
  afterEach(cleanup);

  it('넓은 창에서는 사이드바를 편 채로 시작한다 — 화면 줄은 등록부에서 나오고 홈이 켜져 있다', () => {
    render(<App />);
    expect(screen.getByTestId('ws-home')).toBeTruthy(); // 켜면 홈
    expect(side()).not.toBeNull();
    // 홈 · 홈 바로 아래(top) · 쓰기 묶음 — 등록부의 순서 그대로
    expect(within(nav()).getAllByRole('button').slice(0, 4).map((b) => b.textContent)).toEqual(['홈', '작업일지', '주간보고서', '이메일']);
    expect(within(nav()).getByText('쓰기')).toBeTruthy();
    expect(line('홈').getAttribute('aria-current')).toBe('page');
    expect(line('이메일').getAttribute('aria-current')).toBeNull();
    // 로고는 사이드바 맨 위의 홈 단추다 — 앱 이름 글자는 두지 않는다
    expect(logo(side() as HTMLElement).querySelector('[role="img"]')).not.toBeNull();
    expect(logo(side() as HTMLElement).getAttribute('title')).toBe('홈 — 남은 작업과 정해진 일정');
    expect(`${(side() as HTMLElement).textContent}${header().textContent}`).not.toMatch(/template.?builder/i);
    // 머리 줄에는 화면 이름과 그 화면의 단추 자리만 — 로고·설정·화면 목록이 없다
    expect(title()).toBe('홈');
    expect(within(header()).queryByRole('button', { name: '홈' })).toBeNull();
    expect(within(header()).queryByRole('button', { name: '설정' })).toBeNull();
    expect(within(header()).queryByRole('radiogroup')).toBeNull();
    expect(within(side() as HTMLElement).getByRole('button', { name: '설정' })).toBeTruthy();
  });

  it('줄을 누르면 그 화면으로 가고, 로고를 누르면 홈으로 돌아온다', () => {
    render(<App />);
    fireEvent.click(line('이메일'));
    expect(screen.getByTestId('ws-email')).toBeTruthy();
    expect(screen.queryByTestId('ws-home')).toBeNull();
    expect(line('이메일').getAttribute('aria-current')).toBe('page');
    expect(line('홈').getAttribute('aria-current')).toBeNull();
    expect(logo(side() as HTMLElement).getAttribute('aria-current')).toBeNull();
    expect(title()).toBe('쓰기›이메일'); // 쓰기 묶음의 화면은 묶음 이름을 앞에 둔다

    fireEvent.click(line('작업일지'));
    expect(screen.getByTestId('ws-worklog')).toBeTruthy();
    expect(title()).toBe('작업일지');

    fireEvent.click(logo(side() as HTMLElement));
    expect(screen.getByTestId('ws-home')).toBeTruthy();
    expect(line('홈').getAttribute('aria-current')).toBe('page');
  });

  it('켜진 줄은 채우지 않는다 — 흰 칸 + 테 + 굵은 글자 (채움은 실행 단추에만)', () => {
    const css = readFileSync(path.join(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    const on = css.split('\n').find((l) => l.startsWith(".tb-it[aria-current='page']")) ?? '';
    expect(on).toContain('background: var(--bg);');
    expect(on).toContain('border-color: var(--rule-strong);');
    expect(on).toContain('font-weight: 700;');
    expect(on).not.toContain('--accent');
    // 로고에는 어느 상태에서도 테두리·바탕을 켜지 않는다(v0.27.2)
    const rules = css.slice(css.indexOf('.tb-logo {')).split('\n\n')[0];
    expect(rules).toContain('border: 0;');
    expect(rules).not.toMatch(/border-color|bg-elevated/);
    expect(css).not.toContain(".tb-logo[aria-current='page']");
  });

  it('사이드바를 접으면 로고·설정이 머리 줄로 올라오고, Ctrl+\\ 로 다시 편다', () => {
    render(<App />);
    fireEvent.click(within(side() as HTMLElement).getByRole('button', { name: '사이드바 접기' }));
    expect(side()).toBeNull();
    expect(logo(header()).getAttribute('aria-current')).toBe('page');
    expect(within(header()).getByRole('button', { name: '설정' })).toBeTruthy();
    expect(within(header()).getByRole('button', { name: '사이드바 펴기' })).toBeTruthy();
    expect(store.get(SIDEBAR_KEY)).toBe('closed'); // 넓은 창에서 접은 것은 기억한다

    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    expect(side()).not.toBeNull();
    expect(within(header()).queryByRole('button', { name: '설정' })).toBeNull();
    expect(store.has(SIDEBAR_KEY)).toBe(false); // 창 크기가 정해 주는 값으로 돌아왔다 — 적어 두지 않는다
  });

  it('좁은 창에서는 접힌 채로 시작하고, 편 것을 기억한다', () => {
    setWidth(1000);
    const first = render(<App />);
    expect(side()).toBeNull();
    fireEvent.click(within(header()).getByRole('button', { name: '사이드바 펴기' }));
    expect(side()).not.toBeNull();
    expect(store.get(SIDEBAR_KEY)).toBe('open');
    first.unmount();

    render(<App />);
    expect(side()).not.toBeNull();
  });

  it('창이 좁아지면 스스로 접히고 넓어지면 펴진다 — 손으로 바꾼 적이 없을 때', () => {
    render(<App />);
    expect(side()).not.toBeNull();
    setWidth(1000);
    fireEvent(window, new Event('resize'));
    expect(side()).toBeNull();
    setWidth(1280);
    fireEvent(window, new Event('resize'));
    expect(side()).not.toBeNull();
  });

  it('홈 화면이 등록되지 않았으면 로고는 그림으로만 남는다', () => {
    const noop = () => undefined;
    render(<AppSidebar top={[]} write={[{ id: 'weekly', label: '주간보고서' }]} active="weekly" onNavigate={noop} onCollapse={noop} onToggleHelp={noop} theme="paper" activeLog={null} onOpenLog={noop} />);
    expect(within(side() as HTMLElement).queryByRole('button', { name: '홈' })).toBeNull();
    expect((side() as HTMLElement).querySelector('[role="img"]')).not.toBeNull();
    cleanup();

    render(<Toolbar title="주간보고서" collapsed onExpand={noop} onToolbarSlot={noop} onToggleHelp={noop} theme="mono" />);
    expect(within(header()).queryByRole('button', { name: '홈' })).toBeNull();
    expect(header().querySelector('[role="img"]')).not.toBeNull();
    expect(header().textContent).not.toMatch(/template.?builder/i);
  });
});
