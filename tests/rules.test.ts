/**
 * 규칙 묶음(src/rules) — 규칙에 적힌 예가 그 규칙의 검사와 어긋나지 않는지 본다.
 * 글의 낱말을 고정하지 않는다: 규칙을 고치면 예도 함께 고치고, 여기는 그대로 돈다.
 */
import { describe, expect, it } from 'vitest';
import { blockSystem, titledNames } from '../src/ai/worklogAi';
import { AI_TASKS, rulesFor, type AiTaskId } from '../src/ai/tasks';
import { composeSystem } from '../src/ai/emailCompose';
import { procPickSystem } from '../src/ai/procPick';
import { taskLogSystem } from '../src/ai/taskLog';
import { weeklySystem } from '../src/ai/weeklyTidy';
import { getTemplate } from '../src/email/templates';
import { SAMPLE_MANUAL } from '../src/manual/api';
import { procTypes } from '../src/manual/match';
import { parseManual } from '../src/manual/parse';
import { checkDraft, EXAMPLE_DRAFTS, exampleWeek, headOf, renderCase, renderRules, RULES, rulesVersion, type CaseDraft, type Rule } from '../src/rules';
import { checkWeekly } from '../src/rules/weeklyCheck';
import { parseWorklog } from '../src/worklog/format';

const CTX = { names: ['홍길동', '김철수'] };
const tested = RULES.filter((r): r is Rule => !!(r.check || r.fix));
/** 규칙 하나를 한 줄에 댄 결과 — 고쳤거나 까닭이 나오면 걸린 것 */
const caught = (r: Rule, line: string): boolean => (r.fix ? r.fix(line, CTX) !== line : false) || !!r.check?.(line, CTX);

describe('규칙마다', () => {
  it('id는 하나뿐이고 범위로 시작한다', () => {
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length);
    for (const r of RULES) expect(r.id.startsWith(`${r.scope}.`), r.id).toBe(true);
  });

  it.each(tested.map((r) => [r.id, r] as const))('%s — 좋은 예는 그대로 지나가고, 쓰지 않는 예는 걸린다', (_id, r) => {
    for (const line of r.good ?? []) expect(caught(r, line), `좋은 예: ${line}`).toBe(false);
    for (const line of r.bad ?? []) expect(caught(r, line), `쓰지 않는 예: ${line}`).toBe(true);
    // 검사가 있는 규칙에는 검사를 재는 예가 있어야 한다
    expect((r.bad ?? []).length, r.id).toBeGreaterThan(0);
  });

  it('고치는 규칙은 두 번 대도 같다', () => {
    for (const r of tested) {
      if (!r.fix) continue;
      for (const line of r.bad ?? []) {
        const once = r.fix(line, CTX);
        expect(r.fix(once, CTX), r.id).toBe(once);
      }
    }
  });

  it('좋은 예는 다른 규칙에도 걸리지 않는다 — 규칙끼리 부딪치지 않는다', () => {
    for (const r of tested) {
      for (const line of r.good ?? []) {
        for (const other of tested) {
          if (other.scope !== r.scope || !other.lines?.some((k) => r.lines?.includes(k))) continue;
          expect(caught(other, line), `${r.id}의 좋은 예가 ${other.id}에 걸림: ${line}`).toBe(false);
        }
      }
    }
  });
});

describe('초안', () => {
  it.each(EXAMPLE_DRAFTS.map((d) => [d.title, d] as const))('본보기 "%s" — 규칙에 걸리지 않고, 만든 글을 다시 읽으면 같은 구조다', (_title, example) => {
    const { draft, findings } = checkDraft(example);
    expect(findings).toEqual([]);
    expect(draft).toEqual(example);
    const block = parseWorklog(renderCase(draft)).blocks[0];
    expect(block.title).toBe(example.title);
    expect(!!block.calendar).toBe(!!example.calendar);
    expect(block.source?.names ?? []).toEqual(example.who ?? []);
    expect(block.notes.map((n) => n.text)).toEqual(example.notes);
    expect(block.acts.map((a) => ({ text: a.text, facts: a.facts.map((f) => ({ text: f.text, details: f.details.map((d) => d.text) })) }))).toEqual(example.acts);
    expect(renderCase(draft).endsWith(example.deliverables[0]?.raw ?? '')).toBe(true);
  });

  it('이어지는 사안의 줄은 지난 제목 그대로 — 지난 일지에 남은 경위 꼬리는 뗀다', () => {
    const source = '홍길동/메일';
    for (const title of ['수집 누락 원인 문의', '수집 누락 원인 문의 (11/18 문의 후속)', '수집 누락 원인 문의 (후속)', '수집 누락 원인 문의 (11/18 접수)']) {
      expect(headOf({ case: { title, source } }), title).toBe('■ (홍길동/메일) 수집 누락 원인 문의');
    }
    expect(headOf({ case: { title: '접속 오류 문의 (본사)', source: '', client: '다솜라이프' } })).toBe('■ [다솜라이프] 접속 오류 문의 (본사)');
  });

  it('사안의 요청자가 말한 사람으로 붙은 꼬리는 걸리고, 값이 든 괄호는 지나간다', () => {
    const draft = (text: string): CaseDraft => ({ case: { title: '반입 방법 문의', source: '홍길동/메일' }, notes: [], acts: [{ text: '반입 방법 확인', facts: [{ text, details: [] }] }], deliverables: [] });
    expect(checkDraft(draft('USB 반입 가능 (홍길동)')).findings.map((f) => [f.rule, f.action])).toEqual([['worklog.no-speaker-tail', 'reject']]);
    expect(checkDraft(draft('패치 파일 전달 (v2.9.13)')).findings).toEqual([]);
  });
});

describe('쓰는 곳', () => {
  const systems: Record<AiTaskId, string> = { block: blockSystem(), taskLog: taskLogSystem(), weekly: weeklySystem(), compose: composeSystem(getTemplate('tech-inquiry', { company: '예시IT', name: '김테스트', title: '', phone: '' } as never)!, ''), procPick: procPickSystem(procTypes(SAMPLE_MANUAL.map((f) => parseManual(f.name, f.text)))) };

  it('글을 쓰는 네 가지 요청은 모두 이 규칙 글을 그대로 싣는다 (고르기만 하는 일은 싣지 않는다)', () => {
    expect((Object.keys(AI_TASKS) as AiTaskId[]).filter((id) => !AI_TASKS[id].scope)).toEqual(['procPick']);
    expect(rulesFor('procPick')).toBe('');
    for (const id of (Object.keys(AI_TASKS) as AiTaskId[]).filter((x) => AI_TASKS[x].scope)) {
      expect(rulesFor(id).length, id).toBeGreaterThan(100);
      expect(systems[id].includes(rulesFor(id)), id).toBe(true);
    }
  });

  it('도구에만 있는 규칙(묻기·폴더·case)은 API 지침에 나가지 않는다', () => {
    for (const r of RULES.filter((x) => x.only === 'tool')) {
      const say = typeof r.say === 'string' ? r.say : r.say({ src: '근거', ask: '완료 보고', to: 'tool' });
      for (const [id, system] of Object.entries(systems)) expect(system.includes(say), `${r.id} → ${id}`).toBe(false);
    }
    for (const system of Object.values(systems)) expect(system).not.toContain('planner_');
  });

  it('지침에 실제 사람으로 보일 이름이 없다', () => {
    for (const [id, system] of Object.entries(systems)) expect(titledNames(system), id).toEqual([]);
  });

  it('판 번호는 날짜와 글의 표시로 되어 있다', () => {
    expect(rulesVersion()).toMatch(/^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/);
    expect(renderRules('worklog')).not.toBe(renderRules('weekly'));
  });
});

describe('주간보고 검사', () => {
  const week = (body: string) => {
    const days = ['16(월)', '17(화)', '18(수)', '19(목)', '20(금)', '21(토)', '22(일)'].map((d, i) => `# 2026-11-${d}\n${i === 0 ? `@LOC 본사\n@CUS AB Z+\n@SUM [AB Z+] 수집 서버 점검\n${body}` : i > 4 ? '@HOLIDAY' : ''}`);
    return `@PREV 2026-11-09 ~ 2026-11-15\n@CURRENT 2026-11-16 ~ 2026-11-22\n@AUTHOR 김테스트\n\n${days.join('\n\n')}\n`;
  };

  it('본보기 한 주는 오류도 경고도 지적도 없다', () => {
    expect(checkWeekly(exampleWeek())).toMatchObject({ days: 7, pass: true, parseErrors: [], validateErrors: [], warnings: [], style: [], size: [] });
  });

  it('규칙에 맞는 보고는 표기 지적이 없고, 어긋난 줄은 통과를 막지 않고 알린다', () => {
    const good = checkWeekly(week('- 수집 서버 2대 점검'));
    expect(good).toMatchObject({ days: 7, pass: true, style: [], size: [] });
    const bad = checkWeekly(week('- 조치 방법 고객 안내 완료\n- 제조사지원 회신 대기'));
    expect(bad.pass).toBe(true);
    expect(bad.style.length).toBeGreaterThanOrEqual(2);
    expect(checkWeekly(week(Array.from({ length: 8 }, (_x, i) => `- 점검 ${i + 1}`).join('\n'))).size).toHaveLength(1);
  });
});
