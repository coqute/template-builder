/**
 * 작업 요약을 일지의 제목에 잇는다 — 첫 줄 `[날짜] 제목`과 파일 이름 `[날짜] 제목.txt` 양쪽 끝에 쉼표로 (v0.36.0).
 * 일지에 사안을 적는 길(플래너 도구·홈·작업일지 화면의 대화 → 블록)이 모두 이 파일을 쓴다. 규칙은 src/rules의 worklog.summary·worklog.file-title.
 *
 * 더하기만 한다: 이미 적힌 제목은 한 글자도 바꾸지 않고, 그 작업이 제목에 이미 있으면 그대로 둔다.
 */
import { stripFollowTail } from '../rules/words';
import { FILE_TITLE_MAX } from '../rules/worklog';
import { parseWorklog, toFileTitle } from './format';

const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();
const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '');

/** 사안·할 일 제목에서 만든 요약 — 경위 꼬리와 끝 괄호를 뗀다. 기본 고객사가 아니면 고객사 이름으로 시작한다 */
export function summaryOf(title: string, client = ''): string {
  const t = clean(stripFollowTail(title));
  return withClient(clean(t.replace(/\s*\([^()]*\)\s*$/, '')) || t, client);
}

/** 요약 앞에 고객사 이름 — 이미 들어 있으면 그대로 */
export function withClient(summary: string, client: string): string {
  const s = clean(summary);
  return !s || !client || squash(s).includes(squash(client)) ? s : `${client} ${s}`;
}

/** 제목에 그 작업이 이미 있는가 */
export function hasSummary(title: string, summary: string): boolean {
  return squash(title).includes(squash(clean(summary)));
}

/** 제목 끝에 요약을 잇는다 — 앞의 글은 그대로 */
function join(title: string, summary: string): string {
  const s = clean(summary);
  if (!s || hasSummary(title, s)) return title;
  const head = title.trimEnd();
  return head ? `${head}, ${s}` : s;
}

export interface Titled {
  text: string;
  name: string;
  /** 요약을 더하지 못한 자리 — title: 첫 줄에 `[날짜] 제목`이 없다 · name: 파일 이름이 너무 길어진다 */
  skipped: Array<'title' | 'name'>;
}

/** 일지 본문의 첫 줄과 파일 이름에 요약을 더한 모습 — 쓰지는 않는다 */
export function withSummary(text: string, name: string, summary: string): Titled {
  const s = clean(summary);
  const out: Titled = { text, name, skipped: [] };
  if (!s) return out;

  const { titleLine } = parseWorklog(text);
  if (!titleLine) out.skipped.push('title');
  else if (!hasSummary(titleLine.title, s)) {
    const end = text.indexOf('\n');
    const line = end < 0 ? text : text.slice(0, end);
    out.text = `${line.trimEnd()}${titleLine.title ? ', ' : ' '}${s}${end < 0 ? '' : text.slice(end)}`;
  }

  const m = /^(\[\d{4}-\d{2}-\d{2}\])(\s*)(.*?)(\.txt)$/i.exec(name);
  if (!m) return out;
  const next = join(m[3], toFileTitle(s));
  if (next === m[3]) return out;
  if (next.length > FILE_TITLE_MAX) out.skipped.push('name');
  else out.name = `${m[1]}${m[2] || ' '}${next}${m[4]}`;
  return out;
}

/** 파일 이름에서 제목만 — `[날짜] 제목.txt` */
export function titleInName(name: string): string {
  return /^\[\d{4}-\d{2}-\d{2}\]\s*(.*?)\.txt$/i.exec(name)?.[1] ?? '';
}

/** 새 일지의 제목 — 파일 이름에 쓸 수 있게 다듬고 길이를 맞춘다 */
export function newTitle(summary: string, fallback: string): string {
  return toFileTitle(clean(summary) || summaryOf(fallback)).slice(0, FILE_TITLE_MAX).trim() || '작업';
}
