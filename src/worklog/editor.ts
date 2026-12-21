/**
 * 작업일지 편집기 확장 — 줄 종류 강조, 요청자·채널 자동완성, 형식 제안, 이어 쓰기 키.
 * 줄 종류는 블록 문맥(전달물 원문 등)이 필요해 문서 전체를 다시 읽는다 — 일지 한 개는 수 KB라 키 입력마다 1ms 미만.
 */
import { RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, ViewPlugin, WidgetType, gutterLineClass, type DecorationSet, type ViewUpdate, keymap } from '@codemirror/view';
import { linter, type Diagnostic } from '@codemirror/lint';
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { customerNames, defaultCustomer, leadingTag } from './customers';
import { parseWorklog, type WlLineKind } from './format';
import { lintWorklog, type WlFileContext, type WlFix } from './lint';
import type { Vocabulary } from './search';

const LINE_CLASS: Partial<Record<WlLineKind, string>> = {
  title: 'wl-title',
  case: 'wl-case',
  note: 'wl-note',
  act: 'wl-act',
  fact: 'wl-fact',
  detail: 'wl-detail',
  deliverable: 'wl-deliverable',
  raw: 'wl-raw',
  numbered: 'wl-numbered',
  text: 'wl-text',
  blank: 'wl-text',
};

export function lineKinds(state: EditorState): WlLineKind[] {
  return parseWorklog(state.doc.toString()).lines.map((l) => l.kind);
}

const CASE_MARK_RE = /^■(?!■)\s*/;
const TAG_MARK = Decoration.mark({ class: 'wl-tag' });
const WHO_MARK = Decoration.mark({ class: 'wl-who' });
const DATE_MARK = Decoration.mark({ class: 'wl-date' });
/**
 * 부호 칸 — 부호를 정해진 폭의 칸에 건다. 글은 그 칸 다음의 같은 세로줄에서 시작하고, 접힌 줄도 그 줄에 맞는다.
 * 부호 뒤의 빈칸은 칸 밖에 둔다: 칸이 빈칸까지 감싸면 커서가 칸 안에 서서, 조합 중인 한글 첫 글자가 22px 칸 안에서 뒤의 글과 겹친다(실측).
 */
const MARK_CELL = Decoration.mark({ class: 'wl-mark' });

/** 줄 종류마다 부호가 차지하는 자리 — 화면에만 쓴다. 파일의 글자는 그대로다 */
const MARK_RE: Partial<Record<WlLineKind, RegExp>> = {
  case: /^■\s*/,
  act: /^▶\s*/,
  note: /^※\s*/,
  deliverable: /^※\s*/,
  fact: /^-\s*/,
  detail: /^\s*>\s*/,
};

/** 그 줄의 부호(뒤의 빈칸까지)가 끝나는 자리 — 부호가 없는 줄은 0 */
export function markEnd(kind: WlLineKind | undefined, text: string): number {
  return (kind && MARK_RE[kind]?.exec(text)?.[0].length) || 0;
}

/** ■ 줄의 고객사 표지 `[고객사]`가 있는 자리 — 줄 안의 [시작, 끝). 등록한 고객사 이름일 때만 */
export function tagRange(lineText: string): { from: number; to: number; client: string } | null {
  const m = CASE_MARK_RE.exec(lineText);
  if (!m) return null;
  const tag = leadingTag(lineText.slice(m[0].length));
  if (!tag) return null;
  const close = lineText.indexOf(']', m[0].length);
  return { from: m[0].length, to: close + 1, client: tag.client };
}

function buildDecorations(view: EditorView, kinds: WlLineKind[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      const kind = kinds[line.number - 1];
      const cls = LINE_CLASS[kind];
      const mark = markEnd(kind, line.text);
      if (cls) builder.add(line.from, line.from, Decoration.line({ class: cls }));
      if (mark) builder.add(line.from, line.from + (/\s/.test(line.text[mark - 1]) ? mark - 1 : mark), MARK_CELL);
      if (kind === 'title') {
        const date = /^\[[^\]]*\]/.exec(line.text);
        if (date) builder.add(line.from, line.from + date[0].length, DATE_MARK);
      }
      if (kind === 'case') {
        // 고객사 표지는 따로 눈에 띄게 — 한 파일에 여러 고객사의 사안이 섞여도 어느 고객사 것인지 바로 읽힌다
        const tag = tagRange(line.text);
        if (tag) builder.add(line.from + tag.from, line.from + tag.to, TAG_MARK);
        // (요청자/채널)은 옅게 — 사안의 이름이 먼저 읽힌다
        const at = tag ? tag.to : mark;
        const who = /^\s*(\([^()]*\))/.exec(line.text.slice(at));
        if (who) builder.add(line.from + at + who[0].length - who[1].length, line.from + at + who[0].length, WHO_MARK);
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

/** 고객사 설정이 바뀌었다 — 표지 강조를 다시 그린다(본문은 그대로다) */
export const customersChanged = StateEffect.define<null>();

export const worklogHighlight = ViewPlugin.fromClass(
  class {
    kinds: WlLineKind[];
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.kinds = lineKinds(view.state);
      this.decorations = buildDecorations(view, this.kinds);
    }
    update(u: ViewUpdate) {
      const again = u.transactions.some((tr) => tr.effects.some((e) => e.is(customersChanged)));
      if (u.docChanged || again) this.kinds = lineKinds(u.state);
      if (u.docChanged || u.viewportChanged || again) this.decorations = buildDecorations(u.view, this.kinds);
    }
  },
  { decorations: (v) => v.decorations },
);

class LineGap extends GutterMarker {
  constructor(readonly elementClass: string) {
    super();
  }
  eq(other: LineGap): boolean {
    return other.elementClass === this.elementClass;
  }
}
const GAP_CASE = new LineGap('wl-n-case');
const GAP_TITLE = new LineGap('wl-n-title');

/** 줄 번호도 글과 같은 높이에 — 사안 줄과 제목 줄은 위가 벌어지거나 글자가 커서, 그대로 두면 번호만 위에 뜬다 */
export const worklogGutter = gutterLineClass.compute(['doc'], (state) => {
  const b = new RangeSetBuilder<GutterMarker>();
  lineKinds(state).forEach((kind, i) => {
    if (kind !== 'case' && kind !== 'title') return;
    const at = state.doc.line(i + 1).from;
    b.add(at, at, kind === 'case' ? GAP_CASE : GAP_TITLE);
  });
  return b.finish();
});

/** ■ 줄 끝에 붙는 표지 — 그 사안에 달린 할 일·일정. 화면에만 그리고 파일에는 들어가지 않는다 */
export interface LinePin {
  /** 줄 번호 (1부터) */
  line: number;
  label: string;
  id: string;
  /** 끝낸 할 일만 달린 줄 — 옅게 그린다 */
  done?: boolean;
  /** 이어진 메일 — 홈으로 가지 않고 이 자리에서 모아 보는 창을 연다 */
  mail?: boolean;
}

export const setPins = StateEffect.define<LinePin[]>();

class PinWidget extends WidgetType {
  constructor(
    readonly pin: LinePin,
    readonly onClick: (id: string, at: DOMRect) => void,
  ) {
    super();
  }
  eq(other: PinWidget): boolean {
    return other.pin.id === this.pin.id && other.pin.label === this.pin.label && !!other.pin.done === !!this.pin.done && !!other.pin.mail === !!this.pin.mail;
  }
  toDOM(): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `wl-pin${this.pin.done ? ' is-done' : ''}${this.pin.mail ? ' is-mail' : ''}`;
    b.textContent = this.pin.mail ? this.pin.label : `${this.pin.label} ↗`;
    b.title = `${this.pin.mail ? '이 사안의 일지 · 메일 · 확인 절차를 한 창에서 봅니다 (Ctrl+Shift+M)' : '홈의 그 항목으로 갑니다'} — 이 표지는 화면에만 있고 파일에는 들어가지 않습니다`;
    // mousedown에서 막아야 편집기 커서가 움직이지 않는다
    b.onmousedown = (e) => {
      e.preventDefault();
      this.onClick(this.pin.id, b.getBoundingClientRect());
    };
    return b;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

export function worklogPins(onClick: (id: string, at: DOMRect) => void): Extension {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      let next = deco.map(tr.changes);
      for (const e of tr.effects) {
        if (!e.is(setPins)) continue;
        const b = new RangeSetBuilder<Decoration>();
        for (const p of [...e.value].sort((x, y) => x.line - y.line)) {
          if (p.line < 1 || p.line > tr.state.doc.lines) continue;
          const at = tr.state.doc.line(p.line).to;
          b.add(at, at, Decoration.widget({ widget: new PinWidget(p, onClick), side: 1 }));
        }
        next = b.finish();
      }
      return next;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

/** `■ [` 뒤 고객사, `■ (` 뒤 요청자, `■ (이름/` 뒤 채널 — 요청자·채널은 고객사 표지 뒤에서도 같다 */
export function worklogCompletions(getVocab: () => Vocabulary) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const raw = line.text.slice(0, ctx.pos - line.from);
    const tagging = /^■\s*\[([^[\]]*)$/.exec(raw);
    if (tagging) {
      const base = defaultCustomer();
      const options: Completion[] = customerNames().map((name) => ({
        label: name,
        detail: name === base ? '기본 — 표지 없이 써도 됩니다' : undefined,
        type: 'keyword',
        apply: `${name}] `,
      }));
      return { from: ctx.pos - tagging[1].length, options, validFor: /^[^[\]]*$/ };
    }
    // 고객사 표지는 떼고 본다 — `■ [고객사] (` 뒤에서도 요청자를 권한다
    const tag = tagRange(raw);
    const before = tag ? `■ ${raw.slice(tag.to).replace(/^\s+/, '')}` : raw;
    const vocab = getVocab();
    const ch = /^■\s*\(([^()]*)\/([^()/]*)$/.exec(before);
    if (ch) {
      const options: Completion[] = vocab.channels.map((c) => ({
        label: c.name,
        detail: c.count ? `${c.count}회` : undefined,
        type: 'keyword',
        apply: `${c.name}) `,
      }));
      return { from: ctx.pos - ch[2].length, options, validFor: /^[^()/]*$/ };
    }
    const who = /^■\s*\(([^()/]*)$/.exec(before);
    if (who) {
      const seg = who[1].split(/[,·]\s*/).pop() ?? '';
      if (!seg && !ctx.explicit && who[1].trim()) return null; // 쉼표 바로 뒤는 사람이 이어 쓴다
      const options: Completion[] = vocab.requesters.slice(0, 200).map((r) => ({
        label: r.name,
        detail: `${r.count}회`,
        type: 'variable',
      }));
      return { from: ctx.pos - seg.length, options, validFor: /^[^(),·/]*$/ };
    }
    return null;
  };
}

/** 형식 제안 — 밑줄은 정보 수준, 고칠 수 있는 것은 동작 버튼 */
export function worklogLinter(getFile: () => WlFileContext | null, onFix: (fix: WlFix) => void): Extension {
  return linter(
    (view) => {
      const doc = view.state.doc;
      const out: Diagnostic[] = [];
      try {
        for (const i of lintWorklog(doc.toString(), getFile())) {
          const l = doc.line(Math.min(Math.max(i.line, 1), doc.lines));
          out.push({
            from: l.from,
            to: l.to,
            severity: i.severity,
            message: i.message,
            actions: i.fixes?.map((f) => ({ name: f.label, apply: () => onFix(f.fix) })),
          });
        }
      } catch {
        // 제안이 편집기를 멈추게 하면 안 된다
      }
      return out;
    },
    { delay: 400 },
  );
}

export type MarkerKind = 'case' | 'act' | 'fact' | 'detail' | 'note';

export const MARKERS: Record<MarkerKind, string> = {
  case: '■ ',
  act: '▶ ',
  fact: '- ',
  detail: '  > ',
  note: '※ ',
};

const ANY_MARKER = /^(?:[■▶※]\s*|-\s+|-$|\s*>\s?)/;

/** 지금 줄의 머리 기호를 바꾼다 — 같은 기호면 뗀다 */
export function setLineMarker(view: EditorView, kind: MarkerKind): boolean {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  const marker = MARKERS[kind];
  const has = line.text.startsWith(marker) || (kind === 'detail' && /^\s*>\s?/.test(line.text));
  const body = line.text.replace(ANY_MARKER, '');
  const next = has ? body : marker + body;
  view.dispatch({
    changes: { from: line.from, to: line.to, insert: next },
    selection: { anchor: line.from + next.length },
    scrollIntoView: true,
  });
  view.focus();
  return true;
}

/**
 * 커서가 있는 사안의 고객사 표지를 바꾼다 — tag가 ''이면 뗀다. 커서 위쪽에 ■ 줄이 없으면 아무 일도 하지 않는다.
 * 표지 자리만 바꿔서 커서는 쓰던 자리에 그대로 있다.
 */
export function setCaseTag(view: EditorView, tag: string): boolean {
  const { state } = view;
  let no = state.doc.lineAt(state.selection.main.head).number;
  while (no >= 1 && !CASE_MARK_RE.test(state.doc.line(no).text)) no--;
  if (no < 1) return false;
  const line = state.doc.line(no);
  const mark = CASE_MARK_RE.exec(line.text)![0];
  const had = leadingTag(line.text.slice(mark.length));
  const from = line.from + mark.length;
  const lead = mark.length === 1 && tag ? ' ' : '';
  const insert = tag ? `${lead}[${tag}] ` : '';
  if (!had && !tag) return true;
  view.dispatch({ changes: { from, to: from + (had?.length ?? 0), insert } });
  view.focus();
  return true;
}

/** 줄 끝에서 Enter — `▶`·`-` 다음은 `- `, `  >` 다음은 `  > `. 기호만 있는 줄에서 Enter는 기호를 지운다 */
export function continueMarker(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  if (sel.head !== line.to) return false;
  const kind = lineKinds(state)[line.number - 1];
  if (kind === 'raw' || kind === 'deliverable' || kind === 'title' || kind === 'case') return false;
  const t = line.text;
  if (/^(?:▶|-)\s*$/.test(t) || /^\s*>\s*$/.test(t)) {
    view.dispatch({ changes: { from: line.from, to: line.to, insert: '' } });
    return true;
  }
  let insert: string | null = null;
  if (/^▶\s*\S/.test(t) || /^-\s+\S/.test(t)) insert = '\n- ';
  else {
    const d = /^(\s*)>\s*\S/.exec(t);
    if (d) insert = `\n${d[1] || '  '}> `;
  }
  if (!insert) return false;
  view.dispatch({ changes: { from: sel.head, insert }, selection: { anchor: sel.head + insert.length }, scrollIntoView: true });
  return true;
}

/** Tab: `- 사실` → `  > 부연`, Shift+Tab: 되돌림 */
function demote(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const m = /^-(?:\s+|$)/.exec(line.text);
  if (!m) return false;
  const next = `  > ${line.text.slice(m[0].length)}`;
  view.dispatch({ changes: { from: line.from, to: line.to, insert: next }, selection: { anchor: line.from + next.length } });
  return true;
}

function promote(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const m = /^\s*>\s?/.exec(line.text);
  if (!m) return false;
  const next = `- ${line.text.slice(m[0].length)}`;
  view.dispatch({ changes: { from: line.from, to: line.to, insert: next }, selection: { anchor: line.from + next.length } });
  return true;
}

export const worklogKeymap = keymap.of([
  { key: 'Enter', run: continueMarker },
  { key: 'Tab', run: demote },
  { key: 'Shift-Tab', run: promote },
  { key: 'Mod-1', run: (v) => setLineMarker(v, 'case'), preventDefault: true },
  { key: 'Mod-2', run: (v) => setLineMarker(v, 'act'), preventDefault: true },
  { key: 'Mod-3', run: (v) => setLineMarker(v, 'fact'), preventDefault: true },
  { key: 'Mod-4', run: (v) => setLineMarker(v, 'detail'), preventDefault: true },
  { key: 'Mod-5', run: (v) => setLineMarker(v, 'note'), preventDefault: true },
]);
