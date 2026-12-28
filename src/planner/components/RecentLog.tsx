/**
 * 홈의 '최근에 적은 것' — 작업일지에 적은 사안을 오늘부터 거꾸로, 사안마다 마지막으로 한 일과 함께 (v0.44.0).
 * 하루에 가장 많이 적는 곳이 작업일지인데 홈에는 할 일로 올린 것과 닫히지 않은 사안만 보였다 — 어제 어디까지 했는지를 보려면 일지를 열어야 했다.
 * 읽기만 한다. 사안을 누르면 작업일지 화면의 그 자리가 열린다.
 */
import { useState } from 'react';
import { anchorGroupKey } from '../anchor';
import { diffDays, md, mdw } from '../dates';
import type { LogCase, LogDay } from '../sources/worklog';
import type { WorklogView } from '../usePlanner';
import type { WorklogAnchor } from '../types';

/** 오늘과 직전에 적은 날은 늘, 그보다 앞의 날은 사안이 이만큼 모일 때까지만 */
const ENOUGH = 4;
/** 하루에 보이는 사안 수 — 넘으면 접는다 */
const PER_DAY = 3;

interface Props {
  today: string;
  wl: WorklogView;
  /** 이미 할 일이 달린 사안(anchorGroupKey) — [할 일로]를 두지 않는다 */
  taken: Set<string>;
  onOpen(anchor: WorklogAnchor): void;
  /** 오늘 일지를 연다(없으면 만드는 창) */
  onToday(): void;
  onTask(c: LogCase): void;
}

/** 화면에 둘 날 — 오늘은 적은 것이 없어도 맨 위에 있다 */
export function shownDays(today: string, recent: readonly LogDay[]): LogDay[] {
  const out: LogDay[] = [recent[0]?.date === today ? recent[0] : { date: today, cases: [] }];
  let n = out[0].cases.length;
  for (const d of recent) {
    if (d.date === today) continue;
    if (out.length > 1 && n >= ENOUGH) break;
    out.push(d);
    n += d.cases.length;
  }
  return out;
}

function dayLabel(today: string, date: string): string {
  const ago = diffDays(date, today);
  return ago === 0 ? '오늘' : ago === 1 ? `어제 ${md(date)}` : mdw(date);
}

export function RecentLog({ today, wl, taken, onOpen, onToday, onTask }: Props) {
  /** 접힌 사안까지 편 날 */
  const [wide, setWide] = useState<ReadonlySet<string>>(new Set());

  const line = (c: LogCase) => (
    <li key={anchorGroupKey(c.anchor)}>
      <button type="button" className="hm-lg-n" title={`${c.title} — 작업일지에서 열기`} onClick={() => onOpen(c.anchor)}>
        {c.tag && `[${c.tag}] `}
        {c.title}
      </button>
      {!c.act && !c.meeting && !taken.has(anchorGroupKey(c.anchor)) && (
        <button type="button" className="hm-mini" aria-label={`할 일로 — ${c.title}`} title="아직 한 일을 적지 않은 사안입니다. 할 일로 올립니다" onClick={() => onTask(c)}>
          할 일로
        </button>
      )}
      {(c.act || !c.meeting) && (
        <small title={c.act || undefined}>{c.act || '한 일이 비어 있음'}</small>
      )}
    </li>
  );

  return (
    <section className="hm-log" aria-label="최근에 적은 것" data-testid="home-log">
      <div className="hm-h">
        <h2>최근에 적은 것</h2>
        <button type="button" className="hm-mini" title={wl.ready ? '오늘 작업일지를 엽니다. 없으면 만듭니다' : '작업일지 화면에서 일지가 있는 폴더를 고릅니다'} onClick={onToday}>
          {wl.ready || wl.loading ? '오늘 일지 열기' : '작업일지 열기'}
        </button>
      </div>
      {wl.error ? (
        <p className="hm-note" role="status">
          작업일지를 읽지 못했습니다: {wl.error}
        </p>
      ) : !wl.scan ? (
        !wl.loading && <p className="hm-note">작업일지 폴더를 고르면 최근에 적은 사안이 여기에 보입니다.</p>
      ) : (
        shownDays(today, wl.scan.recent).map((d) => {
          const all = wide.has(d.date) || d.cases.length <= PER_DAY;
          return (
            <div className="hm-lg" key={d.date} data-log-day={d.date}>
              <p className="hm-num">{dayLabel(today, d.date)}</p>
              {d.cases.length === 0 ? <small>아직 적은 것이 없습니다</small> : <ul>{(all ? d.cases : d.cases.slice(0, PER_DAY)).map(line)}</ul>}
              {!all && (
                <button type="button" className="hm-lg-more" aria-label={`${dayLabel(today, d.date)} 외 ${d.cases.length - PER_DAY}건 보기`} onClick={() => setWide((cur) => new Set([...cur, d.date]))}>
                  외 {d.cases.length - PER_DAY}건
                </button>
              )}
            </div>
          );
        })
      )}
    </section>
  );
}
