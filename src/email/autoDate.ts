/**
 * 손대지 않은 날짜 칸은 오늘을 따라간다 (v0.34.2).
 *
 * 서식에서 기본값이 오늘인 날짜 칸(기술 문의의 요청일자)은 글을 쓰는 날의 날짜여야 한다.
 * 전에는 새 글을 만들 때 한 번만 채웠다 — 남아 있던 글에 이어 쓰면(다시 켠 앱·[서술 → 문의]) 옛 날짜가 그대로 나갔다.
 * 그래서 글에 "아직 손대지 않은 날짜 칸"을 적어 두고(`autoDates`), 글을 읽을 때·창으로 돌아올 때·칸을 고칠 때 오늘로 맞춘다.
 * 손으로 고른 날짜는 그대로 둔다(그 칸은 `autoDates`에서 빠진다). [오늘로]를 누르면 다시 따라간다.
 */
import { todayIso } from '../lib/dates';
import { todayDateKeys } from './templates';
import type { EmailDocState } from './types';

/** 이 칸이 지금 오늘을 따라가는가 */
export function followsToday(doc: Pick<EmailDocState, 'autoDates'>, key: string): boolean {
  return doc.autoDates?.includes(key) ?? false;
}

/**
 * 따라가는 날짜 칸을 오늘로 맞춘 글. 바꿀 것이 없으면 받은 글을 그대로 돌려준다(같은 객체 — 다시 그리지 않는다).
 * 서식을 아직 모르면(나중에 실리는 팀·개인 서식) 그대로 둔다.
 *
 * 표시가 없는 글(이 표시가 생기기 전에 저장된 것)은 날짜가 앞날이 아니면 손대지 않은 것으로 본다 —
 * 채워 넣던 값은 늘 그날이거나 그 앞날이었고, 손으로 고른 것인지 가를 기록이 없다.
 */
export function followToday(
  doc: EmailDocState,
  keys: string[] | null = todayDateKeys(doc.templateId),
  today: string = todayIso(),
): EmailDocState {
  if (!keys) return doc;
  const auto = doc.autoDates
    ? doc.autoDates.filter((k) => keys.includes(k))
    : keys.filter((k) => !((doc.fieldValues[k] ?? '') > today));
  let values = doc.fieldValues;
  for (const k of auto) {
    if (values[k] !== today) values = { ...values, [k]: today };
  }
  const sameAuto = !!doc.autoDates && doc.autoDates.length === auto.length && doc.autoDates.every((k, i) => k === auto[i]);
  if (values === doc.fieldValues && sameAuto) return doc;
  return { ...doc, fieldValues: values, autoDates: auto };
}

/** 칸 하나를 손으로 고친 글 — 따라가던 날짜 칸이면 그 날짜로 고정한다 */
export function withField(doc: EmailDocState, key: string, value: string): EmailDocState {
  const next: EmailDocState = { ...doc, fieldValues: { ...doc.fieldValues, [key]: value } };
  if (followsToday(doc, key)) next.autoDates = doc.autoDates!.filter((k) => k !== key);
  return next;
}

/** 날짜 칸 하나를 다시 오늘을 따라가게 한 글 ([오늘로]) — 서식에서 오늘이 기본값인 칸만 */
export function withTodayFollowed(
  doc: EmailDocState,
  key: string,
  keys: string[] | null = todayDateKeys(doc.templateId),
  today: string = todayIso(),
): EmailDocState {
  if (!keys?.includes(key)) return doc;
  const base = followToday(doc, keys, today); // 표시가 없던 글이면 여기서 먼저 정해진다
  const auto = base.autoDates ?? [];
  return {
    ...base,
    fieldValues: { ...base.fieldValues, [key]: today },
    autoDates: auto.includes(key) ? auto : [...auto, key],
  };
}
