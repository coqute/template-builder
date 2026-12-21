/**
 * 문의 → 확인 절차 고르기 — 한 건의 글(사안 제목 · 일지에 적힌 글 · 이슈가 시작된 메일)을 확인 절차의 유형 목록에 대 보고
 * 회신을 준비할 때 펴 볼 유형 하나를 고른다. 맞는 것이 없으면 "없음"으로 답하게 한다.
 *
 * 낱말 점수(src/manual/match.ts)는 낱말이 겹치는 것만 본다 — 같은 뜻을 다른 말로 적은 문의는 가리지 못한다.
 * 뜻으로 가리는 일을 여기서 한다. 단추를 누른 때에만 요청한다(다른 AI 기능과 같다).
 *
 * - 유형 목록은 매뉴얼 파일에서 만든다(이 파일에는 제품 · 기능 이름이 없다). 유형마다 번호를 붙여 보내고 번호로 받는다 —
 *   제목 글자를 돌려받으면 한 글자만 달라도 찾지 못한다.
 * - 메일은 main이 거르는 도구(sanitizer)를 거친 글만 싣는다. 내가 쓴 글(일지)은 앱이 이름 · 주소 · 키를 가려 보낸다.
 * - 고른 까닭(why)은 화면에만 보인다. 일지에 적지 않는다.
 */
import type { AiCompleteRequest, AiModelId } from '../../electron/ai-types';
import { site } from '../core/site-config';
import { typeLabel, type ProcType } from '../manual/match';
import type { MailMessage } from '../planner/types';
import { Masker } from './mask';
import { aiMeta, type AiMeta, type OkResult } from './result';
import { mailText, personNames } from './taskLog';
import { aiRequest } from './tasks';
import { maskNames, titledNames } from './worklogAi';

/** 맞는 유형이 없을 때의 답 */
const NONE = 'none';
/** 메일은 이만큼만 — 첫 메일(원 문의)과 최근 메일이면 유형을 가리는 데 충분하다 */
const MAIL_MAX_CHARS = 8000;
/** 일지에 적힌 글은 이만큼만 — 길게 이어진 건은 앞(문의가 들어온 때)이 유형을 말해 준다 */
const LOG_MAX_CHARS = 6000;

const idOf = (i: number) => `T${i + 1}`;

/** 갈리는 조건만 — `조건 → 조치`에서 왼쪽 */
const condition = (branch: string): string => branch.split(/\s*(?:→|->)\s*/)[0].trim();

/** 유형 목록 — 번호 · 솔루션 · 제목 · 먼저 확인할 것 · 갈리는 조건 · 흔한 원인 */
export function procCatalog(types: readonly ProcType[]): string {
  return types
    .map((t, i) => {
      const rows = [`${idOf(i)} | ${t.solution} | ${typeLabel(t.type)}`];
      if (t.alias.length) rows.push(`  문의에 나오는 말: ${t.alias.join(' · ')}`);
      if (t.core.look) rows.push(`  확인: ${t.core.look}`);
      const cond = t.core.branches.map(condition).filter(Boolean);
      if (cond.length) rows.push(`  갈림: ${cond.join(' / ')}`);
      if (t.core.cause) rows.push(`  원인: ${t.core.cause}`);
      return rows.join('\n');
    })
    .join('\n');
}

/** 고르기의 지침 — 유형 목록을 함께 싣는다(목록은 매뉴얼이 바뀔 때만 달라진다) */
export function procPickSystem(types: readonly ProcType[], company = site().company): string {
  return `당신은 ${company} 기술지원 엔지니어가 고객 문의에 회신하기 전에 펴 볼 확인 절차를 골라 주는 사람이다. <확인 절차>에는 문의 유형마다 번호 | 솔루션 | 유형 제목과, 먼저 확인할 것 · 갈리는 조건 · 흔한 원인이 적혀 있다. 엔지니어는 고른 유형의 절차를 보며 무엇을 먼저 확인하고 고객에게 무엇을 물을지 정한다. 그래서 틀린 유형을 고르면 엉뚱한 것을 확인하게 된다 — 가까워 보이는 것을 억지로 고르는 것보다 "없음"이 낫다.

받는 것
- <문의>: 사안 제목, 일지에 적힌 글(엔지니어가 적은 것), 이슈가 시작된 메일(있을 때). 메일에서 [상대]가 고객, [나]가 엔지니어다.

고르는 기준
- 고객이 겪는 증상이나 묻는 것이 유형의 제목 · 확인할 것 · 원인과 맞아야 한다. 솔루션이 같다는 것만으로는 고르지 않는다.
- 문의에 제품 · 에이전트 종류가 적혀 있으면 그 솔루션의 유형에서 고른다. 증상이 비슷해도 다른 솔루션의 유형은 아니다. 적혀 있지 않으면 증상으로 고른다.
- 한 건에 문의가 여럿이면 회신에 가장 많은 확인이 필요한 것을 pick으로, 다음 것을 second로 한다.
- 문의가 아니라 작업(설치 · 패치 · 구축 · 정기 점검 · 회의 · 자료 전달)이거나 맞는 유형이 없으면 pick을 "${NONE}"으로 한다.
- second에는 그다음으로 가까운 유형 하나를 적는다. 없으면 "${NONE}". pick과 같은 번호를 적지 않는다.
- why는 한 문장이다: 문의의 어떤 말이 그 유형의 어떤 줄과 맞는지. pick이 "${NONE}"이면 왜 맞는 것이 없는지.
- ⟦P1⟧ · ⟦IP1⟧ · [IP주소] · [사용자] 같은 표시는 가려 둔 이름과 값이다. why에 옮겨 적지 않는다.

<확인 절차>
${procCatalog(types)}
</확인 절차>`;
}

export function procPickSchema(count: number) {
  const ids = [NONE, ...Array.from({ length: count }, (_x, i) => idOf(i))];
  return {
    type: 'object',
    additionalProperties: false,
    required: ['pick', 'second', 'why'],
    properties: { pick: { type: 'string', enum: ids }, second: { type: 'string', enum: ids }, why: { type: 'string' } },
  } as const;
}

/** 이슈가 시작된 메일 — main이 거르는 도구를 거쳐 준 것 */
export interface ProcPickMail {
  subject: string;
  messages: MailMessage[];
  sanitized: true;
}

export interface ProcPickInput {
  /** 사안 제목 */
  title: string;
  /** 요청자 · 채널 — 이름은 가려 보낸다 */
  who: readonly string[];
  channel: string;
  /** 일지에 적힌 글 — 날짜순 */
  logs: ReadonlyArray<{ date: string; text: string }>;
  mail: ProcPickMail | null;
  myName: string;
}

export interface ProcPickPlan {
  request: AiCompleteRequest;
  masker: Masker;
  /** 보낸 유형 목록 — 번호는 이 순서다 */
  types: readonly ProcType[];
  /** 메일이나 일지가 길어 일부만 보냈다 */
  cut: boolean;
}

/** 일지 글을 앞에서부터 한도까지 — 넘으면 뒤(최근 기록)를 줄인다 */
function logText(logs: ProcPickInput['logs'], hide: (s: string) => string): { text: string; cut: boolean } {
  const blocks = logs.map((l) => `[${l.date} 일지]\n${hide(l.text.trim())}`);
  const out: string[] = [];
  let total = 0;
  for (const b of blocks) {
    if (total + b.length > LOG_MAX_CHARS) {
      if (out.length === 0) out.push(`${b.slice(0, LOG_MAX_CHARS)}\n[뒤는 길어 생략]`);
      return { text: out.join('\n\n'), cut: true };
    }
    out.push(b);
    total += b.length;
  }
  return { text: out.join('\n\n'), cut: false };
}

/** 보낼 것이 없으면 null — 유형이 없거나 사안 제목이 비었다 */
export function planProcPick(input: ProcPickInput, types: readonly ProcType[], model: AiModelId): ProcPickPlan | null {
  const title = input.title.trim();
  if (!types.length || !title) return null;
  // 걸러졌다는 표시가 없는 메일은 싣지 않는다
  const mail = input.mail?.sanitized === true && input.mail.messages.length > 0 ? input.mail : null;
  const masker = new Masker();
  const allText = [title, ...input.logs.map((l) => l.text), ...(mail ? mail.messages.map((m) => m.body) : [])].join('\n');
  const names = [...input.who, input.myName, ...(mail ? personNames(mail.messages) : []), ...titledNames(allText)].flatMap((n) => n.split(/\s*[,·]\s*/));
  const hide = (s: string) => masker.mask(maskNames(s, names, masker));
  const parts: string[] = ['<문의>', `사안: ${hide(title)}`];
  if (input.channel.trim()) parts.push(`들어온 길: ${input.channel.trim()}`);
  const logs = logText(input.logs, hide);
  if (logs.text) parts.push('', logs.text);
  let cut = logs.cut;
  if (mail) {
    const body = mailText(mail.messages, hide, MAIL_MAX_CHARS);
    cut = cut || body.cut;
    parts.push('', `[메일] ${hide(mail.subject)}`, body.text);
  }
  parts.push('</문의>', '', '이 문의에 회신하기 전에 펴 볼 확인 절차의 유형을 골라 JSON으로 돌려줘.');
  const user = parts.join('\n');
  return { request: aiRequest('procPick', { model, system: procPickSystem(types), user, schema: procPickSchema(types.length), size: 0 }), masker, types, cut };
}

export interface ProcPickResult extends AiMeta {
  /** 고른 유형 — 맞는 것이 없다고 답했으면 null */
  pick: ProcType | null;
  /** 그다음으로 가까운 유형 */
  second: ProcType | null;
  /** 고른 까닭 한 문장 */
  why: string;
  /** 글이 길어 일부만 보냈다 */
  cut: boolean;
}

/** 응답 → 고른 유형. 보낸 적 없는 번호가 오면 던진다(스키마가 막지만 한 번 더 본다) */
export function readProcPick(plan: ProcPickPlan, res: OkResult): ProcPickResult {
  const o = res.json as { pick?: unknown; second?: unknown; why?: unknown } | null;
  if (!o || typeof o.pick !== 'string' || typeof o.second !== 'string' || typeof o.why !== 'string') throw new Error('응답 형식이 예상과 다릅니다.');
  const at = (id: string): ProcType | null => {
    if (id === NONE) return null;
    const m = /^T(\d+)$/.exec(id);
    const t = m ? plan.types[Number(m[1]) - 1] : undefined;
    if (!t) throw new Error('응답이 보낸 적 없는 유형을 가리킵니다.');
    return t;
  };
  const pick = at(o.pick);
  const second = at(o.second);
  return { pick, second: second && second !== pick ? second : null, why: plan.masker.unmask(o.why.trim()), cut: plan.cut, ...aiMeta(res, plan.masker) };
}
