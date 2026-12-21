import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { UNDO_MS } from '../lib/undo';
import { createPortal } from 'react-dom';
import { Allotment } from 'allotment';
import 'allotment/dist/style.css';
import {
  BookOpen,
  CalendarCheck,
  CalendarPlus,
  ClipboardCopy,
  FileDown,
  FileSpreadsheet,
  Inbox,
  Layers,
  Mails,
  NotebookPen,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { parseTolerant, renderCombined, serialize } from '@core/index';
import { useAiTidy } from '../ai/useAiTidy';
import { applyWeekly, planWeeklyTidy, reviewWeekly } from '../ai/weeklyTidy';
import { loadAiModel } from '../ai/settings';
import { lineOfKey, locateLine } from '../lib/locate';
import { MarkdownEditor, type MarkdownEditorHandle } from '../components/MarkdownEditor';
import { useWeeklyMails } from './weekly-mails';
import { HtmlPreview, ZoomToggle } from '../components/HtmlPreview';
import { StatusBar } from '../components/StatusBar';
import { Segmented } from '../components/Segmented';
import { Btn, IconBar, OpenSplitButton } from '../components/ToolbarButton';
import { VisualWeeklyEditor, type VisualEditorHandle } from './weekly-visual/VisualWeeklyEditor';
import { WeeklyImportDialog } from '../worklog/components/WeeklyImportDialog';
import { useWeeklyState, type CombineEntry } from '../hooks/useWeeklyState';
import { copyHtmlToClipboard } from '../hooks/useClipboard';
import { fileBaseName as baseName } from '../lib/recentFiles';
import { readWithFallback, safeSetItem } from '../lib/storage';
import { useDocTypeHost, useRegisterDocTypeHandlers } from './DocTypeHost';
import type { DocTypeModule, DocTypeWorkspaceProps } from './registry';

const STORAGE_KEY_SPLIT = 'tb:split';
const LEGACY_KEY_SPLIT = 'weekly-report-builder:split';
const DEFAULT_SPLIT: [number, number] = [42, 58];
const APP_TITLE = 'Template Builder';

type EditorMode = 'visual' | 'text';
const STORAGE_KEY_EDITOR_MODE = 'tb:weekly-editor-mode:v1';

/**
 * 파서가 "건너뜁니다"로 버리는 진단 코드 — 이 줄들은 AST에 담기지 않아 비주얼 편집 1회(serialize)로 사라진다.
 * 그 상태에서 Ctrl+S가 원본 .md를 덮어쓰면 데이터가 유실되므로, 이런 md는 비주얼 모드 진입을 막는다.
 */
const LOSSY_CODES = new Set([
  'unknown-syntax',
  'content-before-day',
  'loc-before-day',
  'cus-before-day',
  'sum-before-day',
  'holiday-before-day',
  'halfday-before-day',
  'plan-invalid-date',
  // 휴일(@HOLIDAY)로 표시한 날 아래의 내용 — 저장(serialize)은 휴일 날의 블록을 쓰지 않는다
  'content-on-holiday',
]);

/** 비주얼 편집 시 유실되는 줄 번호 목록 (없으면 안전) */
export function lossyLines(md: string): number[] {
  if (!md.trim()) return [];
  return parseTolerant(md)
    .diagnostics.filter((d) => d.code !== undefined && LOSSY_CODES.has(d.code))
    .map((d) => d.line);
}

function loadEditorMode(): EditorMode {
  if (typeof localStorage === 'undefined') return 'visual';
  const v = localStorage.getItem(STORAGE_KEY_EDITOR_MODE);
  return v === 'text' ? 'text' : 'visual'; // 기본 비주얼 — 문법 몰라도 작성 가능 (팀 배포)
}

function loadSplit(): [number, number] {
  if (typeof localStorage === 'undefined') return DEFAULT_SPLIT;
  const raw = readWithFallback(STORAGE_KEY_SPLIT, LEGACY_KEY_SPLIT);
  if (!raw) return DEFAULT_SPLIT;
  try {
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      parsed.every((n) => typeof n === 'number' && n > 0)
    ) {
      return [parsed[0], parsed[1]] as [number, number];
    }
  } catch {
    // ignore
  }
  return DEFAULT_SPLIT;
}

function WeeklyWorkspace({ profile, zoom, onZoomChange }: DocTypeWorkspaceProps) {
  const { toolbarSlot, intent, clearIntent, reportWeekly } = useDocTypeHost();
  const w = useWeeklyState(profile.name);
  // 사이드바의 붙인 폴더에서 누른 주간보고를 연다 — 같은 누름은 한 번만
  const opened = useRef<typeof intent>(null);
  const { openPath } = w;
  useEffect(() => {
    if (intent?.kind !== 'weekly-file' || opened.current === intent) return;
    opened.current = intent;
    clearIntent();
    void openPath(intent.path);
  }, [intent, clearIntent, openPath]);
  // 화면에 들어올 때 지난주(보고 대상 주)의 주간보고를 연다 — 작업일지 화면이 오늘 일지를 여는 것과 같게.
  // 짚어서 연 파일(사이드바 · 한 건 모아 보기)이 있으면 그것이 먼저다. 들어올 때 한 번만 본다
  const entered = useRef(false);
  const { openLastWeekOnEnter } = w;
  useEffect(() => {
    if (entered.current) return;
    entered.current = true;
    if (intent?.kind === 'weekly-file') return;
    void openLastWeekOnEnter();
    // 들어올 때 한 번
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    reportWeekly(w.filePath);
    return () => reportWeekly(null);
  }, [w.filePath, reportWeekly]);
  const ai = useAiTidy();
  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const visualRef = useRef<VisualEditorHandle | null>(null);
  const [splitSizes] = useState<[number, number]>(loadSplit);
  const [editorMode, setEditorModeState] = useState<EditorMode>(loadEditorMode);
  const [worklogImport, setWorklogImport] = useState(false);

  const setEditorMode = useCallback((next: EditorMode) => {
    setEditorModeState(next);
    safeSetItem(STORAGE_KEY_EDITOR_MODE, next);
  }, []);

  const switchMode = useCallback(
    (next: EditorMode) => {
      if (next === editorMode) return;
      // 쓰던 위치를 들고 간다 — 모드를 바꿔도 같은 항목에서 이어 쓰도록
      const report = parseTolerant(w.md).report;
      if (next === 'visual') {
        // 막는 경우는 비주얼 편집으로 실제로 사라질 줄이 있을 때뿐이다.
        // 쓰다 만 항목(고객사 빈칸 등 검증 오류)은 비주얼에서도 그대로 보이고 고칠 수 있어 막지 않는다.
        const lossy = lossyLines(w.md);
        if (lossy.length > 0) {
          toast.error(
            `인식되지 않는 줄 ${lossy.length}개(L${lossy[0]} 등)가 있어 비주얼 모드로 전환할 수 없습니다 — 비주얼 편집 시 해당 줄이 사라집니다. 텍스트 모드에서 수정하세요.`,
          );
          return;
        }
        const at = locateLine(report, editorRef.current?.cursorLine() ?? 0);
        setEditorMode(next);
        setTimeout(() => {
          if (at.key) visualRef.current?.reveal(at.key);
          else if (at.date) visualRef.current?.revealDay(at.date);
        }, 60);
        return;
      }
      const line = lineOfKey(report, visualRef.current?.focusedItemKey() ?? null);
      setEditorMode(next);
      if (line > 0) setTimeout(() => editorRef.current?.jumpToLine(line), 60);
    },
    [editorMode, w.md, setEditorMode],
  );

  // 외부에서 들어온 md(파일 열기·Gmail 가져오기·초안 복원)에 유실 대상 줄이 있으면 비주얼 모드를 강제 해제.
  // 비주얼 모드가 기본값이라, 손으로 쓴 메모 줄이 섞인 .md를 열자마자 한 글자만 고쳐도 그 줄이 사라지고
  // Ctrl+S가 원본 파일을 덮어쓰던 데이터 손실 경로를 막는다.
  useEffect(() => {
    if (editorMode !== 'visual') return;
    const lossy = lossyLines(w.md);
    if (lossy.length === 0) return;
    setEditorMode('text');
    toast.warning(
      `인식되지 않는 줄 ${lossy.length}개(L${lossy[0]} 등)가 있어 텍스트 모드로 전환했습니다 — 비주얼 편집 시 해당 줄이 사라집니다.`,
      { duration: 8000 },
    );
  }, [w.md, editorMode, setEditorMode]);

  // 창 제목에 파일명·미저장 표시 — 여러 보고서를 오갈 때 어떤 파일을 편집 중인지 즉시 확인
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = w.filePath ? `${w.dirty ? '● ' : ''}${baseName(w.filePath)} — ${APP_TITLE}` : APP_TITLE;
    return () => {
      document.title = APP_TITLE;
    };
  }, [w.filePath, w.dirty]);

  const jumpToLine = useCallback(
    (line: number) => {
      // 비주얼 모드 — 그 줄의 항목(없으면 일자)을 펼쳐 보여 준다. 항목 밖 줄(@PREV 등)만 텍스트로 전환
      if (editorMode === 'visual') {
        const at = locateLine(parseTolerant(w.md).report, line);
        if (at.key) {
          visualRef.current?.reveal(at.key);
          return;
        }
        if (at.date) {
          visualRef.current?.revealDay(at.date);
          return;
        }
      }
      if (editorMode !== 'text') {
        setEditorMode('text');
        // 전환 직후 에디터 mount를 기다렸다 점프
        setTimeout(() => editorRef.current?.jumpToLine(line), 50);
        return;
      }
      editorRef.current?.jumpToLine(line);
    },
    [editorMode, setEditorMode, w.md],
  );

  const handleSplitChange = useCallback((sizes: number[]) => {
    if (sizes.length !== 2) return;
    safeSetItem(STORAGE_KEY_SPLIT, JSON.stringify(sizes));
  }, []);

  useRegisterDocTypeHandlers({
    menu: {
      // 빈 문서는 쓸모가 없어 '새로 만들기'는 곧 지난주 주간보고 — 있으면 열고, 없으면 지난 주 골격으로 새로 쓴다(작업일지의 오늘 일지와 같게)
      'menu:new': () => void w.openLastWeek(),
      'menu:draft': () => whenSendable(() => void w.createDraft()),
      'menu:load-sample': () => void w.loadSample(),
      'menu:open': () => void w.openFile(),
      'menu:save': () => void w.saveFile(),
      'menu:import-gmail': () => void w.importGmail(),
      'menu:copy-html': () => whenSendable(() => void w.copyHtml()),
    },
    shortcut: (combo) => {
      switch (combo) {
        case 's':
          void w.saveFile();
          return true;
        case 'o':
          void w.openFile();
          return true;
        case 'l':
          void w.loadSample();
          return true;
        case 'shift+c':
          whenSendable(() => void w.copyHtml());
          return true;
        case 'shift+i':
          void w.importGmail();
          return true;
        case 'shift+a':
          if (!ai.busy) void tidyWithAi();
          return true;
        case 'enter':
          whenSendable(() => void w.createDraft());
          return true;
        default:
          return false;
      }
    },
  });

  const errorCount = w.state.diagnostics.filter((d) => d.severity === 'error').length;
  const canSend = !!w.output && !w.state.fatalError && errorCount === 0;
  // 발송 버튼이 꺼진 이유를 버튼 툴팁으로 — 상태바를 열어 보지 않아도 알 수 있게
  const blockedHint =
    errorCount > 0 ? `오류 ${errorCount}건을 고쳐야 보낼 수 있습니다 — 상태바의 오류를 누르면 위치로 이동` : undefined;
  /**
   * 메뉴·단축키로 내보낼 때도 버튼과 같은 조건을 본다 — 전에는 오류가 있어 [HTML 복사] 버튼이 꺼져 있어도
   * Ctrl+Shift+C와 메뉴는 그대로 복사했다(v0.26.0에서 고침). 막을 때는 이유를 알린다.
   */
  const whenSendable = (run: () => void) => {
    if (canSend) return run();
    toast.error(
      errorCount > 0
        ? `오류 ${errorCount}건을 고쳐야 내보낼 수 있습니다 — 상태바의 오류를 누르면 그 줄로 갑니다.`
        : w.state.fatalError
          ? '문서를 읽지 못해 내보낼 수 없습니다 — 상태바의 오류를 확인하세요.'
          : '내보낼 내용이 없습니다.',
    );
  };
  const subject = w.output?.subject ?? w.state.subject;
  const [percent, setPercent] = useState(0);
  /** 미리보기에 보이는 보고 — 합본이면 이전 주까지 */
  const shown = useMemo(() => (w.state.report && !w.state.stale ? [w.state.report, ...w.extras.map((e) => e.report)] : []), [w.state.report, w.state.stale, w.extras]);
  // 미리보기에만 항목 표식을 단다 — 복사하고 보내는 HTML(w.output)에는 들어가지 않는다
  const previewHtml = useMemo(() => (shown.length ? renderCombined(shown, { marks: true }).html : (w.output?.html ?? '')), [shown, w.output]);
  const mail = useWeeklyMails(shown, profile.name);

  const copySubject = useCallback(async () => {
    if (!subject) return;
    try {
      await copyHtmlToClipboard({ html: subject, plain: subject });
      toast.success(`제목 복사: ${subject}`);
    } catch {
      toast.error('제목을 복사하지 못했습니다.');
    }
  }, [subject]);

  // AI 정돈 — 지금 .md를 기준으로 계획하고, 적용 직전에 내용이 그대로인지 확인한다
  const mdRef = useRef(w.md);
  mdRef.current = w.md;
  const tidyWithAi = async () => {
    const baseMd = w.md;
    const report = parseTolerant(baseMd).report;
    await ai.run({
      title: 'AI 정돈 — 주간보고 문장',
      empty: '다듬을 항목이 없습니다. 항목을 쓴 뒤 실행하세요.',
      plan: () => planWeeklyTidy(report, loadAiModel()),
      request: (p) => p.request,
      review: (p, res) => reviewWeekly(report, p, res),
      apply: (p, review, picked) => {
        if (mdRef.current !== baseMd) {
          toast.error('정돈하는 동안 내용이 바뀌어 적용하지 않았습니다. 다시 실행하세요.');
          return;
        }
        w.setMd(serialize(applyWeekly(report, p, review, picked)));
        const gen = w.docGen();
        toast.success(`${picked.size}곳을 다듬었습니다.`, {
          duration: UNDO_MS,
          action: {
            label: '되돌리기',
            onClick: () => {
              // 그 사이 다른 문서를 열었으면 정돈 전 내용을 그 문서에 덮어쓰게 된다
              if (w.docGen() !== gen) {
                toast.info('그 사이 다른 문서를 열어 되돌리지 않았습니다.');
                return;
              }
              w.setMd(baseMd);
            },
          },
        });
      },
    });
  };

  return (
    <>
      {toolbarSlot &&
        createPortal(
          <>
            <Btn
              label="지난주 주간보고"
              shortcut="Ctrl+N · 있으면 열고, 없으면 지난 주 골격으로 새로 만듦"
              icon={<CalendarCheck size={14} />}
              testId="weekly-last-week"
              onClick={() => void w.openLastWeek()}
            />
            <OpenSplitButton
              onOpen={() => void w.openFile()}
              recentFiles={w.recentFiles}
              onOpenRecent={(p) => void w.openRecentFile(p)}
            />
            <Btn
              label="저장"
              shortcut="Ctrl+S"
              icon={<FileDown size={14} />}
              onClick={() => void w.saveFile()}
            />
            <span className="mx-0.5 h-5 w-px shrink-0 bg-rule" aria-hidden="true" />
            <Btn
              label="AI 정돈"
              shortcut="Ctrl+Shift+A · 문장을 Claude로 다듬고 바뀔 곳을 확인한 뒤 적용"
              icon={<Wand2 size={14} />}
              disabled={ai.busy}
              onClick={() => void tidyWithAi()}
            />
            <Btn
              label="HTML 복사"
              shortcut="Ctrl+Shift+C"
              icon={<ClipboardCopy size={14} />}
              disabled={!canSend}
              hint={blockedHint}
              onClick={() => void w.copyHtml()}
            />
            <Btn
              label={w.draftBusy ? '넣는 중…' : '임시보관함에 넣기'}
              shortcut="Ctrl+Enter · 받는사람·참조는 설정(F1)"
              icon={<Mails size={14} />}
              primary
              disabled={!canSend || w.draftBusy}
              hint={blockedHint}
              onClick={() => void w.createDraft()}
            />
            <IconBar
              label="가져오기 · 예시"
              items={[
                {
                  label: '새 주간보고 (빈 골격)',
                  icon: <CalendarPlus size={15} />,
                  testId: 'weekly-new-blank',
                  hint: '지난 주 월~일의 빈 골격으로 새로 씁니다 — 지난주 주간보고가 이미 있어도 · 되돌리기 가능',
                  onClick: () => void w.loadTemplate(),
                },
                {
                  label: 'Gmail 본문 가져오기',
                  shortcut: 'Ctrl+Shift+I',
                  icon: <Inbox size={15} />,
                  hint: '발송한 보고 메일 본문을 복사해 둔 뒤 실행 — .md로 되살림 (되돌리기 가능)',
                  onClick: () => void w.importGmail(),
                },
                {
                  label: '작업일지에서 가져오기',
                  icon: <NotebookPen size={15} />,
                  hint: '한 주의 작업일지(■ ▶ -)로 주간보고를 만듭니다 — 요청자별 고객사|작업구분은 지난 보고에서 (되돌리기 가능)',
                  onClick: () => setWorklogImport(true),
                },
                {
                  label: '샘플 보기',
                  shortcut: 'Ctrl+L',
                  icon: <BookOpen size={15} />,
                  hint: '형식 예시를 편집기에 채웁니다 · 되돌리기 가능',
                  gap: true,
                  onClick: () => void w.loadSample(),
                },
              ]}
            />
          </>,
          toolbarSlot,
        )}
      {ai.view}
      {mail.view}
      {worklogImport && (
        <WeeklyImportDialog
          currentMd={w.md}
          author={profile.name}
          company={profile.company}
          recentFiles={w.recentFiles}
          onApply={(md, message) => {
            setWorklogImport(false);
            w.replaceWith(md, message);
          }}
          onClose={() => setWorklogImport(false)}
        />
      )}
      <div className="flex h-full flex-col">
        <main className="min-h-0 flex-1">
          <Allotment defaultSizes={splitSizes} onChange={handleSplitChange}>
            <Allotment.Pane minSize={320}>
              <div className="flex h-full flex-col">
              <PaneHeader
                title={w.filePath ? baseName(w.filePath) : '저장하지 않은 보고'}
                note={w.filePath && w.dirty ? '저장 전' : undefined}
                actions={<EditorModeToggle mode={editorMode} onChange={switchMode} />}
              />
              <div className="min-h-0 flex-1">
                {editorMode === 'visual' ? (
                  <VisualWeeklyEditor ref={visualRef} md={w.md} onMd={w.setMd} onOverview={mail.open} />
                ) : (
                  <MarkdownEditor ref={editorRef} value={w.md} onChange={w.setMd} />
                )}
              </div>
              </div>
            </Allotment.Pane>
            <Allotment.Pane minSize={400}>
              <div className="flex h-full flex-col">
              <PaneHeader
                title="미리보기"
                note={w.state.stale ? '입력에 오류가 있어 마지막으로 맞았던 모습을 보입니다' : undefined}
                actions={
                  <div className="flex items-center gap-2">
                    <CombineControl
                      extras={w.extras}
                      onAdd={() => void w.addCombineFiles()}
                      onRemove={w.removeExtra}
                      onClear={w.clearExtras}
                    />
                    <ZoomToggle zoom={zoom} onZoomChange={onZoomChange} percent={percent} />
                  </div>
                }
              />
              <div className="min-h-0 flex-1">
                <HtmlPreview html={previewHtml} zoom={zoom} onScale={setPercent} marks={mail.marks} onItem={mail.openMark} />
              </div>
              </div>
            </Allotment.Pane>
          </Allotment>
        </main>
        <StatusBar
          validation={w.state.validation}
          diagnostics={w.state.diagnostics}
          onJumpToLine={jumpToLine}
          fatalError={w.state.fatalError}
          subject={subject}
          onCopySubject={() => void copySubject()}
        />
      </div>
    </>
  );
}

/** 합본 — 이전 주 .md를 골라 최근 주부터 이어 붙인다 (미리보기·복사·임시보관함 모두 합본 기준) */
function CombineControl({
  extras,
  onAdd,
  onRemove,
  onClear,
}: {
  extras: CombineEntry[];
  onAdd: () => void;
  onRemove: (filePath: string) => void;
  onClear: () => void;
}) {
  const label = (e: CombineEntry) => `${e.report.prevWeekRange.start.slice(5).replace('-', '/')}주`;
  return (
    <div className="flex items-center gap-1">
      {extras.map((e) => (
        <span
          key={e.filePath}
          className="flex items-center gap-0.5 rounded-sharp border border-rule px-1 py-0.5 text-fine text-fg-soft"
          title={e.filePath}
        >
          {label(e)}
          <button type="button" onClick={() => onRemove(e.filePath)} aria-label="합본에서 제외" className="hover:text-fg">
            <X size={10} />
          </button>
        </span>
      ))}
      {extras.length > 1 && (
        <button type="button" onClick={onClear} className="text-fine text-fg-muted hover:text-fg" title="합본 전체 해제">
          해제
        </button>
      )}
      <button
        type="button"
        onClick={onAdd}
        className="flex items-center gap-1 rounded-sharp border border-rule px-1.5 py-0.5 text-fine text-fg-soft transition hover:bg-bg-sunken hover:text-fg"
        title="건너뛴 주가 있으면 이전 주 .md를 골라 한 메일로 합본 (최근 주가 위)"
      >
        <Layers size={11} />
        {extras.length > 0 ? `합본 ${extras.length + 1}주` : '합본'}
      </button>
    </div>
  );
}

function EditorModeToggle({
  mode,
  onChange,
}: {
  mode: EditorMode;
  onChange: (next: EditorMode) => void;
}) {
  return (
    <Segmented
      label="편집 방식"
      value={mode}
      onChange={onChange}
      options={[
        { value: 'visual', label: '비주얼', hint: '칸을 채워 씁니다 — 문법을 몰라도 됩니다' },
        { value: 'text', label: '텍스트', hint: '.md 글을 바로 고칩니다 — 자동완성과 검사가 돕습니다' },
      ]}
    />
  );
}

/** 단의 머리 줄 — 이름 하나와 그 단을 바꾸는 것만 둔다. 덧말은 지금 알아야 할 때만(저장 전 · 오류) */
function PaneHeader({ title, note, actions }: { title: string; note?: string; actions?: React.ReactNode }) {
  return (
    <div className="tb-pane-h">
      <b title={title}>{title}</b>
      {note && <span>{note}</span>}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">{actions}</div>}
    </div>
  );
}

export const weeklyModule: DocTypeModule = {
  id: 'weekly',
  label: '주간보고서',
  switchIcon: <FileSpreadsheet size={12} />,
  switchHint: '주간보고서 .md → HTML 표',
  Workspace: WeeklyWorkspace,
};
