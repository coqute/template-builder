/**
 * 새로 읽은 것을 화면의 것과 견줘 바뀐 것만 바꾼다 (src/planner/reuse.ts, v0.34.4).
 * 값은 모두 합성이다.
 */
import { describe, expect, it } from 'vitest';
import { keepObject, keepSame, sameValue } from '../src/planner/reuse';

interface Row {
  id: string;
  title: string;
  tags?: string[];
}
const id = (r: Row) => r.id;
const rows = (): Row[] => [
  { id: 'a', title: '주간 미팅' },
  { id: 'b', title: '분기 점검', tags: ['현장'] },
  { id: 'c', title: '교육' },
];

describe('keepSame — 같은 항목은 전의 객체를, 모두 같으면 전의 배열을', () => {
  it('내용이 모두 같으면(새 객체로 왔어도) 전의 배열 자체를 돌려준다', () => {
    const prev = rows();
    expect(keepSame(prev, rows(), id)).toBe(prev);
    expect(keepSame(prev, prev, id)).toBe(prev);
    const none: Row[] = [];
    expect(keepSame(none, [], id)).toBe(none);
  });

  it('하나가 바뀌면 그 항목만 새 객체이고 나머지는 전의 객체다', () => {
    const prev = rows();
    const next = rows();
    next[1] = { id: 'b', title: '분기 점검', tags: ['현장', '원격'] };
    const out = keepSame(prev, next, id);
    expect(out).not.toBe(prev);
    expect(out[0]).toBe(prev[0]);
    expect(out[1]).toBe(next[1]);
    expect(out[2]).toBe(prev[2]);
  });

  it('더해지거나 빠지면 새 배열이고, 남은 항목은 전의 객체다', () => {
    const prev = rows();
    const added = keepSame(prev, [...rows(), { id: 'd', title: '새 일정' }], id);
    expect(added).toHaveLength(4);
    expect(added.slice(0, 3).every((r, i) => r === prev[i])).toBe(true);
    const removed = keepSame(prev, [rows()[0]!, rows()[2]!], id);
    expect(removed).toHaveLength(2);
    expect(removed[0]).toBe(prev[0]);
    expect(removed[1]).toBe(prev[2]);
  });

  it('순서가 바뀌면 새 순서를 따른다 — 항목은 전의 객체 그대로', () => {
    const prev = rows();
    const out = keepSame(prev, [rows()[2]!, rows()[0]!, rows()[1]!], id);
    expect(out).not.toBe(prev);
    expect(out.map(id)).toEqual(['c', 'a', 'b']);
    expect(out[0]).toBe(prev[2]);
  });

  it('글자 목록에도 쓴다', () => {
    const prev = ['primary', 'team'];
    expect(keepSame(prev, ['primary', 'team'], (x) => x)).toBe(prev);
    expect(keepSame(prev, ['primary'], (x) => x)).toEqual(['primary']);
  });
});

describe('keepObject · sameValue', () => {
  it('모든 칸이 전과 같은 값이면 전의 객체를, 한 칸이라도 다르면 새 객체를 돌려준다', () => {
    const list = rows();
    const prev = { list, readAt: 1000, error: null as string | null };
    expect(keepObject(prev, { list, readAt: 1000, error: null })).toBe(prev);
    const later = { list, readAt: 2000, error: null };
    expect(keepObject(prev, later)).toBe(later);
    expect(keepObject(prev, { list: rows(), readAt: 1000, error: null })).not.toBe(prev); // 배열이 다른 객체면 다른 것으로 본다
  });

  it('내용으로 견준다 — null과 값, 칸 하나의 차이를 가린다', () => {
    expect(sameValue({ connected: true, canWrite: false }, { connected: true, canWrite: false })).toBe(true);
    expect(sameValue({ connected: true, canWrite: false }, { connected: true, canWrite: true })).toBe(false);
    expect(sameValue(null, { connected: true })).toBe(false);
    expect(sameValue(null, null)).toBe(true);
  });
});
