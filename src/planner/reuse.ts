/**
 * 새로 읽은 것을 화면의 것과 견줘 바뀐 것만 바꾼다.
 *
 * 달력·Notion은 읽을 때마다(5분마다 · 켤 때 · [새로 고침]) 목록 전체를 새 객체로 받는다. 그것을 그대로 넣으면 내용이 같아도
 * 배열이 달라져, 그 배열로 계산해 둔 것(분류 · 띠 · 일정 목록 · 바뀐 일정)을 전부 다시 계산한다. 여기서는 같은 항목은 전의 객체를,
 * 모두 같으면 전의 배열을 그대로 돌려준다 — 그러면 다시 계산하지 않고, 바뀐 항목만 새 객체가 된다.
 */

/** 내용이 같은가 — 같은 곳에서 만든 값끼리 견준다(칸의 순서가 같다). 순서가 달라 다르게 나와도 "바뀜"으로 볼 뿐이다 */
export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * `next`의 순서대로, 전과 내용이 같은 항목은 `prev`의 객체를 쓴다. 개수 · 순서 · 내용이 모두 같으면 `prev` 배열 자체를 돌려준다.
 * `keyOf`는 항목을 가리는 이름(같은 이름이 둘이면 뒤의 것과 견준다).
 */
export function keepSame<T>(prev: T[], next: T[], keyOf: (item: T) => string): T[] {
  if (prev === next) return prev;
  const old = new Map<string, T>();
  for (const item of prev) old.set(keyOf(item), item);
  let same = prev.length === next.length;
  const out = next.map((item, i) => {
    const was = old.get(keyOf(item));
    const kept = was !== undefined && sameValue(was, item) ? was : item;
    if (kept !== prev[i]) same = false;
    return kept;
  });
  return same ? prev : out;
}

/** 칸마다 견줘, 모든 칸이 전과 같은 값(같은 객체)이면 `prev`를 돌려준다 — 상태를 바꾸지 않아 화면을 다시 그리지 않는다 */
export function keepObject<T extends object>(prev: T, next: T): T {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<keyof T>;
  for (const k of keys) if (prev[k] !== next[k]) return next;
  return prev;
}
