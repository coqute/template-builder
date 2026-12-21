/**
 * 한 건 모아 보기의 확인 절차 칸 — 이 문의에 회신하기 전에 펴 볼 절차를 창 맨 위에 놓는다.
 *
 * - 이은 절차가 있으면 그 유형의 핵심 네 칸과 첫 회신 문장을 그대로 보인다(확인 절차 화면의 유형 카드와 같은 모양).
 * - 잇지 않았으면 낱말 점수로 가까운 유형을 추려 보인다. 1위가 뚜렷하면 펴 보이기만 한다 — 잇는 것은 고른 것뿐이다
 *   (낱말로는 맞는 유형을 가리지 못하는 건이 많다. src/manual/match.ts).
 * - [AI로 고르기]는 뜻으로 고른다: 사안 제목 · 일지에 적힌 글 · 이어진 발생 메일을 가려 보내고, 고른 유형을 바로 잇는다.
 * - '맞는 절차 없음'도 고른 것으로 남는다(설치 · 패치 · 회의처럼 문의가 아닌 건).
 *
 * 매뉴얼은 읽기만 한다. 절차의 글은 매뉴얼 파일에서 고친다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { planProcPick, readProcPick, type ProcPickMail, type ProcPickResult } from '../../ai/procPick';
import { loadAiModel } from '../../ai/settings';
import { useAiRun } from '../../ai/useAiRun';
import { AiProgressLine } from '../../components/AiBusyCard';
import { aiResultLine, DESKTOP_ONLY } from '../../components/AiDialogParts';
import { CoreSteps, SayLine } from '../../manual/ManualView';
import { findProc, pickProc, rankProcs, typeLabel, type ProcType } from '../../manual/match';
import { useProcTypes } from '../../manual/useProcs';
import '../../styles/manual.css';
import type { PlannerApi } from '../api';
import { refKey, type CaseQuery, type FoundMail } from '../caseMail';
import type { CaseProcLink, PlannerOp } from '../types';

interface Props {
  api: PlannerApi;
  q: CaseQuery;
  procs: readonly CaseProcLink[];
  /** 이은 발생 메일 — AI로 고를 때 그 글(걸러진 것)을 함께 싣는다 */
  issue?: FoundMail;
  /** 이은 메일의 제목 — 후보를 추리는 데 쓴다 */
  subjects: readonly string[];
  myName: string;
  onApply(op: PlannerOp): Promise<unknown>;
  /** 확인 절차 화면에서 그 유형을 연다 */
  onOpen(file: string, caseId: string): void;
}

const NO_TYPES: ProcType[] = [];

type Told = ProcPickResult & { note: string };

/** 유형 한 줄 — 솔루션 이름표 + 유형 제목 */
function Name({ t }: { t: ProcType }) {
  return (
    <>
      <span className="cp-proc-sol">{t.solution}</span>
      <b>{typeLabel(t.type)}</b>
    </>
  );
}

export function CaseProc({ api, q, procs, issue, subjects, myName, onApply, onOpen }: Props) {
  const { procs: manual, reload } = useProcTypes();
  const types = manual.status === 'ok' ? manual.types : NO_TYPES;
  const key = refKey(q.ref);
  const link = procs.find((p) => refKey(p) === key) ?? null;
  const linked = link?.file ? findProc(types, link) : null;
  // 사안 줄(첫 줄)은 제목으로 따로 본다 — 본문은 그 아래 줄
  const body = useMemo(() => q.entries.map((e) => e.text.split('\n').slice(1).join(' ')).join(' '), [q.entries]);
  const pick = useMemo(() => pickProc(rankProcs({ title: q.title, mails: subjects, body }, types)), [q.title, subjects, body, types]);

  const [choosing, setChoosing] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  const ai = useAiRun();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const set = (to: 'on' | 'none' | 'auto', t?: ProcType, by?: 'ai') => onApply({ type: 'proc.link', proc: { ...q.ref, ...(t ? { file: t.file, type: t.type } : {}), ...(by ? { by } : {}) }, to });
  const choose = (t: ProcType) => {
    setChoosing(false);
    setTold(null);
    setError(null);
    void set('on', t);
  };

  const busy = reading || !!ai.busy;
  const runAi = async () => {
    if (busy) return;
    if (!window.reportApi?.aiComplete) return void setError(`AI로 고르기는 ${DESKTOP_ONLY}`);
    setError(null);
    setTold(null);
    let mail: ProcPickMail | null = null;
    let note = '';
    if (issue) {
      setReading(true);
      const r = await api.mailThread(issue.threadId).catch(() => null);
      if (!alive.current) return;
      setReading(false);
      if (r?.ok) mail = { subject: r.subject, messages: r.messages, sanitized: r.sanitized };
      else note = '발생 메일을 읽지 못해 일지의 글만 보냈습니다';
    }
    const plan = planProcPick({ title: q.title, who: q.who, channel: q.channel, logs: q.entries.map((e) => ({ date: e.file.date, text: e.text })), mail, myName }, types, loadAiModel());
    if (!plan) return void setError('보낼 글이 없습니다 — 사안 제목이 비어 있습니다.');
    const res = await ai.call(plan.request, '확인 절차 고르는 중');
    if (!alive.current) return;
    if (!res.ok) {
      if (res.code !== 'canceled') setError(res.message);
      return;
    }
    try {
      const r = readProcPick(plan, res);
      await set(r.pick ? 'on' : 'none', r.pick ?? undefined, 'ai');
      if (!alive.current) return;
      setTold({ ...r, note });
      setChoosing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const state = manual.status !== 'ok' ? manual.status : link ? (link.file ? (linked ? 'linked' : 'lost') : 'none') : pick.top ? 'near' : 'open';
  /** 펴 보이는 유형 — 이은 것, 없으면 뚜렷이 앞서는 후보 */
  const shown = linked ?? (state === 'near' ? (pick.top?.proc ?? null) : null);
  const picking = state === 'lost' || state === 'near' || state === 'open' || (state === 'linked' && choosing);
  const cands = [pick.top, ...pick.near].flatMap((h) => (h && h.proc !== shown ? [h.proc] : [])).slice(0, 3);
  const groups = useMemo(() => {
    const out = new Map<string, Array<{ t: ProcType; i: number }>>();
    types.forEach((t, i) => out.set(t.solution, [...(out.get(t.solution) ?? []), { t, i }]));
    return [...out];
  }, [types]);

  return (
    <section className="cp-proc" data-group="proc" data-testid="case-proc" data-state={state}>
      <div className="hm-cap">
        확인 절차
        {link?.by === 'ai' && (
          <i className="cp-proc-by" title="AI가 사안의 글을 유형 목록에 대 보고 골랐습니다 — 맞지 않으면 바꾸세요">
            AI가 고름
          </i>
        )}
      </div>

      {manual.status === 'loading' && (
        <p className="cp-nil" role="status">
          확인 절차를 읽는 중…
        </p>
      )}
      {manual.status === 'none' && (
        <p className="cp-nil">
          {manual.message}{' '}
          <button type="button" className="hm-org" onClick={reload}>
            다시 읽기
          </button>
        </p>
      )}

      {state === 'none' && (
        <p className="cp-proc-line">
          <span>맞는 확인 절차가 없는 건으로 정했습니다.</span>
          <button type="button" className="hm-mini" data-testid="proc-again" title="정한 것을 거두고 가까운 절차를 다시 봅니다" onClick={() => (setTold(null), void set('auto'))}>
            다시 고르기
          </button>
        </p>
      )}
      {state === 'lost' && link && (
        <p className="hm-note" role="alert">
          이은 절차를 지금 매뉴얼에서 찾지 못했습니다 — {link.file} 「{typeLabel(link.type)}」. 제목이 바뀌었으면 아래에서 다시 고르세요.
        </p>
      )}

      {shown && (
        <article className="cp-proc-card" data-linked={state === 'linked' || undefined} data-testid="proc-card" data-file={shown.file} data-case={shown.caseId}>
          <div className="cp-proc-h">
            <span className="cp-proc-n" data-testid="proc-title">
              <Name t={shown} />
            </span>
            <button type="button" className="hm-org" data-testid="proc-open" title="확인 절차 화면에서 이 유형을 엽니다 — 자세한 단계와 근거" onClick={() => onOpen(shown.file, shown.caseId)}>
              확인 절차 화면 ↗
            </button>
            {state === 'linked' ? (
              <>
                <button type="button" className="hm-mini" data-testid="proc-change" aria-expanded={choosing} onClick={() => setChoosing((v) => !v)}>
                  바꾸기
                </button>
                <button type="button" className="hm-mini" data-testid="proc-off" title="이음을 거둡니다 — 가까운 절차를 다시 봅니다" onClick={() => (setTold(null), void set('auto'))}>
                  떼기
                </button>
              </>
            ) : (
              <button type="button" className="hm-mini" data-testid="proc-link" onClick={() => choose(shown)}>
                이 절차로 잇기
              </button>
            )}
          </div>
          {state === 'near' && <p className="cp-proc-hint">제목의 낱말이 가장 가까운 절차입니다. 아직 잇지 않았습니다 — 맞으면 잇고, 아니면 아래에서 고르세요.</p>}
          <CoreSteps core={shown.core} />
          <SayLine say={shown.core.say} />
        </article>
      )}

      {told && (
        <div className="cp-proc-why" data-testid="proc-why">
          <p>
            <b>AI가 고른 까닭</b> {told.why}
          </p>
          {told.second && (
            <p>
              다음으로 가까운 것 <Name t={told.second} />
              <button type="button" className="hm-mini" onClick={() => told.second && choose(told.second)}>
                이 절차로
              </button>
            </p>
          )}
          <small>{[aiResultLine(told), told.cut ? '글이 길어 앞부분 위주로 보냄' : '', told.note].filter(Boolean).join(' · ')}</small>
        </div>
      )}

      {picking && (
        <div className="cp-proc-pick" data-testid="proc-pick">
          {state === 'open' && <p className="cp-nil">제목의 낱말로는 가까운 절차를 가리지 못했습니다. AI로 고르거나 직접 고르세요.</p>}
          {cands.map((t) => (
            <div className="cp-near-r" key={`${t.file}:${t.caseId}`} data-testid="proc-near">
              <span className="cp-proc-n">
                <Name t={t} />
              </span>
              <button type="button" className="hm-mini" onClick={() => choose(t)}>
                이 절차로
              </button>
            </div>
          ))}
          <div className="cp-proc-act">
            <button type="button" className="hm-mini" data-testid="proc-ai" disabled={busy} title="사안 제목 · 일지에 적힌 글 · 이어진 발생 메일(걸러진 글)을 이름과 주소를 가려 보내고, 고른 유형을 잇습니다" onClick={() => void runAi()}>
              AI로 고르기
            </button>
            <select
              className="tb-select cp-proc-all"
              data-testid="proc-all"
              aria-label="다른 절차 고르기"
              value=""
              disabled={busy}
              onChange={(e) => {
                const t = types[Number(e.target.value)];
                if (e.target.value && t) choose(t);
              }}
            >
              <option value="">다른 절차 고르기…</option>
              {groups.map(([solution, list]) => (
                <optgroup key={solution} label={solution}>
                  {list.map(({ t, i }) => (
                    <option key={i} value={i}>
                      {typeLabel(t.type)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <button type="button" className="hm-mini" data-testid="proc-none" disabled={busy} title="설치 · 패치 · 회의처럼 문의가 아닌 건 — 후보를 다시 올리지 않습니다" onClick={() => (setTold(null), setChoosing(false), void set('none'))}>
              맞는 절차 없음
            </button>
          </div>
        </div>
      )}

      {busy && (
        <p className="cp-proc-run" role="status">
          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
          {ai.busy ? (
            <>
              {ai.busy.label} · <AiProgressLine startedAt={ai.busy.startedAt} progress={ai.busy.progress} />
              <button type="button" className="hm-mini" onClick={ai.cancel}>
                취소
              </button>
            </>
          ) : (
            '발생 메일을 읽는 중…'
          )}
        </p>
      )}
      {error && (
        <p className="hm-note" role="alert" data-testid="proc-error">
          {error}
        </p>
      )}
    </section>
  );
}
