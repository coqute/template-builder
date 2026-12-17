// 주간보고 .md 를 앱과 같은 파서·검증기로 확인한다.
// 사용: node scripts/verify-weekly.mjs "<주간보고 .md 경로>"     (npm run verify:weekly -- "<경로>")
// 종료 코드: 0 = 통과(파싱·검증 오류 0, 7일), 1 = 오류 있음, 2 = 실행 실패
// 검사는 src/rules/weeklyCheck.ts 하나다 — 플래너 도구 planner_weekly_check가 부르는 것과 같다.
// esbuild 로 묶어 그대로 쓴다(tsx 는 이 프로젝트의 의존성이 아니라 npx 캐시에 있을 때만 돈다).
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
if (!file) {
  console.error('사용: node scripts/verify-weekly.mjs "<주간보고 .md 경로>"');
  process.exit(2);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), 'tb-verify-'));
let code = 2;
try {
  const outfile = path.join(tmp, 'check.mjs');
  await build({
    entryPoints: [path.join(root, 'src/rules/weeklyCheck.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile,
    alias: { '@core': path.join(root, 'src/core') },
    logLevel: 'silent',
  });
  const { checkWeekly } = await import(pathToFileURL(outfile).href);
  const result = checkWeekly(readFileSync(file, 'utf8'));
  console.log(JSON.stringify(result, null, 2));
  code = result.pass ? 0 : 1;
} catch (err) {
  console.error(`검증 실행 실패: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);
