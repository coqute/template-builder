/**
 * 주간보고 파일(.md) 검사 — 앱과 같은 파서·검증기에, 검증기가 보지 않는 표기와 분량을 더한다.
 * 부르는 곳: scripts/verify-weekly.mjs(명령줄), 플래너 도구 planner_weekly_check(주간 루틴의 마지막 단계).
 * 표기 점검은 지난 발송본 27개가 지키는 모양과 대조했다(2026-11-13). 분량은 그 전까지 루틴이 awk로 따로 쟀다.
 */
import { parseTolerant } from '../core/parser';
import { site } from '../core/site-config';
import { validate } from '../core/validator';
import { ITEM_MAX_LINES } from './weekly';
import { hasHonorific, hasWaiting, plainEnding, speakerTail, stripFollowTail, URL_RE } from './words';

export interface WeeklyCheck {
  days: number;
  holidays: number;
  parseErrors: string[];
  validateErrors: string[];
  warnings: string[];
  /** 표기 — 0건이 정상 */
  style: string[];
  /** 본문이 긴 항목 — 0건이 정상 */
  size: string[];
  /** 파일로 쓸 수 있는가 — 해석·검증 오류가 없고 7일이 모두 있다(표기와 분량은 치지 않는다) */
  pass: boolean;
}

const DIRECTIVE = /^@(PREV|WEEK|CURRENT|NEXT|AUTHOR|PLAN|LOC|CUS|SUM|HOLIDAY|HALFDAY)\b/;
const BODY = /^(?:->|<-|-|>)\s*/;

function headIssues(no: number, client: string, rest: string): string[] {
  const out: string[] = [];
  const old = site().customers.find((c) => c.oldTokens.includes(client.trim()));
  if (old) out.push(`L${no}: 고객 토큰 [${client}] → [${old.canonical}] 로 씁니다.`);
  const p = /^\(([^)]*)\)\s*/.exec(rest);
  if (p) {
    const who = p[1].includes('/') ? p[1].slice(0, p[1].lastIndexOf('/')) : p[1];
    const names = who.split(/\s*[,·]\s*/).map((n) => n.trim()).filter(Boolean);
    if (names.some(hasHonorific)) out.push(`L${no}: 머리 괄호의 담당자는 이름만 씁니다(호칭·직급 제거).`);
    if (names.some((n) => site().teamHint.test(n))) out.push(`L${no}: 머리 괄호에 팀명이 있습니다 — 팀은 @CUS 칸에만, 괄호는 (담당자/채널)만 씁니다.`);
  }
  const title = p ? rest.slice(p[0].length) : rest;
  if (stripFollowTail(title) !== title.trim()) out.push(`L${no}: 제목 끝의 후속·접수 표시를 뗍니다 — 이어지는 사안은 같은 제목을 씁니다.`);
  return out;
}

function bodyIssues(no: number, t: string): string[] {
  const out: string[] = [];
  const text = t.replace(BODY, '');
  if (/^-\s.*\s—\s/.test(t)) out.push(`L${no}: '-' 줄에 상세를 '—'로 이어 붙였습니다 — 헤드라인만 남기고 상세는 아래 '>' 줄로 나눕니다.`);
  else if (/^(?:-|<-)\s/.test(t) && plainEnding(text) !== text.trim()) out.push(`L${no}: 끝맺음은 '${plainEnding(text).slice(-12)}'처럼 씁니다 — 알리는 일에 '완료'를, 줄 끝에 상태 꼬리를 붙이지 않습니다.`);
  if (hasWaiting(text)) out.push(`L${no}: 회신을 기다린다는 말은 빼고 그 주에 한 일을 씁니다.`);
  if (speakerTail(text)) out.push(`L${no}: 줄 끝에 말한 사람을 달지 않습니다 — 담당자가 아닌 사람의 말이면 줄 앞에 (이름/채널)을 둡니다.`);
  if (URL_RE.test(text)) out.push(`L${no}: URL은 싣지 않습니다.`);
  return out;
}

/** 검증기가 보지 않는 표기와 분량 — 줄 번호와 함께 */
function lineIssues(md: string): { style: string[]; size: string[] } {
  const style: string[] = [];
  const size: string[] = [];
  interface Day {
    no: number;
    dow: number;
    holiday: string | null;
    lines: number;
  }
  const days: Day[] = [];
  let day: Day | null = null;
  let item: { no: number; title: string; lines: number } | null = null;
  const closeItem = () => {
    if (item && item.lines > ITEM_MAX_LINES) size.push(`L${item.no}: 본문 ${item.lines}줄 — ${ITEM_MAX_LINES}줄까지 줄입니다. ${item.title}`);
    item = null;
  };
  md.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const t = raw.trim();
    const no = i + 1;
    if (/^[#@]/.test(t)) closeItem();
    const d = /^#\s*(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(t);
    if (d) {
      day = { no, dow: new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3])).getDay(), holiday: null, lines: 0 };
      days.push(day);
      return;
    }
    if (!t) return;
    if (day && !/^@(PREV|WEEK|CURRENT|NEXT|AUTHOR|PLAN)\b/.test(t)) day.lines++;
    if (DIRECTIVE.test(t) && /\s#\s/.test(t)) style.push(`L${no}: 지시어 줄 끝에 '# 설명'이 붙어 있습니다 — 값의 일부로 읽힙니다. 지우세요.`);
    const h = /^@HOLIDAY(?:\s+(.*))?$/.exec(t);
    if (h && day) day.holiday = (h[1] ?? '').trim();
    if (/^@SUM\b/.test(t)) {
      item = { no, title: t.replace(/^@SUM\s*/, ''), lines: 0 };
      const s = /^@SUM\s+\[([^\]]*)\]\s*(.*)$/.exec(t);
      if (s) style.push(...headIssues(no, s[1], s[2]));
      return;
    }
    if (!BODY.test(t)) return;
    if (item) item.lines++;
    style.push(...bodyIssues(no, t));
  });
  closeItem();
  for (const d of days) {
    const weekend = d.dow === 0 || d.dow === 6;
    if (weekend && d.holiday === null && d.lines === 0) style.push(`L${d.no}: 토·일의 빈 날은 @HOLIDAY 로 씁니다.`);
    if (!weekend && d.holiday === '') style.push(`L${d.no}: 평일 휴무는 사유를 적습니다(@HOLIDAY 휴가, @HOLIDAY 개천절 등).`);
  }
  return { style, size };
}

export function checkWeekly(md: string): WeeklyCheck {
  const { report, diagnostics } = parseTolerant(md);
  const v = validate(report);
  const at = (i: { line?: number; message: string }) => (i.line ? `L${i.line}: ` : '') + i.message;
  const parseErrors = diagnostics.filter((d) => d.severity === 'error').map(at);
  const validateErrors = v.issues.filter((i) => i.severity === 'error').map(at);
  return {
    days: report.days.length,
    holidays: report.days.filter((d) => d.holiday).length,
    parseErrors,
    validateErrors,
    warnings: v.issues.filter((i) => i.severity === 'warning').map(at),
    ...lineIssues(md),
    pass: parseErrors.length === 0 && validateErrors.length === 0 && report.days.length === 7,
  };
}
