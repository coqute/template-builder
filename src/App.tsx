import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Toaster } from 'sonner';
import { Toolbar } from './components/Toolbar';
import { AppSidebar, type SidebarItem } from './components/AppSidebar';
import { HelpDrawer } from './components/HelpDrawer';
import { OnboardingModal } from './components/OnboardingModal';
import { TipLayer } from './components/TipLayer';
import type { ZoomMode } from './components/HtmlPreview';
import { useUserProfile } from './hooks/useUserProfile';
import { useTheme } from './hooks/useTheme';
import { HOME_ID, useDocType } from './hooks/useDocType';
import { useTemplateOverlays } from './email/useTemplateOverlays';
import { readWithFallback, safeSetItem } from './lib/storage';
import { useNarrow, useSidebar } from './lib/sidebar';
import { slideInLeft, slideOutLeft } from './lib/motion';
import type { WorklogFileRef } from '../electron/worklog-types';
import { applyCustomerSettings } from './worklog/customers';
import { DOC_TYPE_MODULES, getDocTypeModule } from './doctypes';
import { DocTypeHostProvider, type DocIntent, type DocTypeHandlers, type DocTypeHostValue } from './doctypes/DocTypeHost';

const STORAGE_KEY_ZOOM = 'tb:preview-zoom';
const LEGACY_KEY_ZOOM = 'weekly-report-builder:preview-zoom';

function loadZoom(): ZoomMode {
  if (typeof localStorage === 'undefined') return 'fit';
  const v = readWithFallback(STORAGE_KEY_ZOOM, LEGACY_KEY_ZOOM);
  // 50%·75%는 정리됨 — 이전 저장값은 Fit으로
  return v === '100' ? '100' : 'fit';
}

const DOC_TYPE_IDS = DOC_TYPE_MODULES.map((m) => m.id);
/** 홈 화면 — 등록돼 있으면 로고가 그리로 간다 */
const HOME = DOC_TYPE_MODULES.find((m) => m.id === HOME_ID);
const toItem = (m: (typeof DOC_TYPE_MODULES)[number]): SidebarItem => ({ id: m.id, label: m.label, icon: m.switchIcon, hint: m.switchHint });
/** 사이드바의 화면 줄 — 홈 바로 아래(top)와 "쓰기" 묶음. 화면 등록부에서 나온다(여기에 화면 이름을 적지 않는다) */
const NAV_HOME = HOME ? toItem(HOME) : undefined;
const NAV_TOP = DOC_TYPE_MODULES.filter((m) => m !== HOME && m.nav === 'top').map(toItem);
const NAV_WRITE = DOC_TYPE_MODULES.filter((m) => m !== HOME && m.nav !== 'top').map(toItem);
const WRITE_GROUP = '쓰기';
/** 일지를 여는 화면 — 사이드바의 폴더 나무에서 일지를 누르면 그리로 넘긴다 */
const LOG_SCREEN = 'worklog';

/**
 * 앱 셸 — 문서 타입별 상태/액션을 모른다. 왼쪽에 사이드바(화면·폴더), 오른쪽에 머리 줄과 활성 DocType 모듈을 두고
 * 메뉴/단축키 이벤트를 모듈이 등록한 핸들러로 위임한다. (전역: 도움말·테마·줌·프로필)
 */
export function App() {
  const [helpOpen, setHelpOpen] = useState(false);
  const [zoom, setZoom] = useState<ZoomMode>(loadZoom);
  const { profile, setProfile, needsOnboarding } = useUserProfile();
  const { theme, setTheme } = useTheme();
  const { docType, setDocType } = useDocType(DOC_TYPE_IDS);
  const overlays = useTemplateOverlays();

  const active = getDocTypeModule(docType);
  const Workspace = active.Workspace;

  // ── DocType 호스트: 툴바 슬롯 + 핸들러 레지스트리 ────────────────────────
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  const handlersStore = useRef<MutableRefObject<DocTypeHandlers> | null>(null);

  const registerHandlers = useCallback((ref: MutableRefObject<DocTypeHandlers>) => {
    handlersStore.current = ref;
    // 메뉴는 탭마다 쓰는 항목이 다르다 — 이 화면이 처리하는 채널만 켜 둔다(나머지는 눌러도 아무 일이 없던 항목)
    window.reportApi?.setMenuChannels?.(Object.keys(ref.current.menu).filter((k) => !!ref.current.menu[k]));
    return () => {
      if (handlersStore.current === ref) handlersStore.current = null;
    };
  }, []);

  // 화면 사이 전달 — 홈에서 "작업일지의 이 사안 열기"처럼, 넘어간 화면이 마운트될 때 한 번 꺼내 쓴다
  const [intent, setIntent] = useState<DocIntent | null>(null);
  const navigate = useCallback(
    (next: string, nextIntent?: DocIntent) => {
      setIntent(nextIntent ?? null);
      setDocType(next);
    },
    [setDocType],
  );
  const clearIntent = useCallback(() => setIntent(null), []);

  // 사이드바 — 접기·펴기, 폴더 나무에 켤 줄(작업일지 화면이 지금 연 일지)
  const sidebar = useSidebar();
  // 접을 때는 왼쪽으로 밀려 들어간 뒤 떼고, 펼 때는 끼운 뒤 밀려 나온다(v0.32.0).
  // 손으로 접고 펼 때만 움직인다 — 처음 켤 때와 창 크기를 따라 저절로 바뀔 때는 바로 놓인다.
  const sideRef = useRef<HTMLElement | null>(null);
  const slideNext = useRef(false);
  const sideState = useRef(sidebar);
  sideState.current = sidebar;
  const toggleSidebar = useCallback(() => {
    const s = sideState.current;
    if (s.collapsed) {
      slideNext.current = true;
      s.toggle();
    } else slideOutLeft(sideRef.current, s.toggle);
  }, []);
  useLayoutEffect(() => {
    if (sidebar.collapsed || !slideNext.current) return;
    slideNext.current = false;
    slideInLeft(sideRef.current);
  }, [sidebar.collapsed]);
  const [activeLog, setActiveLog] = useState<WorklogFileRef | null>(null);
  const openLog = useCallback((ref: WorklogFileRef) => navigate(LOG_SCREEN, { kind: 'worklog-file', ref }), [navigate]);
  // 본문이 좁으면(사이드바를 편 작은 창) 홈의 두 단이 한 단이 된다 — 창 폭이 아니라 본문 폭으로 가른다
  const { ref: mainRef, narrow } = useNarrow();

  const hostValue: DocTypeHostValue = useMemo(
    () => ({ toolbarSlot, registerHandlers, navigate, intent, clearIntent, reportLog: setActiveLog }),
    [toolbarSlot, registerHandlers, navigate, intent, clearIntent],
  );

  useEffect(() => {
    safeSetItem(STORAGE_KEY_ZOOM, zoom);
  }, [zoom]);

  // 등록한 고객사 — 어느 탭에서 시작하든(주간보고·이메일) 고객사 표기 규칙에 들어가 있게 한 번 읽는다
  useEffect(() => {
    void window.reportApi
      ?.worklogConfig?.()
      .then((c) => {
        if (c?.customers) applyCustomerSettings(c.customers);
      })
      .catch(() => undefined);
  }, []);

  // 네이티브 메뉴 → 활성 모듈 핸들러 위임 (menu:help만 전역)
  useEffect(() => {
    const off = window.reportApi?.onMenu((channel) => {
      if (channel === 'menu:help') {
        setHelpOpen((v) => !v);
        return;
      }
      handlersStore.current?.current.menu[channel]?.();
    });
    return () => off?.();
  }, []);

  // 단축키 → 활성 모듈 위임. F1(도움말)·Ctrl+\(사이드바)만 전역
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // 키 리핏(누른 채 유지) 무시 — Ctrl+Enter(임시보관함 생성) 등 부수효과 단축키의 다중 실행 방지
      if (e.repeat) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl) {
        if (e.key === 'F1') {
          e.preventDefault();
          setHelpOpen((v) => !v);
        }
        return;
      }
      if (e.key === '\\') {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      const combo =
        e.key === 'Enter' ? 'enter' : `${e.shiftKey ? 'shift+' : ''}${e.key.toLowerCase()}`;
      const handled = handlersStore.current?.current.shortcut?.(combo) ?? false;
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [toggleSidebar]);

  return (
    <div className="flex h-full overflow-hidden bg-bg text-fg">
      {!sidebar.collapsed && (
        <AppSidebar
          home={NAV_HOME}
          top={NAV_TOP}
          write={NAV_WRITE}
          active={active.id}
          onNavigate={(next) => navigate(next)}
          onCollapse={toggleSidebar}
          asideRef={sideRef}
          onToggleHelp={() => setHelpOpen((v) => !v)}
          theme={theme}
          activeLog={active.id === LOG_SCREEN ? activeLog : null}
          onOpenLog={openLog}
        />
      )}

      <div ref={mainRef} className="flex min-w-0 flex-1 flex-col" data-narrow={narrow ? '' : undefined}>
        <div className="reveal reveal-1">
          <Toolbar
            title={active.label}
            group={NAV_WRITE.some((m) => m.id === active.id) ? WRITE_GROUP : undefined}
            collapsed={sidebar.collapsed}
            onExpand={toggleSidebar}
            onHome={HOME ? () => navigate(HOME.id) : undefined}
            atHome={active === HOME}
            homeHint={HOME?.switchHint}
            onToolbarSlot={setToolbarSlot}
            onToggleHelp={() => setHelpOpen((v) => !v)}
            theme={theme}
          />
        </div>

        {/* 활성 문서 타입 워크스페이스 — 모듈이 본문+상태바를 소유 */}
        <div className="min-h-0 flex-1">
          <DocTypeHostProvider value={hostValue}>
            {/* 화면마다 새로 끼우는 틀 — 살짝 커지며 또렷해진다(가운데 미리보기가 열릴 때와 같은 방식) */}
            <div key={active.id} className="tb-page h-full" data-tab={active.id}>
              <Workspace theme={theme} profile={profile} zoom={zoom} onZoomChange={setZoom} templatesVersion={overlays.version} />
            </div>
          </DocTypeHostProvider>
        </div>
      </div>

      <HelpDrawer
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        profile={profile}
        onProfileChange={setProfile}
        onReloadTemplates={overlays.reload}
        theme={theme}
        onThemeChange={setTheme}
        docType={active.id}
        onCommand={(channel) => {
          setHelpOpen(false);
          handlersStore.current?.current.menu[channel]?.();
        }}
      />
      {needsOnboarding && <OnboardingModal onSubmit={setProfile} />}
      <TipLayer />
      <Toaster
        theme={theme === 'mono' ? 'dark' : 'light'}
        position="bottom-right"
        toastOptions={{
          style: {
            background: 'var(--bg-elevated)',
            border: `${theme === 'mono' ? '1.5px' : '1px'} solid var(--rule)`,
            color: 'var(--fg)',
            borderRadius: theme === 'mono' ? '0px' : '6px',
            fontFamily:
              theme === 'mono'
                ? "'JetBrains Mono', 'D2Coding', Consolas, monospace"
                : "'Pretendard Variable', Pretendard, system-ui, sans-serif",
          },
        }}
      />
    </div>
  );
}
