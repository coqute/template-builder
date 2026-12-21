/**
 * 확인 절차 — 기본 문의(설치했는데 안 보여요 · 일부 지표가 없어요 · 알림이 안 와요)를 받았을 때
 * 솔루션별로 회신 전에 볼 것 · 첫 회신에서 물을 것 · 다음 단계를 보는 매뉴얼 화면.
 *
 * 내용은 앱에 없다 — 매뉴얼 폴더의 .md(솔루션 하나에 파일 하나)를 읽어 그린다. 고치는 일은 파일에서 한다.
 * 솔루션 목록은 화면 안에 단으로 세우지 않고 머리 줄의 고르기 단추에서 연다(작업일지와 같은 방식).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, FolderCog, FolderSearch, ListChecks, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Chooser, type ChooserHandle } from '../components/Chooser';
import { IconBar } from '../components/ToolbarButton';
import { manualApi } from '../manual/api';
import { caseSearchText, parseManual, type ManualDoc } from '../manual/parse';
import { ManualView } from '../manual/ManualView';
import type { ManualReadResult } from '../../electron/manual-types';
import '../styles/manual.css';
import { useDocTypeHost, useRegisterDocTypeHandlers } from './DocTypeHost';
import type { DocTypeModule } from './registry';

type Loaded = Extract<ManualReadResult, { ok: true }>;

/** 고르기 창 — 찾기 칸 + 솔루션 줄과 그 아래 문의 유형 줄. 찾으면 맞는 유형만 남긴다 */
function ManualPicker({ docs, current, onPick }: { docs: ManualDoc[]; current: string | null; onPick: (file: string, caseId?: string) => void }) {
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = docs
    .map((d) => {
      const cases = d.sections.flatMap((s) => s.cases);
      const head = `${d.title} ${d.subtitle}`.toLowerCase();
      const headHit = words.length > 0 && words.every((w) => head.includes(w));
      const hits = words.length === 0 ? cases : cases.filter((c) => words.every((w) => caseSearchText(c).includes(w) || head.includes(w)));
      return { d, cases: headHit ? cases : hits, show: words.length === 0 || headHit || hits.length > 0 };
    })
    .filter((r) => r.show);
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-rule p-2">
        <input
          data-autofocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="솔루션·증상으로 찾기 (예: 설치 안 보임, 알림, 디스크)"
          aria-label="확인 절차 찾기"
          className="tb-select w-full"
        />
      </div>
      <div data-scroll className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {rows.length === 0 && <p className="p-3 text-note text-fg-muted">맞는 항목이 없습니다.</p>}
        {rows.map(({ d, cases }) => (
          <div key={d.file} className="mb-1">
            <button type="button" data-row className="mn-pick-row" aria-current={current === d.file ? 'true' : undefined} onClick={() => onPick(d.file)}>
              <span className="font-semibold">{d.title}</span>
              {d.subtitle && <small>{d.subtitle}</small>}
            </button>
            {(words.length > 0 || current === d.file) &&
              cases.map((c) => (
                <button key={c.id} type="button" data-row className="mn-pick-row mn-pick-case" onClick={() => onPick(d.file, c.id)}>
                  ■ {c.title}
                </button>
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function ManualWorkspace() {
  const { toolbarSlot, intent, clearIntent } = useDocTypeHost();
  const api = useMemo(manualApi, []);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [activeCase, setActiveCase] = useState<string | null>(null);
  const chooserRef = useRef<ChooserHandle | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    const r = await api.read();
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    setData(r);
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  const docs = useMemo(() => (data?.files ?? []).map((f) => parseManual(f.name, f.text)), [data]);
  // 고른 파일이 없거나 사라졌으면 첫 파일
  const doc = docs.find((d) => d.file === current) ?? docs[0] ?? null;

  const pick = useCallback((file: string, caseId?: string) => {
    setCurrent(file);
    setActiveCase(caseId ?? null);
    requestAnimationFrame(() => {
      const box = scrollRef.current;
      if (!box) return;
      const el = caseId ? box.querySelector<HTMLElement>(`[data-case="${caseId}"]`) : null;
      if (el) el.scrollIntoView({ block: 'start' });
      else box.scrollTop = 0;
    });
  }, []);

  // 한 건 모아 보기에서 "확인 절차 화면에서 열기"로 넘어왔으면 그 파일의 그 유형을 편다 — 매뉴얼을 읽은 뒤에
  const openIntent = intent?.kind === 'manual-open' ? intent : null;
  useEffect(() => {
    if (!openIntent || (!data && !error)) return;
    if (docs.some((d) => d.file === openIntent.file)) pick(openIntent.file, openIntent.caseId);
    else toast.info('그 매뉴얼 파일을 찾지 못했습니다 — 이름이 바뀌었으면 고르기에서 찾으세요.');
    clearIntent();
  }, [openIntent, data, error, docs, pick, clearIntent]);

  const act = useCallback(
    async (p: Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
      const r = await p;
      if (!r.ok) toast.error(r.error ?? '하지 못했습니다.');
      else after?.();
    },
    [],
  );

  useRegisterDocTypeHandlers({
    menu: {},
    shortcut: (combo) => {
      if (combo === 'f') {
        chooserRef.current?.open();
        return true;
      }
      if (combo === 'r') {
        void load();
        return true;
      }
      return false;
    },
  });

  const caseCount = docs.reduce((n, d) => n + d.sections.reduce((m, s) => m + s.cases.length, 0), 0);
  return (
    <>
      {toolbarSlot &&
        createPortal(
          <IconBar
            label="매뉴얼 · 폴더"
            items={[
              {
                label: '이 매뉴얼 파일 열기',
                icon: <FileText size={15} />,
                hint: '기본 프로그램으로 엽니다 — 고친 뒤에는 다시 읽기',
                disabled: !doc || api.preview,
                onClick: () => doc && void act(api.open(doc.file)),
              },
              { label: '다시 읽기', shortcut: 'Ctrl+R', icon: <RefreshCw size={15} />, hint: '폴더의 매뉴얼 파일을 다시 읽습니다', onClick: () => void load() },
              { label: '탐색기에서 보기', icon: <FolderSearch size={15} />, hint: data?.folder, gap: true, disabled: api.preview, onClick: () => void act(api.reveal()) },
              { label: '매뉴얼 폴더 바꾸기', icon: <FolderCog size={15} />, hint: data?.folder, disabled: api.preview, onClick: () => void act(api.pick(), () => void load()) },
            ]}
          />,
          toolbarSlot,
        )}
      <div className="flex h-full flex-col">
        <div className="tb-pane-h overflow-hidden" style={{ paddingLeft: 8 }}>
          <div className="flex min-w-0 flex-1 items-center gap-0.5">
            <Chooser
              ref={chooserRef}
              label="솔루션 고르기"
              hint={`솔루션 고르기 — ${docs.length}개 솔루션 · 문의 유형 ${caseCount}개 찾기 (Ctrl+F)`}
              value={doc?.file}
              width={460}
              height={560}
              disabled={docs.length === 0}
              panel={(close) => (
                <ManualPicker
                  docs={docs}
                  current={doc?.file ?? null}
                  onPick={(file, caseId) => {
                    close();
                    pick(file, caseId);
                  }}
                />
              )}
            >
              <span className="min-w-0 truncate font-semibold text-fg">{doc ? doc.title : '확인 절차'}</span>
              {doc?.subtitle && <span className="min-w-0 truncate">{doc.subtitle}</span>}
            </Chooser>
          </div>
        </div>
        <main className="min-h-0 flex-1">
          {error ? (
            <Empty title="매뉴얼을 읽지 못했습니다" body={error} onRetry={() => void load()} />
          ) : !data ? null : !data.exists || docs.length === 0 ? (
            <Empty
              title={data.exists ? '매뉴얼 파일이 없습니다' : '매뉴얼 폴더가 없습니다'}
              body={`${data.folder} — 솔루션마다 .md 파일 하나를 두면 이 화면에 보입니다.`}
              onPick={api.preview ? undefined : () => void act(api.pick(), () => void load())}
              onRetry={() => void load()}
            />
          ) : (
            <div ref={scrollRef} className="mn-scroll scrollbar-thin">
              {doc && <ManualView key={doc.file} doc={doc} activeCase={activeCase} onPickCase={(id) => pick(doc.file, id)} />}
            </div>
          )}
        </main>
      </div>
    </>
  );
}

function Empty({ title, body, onPick, onRetry }: { title: string; body: string; onPick?: () => void; onRetry: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <ListChecks size={28} className="text-fg-muted" aria-hidden="true" />
      <div>
        <p className="text-head font-semibold leading-5 text-fg">{title}</p>
        <p className="mt-1 max-w-[480px] break-all text-note leading-relaxed text-fg-muted">{body}</p>
      </div>
      <div className="flex items-center gap-2">
        {onPick && (
          <button type="button" onClick={onPick} className="rounded-sharp border border-rule-strong px-3.5 py-1.5 text-note leading-4 text-fg hover:border-fg">
            폴더 고르기
          </button>
        )}
        <button type="button" onClick={onRetry} className="rounded-sharp border border-rule-strong px-3.5 py-1.5 text-note leading-4 text-fg hover:border-fg">
          다시 읽기
        </button>
      </div>
    </div>
  );
}

export const manualModule: DocTypeModule = {
  id: 'manual',
  label: '확인 절차',
  switchIcon: <ListChecks size={12} />,
  switchHint: '기본 문의를 받았을 때 솔루션별로 먼저 볼 것 · 첫 회신에서 물을 것',
  nav: 'top',
  Workspace: ManualWorkspace,
};
