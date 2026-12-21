/**
 * 모아 보기 창을 화면에 붙이는 쪽 — 작업일지와 주간보고가 같이 쓴다. 저장소를 고치고, 이 건이 실린 주간보고를 찾고, 다른 화면으로 넘긴다.
 */
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { parseTolerant } from '../../core/index';
import { site } from '../../core/site-config';
import { useDocTypeHost } from '../../doctypes/DocTypeHost';
import { DEFAULT_TEMPLATE_ID, getTemplate } from '../../email/templates';
import { loadRecentFiles } from '../../lib/recentFiles';
import type { PlannerApi } from '../api';
import { weeklyMentions, type CaseQuery, type WeeklyMention } from '../caseMail';
import type { PlannerOp, PlannerState } from '../types';
import { CasePreview } from './CasePreview';

/** 제조사 문의 — 부르는 이름은 설정, 받는 주소는 문의 서식에 적힌 것 */
export function makerMail(): { label: string; address: string } {
  return { label: site().makerLabel, address: getTemplate(DEFAULT_TEMPLATE_ID)?.recipientHint ?? '' };
}

interface Props {
  api: PlannerApi;
  q: CaseQuery;
  from?: DOMRect | null;
  plan: PlannerState | null;
  /** 내 이름 — AI에 보낼 글에서 가린다 */
  myName: string;
  /** 저장소가 바뀌었다 */
  onPlan(state: PlannerState): void;
  onClose(): void;
}

/** 최근에 연 주간보고의 폴더 — 주간보고 화면이 적어 둔 목록에서 */
const weeklyDirs = (): string[] => [...new Set(loadRecentFiles().map((p) => p.replace(/[\\/][^\\/]*$/, '')))];

export function CaseWindow({ api, q, from, plan, myName, onPlan, onClose }: Props) {
  const { navigate } = useDocTypeHost();
  const maker = useMemo(makerMail, []);
  const [mentions, setMentions] = useState<WeeklyMention[]>([]);
  useEffect(() => {
    let alive = true;
    void api
      .worklogWeeklyHistory(weeklyDirs())
      .then((list) => alive && setMentions(weeklyMentions(list.map((h) => ({ report: parseTolerant(h.text).report, name: h.name, path: h.path })), q)))
      .catch(() => undefined); // 보고서를 못 읽어도 일지와 메일은 보인다
    return () => {
      alive = false;
    };
    // 창을 열 때 한 번만 — 여는 동안 같은 건이다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const apply = async (op: PlannerOp) => {
    const r = await api.plannerApply(op);
    if (!r.ok) return void toast.error(`저장하지 못했습니다: ${r.error}`);
    onPlan(r.state);
  };

  return (
    <CasePreview
      api={api}
      q={q}
      maker={maker}
      tasks={plan?.tasks ?? []}
      mails={plan?.mails ?? []}
      procs={plan?.procs ?? []}
      mentions={mentions}
      myName={myName}
      from={from}
      onApply={apply}
      onOpenLog={(anchor) => navigate('worklog', { kind: 'worklog-open', anchor })}
      onTask={(taskId) => navigate('home', { kind: 'home-focus', taskId })}
      onOpenWeekly={(path) => navigate('weekly', { kind: 'weekly-file', path })}
      onOpenManual={(file, caseId) => navigate('manual', { kind: 'manual-open', file, caseId })}
      onClose={onClose}
    />
  );
}
