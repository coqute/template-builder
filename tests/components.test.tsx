import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AppSidebar } from '../src/components/AppSidebar';
import { OpenSplitButton } from '../src/components/ToolbarButton';
import { DOC_TYPE_MODULES, getDocTypeModule } from '../src/doctypes';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => vi.clearAllMocks());

describe('AppSidebar — 화면 줄', () => {
  const noop = () => undefined;
  const props = { top: [], write: [{ id: 'weekly', label: '주간보고서' }, { id: 'email', label: '이메일' }], collapsed: false, onToggle: noop, onToggleHelp: noop, theme: 'paper' as const, activeLog: null, activeWeekly: null, onOpenWeekly: () => undefined, onOpenLog: noop };

  it('줄 렌더 + 켜진 줄 표시(aria-current)', () => {
    render(<AppSidebar {...props} active="email" onNavigate={noop} />);
    expect(screen.getByRole('button', { name: /^이메일/ }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: /^주간보고서/ }).getAttribute('aria-current')).toBeNull();
  });

  it('클릭 시 onNavigate(id)', () => {
    const onNavigate = vi.fn();
    render(<AppSidebar {...props} active="weekly" onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: /^이메일/ }));
    expect(onNavigate).toHaveBeenCalledWith('email');
  });
});

describe('OpenSplitButton', () => {
  it('최근 파일 없으면 드롭다운 버튼 비활성', () => {
    render(<OpenSplitButton onOpen={() => {}} recentFiles={[]} />);
    const recent = screen.getByTestId('recent-files') as HTMLButtonElement;
    expect(recent.getAttribute('aria-label')).toBe('최근 파일');
    expect(recent.disabled).toBe(true);
  });

  it('드롭다운 열고 항목 클릭 → onOpenRecent(경로)', () => {
    const onOpenRecent = vi.fn();
    render(
      <OpenSplitButton
        onOpen={() => {}}
        recentFiles={['C:\\r\\a.md', 'C:\\r\\b.md']}
        onOpenRecent={onOpenRecent}
      />,
    );
    fireEvent.click(screen.getByTestId('recent-files'));
    fireEvent.click(screen.getByRole('menuitem', { name: /b\.md/ }));
    expect(onOpenRecent).toHaveBeenCalledWith('C:\\r\\b.md');
  });
});

describe('doctypes 레지스트리', () => {
  it('모듈 id는 유니크하고 필수 필드를 갖춘다', () => {
    const ids = DOC_TYPE_MODULES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of DOC_TYPE_MODULES) {
      expect(m.label).toBeTruthy();
      expect(typeof m.Workspace).toBe('function');
    }
  });

  it('getDocTypeModule은 미등록 id에 첫 모듈로 폴백', () => {
    expect(getDocTypeModule('ghost').id).toBe(DOC_TYPE_MODULES[0].id);
    expect(getDocTypeModule('email').id).toBe('email');
  });
});

describe('⋯ 더보기는 없다 (v0.32.0)', () => {
  it('머리 줄 단추 모듈은 ⋯ 메뉴를 내보내지 않는다 — 그 자리는 아이콘 띠(IconBar)다 (tests/motion-icons)', async () => {
    const mod = (await import('../src/components/ToolbarButton')) as Record<string, unknown>;
    expect(mod.MoreMenu).toBeUndefined();
    expect(typeof mod.IconBar).toBe('function');
  });
});

