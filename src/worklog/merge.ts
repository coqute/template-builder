/**
 * 바깥에서 바뀐 작업일지 합치기 — 작업일지 루틴은 파일 끝에 덧붙이고 첫 줄 제목 끝에 그 작업의 요약을 더하기만 한다(그 밖의 줄 수정·삭제 없음).
 * 그래서 디스크가 "마지막으로 읽은 본문 + 꼬리"면 꼬리만 편집 중인 내용 끝에 붙이면 된다(제목에 더해진 글도 같은 방법으로).
 * 같은 날 같은 사안은 그 ■ 블록 안에 덧붙으므로(v0.40.1) 줄이 가운데에 끼어들 수도 있다 — 있던 줄이 모두 그대로이고 줄만 늘었으면 받는다.
 * 그 밖의 변경(메모장에서 고침 등)은 어느 쪽이 맞는지 알 수 없어 사람에게 묻는다.
 */

export type ExternalChange =
  | { kind: 'none' }
  /** 편집 중인 내용이 없었다 — 디스크 본문을 그대로 쓴다 */
  | { kind: 'reload'; text: string }
  /** 루틴의 덧붙이기 — 꼬리를 편집 중인 내용 끝에 붙였다 */
  | { kind: 'appended'; text: string; tail: string }
  /** 사안 블록 안에 끼워 넣은 줄 — 편집 중인 내용의 같은 자리에 넣었다. `lines`는 넣은 줄 수(빈 줄 제외) */
  | { kind: 'inserted'; text: string; lines: number }
  | { kind: 'conflict'; disk: string };

/** 끝에 덧붙은 블록을 빈 줄 하나로 이어 붙인다 */
export function appendTail(buffer: string, tail: string): string {
  const block = tail.replace(/^\n+/, '').replace(/\s+$/, '');
  if (!block) return buffer;
  if (buffer.replace(/\s+$/, '').endsWith(block)) return buffer; // 이미 같은 내용이 끝에 있다
  const head = buffer.replace(/\n+$/, '');
  const keepEol = tail.endsWith('\n') ? '\n' : '';
  return head ? `${head}\n\n${block}${keepEol}` : `${block}${keepEol}`;
}

/**
 * 조용히 받는 것은 "덧붙음"뿐이다 — 파일 끝과 첫 줄 제목의 끝, 그리고 있던 줄 사이에 끼워 넣은 줄. 편집이 없어도 줄이 빠지거나 바뀐 디스크는 묻는다 —
 * 루틴이 덧붙이는 순간 TB 저장이 겹치면 루틴은 접두사 검사에 실패해 자기 백업으로 되돌린다.
 * 그 '짧아진 파일'을 조용히 받으면 방금 저장한 내용이 사라진다.
 */
export function reconcile(base: string, buffer: string, disk: string): ExternalChange {
  if (disk === base) return { kind: 'none' };
  if (disk === buffer) return { kind: 'reload', text: disk };
  const added = titleAdded(base, disk);
  const from = addToTitle(base, added);
  if (disk.startsWith(from)) {
    if (buffer === base) return { kind: 'reload', text: disk };
    const tail = disk.slice(from.length);
    return { kind: 'appended', text: appendTail(addToTitle(buffer, added), tail), tail };
  }
  const hunks = insertedHunks(from, disk);
  if (hunks) {
    if (buffer === base) return { kind: 'reload', text: disk };
    const text = applyHunks(addToTitle(buffer, added), from, hunks);
    if (text !== null) return { kind: 'inserted', text, lines: hunks.reduce((n, h) => n + h.lines.filter((l) => l.trim()).length, 0) };
  }
  return { kind: 'conflict', disk };
}

/** 끼워 넣은 줄 묶음 — `at`번째 줄(0-based) 앞에 `lines`를 넣었다 */
interface Hunk {
  at: number;
  lines: string[];
}

/** 디스크가 "있던 줄은 모두 그대로 + 줄 사이에 넣은 줄"이면 넣은 묶음들, 아니면 null(줄이 빠지거나 바뀌었다) */
function insertedHunks(base: string, disk: string): Hunk[] | null {
  const was = base.split('\n');
  const now = disk.split('\n');
  if (now.length <= was.length) return null;
  const hunks: Hunk[] = [];
  let i = 0;
  for (const line of now) {
    if (i < was.length && line === was[i]) {
      i++;
      continue;
    }
    const last = hunks[hunks.length - 1];
    if (last && last.at === i) last.lines.push(line);
    else hunks.push({ at: i, lines: [line] });
  }
  return i === was.length ? hunks : null;
}

/**
 * 끼워 넣은 줄을 편집 중인 내용의 같은 자리에 넣는다 — 그 자리의 앞뒤 줄을 내가 고치지 않았을 때만.
 * 내가 고친 곳 안이나 그 경계에 끼어든 줄은 어디에 둘지 알 수 없어 null(사람에게 묻는다).
 */
function applyHunks(buffer: string, base: string, hunks: Hunk[]): string | null {
  const was = base.split('\n');
  const mine = buffer.split('\n');
  const max = Math.min(was.length, mine.length);
  let head = 0;
  while (head < max && was[head] === mine[head]) head++;
  let tail = 0;
  while (tail < max - head && was[was.length - 1 - tail] === mine[mine.length - 1 - tail]) tail++;
  const out = [...mine];
  // 아래 것부터 넣어 위의 자리가 밀리지 않게 한다
  for (const h of [...hunks].reverse()) {
    if (h.at < head) out.splice(h.at, 0, ...h.lines);
    else if (h.at > was.length - tail) out.splice(mine.length - (was.length - h.at), 0, ...h.lines);
    else return null;
  }
  return out.join('\n');
}

const firstLine = (text: string) => text.split('\n', 1)[0];

/** 첫 줄 `[날짜] 제목` 끝에 더해진 글 — 제목 줄이 아니거나 다르게 바뀌었으면 '' */
function titleAdded(base: string, disk: string): string {
  const was = firstLine(base).trimEnd();
  const now = firstLine(disk);
  return /^\[\d{4}-\d{2}-\d{2}\]/.test(was) && now.startsWith(was) ? now.slice(was.length) : '';
}

/** 첫 줄 끝에 더한다 — 이미 그렇게 끝나면 그대로 */
function addToTitle(text: string, added: string): string {
  const line = firstLine(text);
  if (!added.trim() || line.endsWith(added)) return text;
  return line.trimEnd() + added + text.slice(line.length);
}

/** 덧붙은 꼬리의 ■ 개수 — 알림 문구용 */
export function countCases(text: string): number {
  return text.split('\n').filter((l) => /^■(?!■)/.test(l)).length;
}
