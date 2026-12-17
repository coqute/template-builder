/**
 * 앱 틀 — 왼쪽 사이드바(화면·붙인 폴더)와 본문 위의 머리 줄 (v0.31.0).
 * 화면 사이를 오가는 길은 사이드바에 있다: 로고(홈 단추)·화면 줄·설정. 머리 줄에는 화면 이름과 그 화면의 단추만 있다.
 * 사이드바를 접으면 떼지 않고 좁은 띠가 된다(v0.33.0) — 로고·화면 줄·설정이 제자리에 남는다.
 * 화면(워크스페이스)과 폴더 통로는 가짜로 바꿔 틀의 동작만 본다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';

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
import { declsOf, readCss, rulesWhere } from './css-rules';

const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });
const header = () => document.querySelector('header') as HTMLElement;
// 도움말 서랍도 aside다(늘 실려 있다) — 사이드바는 이름표로 찾는다
const side = () => document.querySelector('aside[aria-label="사이드바"]') as HTMLElement | null;
// 화면 줄 묶음은 표식으로 찾는다 — 읽히는 이름('화면')은 아래 첫 테스트에서만 본다
const nav = () => within(side() as HTMLElement).getByTestId('side-nav');
const line = (name: string) => within(nav()).getByRole('button', { name: new RegExp(`^${name}`) });
// 사이드바에는 "홈" 단추가 둘이다(로고·홈 줄) — 로고는 표지로 찾는다
const logo = (where: HTMLElement) => within(where).getByTestId('home-logo');
const title = () => screen.getByTestId('screen-title').textContent;
// 접기·펴기 단추는 하나이고 사이드바 밖(틀)에 있다 — 두 상태에서 같은 자리에 놓이게
const toggle = () => document.querySelector('.tb-side-toggle') as HTMLButtonElement;
const rail = () => (side() as HTMLElement).hasAttribute('data-rail');
const frame = () => document.querySelector('.tb-frame') as HTMLElement;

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
    expect(within(side() as HTMLElement).getByRole('navigation', { name: '화면' })).toBe(nav());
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
    const css = readCss('src/styles/tokens.css');
    const on = declsOf(css, ".tb-it[aria-current='page']");
    expect(on).toMatchObject({ background: 'var(--bg)', 'border-color': 'var(--rule-strong)', 'font-weight': '700' });
    expect(Object.values(on).join(' ')).not.toContain('--accent');
    // 로고에는 어느 상태에서도 테두리·바탕을 켜지 않는다(v0.27.2)
    expect(declsOf(css, '.tb-logo')).toMatchObject({ border: '0' });
    for (const r of rulesWhere(css, (sel) => sel.includes('.tb-logo'))) {
      expect(r.selector).not.toContain('aria-current');
      expect(r.decls, r.selector).not.toHaveProperty('border-color');
      expect(Object.values(r.decls).join(' '), r.selector).not.toContain('bg-elevated');
    }
  });

  it('사이드바를 접으면 좁은 띠가 된다 — 로고·화면 줄·설정이 그대로 남고, Ctrl+\\ 로 다시 편다', () => {
    render(<App />);
    expect(rail()).toBe(false);
    expect(toggle().getAttribute('aria-label')).toBe('사이드바 접기');
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    const before = { logo: logo(side() as HTMLElement), home: line('홈'), settings: within(side() as HTMLElement).getByRole('button', { name: '설정' }), toggle: toggle() };

    fireEvent.click(toggle());
    // 떼지 않는다 — 같은 요소가 그대로 있다(자리를 옮겨 다시 그리지 않는다)
    expect(rail()).toBe(true);
    expect(logo(side() as HTMLElement)).toBe(before.logo);
    expect(line('홈')).toBe(before.home);
    expect(within(side() as HTMLElement).getByRole('button', { name: '설정' })).toBe(before.settings);
    expect(toggle()).toBe(before.toggle);
    expect(toggle().getAttribute('aria-label')).toBe('사이드바 펴기');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(logo(side() as HTMLElement).getAttribute('aria-current')).toBe('page');
    // 머리 줄로 올라오는 것이 없다 — 화면 이름뿐
    expect(within(header()).queryByRole('button', { name: '홈' })).toBeNull();
    expect(within(header()).queryByRole('button', { name: '설정' })).toBeNull();
    expect(header().contains(toggle())).toBe(false);
    expect(store.get(SIDEBAR_KEY)).toBe('closed'); // 넓은 창에서 접은 것은 기억한다
    // 손으로 접을 때만 움직인다는 표지가 틀에 달린다
    expect(frame().hasAttribute('data-anim')).toBe(true);
    expect(frame().hasAttribute('data-rail')).toBe(true);

    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    expect(rail()).toBe(false);
    expect(frame().hasAttribute('data-rail')).toBe(false);
    expect(store.has(SIDEBAR_KEY)).toBe(false); // 창 크기가 정해 주는 값으로 돌아왔다 — 적어 두지 않는다
  });

  it('접힌 채로도 화면을 바꾼다 — 붙인 폴더만 가려진다', () => {
    render(<App />);
    const folders = (side() as HTMLElement).querySelector('.tb-side-full') as HTMLElement;
    expect(folders.getAttribute('aria-hidden')).toBeNull();
    expect(folders.inert).toBeFalsy();
    fireEvent.click(toggle());
    expect(folders.getAttribute('aria-hidden')).toBe('true');
    expect(folders.inert).toBe(true);

    fireEvent.click(line('이메일'));
    expect(screen.getByTestId('ws-email')).toBeTruthy();
    expect(line('이메일').getAttribute('aria-current')).toBe('page');
    expect(rail()).toBe(true); // 화면을 바꿔도 펴지지 않는다
    // 글자가 가려지므로 이름은 말풍선(title)이 알린다
    expect(line('이메일').getAttribute('title')).toMatch(/^이메일/);
    fireEvent.click(logo(side() as HTMLElement));
    expect(screen.getByTestId('ws-home')).toBeTruthy();

    fireEvent.click(toggle());
    expect(folders.getAttribute('aria-hidden')).toBeNull();
    expect(folders.inert).toBe(false);
  });

  it('접고 펴도 자리를 옮기는 규칙이 없다 — 띠에서 바뀌는 것은 폭과 글자·붙인 폴더의 보임뿐', () => {
    const css = readCss('src/styles/tokens.css');
    expect(declsOf(css, '.tb-side[data-rail]')).toEqual({ width: '48px' });
    const railRules = rulesWhere(css, (sel) => /^\.tb-(side|frame)(\[data-anim\])?\[data-rail\]/.test(sel) || /^\.tb-frame\[data-anim\] \.tb-side\[data-rail\]/.test(sel));
    expect(railRules.length).toBeGreaterThan(4);
    // 로고·맨 윗줄·접기 단추·설정 칸·화면 줄의 자리와 크기는 건드리지 않는다
    for (const r of railRules) {
      expect(r.selector).not.toMatch(/\.tb-logo|\.tb-side-top|\.tb-side-toggle|\.tb-side-foot|\.tb-screens/);
      if (r.selector.includes('::after')) continue; // 묶음 이름 자리의 가는 줄 — 제 칸 안에 놓일 뿐이다
      for (const prop of Object.keys(r.decls)) expect(prop, r.selector).not.toMatch(/\b(margin|height|top|bottom|transform|gap)\b/);
    }
    // 머리 줄의 이름만 접기 단추만큼 비켜 선다
    expect(declsOf(css, '.tb-frame[data-rail] .tb-head-l')).toEqual({ 'padding-left': '32px' });
    // 접기 단추는 틀을 기준으로 놓인다 — 사이드바의 폭과 무관하게 같은 자리
    expect(declsOf(css, '.tb-side-toggle')).toMatchObject({ position: 'absolute', left: '56px' });
  });

  it('좁은 창에서는 접힌 채로 시작하고, 편 것을 기억한다', () => {
    setWidth(1000);
    const first = render(<App />);
    expect(rail()).toBe(true);
    expect(frame().hasAttribute('data-anim')).toBe(false); // 처음 켤 때는 움직이지 않는다
    fireEvent.click(screen.getByRole('button', { name: '사이드바 펴기' }));
    expect(rail()).toBe(false);
    expect(store.get(SIDEBAR_KEY)).toBe('open');
    first.unmount();

    render(<App />);
    expect(rail()).toBe(false);
  });

  it('창이 좁아지면 스스로 접히고 넓어지면 펴진다 — 손으로 바꾼 적이 없을 때. 이때는 움직이지 않고 바로 놓인다', () => {
    render(<App />);
    expect(rail()).toBe(false);
    setWidth(1000);
    fireEvent(window, new Event('resize'));
    expect(rail()).toBe(true);
    expect(frame().hasAttribute('data-anim')).toBe(false);
    setWidth(1280);
    fireEvent(window, new Event('resize'));
    expect(rail()).toBe(false);
    expect(frame().hasAttribute('data-anim')).toBe(false);
  });

  it('앱 틀이 처음 읽은 설정에 main의 안내가 실려 오면 보인다 — 이음을 옮긴 그 읽기에 한 번만 오는 안내를 버리지 않는다 (v0.34.5)', async () => {
    const info = vi.spyOn(toast, 'info').mockImplementation(() => '');
    const notice = '홈의 할 일·일정 2건이 가리키던 일지의 파일 이름이 바뀌어, 같은 날짜의 일지로 다시 이었습니다.';
    (window as unknown as { reportApi: unknown }).reportApi = { onMenu: () => () => undefined, worklogConfig: async () => ({ root: 'C:/wl', folders: [], notice }) };
    try {
      render(<App />);
      await waitFor(() => expect(info).toHaveBeenCalledWith(notice, expect.anything()));
      expect(info).toHaveBeenCalledTimes(1);
    } finally {
      (window as unknown as { reportApi: unknown }).reportApi = undefined;
      info.mockRestore();
    }
  });

  it('홈 화면이 등록되지 않았으면 로고는 그림으로만 남는다 — 머리 줄에는 로고도 단추도 없다', () => {
    const noop = () => undefined;
    render(<AppSidebar top={[]} write={[{ id: 'weekly', label: '주간보고서' }]} active="weekly" onNavigate={noop} collapsed={false} onToggle={noop} onToggleHelp={noop} activeLog={null} onOpenLog={noop} activeWeekly={null} onOpenWeekly={noop} />);
    expect(within(side() as HTMLElement).queryByRole('button', { name: '홈' })).toBeNull();
    expect((side() as HTMLElement).querySelector('[role="img"]')).not.toBeNull();
    cleanup();

    render(<Toolbar title="주간보고서" group="쓰기" onToolbarSlot={noop} />);
    expect(title()).toBe('쓰기›주간보고서');
    expect(within(header()).queryAllByRole('button')).toHaveLength(0);
    expect(header().querySelector('[role="img"]')).toBeNull();
    expect(header().textContent).not.toMatch(/template.?builder/i);
  });
});
