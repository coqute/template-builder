interface ToolbarProps {
  /** 지금 화면의 이름 */
  title: string;
  /** 그 화면이 든 묶음(쓰기 등) — 이름 앞에 작게 둔다 */
  group?: string;
  /** 활성 모듈이 버튼을 포털로 렌더할 슬롯 엘리먼트 전달 */
  onToolbarSlot: (el: HTMLDivElement | null) => void;
}

/**
 * 머리 줄 — 본문 위에만 놓인다(사이드바는 창 높이 전체, v0.31.0). 문서 타입을 모른다.
 * 왼쪽에는 지금 화면의 이름, 오른쪽에는 그 화면이 포털로 그리는 단추(onToolbarSlot)만 둔다.
 * 화면 사이를 오가는 길(로고·화면 목록·설정)은 사이드바에 있다 — 접어도 좁은 띠로 남으므로 여기로 올라오지 않는다(v0.33.0).
 * 사이드바를 접었을 때는 접기·펴기 단추가 이 줄의 왼쪽 끝 위에 놓인다 — 그만큼 이름을 비켜 둔다(`.tb-head-l`, tokens.css).
 */
export function Toolbar({ title, group, onToolbarSlot }: ToolbarProps) {
  return (
    <header
      className="flex flex-nowrap items-center justify-between gap-3 overflow-hidden border-b border-rule bg-bg px-4"
      style={{ height: 'var(--gap-toolbar, 56px)' }}
    >
      <div className="tb-head-l flex min-w-0 shrink items-center gap-3">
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

      {/* 활성 모듈의 액션 버튼 슬롯 */}
      <div ref={onToolbarSlot} className="flex shrink-0 items-center gap-1.5" />
    </header>
  );
}
