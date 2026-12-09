import { useEffect, useLayoutEffect, useRef } from 'react';
import { PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-react';
import type { WorklogFileRef } from '../../electron/worklog-types';
import { FolderTree } from '../folders/FolderTree';
import type { Theme } from '../hooks/useTheme';
import { glideY } from '../lib/motion';
import { StampLogo } from './StampLogo';

export interface SidebarItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  hint?: string;
}

interface Props {
  /** 홈 — 등록돼 있지 않으면 로고는 그림으로만 남고 홈 줄도 없다 */
  home?: SidebarItem;
  /** 홈 바로 아래에 두는 화면 (작업일지) */
  top: readonly SidebarItem[];
  /** "쓰기" 묶음 — 문서를 만드는 화면 */
  write: readonly SidebarItem[];
  active: string;
  onNavigate: (id: string) => void;
  /** 접혀 있는가 — 접으면 아이콘만 남는 좁은 띠가 된다 */
  collapsed: boolean;
  /** 접고 편다 */
  onToggle: () => void;
  onToggleHelp: () => void;
  theme: Theme;
  activeLog: WorklogFileRef | null;
  onOpenLog: (ref: WorklogFileRef) => void;
}

/**
 * 왼쪽 사이드바 — 화면(홈·작업일지·쓰기)과 붙인 폴더로 가는 길을 한 줄에 모은다(v0.31.0, 사용자가 시안에서 고른 안 1).
 *
 * - 창 높이 전체를 쓴다. 맨 위에 로고(홈 단추), 맨 아래에 설정.
 * - 접으면 떼지 않고 좁은 띠가 된다(v0.33.0). 로고·화면 아이콘·설정은 두 상태에서 같은 자리에 있고 글자만 가려진다
 *   — 접어도 화면을 바꿀 수 있다. 붙인 폴더는 폈을 때만 보인다.
 * - 접기·펴기 단추는 하나다. 사이드바 밖(틀)에 놓여 두 상태에서 같은 자리에 있다.
 * - 켜진 줄은 흰 칸 + 테 + 굵은 글자다 — 채우지 않는다. 채움(잉크색)은 결과를 내는 단추에만 쓴다(탭 상자 때의 규칙 그대로).
 * - 화면을 바꾸면 켜진 칸이 앞 줄에서 새 줄로 미끄러져 간다(v0.32.0) — 칸은 하나이고 줄들이 그 위에 놓인다.
 * - 항목은 화면 등록부에서 온다. 여기에 화면 이름을 적지 않는다.
 */
export function AppSidebar({ home, top, write, active, onNavigate, collapsed, onToggle, onToggleHelp, theme, activeLog, onOpenLog }: Props) {
  const screensRef = useRef<HTMLDivElement | null>(null);
  const cellRef = useRef<HTMLSpanElement | null>(null);
  /** 켜진 칸이 방금까지 있던 자리 — 처음 놓을 때는 없다(미끄러지지 않고 바로 놓인다) */
  const lastY = useRef<number | null>(null);
  useLayoutEffect(() => {
    const cell = cellRef.current;
    const on = screensRef.current?.querySelector<HTMLElement>(".tb-it[aria-current='page']");
    if (!cell) return;
    if (!on) {
      cell.style.opacity = '0';
      lastY.current = null;
      return;
    }
    const y = on.offsetTop;
    cell.style.opacity = '1';
    cell.style.height = `${on.offsetHeight}px`;
    cell.style.transform = `translateY(${y}px)`;
    if (lastY.current !== null) glideY(cell, lastY.current, y);
    lastY.current = y;
  }, [active, top.length, write.length]);

  // 접힌 동안 붙인 폴더는 보이지 않는다 — 키보드로도 들어가지 않게 한다(나무는 떼지 않는다: 읽어 둔 것이 남는다)
  const foldersRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (foldersRef.current) foldersRef.current.inert = collapsed;
  }, [collapsed]);

  const item = (it: SidebarItem) => (
    <li key={it.id}>
      <button type="button" className="tb-it" aria-current={active === it.id ? 'page' : undefined} title={it.hint ? `${it.label} — ${it.hint}` : it.label} onClick={() => onNavigate(it.id)}>
        {it.icon && (
          <span aria-hidden="true" className="flex shrink-0 [&>svg]:h-3.5 [&>svg]:w-3.5">
            {it.icon}
          </span>
        )}
        <span className="t">{it.label}</span>
      </button>
    </li>
  );
  return (
    <>
      <button
        type="button"
        className="tb-ico tb-side-toggle"
        aria-label={collapsed ? '사이드바 펴기' : '사이드바 접기'}
        aria-expanded={!collapsed}
        aria-controls="tb-side"
        title={collapsed ? '사이드바 펴기 (Ctrl+\\)' : '사이드바 접기 (Ctrl+\\)'}
        onClick={onToggle}
      >
        {collapsed ? <PanelLeftOpen size={15} aria-hidden="true" /> : <PanelLeftClose size={15} aria-hidden="true" />}
      </button>
      <aside id="tb-side" className="tb-side" aria-label="사이드바" data-rail={collapsed ? '' : undefined} data-tip-side="right">
        <div className="tb-side-top">
          {home ? (
            <button
              type="button"
              className="tb-logo"
              data-testid="home-logo"
              aria-label="홈"
              aria-current={active === home.id ? 'page' : undefined}
              title={home.hint ? `홈 — ${home.hint}` : '홈'}
              onClick={() => onNavigate(home.id)}
            >
              <StampLogo theme={theme} size={28} />
            </button>
          ) : (
            <StampLogo theme={theme} size={28} />
          )}
        </div>
        <nav className="tb-side-scroll scrollbar-thin" aria-label="화면">
          <div ref={screensRef} className="tb-screens">
            <span ref={cellRef} className="tb-cell" aria-hidden="true" />
            <ul>
              {home && item(home)}
              {top.map(item)}
            </ul>
            {write.length > 0 && (
              <>
                <div className="tb-side-sec">
                  <span>쓰기</span>
                </div>
                <ul>{write.map(item)}</ul>
              </>
            )}
          </div>
          <div ref={foldersRef} className="tb-side-full" aria-hidden={collapsed ? true : undefined}>
            <FolderTree activeLog={activeLog} onOpenLog={onOpenLog} />
          </div>
        </nav>
        <div className="tb-side-foot">
          <button type="button" className="tb-it" aria-label="설정" title="설정 (F1 · 내 정보·테마·연결·도움말)" onClick={onToggleHelp}>
            <span aria-hidden="true" className="flex shrink-0">
              <Settings size={14} />
            </span>
            <span className="t">설정</span>
            <span className="n">F1</span>
          </button>
        </div>
      </aside>
    </>
  );
}
