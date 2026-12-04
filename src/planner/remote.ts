/**
 * 달력·Notion에 무엇을 읽어 달라고 할지 — 화면(usePlanner)과 main의 "켤 때 미리 읽기"가 같은 요청을 만들게 한 곳에 둔다.
 * 요청이 조금이라도 다르면 main의 기억(5분)에서 서로를 찾지 못해, 미리 읽어 둔 것을 화면이 쓰지 못하고 다시 부른다.
 */
import { addDays, mondayOf } from './dates';
import { DEFAULT_NOTION } from './ops';
import { sourcesToRead } from './sources/notion';
import type { CalendarEventsRequest, NotionRecentRequest, PlannerSettings } from './types';

/** 달력을 읽는 범위 — 지난주 월요일(지난 일정 → 일지)부터 4주 뒤까지 */
export const PAST_DAYS = 7;
export const AHEAD_DAYS = 28;

/** 읽을 일정 — 설정에서 고른 달력 + (켜 두었고 목록을 읽을 수 있으면) 구독 중인 공휴일 달력 */
export function calendarRequest(settings: Pick<PlannerSettings, 'calendars' | 'holidays'>, day: string, canList: boolean): CalendarEventsRequest {
  return { from: addDays(mondayOf(day), -PAST_DAYS), to: addDays(day, AHEAD_DAYS), calendars: settings.calendars, holidays: settings.holidays && canList };
}

/** Notion을 보이는 범위 — 지난 주 월요일부터 오늘까지(띠의 지난 주 줄과 같다) */
export const notionFrom = (today: string): string => addDays(mondayOf(today), -7);

/** 읽을 Notion 페이지 — 홈에 보일 DB와 회의록 DB에서 그 범위 안에 고친 것. 고른 DB가 없으면 null */
export function notionRequest(settings: Pick<PlannerSettings, 'notion'>, day: string): NotionRecentRequest | null {
  const want = settings.notion ?? DEFAULT_NOTION;
  const sources = sourcesToRead(want);
  if (sources.length === 0) return null;
  return { sources, since: new Date(`${notionFrom(day)}T00:00:00`).toISOString(), loose: want.loose };
}
