/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-text)'],
        mono: ['var(--font-code)'],
        report: ['Malgun Gothic', '맑은 고딕', 'sans-serif'],
      },
      // 글자 크기는 여섯뿐이다(tokens.css의 --type-*) — `text-[11.5px]`처럼 그 자리에서 정하지 않는다
      fontSize: {
        fine: 'var(--type-fine)',
        note: 'var(--type-note)',
        body: 'var(--type-body)',
        head: 'var(--type-head)',
        title: 'var(--type-title)',
        day: 'var(--type-day)',
      },
      colors: {
        bg: 'var(--bg)',
        'bg-elevated': 'var(--bg-elevated)',
        'bg-deep': 'var(--bg-deep)',
        'bg-sunken': 'var(--bg-sunken)',
        fg: 'var(--fg)',
        'fg-soft': 'var(--fg-soft)',
        'fg-muted': 'var(--fg-muted)',
        'fg-faint': 'var(--fg-faint)',
        rule: 'var(--rule)',
        'rule-thin': 'var(--rule-thin)',
        'rule-strong': 'var(--rule-strong)',
        'rule-input': 'var(--rule-input)',
        accent: 'var(--accent)',
        'accent-soft': 'var(--accent-soft)',
        'accent-glow': 'var(--accent-glow)',
        'stamp-red': 'var(--stamp-red)',
        'stamp-green': 'var(--stamp-green)',
        'stamp-amber': 'var(--stamp-amber)',
      },
      borderRadius: {
        sharp: 'var(--radius-sharp)',
        DEFAULT: 'var(--radius)',
        card: 'var(--radius-card)',
      },
      // 주의: borderWidth에 'rule' 키를 두면 색상 유틸 `border-rule`이 "4변 너비"로
      // 해석되어 `border-t border-rule` 사용처마다 유령 박스가 생긴다 (2026-07 버그).
      // border-rule은 색상 전용으로 유지한다.
      boxShadow: {
        themed: 'var(--shadow)',
        pop: 'var(--shadow-pop)',
      },
      spacing: {
        '4.5': '1.125rem',
      },
    },
  },
  plugins: [],
};
