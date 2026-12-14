import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@core': path.resolve(import.meta.dirname, './src/core'),
    },
  },
  test: {
    globals: true,
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    // 테스트는 예시 값으로 돈다 (src/core/site-config.ts)
    setupFiles: ['tests/setup-site.ts'],
    // 실행 기록에 happy-dom의 예외가 섞여 나오지 않게 한다 (2026-12-11 — 전에는 일곱 줄씩 나왔다)
    // · 바깥 글꼴 CSS는 읽지 않는다(기본값). 읽지 않은 것을 예외로 찍지 않고 읽힌 것으로 다룬다
    // · 미리보기 틀은 빈 iframe으로 붙인 뒤 srcdoc을 넣는다. 기본값에서는 그 빈 쪽(about:blank)을 읽지 못했다고 찍는다
    //   (실제 브라우저에는 없는 오류) — iframe 쪽 읽기를 켜서 조용히 열리게 한다. 화면에 붙는 iframe에는 주소가 없다(srcdoc만 쓴다)
    environmentOptions: { happyDOM: { settings: { handleDisabledFileLoadingAsSuccess: true, enableIframePageLoading: true } } },
    pool: 'threads',
  },
});
