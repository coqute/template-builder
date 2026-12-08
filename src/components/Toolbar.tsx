import { PanelLeftOpen, Settings } from 'lucide-react';
import { StampLogo } from './StampLogo';
import { Btn } from './ToolbarButton';
import type { Theme } from '../hooks/useTheme';

interface ToolbarProps {
  /** 지금 화면의 이름 */
  title: string;
  /** 그 화면이 든 묶음(쓰기 등) — 이름 앞에 작게 둔다 */
  group?: string;
  /** 사이드바가 접혀 있는가 — 접혔을 때만 펴기 단추·로고·설정이 머리 줄로 올라온다 */
  collapsed: boolean;
  onExpand: () => void;
  /** 로고를 누르면 홈으로. 홈 화면이 등록되지 않았으면 주지 않는다(로고는 그림으로만 남는다) */
  onHome?: () => void;
  /** 지금 홈을 보고 있는가 */
  atHome?: boolean;
  /** 로고에 띄울 설명 */
  homeHint?: string;
  /** 활성 모듈이 버튼을 포털로 렌더할 슬롯 엘리먼트 전달 */
  onToolbarSlot: (el: HTMLDivElement | null) => void;
  onToggleHelp: () => void;
  theme: Theme;
}

/**
 * 머리 줄 — 본문 위에만 놓인다(사이드바는 창 높이 전체, v0.31.0). 문서 타입을 모른다.
 * 왼쪽에는 지금 화면의 이름, 오른쪽에는 그 화면이 포털로 그리는 단추(onToolbarSlot)만 둔다.
 * 화면 사이를 오가는 길(로고·화면 목록·설정)은 사이드바에 있다 — 사이드바를 접었을 때만 여기로 올라온다.
 */
export function Toolbar({ title, group, collapsed, onExpand, onHome, atHome = false, homeHint, onToolbarSlot, onToggleHelp, theme }: ToolbarProps) {
  return (
    <header
      className="flex flex-nowrap items-center justify-between gap-3 overflow-hidden border-b border-rule bg-bg px-4"
      style={{ height: 'var(--gap-toolbar, 56px)' }}
    >
      <div className="flex min-w-0 shrink items-center gap-3">
        {collapsed && (
          <>
            <button type="button" className="tb-ico tb-swap" aria-label="사이드바 펴기" title="사이드바 펴기 (Ctrl+\)" onClick={onExpand}>
              <PanelLeftOpen size={15} aria-hidden="true" />
            </button>
            {onHome ? (
              <button
                type="button"
                className="tb-logo"
                data-testid="home-logo"
                aria-label="홈"
                aria-current={atHome ? 'page' : undefined}
                title={homeHint ? `홈 — ${homeHint}` : '홈'}
                onClick={onHome}
              >
                <StampLogo theme={theme} size={28} />
              </button>
            ) : (
              <StampLogo theme={theme} size={28} />
            )}
          </>
        )}
        <div className="tb-crumb" data-testid="screen-title">
          {group && (
            <>
              <span>{group}</span>
              <i aria-hidden="true">›</i>
            </>
          )}
          <b>{title}</b>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {/* 활성 모듈의 액션 버튼 슬롯 */}
        <div ref={onToolbarSlot} className="flex shrink-0 items-center gap-1.5" />
        {collapsed && (
          <>
            <span className="mx-1 h-5 w-px bg-rule" />
            <Btn label="설정" shortcut="F1 · 내 정보·테마·연결·도움말" icon={<Settings size={14} />} onClick={onToggleHelp} />
          </>
        )}
      </div>
    </header>
  );
}
