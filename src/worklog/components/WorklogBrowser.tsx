import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { sameCustomer } from '@core/index';
import type { WorklogEntry, WorklogFileText } from '../../../electron/worklog-types';
import { customerNames, defaultCustomer, folderDefaultClient, isCustomerFolder } from '../customers';
import { weekdayOf } from '../format';
import { clientsByFile, fileKey, searchWorklogs, type FileClient, type SearchHit } from '../search';
import { useCustomersVersion } from '../useCustomers';
import { sameRef } from '../useWorklog';

interface Props {
  files: WorklogEntry[];
  corpus: WorklogFileText[];
  current: WorklogEntry | null;
  dirty: boolean;
  onOpen: (entry: WorklogEntry, line?: number) => void;
  /** 고객사 등록 창 열기 — 주면 칩 줄 끝에 [+ 고객사]가 보인다 */
  onManage?: () => void;
  /** 찾는 낱말과 거르기 — 창을 닫았다 열어도 남게 화면이 들고 있다 */
  state: BrowseState;
}

/** 목록 거르기 — 전체 / 고객사(그 고객사의 사안이 있는 날) / 고객사 일지가 아닌 폴더(기타 등) */
export type Filter = { kind: 'all' } | { kind: 'client'; client: string } | { kind: 'folder'; folder: string };
const ALL: Filter = { kind: 'all' };
const filterKey = (f: Filter): string => (f.kind === 'all' ? '*' : f.kind === 'client' ? `c:${f.client}` : `f:${f.folder}`);

export interface BrowseState {
  query: string;
  setQuery: (q: string) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
}

/** 고르기 창의 찾는 낱말·거르기 — 창은 닫히면 떼어지므로 작업일지 화면이 들고 있다 */
export function useBrowseState(): BrowseState {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(ALL);
  return useMemo(() => ({ query, setQuery, filter, setFilter }), [query, filter]);
}

/** 폴더 이름 줄임 — 'AB Z+ 작업' → 'AB Z+', '기타 작업 내용' → '기타' */
export function folderLabel(folder: string): string {
  if (!folder) return '기본';
  return folder.replace(/\s*(작업\s*내용|작업)$/, '').trim() || folder;
}

/**
 * 일지 고르기 창의 내용 — 파일 목록(월별) + 전체 검색. 검색어가 있으면 결과로 바뀐다.
 * v0.34.0 전에는 편집기 왼쪽에 늘 붙어 있는 단(WorklogSidebar)이었다 — 앱 사이드바 옆에 사이드바가 하나 더 서는 꼴이어서
 * 편집기 머리 줄의 고르기 단추(Chooser) 아래에 뜨는 창으로 옮겼다. 줄에는 `data-row`를 달아 ↑↓로 오간다.
 */
export function WorklogBrowser({ files, corpus, current, dirty, onOpen, onManage, state }: Props) {
  const { query, setQuery, filter, setFilter } = state;
  // 낱말이 남은 채 다시 열었으면 기다리지 않고 그 결과부터 보인다
  const [debounced, setDebounced] = useState(query);

  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(query), 180);
    return () => window.clearTimeout(id);
  }, [query]);

  // 고객사를 등록하거나 지우면 어느 대괄호가 표지인지가 달라진다 — 그때 다시 센다
  const customers = useCustomersVersion();
  const folders = useMemo(() => [...new Set(files.map((f) => f.folder))], [files]);
  /** 고객사 일지가 아닌 폴더(기타 등) — 폴더째로 거른다 */
  const otherFolders = useMemo(() => folders.filter((f) => !isCustomerFolder(f)), [folders, customers]);
  /** 아는 고객사 — 기본 고객사 먼저 */
  const clients = useMemo(() => {
    const base = defaultCustomer();
    return [...customerNames()].sort((a, b) => Number(b === base) - Number(a === base));
  }, [customers]);
  const byFile = useMemo(() => clientsByFile(corpus), [corpus, customers]);
  /** 그 파일(하루)에 든 고객사 — 본문을 아직 읽지 못했으면 폴더의 기본 고객사 */
  const clientsOf = useMemo(
    () =>
      (f: { folder: string; name: string }): FileClient[] => {
        const hit = byFile.get(fileKey(f));
        if (hit) return hit;
        const base = folderDefaultClient(f.folder);
        return base ? [{ client: base, line: 1, count: 0 }] : [];
      },
    [byFile],
  );
  const match = useMemo(
    () =>
      (f: { folder: string; name: string }): boolean =>
        filter.kind === 'all' || (filter.kind === 'folder' ? f.folder === filter.folder : clientsOf(f).some((c) => sameCustomer(c.client, filter.client))),
    [filter, clientsOf],
  );
  // 고른 고객사를 지웠거나 그 폴더가 없어졌으면 전체로 돌아간다
  useEffect(() => {
    if (filter.kind === 'client' && !clients.some((c) => sameCustomer(c, filter.client))) setFilter(ALL);
    if (filter.kind === 'folder' && !otherFolders.includes(filter.folder)) setFilter(ALL);
  }, [filter, clients, otherFolders, setFilter]);
  const chips: Array<{ filter: Filter; label: string; hint: string }> = [
    { filter: ALL, label: '전체', hint: '모든 일지' },
    ...clients.map((c) => ({ filter: { kind: 'client' as const, client: c }, label: c, hint: `${c}의 사안이 있는 날${c === defaultCustomer() ? ' — 기본 고객사(표지 없는 사안)' : ` — ■ [${c}] 사안`}` })),
    ...otherFolders.map((f) => ({ filter: { kind: 'folder' as const, folder: f }, label: folderLabel(f), hint: `${f || '작업일지 폴더'} 폴더` })),
  ];
  /** 가를 것이 둘 이상일 때만 칩과 줄의 표지를 보인다 */
  const split = chips.length > 2;
  const shown = useMemo(() => files.filter(match), [files, match]);
  /** 고객사로 거른 목록에서 연 날 — 그 고객사의 사안이 다른 고객사 사안과 섞여 있으면 그 사안의 줄로 간다 */
  const lineFor = (f: WorklogEntry): number | undefined => {
    if (filter.kind !== 'client') return undefined;
    const list = clientsOf(f);
    return list.length > 1 ? list.find((c) => sameCustomer(c.client, filter.client))?.line : undefined;
  };
  const months = useMemo(() => {
    const m = new Map<string, WorklogEntry[]>();
    for (const f of shown) m.set(f.date.slice(0, 7), [...(m.get(f.date.slice(0, 7)) ?? []), f]);
    return [...m.entries()];
  }, [shown]);
  const hits = useMemo<SearchHit[]>(
    () => (debounced.trim() ? searchWorklogs(corpus.filter(match), debounced) : []),
    [corpus, debounced, match],
  );
  const entryOf = (h: SearchHit) => files.find((f) => f.folder === h.folder && f.name === h.name);

  return (
    <div role="group" aria-label="작업일지 목록" data-testid="worklog-list" className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-rule p-2">
        <label className="flex items-center gap-1.5 rounded-sharp border border-rule-input bg-bg px-2 py-1.5 focus-within:border-fg">
          <Search size={13} className="shrink-0 text-fg-muted" aria-hidden="true" />
          <input
            data-autofocus=""
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // 낱말이 있으면 Esc는 낱말만 지운다 — 한 번 더 누르면 창이 닫힌다
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                setQuery('');
              }
              if (e.key === 'Enter' && hits[0]) {
                const en = entryOf(hits[0]);
                if (en) onOpen(en, hits[0].lines[0]?.no);
              }
            }}
            placeholder="전체 일지 검색 (Ctrl+F)"
            aria-label="전체 일지 검색"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-fg-muted"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="검색어 지우기" className="text-fg-muted hover:text-fg">
              <X size={12} />
            </button>
          )}
        </label>
        {(split || onManage) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {split && (
              <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="고객사">
                {chips.map((c) => {
                  const on = filterKey(filter) === filterKey(c.filter);
                  return (
                    <button
                      key={filterKey(c.filter)}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setFilter(c.filter)}
                      className={[
                        'rounded-sharp border px-1.5 py-0.5 text-[10.5px] leading-none',
                        on ? 'border-fg font-semibold text-fg' : 'border-rule text-fg-soft hover:text-fg',
                      ].join(' ')}
                      title={c.hint}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            )}
            {onManage && (
              <button
                type="button"
                onClick={onManage}
                className="flex items-center gap-0.5 rounded-sharp border border-dashed border-rule px-1.5 py-0.5 text-[10.5px] leading-none text-fg-soft hover:border-fg hover:text-fg"
                title="고객사 등록 · 기본 고객사 · 일지 폴더 이름"
              >
                <Plus size={10} aria-hidden="true" /> 고객사
              </button>
            )}
          </div>
        )}
      </div>

      <div data-scroll="" className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        {debounced.trim() ? (
          hits.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12px] text-fg-muted">찾는 낱말이 모두 든 일지가 없습니다.</p>
          ) : (
            <ul aria-label="검색 결과">
              <li className="px-3 pb-1 pt-2 text-[10.5px] text-fg-muted">{hits.length}개 일지</li>
              {hits.map((h) => {
                const en = entryOf(h);
                return (
                  <li key={`${h.folder}/${h.name}`} className="border-b border-rule-thin">
                    <button
                      type="button"
                      data-row=""
                      disabled={!en}
                      onClick={() => en && onOpen(en, h.lines[0]?.no)}
                      className="tb-pick block w-full px-3 pt-1.5 text-left text-[12px] font-semibold text-fg"
                      title={h.name}
                    >
                      {h.date.slice(5)} ({weekdayOf(h.date)}) <span className="font-normal text-fg-soft">{h.title}</span>
                    </button>
                    <ul className="pb-1.5">
                      {h.lines.map((l) => (
                        <li key={l.no}>
                          <button
                            type="button"
                            data-row=""
                            disabled={!en}
                            onClick={() => en && onOpen(en, l.no)}
                            className="tb-pick block w-full truncate px-3 py-0.5 text-left text-[11.5px] text-fg-soft"
                            title={l.text}
                          >
                            <span className="mr-1 text-fg-faint">{l.no}</span>
                            <Marked text={l.text.trim()} ranges={shiftRanges(l.text, l.ranges)} />
                          </button>
                        </li>
                      ))}
                      {h.total > h.lines.length && <li className="px-3 text-[10.5px] text-fg-muted">… {h.total - h.lines.length}줄 더</li>}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )
        ) : months.length === 0 ? (
          <p className="px-3 py-6 text-center text-[12px] text-fg-muted">일지가 없습니다.</p>
        ) : (
          months.map(([month, list]) => (
            <section key={month}>
              <h3 className="sticky top-0 z-[1] bg-bg-elevated px-3 pb-0.5 pt-2 text-[10.5px] font-semibold text-fg-muted">
                {month.replace('-', '. ')}월 · {list.length}
              </h3>
              <ul>
                {list.map((f) => {
                  const active = sameRef(f, current);
                  return (
                    <li key={`${f.folder}/${f.name}`}>
                      <button
                        type="button"
                        data-row=""
                        onClick={() => onOpen(f, lineFor(f))}
                        aria-current={active ? 'true' : undefined}
                        className={['tb-pick flex w-full items-baseline gap-2 px-3 py-1 text-left text-[12px]', active ? 'font-semibold text-fg' : 'text-fg-soft'].join(' ')}
                        title={`${f.folder ? `${f.folder} › ` : ''}${f.name}`}
                      >
                        <span className="shrink-0 tabular-nums">
                          {f.date.slice(5)} {weekdayOf(f.date)}
                        </span>
                        {split && filter.kind === 'all' && <DayTags clients={clientsOf(f)} folder={f.folder} />}
                        <span className="min-w-0 flex-1 truncate">{f.title || '(제목 없음)'}</span>
                        {active && dirty && <span aria-label="저장 전">●</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}

/** 그날의 표지 — 든 고객사(둘까지, 나머지는 +n), 고객사가 없으면 폴더 이름 */
function DayTags({ clients, folder }: { clients: FileClient[]; folder: string }) {
  const cls = 'shrink-0 rounded-sharp border border-rule px-1 text-[9.5px] leading-tight text-fg-muted';
  if (clients.length === 0) return <span className={cls}>{folderLabel(folder)}</span>;
  const names = clients.map((c) => c.client);
  return (
    <span className="flex shrink-0 items-baseline gap-0.5" title={names.join(' · ')}>
      {names.slice(0, 2).map((n) => (
        <span key={n} className={cls}>
          {n}
        </span>
      ))}
      {names.length > 2 && <span className="text-[9.5px] text-fg-muted">+{names.length - 2}</span>}
    </span>
  );
}

/** 앞 공백을 뗀 만큼 일치 구간을 당긴다 */
function shiftRanges(text: string, ranges: Array<[number, number]>): Array<[number, number]> {
  const lead = text.length - text.trimStart().length;
  return ranges.map(([a, b]) => [Math.max(0, a - lead), Math.max(0, b - lead)]);
}

function Marked({ text, ranges }: { text: string; ranges: Array<[number, number]> }) {
  const out: React.ReactNode[] = [];
  let at = 0;
  ranges.forEach(([a, b], i) => {
    if (b <= at) return;
    const s = Math.max(a, at);
    if (s > at) out.push(<span key={`t${i}`}>{text.slice(at, s)}</span>);
    out.push(
      <mark key={`m${i}`} className="rounded-sharp px-0.5 text-fg" style={{ background: 'var(--selection)' }}>
        {text.slice(s, b)}
      </mark>,
    );
    at = b;
  });
  if (at < text.length) out.push(<span key="end">{text.slice(at)}</span>);
  return <>{out}</>;
}
