/**
 * 스타일시트를 CSS로 읽는다 — 테스트가 "이 고르개에 이 선언이 있다"를 볼 때 쓴다.
 *
 * 전에는 CSS 파일을 글자로 읽어 줄 단위로 찾았다(`css.split('\n').find((l) => l.startsWith(…))`).
 * 그러면 규칙을 여러 줄로 풀어 쓰거나 띄어쓰기만 바꿔도 테스트가 깨지고, 반대로 고르개 이름이 바뀌면
 * "없어야 한다"는 확인이 아무것도 보지 않은 채 통과한다. 여기서는 파서(postcss)로 읽어 고르개별 선언을 본다.
 *
 * happy-dom은 스타일시트를 계산하지 않는다 — 화면에 실제로 어떻게 그려지는지는 빌드본을 띄워서 본다(npm run smoke).
 * 이 도우미가 보는 것은 "스타일시트에 무엇이 적혀 있는가"까지다.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import postcss, { type AtRule, type Rule } from 'postcss';

export interface CssRule {
  /** 고르개 하나 — 쉼표로 묶인 규칙은 고르개마다 한 건으로 나눈다 */
  selector: string;
  /** 감싼 @규칙들(`@media (…)` 등) — 없으면 빈 배열 */
  at: string[];
  /** 선언 — 속성 → 값 */
  decls: Record<string, string>;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** 프로젝트 루트 기준 경로의 스타일시트를 읽어 규칙 목록으로 돌려준다 */
export function readCss(file: string): CssRule[] {
  const root = postcss.parse(readFileSync(path.join(process.cwd(), file), 'utf8'));
  const out: CssRule[] = [];
  root.walkRules((rule: Rule) => {
    const at: string[] = [];
    for (let p = rule.parent; p && p.type === 'atrule'; p = p.parent) {
      const a = p as AtRule;
      at.unshift(squash(`@${a.name} ${a.params}`));
    }
    // @keyframes 안의 from/to/50% 는 고르개가 아니다
    if (at.some((a) => a.startsWith('@keyframes'))) return;
    const decls: Record<string, string> = {};
    rule.walkDecls((d) => {
      decls[d.prop] = squash(d.value) + (d.important ? ' !important' : '');
    });
    for (const selector of rule.selectors) out.push({ selector: squash(selector), at, decls });
  });
  return out;
}

/**
 * 그 고르개에 적힌 선언을 모두 모은다(뒤의 규칙이 앞의 것을 덮는다). @규칙 안의 것은 빼고 본다.
 * 그런 고르개가 없으면 던진다 — 이름이 바뀌었을 때 "없어야 한다"는 확인이 조용히 통과하지 않게.
 */
export function declsOf(rules: CssRule[], selector: string): Record<string, string> {
  const want = squash(selector);
  const hit = rules.filter((r) => r.selector === want && r.at.length === 0);
  if (hit.length === 0) throw new Error(`스타일시트에 이 고르개가 없습니다: ${selector}`);
  return Object.assign({}, ...hit.map((r) => r.decls)) as Record<string, string>;
}

/** 고르개가 조건에 맞는 규칙들 */
export function rulesWhere(rules: CssRule[], test: (selector: string) => boolean): CssRule[] {
  return rules.filter((r) => test(r.selector));
}

/** 그 @규칙(앞부분 일치) 안에 적힌 규칙들 */
export function rulesInside(rules: CssRule[], atPrefix: string): CssRule[] {
  return rules.filter((r) => r.at.some((a) => a.startsWith(atPrefix)));
}
