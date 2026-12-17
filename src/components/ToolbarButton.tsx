import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, FileText } from 'lucide-react';
import { fileBaseName } from '../lib/recentFiles';

interface BtnProps {
  label: string;
  shortcut?: string;
  icon: React.ReactNode;
  primary?: boolean;
  disabled?: boolean;
  /** 툴팁 대체 — 비활성 사유 등 (기본은 "라벨 (단축키)") */
  hint?: string;
  /** 테스트가 이름 글자 대신 붙잡는 표식 */
  testId?: string;
  onClick: () => void;
}

/**
 * 툴바 버튼 공통 — 키보드 포커스 윤곽선은 잉크색(fg) 고정.
 * (색 미지정이면 currentColor = 주 버튼 글자색 --bg 라서 툴바 배경과 같아 보이지 않는다)
 * 가로 패딩은 버튼마다 다르므로 BASE에 두지 않는다 — 같은 명시도의 px-* 충돌 방지
 */
const BTN_BASE =
  'tb-btn group flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sharp border py-1.5 text-note leading-4 ' +
  'disabled:cursor-not-allowed disabled:opacity-40 ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg';
/** 주 동작(채움) — 화면당 결과를 내보내는 1~2개만 */
const BTN_PRIMARY = 'border-accent font-semibold';
/** 보조 동작(윤곽선) — 주 동작이 묻히지 않도록 채우지 않는다 */
const BTN_SECONDARY =
  'border-rule bg-transparent font-medium text-fg-soft hover:border-rule-strong hover:bg-bg-sunken hover:text-fg';
const PRIMARY_STYLE = { background: 'var(--accent)', color: 'var(--bg)' } as const;

/** 툴바 표준 버튼 — DocType 모듈들이 슬롯 포털에 렌더 */
export function Btn({ label, shortcut, icon, primary, disabled, hint, testId, onClick }: BtnProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      data-testid={testId}
      className={[BTN_BASE, 'px-2', primary ? BTN_PRIMARY : BTN_SECONDARY].join(' ')}
      style={primary ? PRIMARY_STYLE : undefined}
      title={hint ?? (shortcut ? `${label} (${shortcut})` : label)}
    >
      <span aria-hidden="true">{icon}</span>
      {/* 주 동작은 늘 글자를 보이고, 보조 동작은 본문이 좁을 때 아이콘만 남긴다(`[data-narrow]`, tokens.css) — 창 폭이 아니라 본문 폭으로 가른다 */}
      <span className={primary ? '' : 'tb-btn-l'}>{label}</span>
    </button>
  );
}

export interface ToolItem {
  /** 단추의 이름 — 말풍선의 첫 줄이고, 화면 낭독기가 읽는 이름이다 */
  label: string;
  /** 테스트가 이름 글자 대신 붙잡는 표식 */
  testId?: string;
  shortcut?: string;
  icon: React.ReactNode;
  /** 말풍선의 둘째 줄 — 하는 일, 또는 지금 누를 수 없는 까닭 */
  hint?: string;
  disabled?: boolean;
  /** 켜고 끄는 단추일 때 — 지금 켜져 있는가 */
  pressed?: boolean;
  /** 아이콘 귀퉁이에 적는 수 — 0이면 적지 않는다 */
  badge?: number;
  /** 이 단추 앞에서 묶음을 가른다(가는 선) */
  gap?: boolean;
  onClick: () => void;
}

/**
 * 아이콘 띠 — 매일 쓰지는 않아도 있어야 하는 기능을 머리 줄에 늘 보이게 둔다 (v0.32.0).
 *
 * 전에는 이것들이 ⋯ 메뉴 안에 있어, 무엇이 있는지 열어 봐야 알았다. 이제 아이콘 하나가 기능 하나이고,
 * 마우스를 올리거나 키보드로 오면 말풍선(TipLayer)이 이름·단축키·하는 일을 바로 알려 준다.
 * - 누를 수 없는 단추도 자리를 지킨다(`aria-disabled`) — 올리면 까닭이 뜬다. 그래서 `disabled`를 쓰지 않는다.
 * - 켜진 단추는 테 + 눌린 바탕이다. 채우지 않는다 — 채움(잉크색)은 결과를 내는 단추에만 쓴다.
 */
export function IconBar({ items, label = '그 밖의 기능' }: { items: ToolItem[]; label?: string }) {
  return (
    <div role="group" aria-label={label} className="tb-icons">
      {items.map((it) => (
        <Fragment key={it.label}>
          {it.gap && <span className="tb-icons-gap" aria-hidden="true" />}
          <button
            type="button"
            className="tb-ib"
            aria-label={it.label}
            data-testid={it.testId}
            aria-pressed={it.pressed}
            aria-disabled={it.disabled || undefined}
            title={`${it.label}${it.hint ? ` — ${it.hint}` : ''}${it.shortcut ? ` (${it.shortcut})` : ''}`}
            onClick={() => {
              if (!it.disabled) it.onClick();
            }}
          >
            <span aria-hidden="true" className="flex">
              {it.icon}
            </span>
            {!!it.badge && <i className="tb-ib-n">{it.badge > 99 ? '99+' : it.badge}</i>}
          </button>
        </Fragment>
      ))}
    </div>
  );
}

/**
 * 툴바 드롭다운 — 툴바 머리는 좁은 폭에서 넘치지 않게 overflow-hidden이라, 그 안에 펼치면 메뉴가 잘려
 * 보이지 않았다. 메뉴를 문서 맨 위(body)에 띄우고 버튼 바로 아래 오른쪽 끝에 맞춘다.
 * 바깥 클릭·Esc로 닫히고, 창 크기·스크롤이 바뀌면 다시 맞춘다.
 */
function useDropdown() {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (r) setPos({ top: Math.round(r.bottom + 4), right: Math.max(4, Math.round(window.innerWidth - r.right)) });
    };
    place();
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchorRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    window.addEventListener('mousedown', outside);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const panel = (children: React.ReactNode, minWidth = 240) =>
    open && pos
      ? createPortal(
          <div
            ref={panelRef}
            role="menu"
            className="tb-menu fixed z-50 rounded-sharp border border-rule-strong bg-bg-elevated py-1 shadow-pop"
            style={{ top: pos.top, right: pos.right, minWidth }}
          >
            {children}
          </div>,
          document.body,
        )
      : null;

  return { open, setOpen, anchorRef, panel };
}

/** "열기" split-button — 본체는 다이얼로그 열기, 우측 화살표는 최근 파일 드롭다운 */
export function OpenSplitButton({
  onOpen,
  recentFiles,
  onOpenRecent,
}: {
  onOpen: () => void;
  recentFiles: string[];
  onOpenRecent?: (path: string) => void;
}) {
  const { open, setOpen, anchorRef, panel } = useDropdown();

  return (
    <div ref={anchorRef} className="relative flex shrink-0 items-stretch">
      <button
        type="button"
        onClick={onOpen}
        className={`${BTN_BASE} ${BTN_SECONDARY} rounded-r-none px-2`}
        title="열기 (Ctrl+O)"
        aria-label="열기"
      >
        <span aria-hidden="true">
          <FileText size={14} />
        </span>
        <span className="tb-btn-l">열기</span>
      </button>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={recentFiles.length === 0}
        className={`${BTN_BASE} ${BTN_SECONDARY} rounded-l-none border-l-0 px-1`}
        title={recentFiles.length ? '최근 파일' : '최근 파일 없음'}
        aria-label="최근 파일"
        data-testid="recent-files"
        aria-expanded={open}
      >
        <ChevronDown size={12} />
      </button>
      {panel(
        recentFiles.map((path) => (
          <button
            key={path}
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenRecent?.(path);
            }}
            className="flex w-full max-w-[420px] flex-col items-start gap-0 px-3 py-1.5 text-left hover:bg-bg-sunken"
            title={path}
          >
            <span className="w-full truncate text-note leading-4 text-fg">{fileBaseName(path)}</span>
            <span className="w-full truncate text-fine text-fg-muted">{path}</span>
          </button>
        )),
      )}
    </div>
  );
}
