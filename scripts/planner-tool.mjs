#!/usr/bin/env node
/**
 * 플래너 도구 실행기 — electron/planner-tool.ts 를 한 파일로 묶어 돌린다.
 *
 *   node scripts/planner-tool.mjs mcp                       MCP 서버(stdio) — Claude Code 등에 등록해 쓴다
 *   node scripts/planner-tool.mjs tools                     도구 목록
 *   node scripts/planner-tool.mjs call <도구> [JSON|@파일|-]  도구 하나 실행
 *
 * 묶은 파일은 node_modules/.cache/tb-planner/ 에 두고, 원본이 바뀌었을 때만 다시 묶는다(esbuild).
 * MCP 서버로 도는 동안에도 요청마다 원본이 바뀌었는지 보고, 바뀌었으면 새로 묶은 것으로 이어 돈다 — 먼저 열어 둔 세션이 옛 규칙으로 쓰지 않게.
 * 소스를 고치는 중이라 묶이지 않으면 마지막으로 묶인 것으로 돈다 — 일지 루틴이 그 때문에 멈추지 않게. 그 사실은 표준 오류와 도구의 결과에 싣는다.
 * 표준 출력은 MCP 메시지 전용이다 — 여기서는 아무것도 찍지 않는다(알림은 표준 오류로).
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = path.join(ROOT, 'electron', 'planner-tool.ts');
const OUT_DIR = path.join(ROOT, 'node_modules', '.cache', 'tb-planner');
const OUT = path.join(OUT_DIR, 'planner-tool.mjs');
const INPUTS = path.join(OUT_DIR, 'inputs.json');
// 예약 루틴의 지침 폴더 — 묶은 파일은 저장소의 자리를 모르므로 여기서 알려 준다
process.env.TB_ROUTINES_DIR ||= path.join(ROOT, 'routines');

/** 묶은 파일이 원본보다 새것인가 — 묶을 때 적어 둔 원본 목록의 시각과 견준다 */
async function fresh() {
  try {
    const built = (await fs.stat(OUT)).mtimeMs;
    const inputs = JSON.parse(await fs.readFile(INPUTS, 'utf8'));
    if (!Array.isArray(inputs) || inputs.length === 0) return false;
    for (const rel of inputs) if ((await fs.stat(path.join(ROOT, rel))).mtimeMs > built) return false;
    return true;
  } catch {
    return false; // 묶은 적이 없거나 원본이 사라졌다
  }
}

async function bundle() {
  const { build } = await import('esbuild');
  await fs.mkdir(OUT_DIR, { recursive: true });
  // 임시 파일에 묶은 뒤 바꿔치기 — 두 프로세스가 동시에 묶어도 반쪽 파일을 읽지 않는다
  const tmp = path.join(OUT_DIR, `planner-tool.${process.pid}.tmp.mjs`);
  try {
    const r = await build({
      absWorkingDir: ROOT,
      entryPoints: [ENTRY],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node20',
      outfile: tmp,
      metafile: true,
      logLevel: 'silent',
      alias: { '@core': path.join(ROOT, 'src', 'core') },
    });
    await fs.rename(tmp, OUT);
    await fs.writeFile(INPUTS, JSON.stringify(Object.keys(r.metafile.inputs)));
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

const messageOf = (err) => (err instanceof Error ? err.message : String(err));

/** 묶는다. 묶지 못하면 마지막으로 묶인 것이 있을 때만 그것으로 — 알릴 말을 돌려준다 */
async function ensure() {
  if (await fresh()) return '';
  try {
    await bundle();
    return '';
  } catch (err) {
    const built = await fs.stat(OUT).catch(() => null);
    if (!built) throw err;
    const note = `소스를 묶지 못해 ${built.mtime.toLocaleString('sv-SE').slice(0, 16)}에 묶은 것으로 돌고 있습니다 — 규칙이 최신이 아닐 수 있습니다.`;
    process.stderr.write(`${note}\n${messageOf(err)}\n`);
    return note;
  }
}

try {
  const note = await ensure();
  const load = () => import(`${pathToFileURL(OUT).href}?t=${Date.now()}`);
  const builtAt = async () => (await fs.stat(OUT)).mtimeMs;
  const { main } = await load();
  let loaded = await builtAt();
  /** 원본이 바뀌었으면 다시 묶고(다른 프로세스가 묶어 두었으면 그것을) 새 처리기를 돌려준다. 그대로면 null */
  const reload = async () => {
    const said = await ensure();
    const at = await builtAt();
    if (at === loaded) return null;
    const next = await load();
    loaded = at;
    return { handle: next.handleRpc, notice: said };
  };
  process.exitCode = await main(process.argv.slice(2), note, reload);
} catch (err) {
  process.stderr.write(`플래너 도구를 시작하지 못했습니다: ${messageOf(err)}\n`);
  process.exitCode = 1;
}
