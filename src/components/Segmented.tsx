import type { ReactNode } from 'react';

export interface SegOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  /** 말풍선 — 이 쪽을 고르면 무엇이 보이는지 */
  hint?: string;
  disabled?: boolean;
  testId?: string;
}

interface Props<T extends string> {
  /** 읽어 주는 이름 — 무엇을 고르는가 */
  label: string;
  value: T;
  options: readonly SegOption<T>[];
  onChange: (next: T) => void;
  /** 자리를 가득 채운다(창 안의 입력 칸 자리) */
  wide?: boolean;
}

/**
 * 둘 또는 셋 중 하나 — 앱에서 이런 고르기는 모두 이것 하나로 그린다(v0.35.0).
 * 켜진 쪽은 가라앉은 바닥 위의 흰 칸이다(사이드바의 켜진 줄과 같은 표시). 먹으로 채우지 않는다 —
 * 채움은 결과를 내는 단추에만 쓴다. 전에는 화면마다 따로 만들어, 고르기 여섯 곳이 실행 단추처럼 까맣고 누르는 자리가 14px이었다.
 */
export function Segmented<T extends string>({ label, value, options, onChange, wide }: Props<T>) {
  return (
    <div role="radiogroup" aria-label={label} className={wide ? 'tb-seg is-wide' : 'tb-seg'}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={o.disabled}
          title={o.hint}
          data-testid={o.testId}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            // 라디오 묶음의 관례 — 좌우 화살표로 옆 것을 고른다
            const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const live = options.filter((x) => !x.disabled);
            const next = live[(live.findIndex((x) => x.value === o.value) + step + live.length) % live.length];
            onChange(next.value);
            const at = options.indexOf(next);
            (e.currentTarget.parentElement?.children[at] as HTMLElement | undefined)?.focus();
          }}
        >
          {o.icon && <span aria-hidden="true">{o.icon}</span>}
          {o.label}
        </button>
      ))}
    </div>
  );
}
