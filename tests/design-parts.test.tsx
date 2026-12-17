/**
 * 화면들이 함께 쓰는 부품과 표시 규칙 (v0.35.0)
 *  - 둘 중 하나 고르기는 한 부품(Segmented)으로 — 화살표로 옮기고, 켜진 쪽을 먹으로 채우지 않는다
 *  - 작업일지의 부호는 정해진 폭의 칸에 건다 — 파일의 글자는 바꾸지 않는다
 *  - 일정·할 일 달기는 커서 자리와 상관없이 뜨고, 사안은 창에서 고른다
 */
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { Segmented } from '../src/components/Segmented';
import { LinkDialog } from '../src/planner/components/LinkDialog';
import type { WorklogAnchor } from '../src/planner/types';
import { markEnd, worklogHighlight } from '../src/worklog/editor';
import { readCss, rulesWhere } from './css-rules';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

describe('둘 중 하나 고르기', () => {
  function Demo({ onPick }: { onPick: (v: string) => void }) {
    const [v, setV] = useState<'a' | 'b' | 'c'>('a');
    return (
      <Segmented
        label="보기"
        value={v}
        onChange={(n) => {
          setV(n);
          onPick(n);
        }}
        options={[
          { value: 'a', label: '가' },
          { value: 'b', label: '나', disabled: true },
          { value: 'c', label: '다' },
        ]}
      />
    );
  }

  it('누르면 바뀌고, 화살표는 쓸 수 없는 것을 건너뛰며 끝에서 처음으로 돈다', () => {
    const pick = vi.fn();
    render(<Demo onPick={pick} />);
    const on = () => screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.textContent);
    expect(on()).toEqual(['가']);
    fireEvent.keyDown(screen.getAllByRole('radio')[0], { key: 'ArrowRight' });
    expect(on()).toEqual(['다']);
    expect(document.activeElement).toBe(screen.getAllByRole('radio')[2]);
    fireEvent.keyDown(screen.getAllByRole('radio')[2], { key: 'ArrowRight' });
    expect(on()).toEqual(['가']);
    fireEvent.click(screen.getAllByRole('radio')[2]);
    expect(pick.mock.calls.map((c) => c[0])).toEqual(['c', 'a', 'c']);
  });
});

describe('켜진 표시는 채우지 않는다 — 먹 채움은 결과를 내는 단추에만', () => {
  it('고르기·날 칸·찾아보기의 켜진 상태에 먹 바탕이 없다', () => {
    const rules = [...readCss('src/styles/tokens.css'), ...readCss('src/styles/planner.css')];
    const state = rulesWhere(rules, (s) => /^\.(tb-seg|hm-day|hm-pk-d|hm-idx|hm-tgl|tb-it|wl-keys)\b/.test(s) && /aria-checked|aria-pressed|aria-current|is-today|is-sel|is-on/.test(s));
    expect(state.length).toBeGreaterThan(4);
    const filled = state.filter((r) => /var\(--(accent|fg)\)/.test(r.decls.background ?? r.decls['background-color'] ?? ''));
    expect(filled.map((r) => r.selector)).toEqual([]);
  });
});

describe('키보드로 온 자리', () => {
  it('단추 · 칸에는 먹 테가 걸리고, 열릴 때 초점을 받는 창 상자(tabindex=-1)에는 걸리지 않는다', () => {
    // 창 상자에 걸리면 키를 누르는 순간 창 둘레 전체에 테가 생긴다(2026-12-17에 찾은 흠)
    const common = rulesWhere(readCss('src/styles/tokens.css'), (s) => /^:where\(.*\):focus-visible$/.test(s));
    expect(common).toHaveLength(1);
    expect(common[0].decls.outline).toContain('var(--fg)');
    const target = common[0].selector.replace(/^:where\(/, '').replace(/\):focus-visible$/, '');
    const { container } = render(<div><button>단추</button><div tabIndex={0}>칸</div><div tabIndex={-1} role="dialog">창 상자</div></div>);
    expect([...container.querySelectorAll(target)].map((e) => e.textContent)).toEqual(['단추', '칸']);
  });
});

describe('작업일지의 부호 칸', () => {
  it('부호와 뒤의 빈칸까지가 칸이다 — 부호 없는 줄에는 없다', () => {
    expect(markEnd('case', '■ (홍길동/메일) 문의')).toBe(2);
    expect(markEnd('act', '▶ 안내')).toBe(2);
    expect(markEnd('fact', '- 사실')).toBe(2);
    expect(markEnd('detail', '  > 부연')).toBe(4);
    // 대화 화살표는 주간보고의 문법이다 — 일지에서는 쓰지 않으므로 보통 글로 둔다(사용자 확정 2026-12-17)
    expect(markEnd('text', '-> 한 줄')).toBe(0);
    expect(markEnd('text', '<- 한 줄')).toBe(0);
    expect(markEnd('text', '그냥 적은 줄')).toBe(0);
    expect(markEnd('title', '[2026-12-17] 제목')).toBe(0);
    expect(markEnd(undefined, '- 줄')).toBe(0);
  });

  it('화면에만 그린다 — 글자는 파일 그대로다', () => {
    const doc = '[2026-12-17] 점검\n\n■ (홍길동/메일) 주기 문의\n▶ 변경 안내\n- 설정 파일 수정\n  > 재시작 필요\n';
    const view = new EditorView({ state: EditorState.create({ doc, extensions: [worklogHighlight] }), parent: document.body });
    expect([...view.dom.querySelectorAll('.wl-mark')].map((m) => m.textContent)).toEqual(['■', '▶', '-', '  >']); // 뒤의 빈칸은 칸 밖 — 조합 중인 글자가 칸에 갇히지 않게
    expect(view.dom.querySelector('.wl-date')?.textContent).toBe('[2026-12-17]');
    expect(view.dom.querySelector('.wl-who')?.textContent).toBe('(홍길동/메일)');
    expect([...view.dom.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\n')).toBe(doc);
    expect(view.state.doc.toString()).toBe(doc);
    view.destroy();
  });
});

describe('일정·할 일 달기 — 사안은 창에서 고른다', () => {
  const at = (title: string, nth: number): WorklogAnchor => ({ folder: 'f', name: 'n.txt', date: '2026-12-17', caseKey: title, nth, line: 3 + nth, title, source: '' }) as WorklogAnchor;

  it('고른 사안에 단다 — 제목은 사안을 따라가다가, 직접 고친 뒤에는 그대로 둔다', () => {
    const submit = vi.fn();
    render(<LinkDialog cases={[at('첫째', 0), at('둘째', 1), at('셋째', 2)]} at={1} today="2026-12-17" canEvent={false} busy={false} onSubmit={submit} onClose={() => undefined} />);
    const pick = screen.getByTestId('link-case') as HTMLSelectElement;
    const title = () => [...document.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])')].map((i) => i.value);
    expect(pick.selectedOptions[0].textContent).toContain('둘째');
    expect(title()).toContain('둘째');
    fireEvent.change(pick, { target: { value: '2' } });
    expect(title()).toContain('셋째');
    const input = [...document.querySelectorAll<HTMLInputElement>('input')].find((i) => i.value === '셋째')!;
    fireEvent.change(input, { target: { value: '내가 적은 제목' } });
    fireEvent.change(pick, { target: { value: '0' } });
    expect(title()).toContain('내가 적은 제목');
    fireEvent.click(screen.getByRole('button', { name: '달기' }));
    expect(submit.mock.calls[0][0]).toMatchObject({ anchor: { title: '첫째', nth: 0 }, title: '내가 적은 제목', as: 'task', logLine: null });
  });
});
