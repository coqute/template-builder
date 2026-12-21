/**
 * 확인 절차의 유형 목록 — 매뉴얼 화면 밖(한 건 모아 보기)에서 매뉴얼을 읽어 쓰는 쪽.
 *
 * 창을 열 때마다 폴더를 다시 읽지 않는다: 읽은 것을 1분 기억하고, 같은 때에 겹친 요청은 하나만 부른다.
 * 매뉴얼 파일을 고친 뒤 바로 보려면 `reload()`.
 */
import { useCallback, useEffect, useState } from 'react';
import { manualApi } from './api';
import { procTypes, type ProcType } from './match';
import { parseManual } from './parse';

export type ProcTypes = { status: 'loading' } | { status: 'ok'; types: ProcType[] } | { status: 'none'; message: string };

const KEEP_MS = 60_000;
let kept: { at: number; value: ProcTypes } | null = null;
let flying: Promise<ProcTypes> | null = null;

async function read(): Promise<ProcTypes> {
  try {
    const r = await manualApi().read();
    if (!r.ok) return { status: 'none', message: `확인 절차를 읽지 못했습니다 — ${r.error}` };
    if (!r.exists) return { status: 'none', message: '확인 절차 폴더가 없습니다. 확인 절차 화면에서 폴더를 고르세요.' };
    const types = procTypes(r.files.map((f) => parseManual(f.name, f.text)));
    return types.length ? { status: 'ok', types } : { status: 'none', message: '확인 절차 폴더에 문의 유형이 적힌 파일이 없습니다.' };
  } catch (e) {
    return { status: 'none', message: `확인 절차를 읽지 못했습니다 — ${e instanceof Error ? e.message : '알 수 없는 오류'}` };
  }
}

/** 기억해 둔 것이 있으면 그것, 없으면 읽는다 */
export function loadProcTypes(force = false): Promise<ProcTypes> {
  if (!force && kept && Date.now() - kept.at < KEEP_MS) return Promise.resolve(kept.value);
  if (flying) return flying;
  flying = read()
    .then((value) => {
      kept = { at: Date.now(), value };
      return value;
    })
    .finally(() => {
      flying = null;
    });
  return flying;
}

/** 테스트에서 — 기억해 둔 것을 지운다 */
export function forgetProcTypes(): void {
  kept = null;
  flying = null;
}

export function useProcTypes(): { procs: ProcTypes; reload(): void } {
  const [procs, setProcs] = useState<ProcTypes>(() => (kept && Date.now() - kept.at < KEEP_MS ? kept.value : { status: 'loading' }));
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let alive = true;
    void loadProcTypes(turn > 0).then((v) => alive && setProcs(v));
    return () => {
      alive = false;
    };
  }, [turn]);
  const reload = useCallback(() => setTurn((n) => n + 1), []);
  return { procs, reload };
}
