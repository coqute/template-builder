interface Props {
  size?: number;
}

/**
 * K Monogram — 작성자 이니셜 wordmark + accent dot
 *  - 배경 없음, 글자만 anchor
 *  - 먹 K + 인주 점. 점은 앱 안에서 '지금'을 가리키는 부호(●)와 같은 것이다 — 홈의 오늘 · 다음 일정
 */
export function StampLogo({ size = 28 }: Props) {
  return (
    <span
      role="img"
      aria-label="Template Builder"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        flexShrink: 0,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <text
          x={2}
          y={25.5}
          textAnchor="start"
          fontFamily="'Pretendard Variable', Pretendard, -apple-system, system-ui, sans-serif"
          fontWeight={900}
          fontSize={28}
          fill="var(--fg)"
          style={{ letterSpacing: '-0.06em' }}
        >
          K
        </text>
        <circle cx={26} cy={24} r={2.6} fill="var(--stamp-red)" />
      </svg>
    </span>
  );
}
