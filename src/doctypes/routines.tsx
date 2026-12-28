/**
 * 루틴 — Claude 앱의 예약 루틴이 언제 돌았고 무엇을 남겼는지 보는 화면. 설계: docs/routines-design.md
 * 실행 시각을 바꾸거나 멈추거나 바로 실행하는 일은 Claude 앱에서 한다. 여기서는 기록과 지침을 본다.
 */
import { useEffect, useState } from 'react';
import { Repeat } from 'lucide-react';
import { HEALTH_LABEL, isTrouble, whenLabel } from '../routines/labels';
import { cronLabel, isStuck, type RoutineView } from '../routines/model';
import { Report } from '../routines/Report';
import type { RoutineAsk, RoutineRun } from '../routines/types';
import { useRoutines } from '../routines/useRoutines';
import '../styles/planner.css';
import '../styles/routines.css';
import { useDocTypeHost, useRegisterDocTypeHandlers } from './DocTypeHost';
import type { DocTypeModule } from './registry';

const statusOf = (run: RoutineRun, now: Date): string => (run.finishedAt ? HEALTH_LABEL[run.status] : HEALTH_LABEL[isStuck(run, now) ? 'stopped' : 'running']);
const isBad = (run: RoutineRun, now: Date): boolean => run.status === 'failed' || isStuck(run, now);
const ASK_STATE = { task: '할 일로 올림', ignore: '무시함', settled: '풀림' } as const;

function RoutineRow({ v, now, active, onPick }: { v: RoutineView; now: Date; active: boolean; onPick(): void }) {
  return (
    <button type="button" className="rt-row" aria-current={active ? 'true' : undefined} onClick={onPick} data-routine={v.info.id}>
      <b>{v.info.name}</b>
      <em className={isTrouble(v.health) ? 'is-bad' : undefined}>{HEALTH_LABEL[v.health]}</em>
      <small>
        {v.info.enabled ? cronLabel(v.info.cron) : 'Claude 앱에서 꺼 둠'}
        {v.last && ` · 마지막 ${whenLabel(v.last.startedAt, now)}`}
        {v.next && ` · 다음 ${whenLabel(v.next, now)}`}
      </small>
    </button>
  );
}

function AskLine({ a }: { a: RoutineAsk }) {
  return (
    <li>
      {a.title} <small>{a.closed ? ASK_STATE[a.closed.how] : '홈에서 답을 기다리는 중'}</small>
    </li>
  );
}

function RoutinesWorkspace() {
  const { intent, clearIntent } = useDocTypeHost();
  const { state, error, views, now, preview, apply, openGuide } = useRoutines();
  const [routine, setRoutine] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  useRegisterDocTypeHandlers({ menu: {} });

  const wanted = intent?.kind === 'routine-open' ? intent : null;
  useEffect(() => {
    if (!wanted || !state) return;
    setRoutine(wanted.routine);
    setRunId(wanted.run ?? null);
    clearIntent();
  }, [wanted, state, clearIntent]);

  const view = views.find((v) => v.info.id === routine) ?? views.find((v) => isTrouble(v.health)) ?? views[0] ?? null;
  const runs = state && view ? state.runs.filter((x) => x.routine === view.info.id).reverse() : [];
  const run = runs.find((x) => x.id === runId) ?? runs[0] ?? null;

  // 전문을 폈으면 본 것이다 — 홈의 줄을 거둔다. 오늘 브리핑과 주간보고 카드는 홈에서 접는다
  const unseen = run && run.finishedAt && !run.seenAt && view?.info.kind !== 'briefing' && view?.info.kind !== 'weekly' ? run.id : null;
  useEffect(() => {
    if (unseen) void apply({ type: 'run.seen', id: unseen, seen: true });
  }, [unseen, apply]);

  if (error) return <p className="rt-empty">{error}</p>;
  if (!state) return null;
  if (views.length === 0)
    return (
      <p className="rt-empty" data-testid="routines-empty">
        아직 루틴 기록이 없습니다. Claude 앱의 예약 루틴이 플래너 도구로 시작과 끝을 남기면 여기에 보입니다.
      </p>
    );

  return (
    <main className="hm rt-page" data-testid="routines">
      <nav aria-label="루틴 고르기">
        {views.map((v) => (
          <RoutineRow
            key={v.info.id}
            v={v}
            now={now}
            active={v === view}
            onPick={() => {
              setRoutine(v.info.id);
              setRunId(null);
            }}
          />
        ))}
        <p className="hm-note">
          실행 시각 바꾸기 · 멈추기 · 바로 실행은 Claude 앱에서 합니다.
          {preview && ' 미리보기 — 합성 데이터입니다.'}
        </p>
      </nav>
      {view && (
        <section aria-label={view.info.name}>
          <div className="hm-h">
            <h2>{view.info.name}</h2>
            {runs.length > 1 && (
              <select className="tb-select" aria-label="지난 실행" value={run?.id} onChange={(e) => setRunId(e.target.value)}>
                {runs.map((x) => (
                  <option key={x.id} value={x.id}>
                    {whenLabel(x.startedAt, now)} · {statusOf(x, now)}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="hm-mini hm-r" onClick={() => openGuide(view.info.id)} title={view.info.guide}>
              지침 열기
            </button>
          </div>
          {view.health === 'missed' && view.missed && (
            <p className="rt-bad">
              <span>{whenLabel(view.missed, now)}에 돌지 않았습니다. Claude 앱이 켜져 있어야 돕니다.</span>
            </p>
          )}
          {run ? (
            <article data-testid="routine-report">
              <p className="hm-note">
                {whenLabel(run.startedAt, now)} 시작{run.finishedAt && ` · ${whenLabel(run.finishedAt, now)} 끝`} ·{' '}
                <span className={isBad(run, now) ? 'is-bad' : undefined}>{statusOf(run, now)}</span>
              </p>
              {run.headline && <p className="rt-head">{run.headline}</p>}
              {run.report && <Report md={run.report} skipHead={run.headline} />}
              {state.asks.some((a) => a.run === run.id) && (
                <div className="rt-report">
                  <h4>확인할 것</h4>
                  <ul>
                    {state.asks
                      .filter((a) => a.run === run.id)
                      .map((a) => (
                        <AskLine key={a.id} a={a} />
                      ))}
                  </ul>
                </div>
              )}
            </article>
          ) : (
            <p className="hm-note">아직 남긴 기록이 없습니다.</p>
          )}
        </section>
      )}
    </main>
  );
}

export const routinesModule: DocTypeModule = {
  id: 'routines',
  label: '루틴',
  switchIcon: <Repeat size={12} />,
  switchHint: '아침 브리핑 · 작업 기록 · 주간보고 루틴이 언제 돌았고 무엇을 남겼는지',
  nav: 'top',
  Workspace: RoutinesWorkspace,
};
