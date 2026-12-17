/**
 * 움직임 넓히기 · 아이콘 띠 · 말풍선 (v0.32.0)
 *
 * - 머리 줄의 ⋯ 메뉴는 없다. 그 안에 있던 기능은 아이콘 단추로 늘 보이고, 이름·하는 일은 말풍선이 알린다.
 * - 말풍선은 요소의 title을 읽는다 — 떠 있는 동안에만 title을 떼고(OS 말풍선이 겹치지 않게) 떠나면 되돌린다.
 * - 움직일 수 없는 곳(테스트 환경)에서는 접힘이 기다리지 않고 바로 끝난다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { History } from 'lucide-react';
import { AppSidebar } from '../src/components/AppSidebar';
import { parseTip, TipLayer } from '../src/components/TipLayer';
import { IconBar } from '../src/components/ToolbarButton';
import { foldAway, markMoving } from '../src/lib/motion';
import { declsOf, readCss, rulesInside, rulesWhere } from './css-rules';
import * as motion from '../src/lib/motion';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('아이콘 띠 — ⋯ 메뉴 대신 늘 보이는 단추', () => {
  it('항목마다 단추 하나 — 이름은 aria-label, 말풍선 글은 title(이름 — 설명 (단축키)), 누르면 바로 실행', () => {
    const run = vi.fn();
    render(<IconBar items={[{ label: 'Gmail 본문 가져오기', shortcut: 'Ctrl+Shift+I', hint: '복사해 둔 본문을 되살림', icon: <History size={15} />, onClick: run }]} />);
    // 메뉴를 열 것이 없다
    expect(screen.queryByLabelText('더보기')).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
    const b = screen.getByRole('button', { name: 'Gmail 본문 가져오기' });
    expect(b.title).toBe('Gmail 본문 가져오기 — 복사해 둔 본문을 되살림 (Ctrl+Shift+I)');
    fireEvent.click(b);
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('group', { name: '그 밖의 기능' })).toBeTruthy();
  });

  it('누를 수 없는 단추도 자리를 지키고 까닭을 알린다 — 눌러도 실행하지 않는다', () => {
    const run = vi.fn();
    render(<IconBar items={[{ label: '숨긴 일정', hint: '숨긴 것이 없습니다', disabled: true, icon: <History size={15} />, onClick: run }]} />);
    const b = screen.getByRole('button', { name: '숨긴 일정' }) as HTMLButtonElement;
    // disabled가 아니다 — 마우스를 올렸을 때 까닭(말풍선)이 떠야 한다
    expect(b.disabled).toBe(false);
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.title).toContain('숨긴 것이 없습니다');
    fireEvent.click(b);
    expect(run).not.toHaveBeenCalled();
  });

  it('켜고 끄는 단추는 aria-pressed로, 수는 귀퉁이에 — 0이면 적지 않고 99를 넘으면 99+', () => {
    const items = (badge: number, pressed: boolean) => [{ label: '익명화', pressed, badge, icon: <History size={15} />, onClick: () => undefined }];
    const { rerender, container } = render(<IconBar items={items(0, false)} />);
    expect(screen.getByRole('button', { name: '익명화' }).getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('.tb-ib-n')).toBeNull();
    rerender(<IconBar items={items(3, true)} />);
    expect(screen.getByRole('button', { name: '익명화' }).getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.tb-ib-n')?.textContent).toBe('3');
    rerender(<IconBar items={items(120, true)} />);
    expect(container.querySelector('.tb-ib-n')?.textContent).toBe('99+');
  });

  it('켜진 단추·말풍선은 강조색으로 채우지 않는다 — 채움은 결과를 내는 단추에만', () => {
    const css = readCss('src/styles/tokens.css');
    const on = declsOf(css, ".tb-ib[aria-pressed='true']");
    expect(on['border-color']).toBe('var(--rule-strong)');
    expect(Object.values(on).join(' ')).not.toContain('--accent');
    // 움직임 줄이기를 켜면 새로 넣은 전환도 모두 멈춘다
    const reduced = rulesInside(css, '@media (prefers-reduced-motion: reduce)').map((r) => r.selector);
    for (const cls of ['.tb-it', '.tb-ib', '.tb-btn', '.tb-unfold', '.tb-tip']) expect(reduced).toContain(cls);
  });
});

describe('말풍선의 글 가르기', () => {
  it('이름 — 설명 (단축키 · 설명) 꼴을 이름·단축키·설명으로 가른다', () => {
    expect(parseTip('오늘 일지 (Ctrl+N · 있으면 열고, 없으면 새로 만듦)')).toEqual({ label: '오늘 일지', keys: 'Ctrl+N', hint: '있으면 열고, 없으면 새로 만듦' });
    expect(parseTip('사이드바 접기 (Ctrl+\\)')).toEqual({ label: '사이드바 접기', keys: 'Ctrl+\\', hint: undefined });
    expect(parseTip('바뀐 기록 — 앱·명령줄이 고친 것 — 되돌릴 수 있습니다')).toEqual({ label: '바뀐 기록', hint: '앱·명령줄이 고친 것 — 되돌릴 수 있습니다', keys: undefined });
    expect(parseTip('샘플 보기 — 형식 예시 (Ctrl+L)')).toEqual({ label: '샘플 보기', hint: '형식 예시', keys: 'Ctrl+L' });
    expect(parseTip('설정 (F1 · 내 정보·테마)')).toEqual({ label: '설정', keys: 'F1', hint: '내 정보·테마' });
  });

  it('괄호 안이 단축키가 아니면 이름의 일부로 둔다', () => {
    expect(parseTip('새 일지 (날짜 고르기)')).toEqual({ label: '새 일지 (날짜 고르기)', hint: undefined, keys: undefined });
    expect(parseTip('작업일지에서 가져오기 — 한 주의 일지로 만듭니다 (되돌리기 가능)')).toEqual({ label: '작업일지에서 가져오기', hint: '한 주의 일지로 만듭니다 (되돌리기 가능)', keys: undefined });
    expect(parseTip('탐색기에서 보기')).toEqual({ label: '탐색기에서 보기', hint: undefined, keys: undefined });
  });
});

describe('말풍선 — title을 읽어 바로 띄운다', () => {
  const setup = () => {
    vi.useFakeTimers();
    render(
      <>
        <button type="button" title="바뀐 기록 — 되돌릴 수 있습니다 (Ctrl+H)">
          a
        </button>
        <button type="button" title="저장 폴더 열기">
          b
        </button>
        <p data-testid="blank">빈 곳</p>
        <TipLayer />
      </>,
    );
    return { a: screen.getByText('a'), b: screen.getByText('b'), blank: screen.getByTestId('blank') };
  };
  const tick = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  it('올리면 잠깐 뒤에 뜨고, 떠 있는 동안에만 title을 뗀다 — 떠나면 되돌린다', () => {
    const { a, blank } = setup();
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.pointerOver(a);
    // 뜨기 전부터 뗀다 — OS 말풍선이 먼저 뜨지 않게
    expect(a.hasAttribute('title')).toBe(false);
    expect(screen.queryByRole('tooltip')).toBeNull();
    tick(200);
    const tip = screen.getByRole('tooltip');
    expect(tip.querySelector('b')?.textContent).toBe('바뀐 기록');
    expect(tip.querySelector('kbd')?.textContent).toBe('Ctrl+H');
    expect(tip.querySelector('span')?.textContent).toBe('되돌릴 수 있습니다');
    // 창 밖(body)에 뜬다 — 머리 줄이 잘라 내지 않게
    expect(tip.parentElement).toBe(document.body);
    fireEvent.pointerOver(blank);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(a.title).toBe('바뀐 기록 — 되돌릴 수 있습니다 (Ctrl+H)');
  });

  it('뜨는 쪽은 가장 가까운 표시(data-tip-side)를 따른다 — 오른쪽 표시 안에 아래 표시가 있으면 아래로', () => {
    vi.useFakeTimers();
    render(
      <>
        <div data-tip-side="right">
          <button type="button" title="옆으로 뜨는 단추">
            r
          </button>
          <span data-tip-side="below">
            <button type="button" title="아래로 뜨는 단추">
              d
            </button>
          </span>
        </div>
        <button type="button" title="표시 없는 단추">
          n
        </button>
        <TipLayer />
      </>,
    );
    const sideOf = (label: string) => {
      fireEvent.pointerOver(screen.getByText(label));
      tick(200);
      return screen.getByRole('tooltip').getAttribute('data-side');
    };
    expect(sideOf('r')).toBe('right');
    expect(sideOf('d')).toBe('below');
    expect(sideOf('n')).toBe('below');
  });

  it('옆 단추로 옮기면 기다리지 않고 바로 갈린다', () => {
    const { a, b } = setup();
    fireEvent.pointerOver(a);
    tick(200);
    fireEvent.pointerOver(b);
    tick(0);
    expect(screen.getByRole('tooltip').textContent).toBe('저장 폴더 열기');
    expect(screen.getByRole('tooltip').hasAttribute('data-warm')).toBe(true);
    expect(a.title).toContain('바뀐 기록');
    expect(b.hasAttribute('title')).toBe(false);
  });

  it('누르면 걷힌다 — title은 떠날 때까지 떼어 둔다(올려 둔 채로 OS 말풍선이 뒤늦게 뜨지 않게)', () => {
    const { a, blank } = setup();
    fireEvent.pointerOver(a);
    tick(200);
    fireEvent.pointerDown(a);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(a.hasAttribute('title')).toBe(false);
    fireEvent.pointerOver(blank);
    expect(a.hasAttribute('title')).toBe(true);
  });

  it('올려 둔 사이에 화면이 title을 바꾸면 다시 떼고 글을 갈아 준다', async () => {
    const { a } = setup();
    fireEvent.pointerOver(a);
    tick(200);
    vi.useRealTimers();
    await act(async () => {
      a.setAttribute('title', '끝낸 일 접기');
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(a.hasAttribute('title')).toBe(false);
    expect(screen.getByRole('tooltip').textContent).toBe('끝낸 일 접기');
  });

  it('title이 없는 것에는 뜨지 않는다', () => {
    const { blank } = setup();
    fireEvent.pointerOver(blank);
    tick(1000);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('움직일 수 없는 곳에서는 바로 끝난다', () => {
  it('접힘은 기다리지 않고 곧바로 done을 부른다', () => {
    const el = document.createElement('div');
    document.body.append(el);
    const done = vi.fn();
    foldAway(el, done);
    foldAway(null, done);
    expect(done).toHaveBeenCalledTimes(2);
    el.remove();
  });
});

describe('사이드바를 손으로 접고 펼 때의 표지', () => {
  it('잠깐만 달았다가 스스로 뗀다 — 이어서 누르면 처음부터 다시 센다', () => {
    vi.useFakeTimers();
    const el = document.createElement('div');
    markMoving(el, 400);
    expect(el.hasAttribute('data-anim')).toBe(true);
    vi.advanceTimersByTime(300);
    markMoving(el, 400);
    vi.advanceTimersByTime(300);
    // 처음 것의 시간이 지났어도 두 번째 것이 끝나기 전에는 남아 있다
    expect(el.hasAttribute('data-anim')).toBe(true);
    vi.advanceTimersByTime(300);
    expect(el.hasAttribute('data-anim')).toBe(false);
    markMoving(null);
  });

  it('폭은 이 표지가 있을 때만 천천히 바뀐다 — 창 크기를 따라 저절로 바뀔 때는 바로 놓인다', () => {
    const moving = readCss('src/styles/tokens.css').filter((r) => /\bwidth\b/.test(r.decls.transition ?? '') && r.selector.includes('.tb-side'));
    expect(moving.length).toBeGreaterThan(0);
    for (const r of moving) expect(r.selector).toContain('.tb-frame[data-anim]');
  });
});

describe('사이드바 — 켜진 줄', () => {
  it('켜진 줄은 그 자리에서 바뀐다 — 줄 사이를 미끄러지는 칸이 없다. 말풍선은 오른쪽에 뜨게 표시해 둔다', () => {
    const items = [
      { id: 'weekly', label: '주간보고서' },
      { id: 'email', label: '이메일' },
    ];
    const { container, rerender } = render(
      <AppSidebar top={[]} write={items} active="weekly" onNavigate={() => undefined} collapsed={false} onToggle={() => undefined} onToggleHelp={() => undefined} activeLog={null} onOpenLog={() => undefined} activeWeekly={null} onOpenWeekly={() => undefined} />,
    );
    const side = container.querySelector('aside[aria-label="사이드바"]') as HTMLElement;
    expect(side.getAttribute('data-tip-side')).toBe('right');
    // 로고만은 아래로 — 오른쪽에 뜨면 바로 옆의 접기 단추와 화면 이름을 가린다. 말풍선은 가장 가까운 표시를 따른다
    expect(side.querySelector('.tb-side-top')?.getAttribute('data-tip-side')).toBe('below');
    const on = () => [...side.querySelectorAll(".tb-screens .tb-it[aria-current='page']")].map((b) => b.textContent);
    expect(side.querySelector('.tb-cell')).toBeNull();
    expect(on()).toEqual(['주간보고서']);
    rerender(<AppSidebar top={[]} write={items} active="email" onNavigate={() => undefined} collapsed={false} onToggle={() => undefined} onToggleHelp={() => undefined} activeLog={null} onOpenLog={() => undefined} activeWeekly={null} onOpenWeekly={() => undefined} />);
    expect(on()).toEqual(['이메일']);
    expect(side.querySelector('.tb-cell')).toBeNull();
    // 줄 자신의 표시(흰 칸 + 테)를 쓴다 — 칸에 자리를 내주려고 그 표시를 지우던 규칙도, 칸을 옮기던 코드도 없다
    const css = readCss('src/styles/tokens.css');
    expect(rulesWhere(css, (sel) => sel.includes('.tb-cell'))).toEqual([]);
    expect(rulesWhere(css, (sel) => /\.tb-screens \.tb-it\[aria-current='page'\]/.test(sel))).toEqual([]);
    expect(declsOf(css, ".tb-it[aria-current='page']")).toMatchObject({ 'border-color': 'var(--rule-strong)', background: 'var(--bg)' });
    expect(Object.keys(motion)).not.toContain('glideY');
  });
});
