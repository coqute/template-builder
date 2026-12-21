/**
 * 주간보고 파일과 주(週) — 파일 이름이 가리키는 보고 대상 주를 읽고, 지난주의 파일을 고른다.
 *
 * 주간보고 화면은 들어올 때 지난주(보고 대상 주)의 주간보고를 연다 — 작업일지 화면이 오늘 일지를 여는 것과 같게.
 * 파일 이름은 앱과 주간보고 루틴이 저장하는 `[2026.12.14 ~ 2026.12.20] … .md` 모양이다(folders/tree.ts의 weeklyName과 같은 모양).
 */
import { addDays, mondayOf, todayIso } from './dates';

/** 월요일 ~ 일요일 (YYYY-MM-DD, 둘 다 포함) */
export interface Week {
  start: string;
  end: string;
}

const NAME_RE = /^\[(\d{4})[.-](\d{2})[.-](\d{2})\s*~\s*(\d{4})[.-](\d{2})[.-](\d{2})\].*\.md$/i;

/** 파일 이름이 가리키는 주 — 주간보고 이름이 아니면 null */
export function weekOfName(name: string): Week | null {
  const m = NAME_RE.exec(name.trim());
  return m ? { start: `${m[1]}-${m[2]}-${m[3]}`, end: `${m[4]}-${m[5]}-${m[6]}` } : null;
}

/** 지난주 — 그날이 든 주의 바로 앞 월~일. 새 주간보고의 빈 골격(buildWeeklyTemplate)이 잡는 주와 같다 */
export function lastWeek(today: string = todayIso()): Week {
  const start = addDays(mondayOf(today), -7);
  return { start, end: addDays(start, 6) };
}

/** 그 주의 주간보고 파일들 — 받은 순서 그대로(부르는 쪽이 가장 최근에 고친 것을 앞에 준다) */
export function filesOfWeek<T extends { name: string }>(files: readonly T[], week: Week): T[] {
  return files.filter((f) => {
    const w = weekOfName(f.name);
    return !!w && w.start === week.start && w.end === week.end;
  });
}

/** 화면에 적는 주 — `12/14 ~ 12/20` */
export function weekLabel(week: Week): string {
  const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  return `${md(week.start)} ~ ${md(week.end)}`;
}

/** 경로에서 폴더만 */
export function dirOfPath(p: string): string {
  return p.replace(/[\\/][^\\/]*$/, '');
}
