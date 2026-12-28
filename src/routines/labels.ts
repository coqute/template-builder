/** 루틴의 상태와 시각을 화면의 말로 */
import type { Health, RoutineView } from './model';

const p2 = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => Math.round(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86_400_000);
const DOW = ['일', '월', '화', '수', '목', '금', '토'];

/** `오늘 09:04` · `어제 17:25` · `내일 09:00` · `11/23(월) 09:02` */
export function whenLabel(at: Date | string, now: Date): string {
  const d = new Date(at);
  const diff = dayOf(d) - dayOf(now);
  const day = diff === 0 ? '오늘' : diff === -1 ? '어제' : diff === 1 ? '내일' : `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`;
  return `${day} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

export const isSameDay = (a: Date | string, b: Date): boolean => dayOf(new Date(a)) === dayOf(b);

export const HEALTH_LABEL: Record<Health, string> = {
  off: '꺼 둠',
  none: '아직 기록 없음',
  running: '실행 중',
  stopped: '중간에 멈춤',
  missed: '돌지 않음',
  ok: '정상',
  partial: '일부만 함',
  failed: '실패',
};

/** 살펴봐야 하는 상태 — 붉게 보인다 */
export const isTrouble = (h: Health): boolean => h === 'stopped' || h === 'missed' || h === 'failed';

/** 홈에 보일 한 줄 */
export function troubleText(v: RoutineView, now: Date): string {
  const name = v.info.name;
  if (v.health === 'missed' && v.missed) return `${name} — ${whenLabel(v.missed, now)}에 돌지 않았습니다. Claude 앱이 켜져 있는지 확인하세요.`;
  if (v.health === 'stopped' && v.last) return `${name} — ${whenLabel(v.last.startedAt, now)}에 시작했지만 끝내지 못했습니다.`;
  return `${name} — ${v.last?.headline || '실패했습니다.'}`;
}
