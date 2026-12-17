import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FolderPlus, FolderSearch, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import type { FolderListResult, FolderRoot } from '../../electron/folders-types';
import type { WorklogFileRef } from '../../electron/worklog-types';
import { foldAway } from '../lib/motion';
import { safeSetItem } from '../lib/storage';
import { foldersApi } from './api';
import { arrange, dirKey, fullPath, joinRel, monthKey, samePath, weeklyName, worklogRef, type FileRow, type TreeRow } from './tree';

const STORAGE_KEY_OPEN = 'tb:sidebar-open';
/** 창으로 돌아왔을 때 다시 읽는 간격 — 그사이 루틴·탐색기가 파일을 더했을 수 있다 */
const REFRESH_GAP_MS = 5000;

function loadOpen(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_OPEN) ?? 'null') as unknown;
    if (Array.isArray(raw)) return new Set(raw.filter((x): x is string => typeof x === 'string'));
  } catch {
    // 저장값 없음·깨짐 — 기본값
  }
  // 처음에는 모두 접어 둔다 — 방금 붙인 폴더만 펴서 보인다
  return new Set();
}

type Listing = FolderListResult | 'loading';

interface Props {
  /** 작업일지 화면에 지금 열린 일지 — 붙인 폴더가 작업일지 폴더 안이면 나무에서 그 줄을 켠다 */
  activeLog: WorklogFileRef | null;
  /** 작업일지 폴더 안의 일지를 눌렀다 — 작업일지 화면에서 연다 */
  onOpenLog: (ref: WorklogFileRef) => void;
  /** 주간보고 화면에 지금 열린 파일의 전체 경로 — 나무에서 그 줄을 켠다 */
  activeWeekly: string | null;
  /** 주간보고 파일을 눌렀다 — 주간보고 화면에서 연다 */
  onOpenWeekly: (path: string) => void;
}

/** 붙인 폴더의 그 자리가 작업일지 화면이 여는 일지인가 — 붙인 폴더가 작업일지 폴더 안에 있을 때만 */
const logAt = (root: FolderRoot, rel: string): WorklogFileRef | null => (root.workRel === undefined ? null : worklogRef(joinRel(root.workRel, rel)));

/**
 * 사이드바의 붙인 폴더 — 사용자가 붙인 폴더만 나무로 보인다.
 * 작업일지 폴더는 여기에 두지 않는다(v0.33.0) — 일지는 작업일지 화면(일지 고르기 창)이 보여 주므로 같은 것을 두 번 보이지 않는다.
 * 폴더는 누를 때 한 층씩 읽는다. 파일은 그 종류의 기본 프로그램에서 열린다 — 작업일지 폴더 안의 일지는 작업일지 화면에서, 주간보고는 주간보고 화면에서(v0.36.0).
 */
export function FolderTree({ activeLog, onOpenLog, activeWeekly, onOpenWeekly }: Props) {
  const api = useMemo(foldersApi, []);
  const [roots, setRoots] = useState<FolderRoot[] | null>(null);
  const [rootsError, setRootsError] = useState('');
  const [open, setOpen] = useState<Set<string>>(loadOpen);
  const [lists, setLists] = useState<Map<string, Listing>>(() => new Map());
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    // 개발 모드는 끼웠다 빼고 다시 끼운다 — 다시 끼울 때 살아 있다고 되돌려 놓는다
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    safeSetItem(STORAGE_KEY_OPEN, JSON.stringify([...open]));
  }, [open]);

  const readRoots = useCallback(async () => {
    const r = await api.roots();
    if (!alive.current) return;
    if (r.ok) {
      setRoots(r.roots);
      setRootsError('');
    } else setRootsError(r.error);
  }, [api]);

  const readDir = useCallback(
    async (root: string, rel: string, quiet = false) => {
      const key = dirKey(root, rel);
      if (!quiet) setLists((m) => new Map(m).set(key, 'loading'));
      const r = await api.list({ root, rel });
      if (alive.current) setLists((m) => new Map(m).set(key, r));
    },
    [api],
  );

  useEffect(() => {
    void readRoots();
  }, [readRoots]);

  // 펴 둔 폴더 가운데 아직 읽지 않은 것을 읽는다 (붙어 있는 폴더의 것만)
  useEffect(() => {
    if (!roots) return;
    for (const r of roots) {
      if (r.missing) continue;
      for (const key of open) {
        if (!key.startsWith(`${r.id}|`) || key.includes('|@') || lists.has(key)) continue;
        void readDir(r.id, key.slice(r.id.length + 1));
      }
    }
  }, [roots, open, lists, readDir]);

  /** 펴 둔 폴더를 모두 다시 읽는다 — 보이던 것은 새것이 올 때까지 그대로 둔다 */
  const refresh = useCallback(async () => {
    setBusy(true);
    await readRoots();
    await Promise.all(
      [...lists.keys()].map((key) => {
        const cut = key.lastIndexOf('|');
        return readDir(key.slice(0, cut), key.slice(cut + 1), true);
      }),
    );
    if (alive.current) setBusy(false);
  }, [lists, readDir, readRoots]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    let last = Date.now();
    const onFocus = () => {
      if (Date.now() - last < REFRESH_GAP_MS) return;
      last = Date.now();
      void refreshRef.current();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  /** 이번에 손으로 펴거나 접은 것 — 이것만 펼쳐지는 움직임을 보인다(처음 켤 때 펴 둔 폴더는 바로 놓인다) */
  const touched = useRef(new Set<string>());
  const unfold = (key: string) => (touched.current.has(key) ? 'tb-unfold' : undefined);

  /** 펴고 접는다 — 접을 때는 아래 묶음이 접혀 들어간 뒤 뗀다(`from`은 누른 줄) */
  const toggle = (key: string, from?: HTMLElement) => {
    touched.current.add(key);
    const flip = () =>
      setOpen((s) => {
        const next = new Set(s);
        if (!next.delete(key)) next.add(key);
        return next;
      });
    const body = from?.closest('li')?.querySelector<HTMLElement>(':scope > [data-fold]') ?? null;
    if (!body) return flip();
    // 화살표는 묶음이 접히는 동안 함께 돌아선다(접힌 뒤에 따로 돌지 않게)
    from?.setAttribute('data-closing', '');
    foldAway(body, () => {
      from?.removeAttribute('data-closing');
      flip();
    });
  };

  const attach = async () => {
    const before = roots?.length ?? 0;
    const r = await api.attach();
    if (!r.ok) return void (api.preview ? toast.info(r.error) : toast.error(`붙이지 못했습니다: ${r.error}`));
    setRoots(r.roots);
    const added = r.roots[r.roots.length - 1];
    if (r.roots.length > before && added) {
      setOpen((s) => new Set(s).add(dirKey(added.id, '')));
      toast.success(`${added.name} 폴더를 붙였습니다 — 폴더는 지금 자리에 그대로 있습니다.`);
    }
  };

  const detach = async (root: FolderRoot) => {
    const r = await api.detach(root.id);
    if (!r.ok) return void toast.error(`떼지 못했습니다: ${r.error}`);
    setRoots(r.roots);
    toast.success(`${root.name} 폴더를 뗐습니다 — 디스크의 폴더는 그대로입니다.`);
  };

  const reveal = async (root: FolderRoot, rel: string) => {
    const r = await api.reveal({ root: root.id, rel });
    if (!r.ok) (api.preview ? toast.info : toast.error)(r.error);
  };

  const openFile = async (root: FolderRoot, rel: string) => {
    const log = logAt(root, rel);
    if (log && !api.preview) return void onOpenLog(log);
    if (weeklyName(rel.split('/').pop() ?? '') && !api.preview) return void onOpenWeekly(fullPath(root.path, rel));
    const r = await api.open({ root: root.id, rel });
    if (!r.ok) (api.preview ? toast.info : toast.error)(r.error);
  };

  const pad = (depth: number) => ({ paddingLeft: 8 + depth * 14 });

  const fileLine = (root: FolderRoot, rel: string, f: FileRow, depth: number) => {
    const path = joinRel(rel, f.name);
    const log = logAt(root, path);
    const on = log ? !!activeLog && log.folder === activeLog.folder && log.name === activeLog.name : !!activeWeekly && weeklyName(f.name) && samePath(fullPath(root.path, path), activeWeekly);
    return (
      <li key={`f:${f.name}`} className="tb-row">
        <button type="button" className="tb-it is-file" style={pad(depth)} aria-current={on ? 'page' : undefined} title={f.name} onClick={() => void openFile(root, path)}>
          <span className="tw" aria-hidden="true" />
          <span className="t">{f.label}</span>
        </button>
        <button type="button" className="tb-row-act" aria-label={`${f.name} — 탐색기에서 보기`} title="탐색기에서 보기" onClick={() => void reveal(root, path)}>
          <FolderSearch size={12} aria-hidden="true" />
        </button>
      </li>
    );
  };

  const rowsOf = (root: FolderRoot, rel: string, rows: TreeRow[], depth: number): React.ReactNode[] => {
    const newest = rows.find((r) => r.kind === 'month');
    return rows.map((row) => {
      if (row.kind === 'file') return fileLine(root, rel, row, depth);
      if (row.kind === 'month') {
        const key = monthKey(root.id, rel, row.ym);
        // 가장 새 달은 펴 둔 채로 시작한다 — 저장하는 것은 "누른 적 있음"이다
        const shown = row === newest ? !open.has(key) : open.has(key);
        return (
          <li key={`m:${row.ym}`}>
            <button type="button" className="tb-it is-month" style={pad(depth)} aria-expanded={shown} onClick={(e) => toggle(key, e.currentTarget)}>
              <span className="tw" aria-hidden="true">
                <ChevronRight size={11} />
              </span>
              <span className="t">{row.label}</span>
              <span className="n">{row.files.length}</span>
            </button>
            {shown && (
              <ul data-fold="" className={unfold(key)}>
                {row.files.map((f) => fileLine(root, rel, f, depth + 1))}
              </ul>
            )}
          </li>
        );
      }
      const path = joinRel(rel, row.name);
      const key = dirKey(root.id, path);
      const shown = open.has(key);
      return (
        <li key={`d:${row.name}`}>
          <div className="tb-row">
            <button type="button" className="tb-it" style={pad(depth)} aria-expanded={shown} title={row.name} onClick={(e) => toggle(key, e.currentTarget)}>
              <span className="tw" aria-hidden="true">
                <ChevronRight size={12} />
              </span>
              <span className="t">{row.name}</span>
              {row.count !== undefined && <span className="n">{row.count}</span>}
            </button>
            <button type="button" className="tb-row-act" aria-label={`${row.name} — 탐색기에서 보기`} title="탐색기에서 보기" onClick={() => void reveal(root, path)}>
              <FolderSearch size={12} aria-hidden="true" />
            </button>
          </div>
          {shown && dirBody(root, path, depth + 1, key)}
        </li>
      );
    });
  };

  const dirBody = (root: FolderRoot, rel: string, depth: number, key: string): React.ReactNode => {
    const got = lists.get(dirKey(root.id, rel));
    if (!got || got === 'loading') {
      return (
        <p className="tb-side-note" style={pad(depth)} data-fold="">
          읽는 중…
        </p>
      );
    }
    if (!got.ok) {
      return (
        <p className="tb-side-note" style={pad(depth)} role="alert" data-fold="">
          {got.error}
        </p>
      );
    }
    if (got.entries.length === 0) {
      return (
        <p className="tb-side-note" style={pad(depth)} data-fold="">
          비어 있음
        </p>
      );
    }
    return (
      <ul data-fold="" className={unfold(key)}>
        {rowsOf(root, rel, arrange(got.entries), depth)}
        {got.more > 0 && (
          <li className="tb-side-note" style={pad(depth)}>
            … 외 {got.more}개 — 탐색기에서 보세요
          </li>
        )}
      </ul>
    );
  };

  return (
    <section aria-label="붙인 폴더">
      <div className="tb-side-sec">
        <span>붙인 폴더</span>
        <span className="flex items-center gap-0.5">
          <button type="button" aria-label="폴더 새로 고침" title="폴더 새로 고침 — 펴 둔 폴더를 다시 읽습니다" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw size={12} aria-hidden="true" className={busy ? 'animate-spin' : undefined} />
          </button>
          <button type="button" aria-label="폴더 붙이기" title="폴더 붙이기 — 지금 자리의 폴더를 여기에 보이게 합니다" onClick={() => void attach()}>
            <FolderPlus size={13} aria-hidden="true" />
          </button>
        </span>
      </div>
      {rootsError && (
        <p className="tb-side-note" role="alert">
          {rootsError}
        </p>
      )}
      {roots && roots.length === 0 && !rootsError && <p className="tb-side-note">자주 여는 폴더를 여기에 붙여 둡니다. 폴더는 지금 자리에 그대로 있습니다.</p>}
      <ul>
        {(roots ?? []).map((root) => {
          const key = dirKey(root.id, '');
          const shown = open.has(key) && !root.missing;
          return (
            <li key={root.id}>
              <div className="tb-row">
                <button
                  type="button"
                  className={`tb-it is-root${root.missing ? ' is-missing' : ''}`}
                  style={pad(0)}
                  aria-expanded={root.missing ? undefined : shown}
                  title={root.missing ? `${root.path} — 지금은 없는 폴더입니다(드라이브가 빠졌거나 이름이 바뀜)` : root.path}
                  onClick={(e) => (root.missing ? void toast.info(`${root.name} 폴더가 지금은 없습니다 — ${root.path}`) : toggle(key, e.currentTarget))}
                >
                  <span className="tw" aria-hidden="true">
                    <ChevronRight size={12} />
                  </span>
                  <span className="t">{root.name}</span>
                  {root.missing && <span className="n">없음</span>}
                </button>
                {!root.missing && (
                  <button type="button" className="tb-row-act" aria-label={`${root.name} — 탐색기에서 보기`} title="탐색기에서 보기" onClick={() => void reveal(root, '')}>
                    <FolderSearch size={12} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className={`tb-row-act${root.missing ? '' : ' is-second'}`}
                  aria-label={`${root.name} 떼기`}
                  title="떼기 — 여기서만 빠지고 디스크의 폴더는 그대로입니다"
                  onClick={() => void detach(root)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
              {shown && dirBody(root, '', 1, key)}
            </li>
          );
        })}
      </ul>
      <button type="button" className="tb-it is-add" style={pad(0)} onClick={() => void attach()}>
        <span className="tw" aria-hidden="true">
          <FolderPlus size={12} />
        </span>
        <span className="t">폴더 붙이기</span>
      </button>
    </section>
  );
}
