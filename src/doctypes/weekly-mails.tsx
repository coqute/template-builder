/**
 * 주간보고의 항목 ↔ 일지·메일 — 미리보기의 항목 머리에 `메일 · 문의` 표지를 달고, 누르면 그 건을 한 창에 모아 보인다 (v0.37.0).
 * 항목은 그날에 가까운 일지의 같은 사안으로 이어 보고, 일지에 없으면 항목의 담당자·제목만으로 찾는다.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { ClientItem, WeekReport } from '@core/index';
import { plannerApi } from '../planner/api';
import { useCaseMails } from '../planner/caseLook';
import { indexCases, itemQuery, mailLabel, procKeys, refKey, type CaseIndex, type CaseQuery } from '../planner/caseMail';
import { CaseWindow, makerMail } from '../planner/components/CaseWindow';
import type { CaseMailLink, PlannerState } from '../planner/types';
import { useCustomersVersion } from '../worklog/useCustomers';
import type { WorklogFileText } from '../../electron/worklog-types';
import '../styles/planner.css';

const NO_MAILS: CaseMailLink[] = [];

export function useWeeklyMails(reports: readonly WeekReport[], myName: string): {
  /** 미리보기의 항목(`보고 주:줄 번호`) → 표지에 적을 말 */
  marks: ReadonlyMap<string, string>;
  openMark(id: string, at: DOMRect): void;
  open(item: ClientItem, date: string, at: DOMRect): void;
  view: ReactNode;
} {
  const api = useMemo(plannerApi, []);
  const maker = useMemo(makerMail, []);
  const customers = useCustomersVersion();
  const [files, setFiles] = useState<WorklogFileText[]>([]);
  const [plan, setPlan] = useState<PlannerState | null>(null);
  const [shown, setShown] = useState<{ q: CaseQuery; from: DOMRect } | null>(null);
  useEffect(() => {
    let alive = true;
    void api.plannerGet().then((r) => alive && r.ok && setPlan(r.state));
    // 일지 폴더를 고르지 않았으면 항목만으로 찾는다
    void api.worklogReadAll().then((r) => alive && r.ok && setFiles(r.files));
    return () => {
      alive = false;
    };
  }, [api]);

  const index = useMemo((): CaseIndex => indexCases(files), [files, customers]);
  const items = useMemo(
    () =>
      reports.flatMap((r) =>
        r.days.flatMap((d) =>
          d.blocks.flatMap((b) => b.items).flatMap((item) => {
            const q = itemQuery(index, item, d.date);
            return q ? [{ id: `${r.prevWeekRange.start}:${item.srcLine ?? 0}`, q }] : [];
          }),
        ),
      ),
    [reports, index],
  );
  const queries = useMemo(() => items.map((x) => x.q), [items]);
  const { mailsOf, refresh } = useCaseMails(api, queries, plan?.mails ?? NO_MAILS, maker.address, `${reports.map((r) => r.prevWeekRange.start).join()}/${files.length}`);
  const withProc = useMemo(() => procKeys(plan?.procs), [plan?.procs]);
  const marks = useMemo(() => new Map(items.map((x) => [x.id, mailLabel(mailsOf(x.q.ref), maker.label, withProc.has(refKey(x.q.ref)))])), [items, mailsOf, maker.label, withProc]);

  const openMark = useCallback(
    (id: string, from: DOMRect) => {
      const hit = items.find((x) => x.id === id);
      if (hit) setShown({ q: hit.q, from });
      else toast.info('이 항목에는 아직 사안이 적혀 있지 않습니다.');
    },
    [items],
  );
  const open = useCallback(
    (item: ClientItem, date: string, from: DOMRect) => {
      const q = itemQuery(index, item, date);
      if (q) setShown({ q, from });
      else toast.info('이 항목에는 아직 사안이 적혀 있지 않습니다.');
    },
    [index],
  );

  const view = shown && (
    <CaseWindow
      api={api}
      q={shown.q}
      from={shown.from}
      plan={plan}
      myName={myName}
      onPlan={setPlan}
      onClose={() => {
        setShown(null);
        refresh();
      }}
    />
  );
  return { marks, openMark, open, view };
}
