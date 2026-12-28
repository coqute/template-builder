/** 루틴 저장소를 읽어 두고, 루틴이 새로 남기면 몇 초 안에 받아 온다 — 홈과 루틴 화면이 함께 쓴다 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { routinesApi } from './api';
import { viewOf, type RoutineView } from './model';
import type { RoutineOp, RoutineState } from './types';

const POLL_MS = 3000;

export interface UseRoutines {
  state: RoutineState | null;
  error: string | null;
  views: RoutineView[];
  now: Date;
  preview: boolean;
  apply(op: RoutineOp): Promise<boolean>;
  openGuide(routine: string): void;
}

export function useRoutines(): UseRoutines {
  const api = useMemo(routinesApi, []);
  const [state, setState] = useState<RoutineState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const known = useRef<number | null>(null);

  useEffect(() => {
    if (!api) return;
    let alive = true;
    const read = async () => {
      // 시각을 먼저 본다 — 읽는 사이에 또 바뀌면 다음 확인 때 다시 읽는다
      const st = await api.routinesStat();
      if (!alive || !st.ok || st.mtimeMs === known.current) return;
      const r = await api.routinesGet();
      if (!alive) return;
      known.current = st.mtimeMs;
      if (r.ok) {
        setState(r.state);
        setError(null);
      } else setError(r.error);
    };
    void read();
    const poll = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void read();
      // 분이 바뀔 때만 다시 그린다 — "제때 돌지 않음"과 다음 실행은 분 단위다
      setNow((old) => (Math.floor(old.getTime() / 60_000) === Math.floor(Date.now() / 60_000) ? old : new Date()));
    }, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(poll);
    };
  }, [api]);

  const apply = useCallback(
    async (op: RoutineOp): Promise<boolean> => {
      if (!api) return false;
      const r = await api.routinesApply(op);
      if (r.ok) setState(r.state);
      else toast.error(r.error);
      return r.ok;
    },
    [api],
  );

  const openGuide = useCallback(
    (routine: string) => {
      void api?.routinesOpenGuide(routine).then((r) => {
        if (!r.ok) toast.error(r.error ?? '지침 파일을 열지 못했습니다.');
      });
    },
    [api],
  );

  const views = useMemo(() => (state ? state.routines.map((r) => viewOf(r, state.runs, now)) : []), [state, now]);
  return { state, error, views, now, preview: api?.preview ?? false, apply, openGuide };
}
