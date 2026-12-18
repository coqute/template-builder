/**
 * 사안의 메일 찾기 — 부르고 기억하는 쪽 (고르는 규칙은 caseMail.ts).
 *
 * - 제목만 조회한다(main이 5분 기억). 같은 조회가 겹치면 하나만 부른다 — 같은 주의 사안들은 문의 조회를 함께 쓴다.
 * - 찾은 결과는 이 PC에 스레드 번호·날짜만 적어 둔다 — 일지를 열 때마다 다시 부르지 않고 표지를 바로 보인다.
 *   메일의 제목·보낸 사람·본문은 적지 않는다.
 * - 끝난 일은 한 번만 찾는다. 최근 두 주의 사안만 여섯 시간이 지나면 다시 찾는다(회신이 이어지는 동안).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { safeSetItem } from '../lib/storage';
import type { PlannerApi } from './api';
import { autoPick, rankFor, refKey, requestsFor, settleMails, type CaseQuery, type FoundMail, type Ranked } from './caseMail';
import { diffDays, todayIso } from './dates';
import type { CaseMailLink, CaseRef, MailSearchRequest, MailSearchResult } from './types';

const KEY = 'tb:case-mail:v1';
const KEEP = 400;
const AGAIN_MS = 6 * 60 * 60 * 1000;
const RECENT_DAYS = 14;
/** 한꺼번에 찾는 사안 수 */
const PARALLEL = 2;

interface Kept {
  at: number;
  found: FoundMail[];
}
type Memo = Record<string, Kept>;

function readMemo(): Memo {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Memo) : {};
  } catch {
    return {};
  }
}

function keep(key: string, found: FoundMail[]): void {
  const rows = Object.entries({ ...readMemo(), [key]: { at: Date.now(), found } }).sort((a, b) => b[1].at - a[1].at);
  safeSetItem(KEY, JSON.stringify(Object.fromEntries(rows.slice(0, KEEP))));
}

const flying = new Map<string, Promise<MailSearchResult>>();

function search(api: PlannerApi, req: MailSearchRequest): Promise<MailSearchResult> {
  const key = JSON.stringify(req);
  const now = flying.get(key);
  if (now) return now;
  const run = api.mailSearch(req).finally(() => flying.delete(key));
  flying.set(key, run);
  return run;
}

export type LookResult = { ok: true; ranked: Ranked; auto: FoundMail[]; note: string | null } | { ok: false; message: string };

/** 그 사안의 메일을 찾는다 — 한쪽만 읽었으면 읽은 것으로 잇고 무엇을 못 읽었는지 알린다 */
export async function lookCase(api: PlannerApi, q: CaseQuery, maker: string, force = false): Promise<LookResult> {
  const req = requestsFor(q, maker);
  const ask = (r: MailSearchRequest | null) => (r ? search(api, force ? { ...r, force } : r) : null);
  const [issue, inquiry] = await Promise.all([ask(req.issue), ask(req.maker)]);
  const failed = [issue, inquiry].flatMap((r) => (r && !r.ok ? [r.message] : []));
  if (failed.length && !issue?.ok && !inquiry?.ok) return { ok: false, message: failed[0] };
  const ranked = rankFor(q, { issue: issue?.ok ? issue.threads : [], maker: inquiry?.ok ? inquiry.threads : [] }, todayIso());
  const auto = autoPick(q, ranked);
  // 한쪽을 못 읽은 결과는 적어 두지 않는다 — 다음에 다시 찾는다
  if (failed.length === 0) keep(refKey(q.ref), auto);
  return { ok: true, ranked, auto, note: failed[0] ?? null };
}

function due(q: CaseQuery, kept: Kept | undefined, today: string): boolean {
  if (!kept) return true;
  const last = q.dates[q.dates.length - 1];
  return diffDays(last, today) <= RECENT_DAYS && Date.now() - kept.at > AGAIN_MS;
}

/**
 * 화면에 보이는 사안들의 메일 — 적어 둔 것을 먼저 보이고, 아직 찾지 않은 것은 뒤에서 찾는다.
 * `scope`(일지 이름·보고 주)가 바뀌면 바로, 같은 글을 고치는 동안에는 손이 멈춘 뒤에 찾는다(제목을 한 글자 칠 때마다 찾지 않게).
 */
export function useCaseMails(api: PlannerApi, queries: readonly CaseQuery[], mails: readonly CaseMailLink[], maker: string, scope: string): { mailsOf(ref: CaseRef): FoundMail[]; refresh(): void } {
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const latest = useRef(queries);
  latest.current = queries;
  const seen = useRef('');
  /** 이번에 켠 동안 찾다 실패한 것 — 화면을 그릴 때마다 되풀이하지 않는다 */
  const failed = useRef(new Set<string>());
  const keys = useMemo(() => queries.map((q) => refKey(q.ref)).join('\u0001'), [queries]);
  useEffect(() => {
    if (!keys || typeof api.mailStatus !== 'function') return;
    let alive = true;
    const first = seen.current !== scope;
    seen.current = scope;
    const timer = window.setTimeout(() => {
      void (async () => {
        const today = todayIso();
        const memo = readMemo();
        const todo = latest.current.filter((q) => !failed.current.has(refKey(q.ref)) && due(q, memo[refKey(q.ref)], today));
        if (todo.length === 0 || !(await api.mailStatus()).canRead) return;
        const worker = async () => {
          for (let q = todo.shift(); q && alive; q = todo.shift()) {
            const r = await lookCase(api, q, maker);
            if (!r.ok || r.note) failed.current.add(refKey(q.ref));
            if (alive && r.ok && r.auto.length) refresh();
          }
        };
        await Promise.all(Array.from({ length: PARALLEL }, worker));
      })().catch(() => undefined); // 메일을 못 읽어도 일지는 그대로 쓴다 — 창을 열면 까닭이 보인다
    }, first ? 400 : 5000);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [api, keys, maker, scope, refresh]);
  // version은 적어 둔 것이 바뀌었을 때 다시 읽게 한다
  const memo = useMemo(readMemo, [version, keys]);
  const mailsOf = useCallback((ref: CaseRef) => settleMails(memo[refKey(ref)]?.found ?? [], mails, ref), [memo, mails]);
  return { mailsOf, refresh };
}
