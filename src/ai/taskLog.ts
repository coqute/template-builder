/**
 * 할 일 메모 → 작업일지 후속 블록 — 할 일을 처리하고 남긴 짧은 메모를, 그 사안의 이전 일지 블록과 주고받은 메일에 대조해
 * 오늘 일지에 덧붙일 블록(▶ - >)으로 정리한다. 전에는 "▶ 처리 완료" 한 줄만 적었다(v0.29.0).
 *
 * - 형식과 문체의 규칙은 대화 → 블록(worklogAi.ts)과 같다 — 둘 다 src/rules를 쓴다.
 * - 사안 줄(■)은 앱이 정한다(이어지는 사안이면 지난 제목 그대로). 모델은 그 아래 줄만 쓴다.
 * - 메일은 main이 거르는 도구(sanitizer)를 거친 글만 준다 — `sanitized` 표시가 없는 글은 보내지 않는다.
 *   걸러진 값의 표식(`[IP주소]`·`[사용자]` 등)은 일지에 옮겨 적지 않게 하고, 들어오면 경고한다(일일 루틴과 같은 규칙).
 * - 메모·이전 기록(내가 쓴 글)과 메일의 사람 이름·URL은 앱이 자리표시로 가려 보내고 돌아온 글에서 되살린다.
 */
import type { AiCompleteRequest, AiModelId } from '../../electron/ai-types';
import { site } from '../core/site-config';
import { lineStatus } from '../planner/status';
import type { MailMessage } from '../planner/types';
import { draftLines, DRAFT_BODY_SCHEMA, headOf, isDraftBody, renderCase, type CaseDraft, type HeadDraft } from '../rules';
import { plainNames } from '../rules/words';
import { Masker } from './mask';
import { aiMeta, settleDraft, type AiMeta, type OkResult } from './result';
import { aiRequest, rulesFor } from './tasks';
import { maskNames, titledNames } from './worklogAi';

/** 메일을 이만큼만 보낸다 — 넘으면 첫 메일과 최근 메일 위주로 */
const MAIL_MAX_CHARS = 24_000;

/** 할 일 → 일지의 지침 — 규칙은 src/rules에 있고, 여기에는 이 일에만 있는 설명(받는 것·대조)만 둔다 */
export function taskLogSystem(company = site().company): string {
  return `당신은 ${company} 기술지원 엔지니어의 작업일지를 정리하는 편집자다. 엔지니어(나)가 할 일 하나를 처리하고 남긴 짧은 메모를, 그 일의 근거 자료(전에 작업일지에 적어 둔 사안 블록, 주고받은 메일)와 대조해 오늘 작업일지에 덧붙일 블록으로 정리한다. 작업일지는 나중에 주간보고와 지식베이스의 근거가 되는 1차 기록이다.

받는 것
- <메모>: 엔지니어가 직접 적은 것 — 이번에 한 일의 중심이다. 짧고 줄임말이 많다.
- <이전 기록>: 같은 사안이 전에 작업일지에 적힌 블록(날짜별). 이미 기록된 일이다.
- <메일>: 그 사안으로 주고받은 메일(오래된 것부터). [나]는 엔지니어가 보낸 메일, [상대]는 받은 메일이다.

사안 줄(■)은 앱이 정해 붙인다 — 그 아래 줄과 summary만 돌려준다. summary는 오늘 한 일을 담는다.

대조
- acts에는 이전 기록 뒤에 한 일만 쓴다. 메모에 적힌 일을 중심으로, 메일에서 [나]가 보낸 문의·회신·안내·자료 전달을 한 일로 쓴다. 이전 기록에 이미 있는 일·사실은 되풀이하지 않고, 이전 기록의 옛 표기(" — 안내 완료" 같은 꼬리)를 따라 쓰지 않는다.
- 메모와 메일이 같은 일을 가리키면 하나로 쓴다 — 메모의 줄임말에 메일·이전 기록의 정확한 이름·버전·수치를 채운다.
- 메모에는 있는데 메일·이전 기록에 없는 일은 메모 그대로 쓴다. 엔지니어가 직접 적은 것이므로 사실로 본다.
- 메모와 메일이 어긋나면(메모는 "적용 완료"인데 메일은 "적용 예정") 지어 맞추지 말고 메모대로 쓰고, 어긋난 점을 questions에 쓴다.
- 메일이 이 할 일과 다른 사안으로 보이면 메일의 내용을 쓰지 말고 questions에 그렇게 쓴다.
- deliverables의 원문은 메모나 [나]의 메일에 있는 것만 쓴다.
- 상태가 "끝냄"이면 마지막 ▶ 묶음의 끝 줄을 무엇으로 끝났는지 드러나는 낱말로 끝낸다 — 알린 것이면 "… 안내"·"… 전달"·"… 회신", 작업이면 "… 적용 완료"·"… 해소". 메모·메일로 무엇이 끝났는지 알 수 없으면 지어 쓰지 않는다.
- 메모가 비어 있고 메일·이전 기록으로도 이번에 한 일을 알 수 없으면 acts를 비운다.

${rulesFor('taskLog')}

questions: 사람이 직접 확인해야 할 점(메모와 메일이 어긋난 곳, 수행 여부가 불분명한 곳)만 짧게. 없으면 빈 배열.`;
}

export const TASKLOG_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'notes', 'acts', 'deliverables', 'questions'],
  properties: { summary: { type: 'string' }, ...DRAFT_BODY_SCHEMA, questions: { type: 'array', items: { type: 'string' } } },
} as const;

/** 고른 메일 스레드 — main이 거르는 도구를 거쳐 준 것 */
export interface TaskLogMail {
  subject: string;
  messages: MailMessage[];
  sanitized: true;
}

export interface TaskLogInput {
  today: string;
  /** 할 일 제목 */
  title: string;
  /** 끝낸 할 일인가 */
  done: boolean;
  /** 사안 줄 — 앱이 정한다: 이어지는 사안(case)이거나 새 사안(title) */
  head: HeadDraft;
  memo: string;
  /** 같은 사안의 이전 일지 블록 — 날짜순. 없으면 [] */
  cases: ReadonlyArray<{ date: string; text: string }>;
  /** 고른 메일 — 없으면 null */
  mail: TaskLogMail | null;
  myName: string;
  /** 가릴 이름 — 할 일의 요청자, 일지의 요청자 */
  knownNames: readonly string[];
}

export interface TaskLogPlan {
  request: AiCompleteRequest;
  masker: Masker;
  /** 보낸 글 전체(가린 뒤) — 돌아온 글에 새로 생긴 숫자·자리표시를 찾는 데 쓴다 */
  sentText: string;
  input: TaskLogInput;
  /** 메일이 길어 일부만 보냈다 */
  mailCut: boolean;
}

/** `"홍길동 책임" <[사용자]@abz.example>` → 이름 부분 `홍길동 책임` (이름이 없으면 '') */
function headerName(addr: string): string {
  const m = /^\s*"?([^"<]*?)"?\s*<[^>]*>\s*$/.exec(addr);
  return (m ? m[1] : /@/.test(addr) ? '' : addr).trim();
}

/** 머리글의 이름 가운데 사람 이름으로 보이는 것 — 한글 2~4자(호칭을 뗀 뒤) 또는 `First Last`. 팀·그룹 이름("제조사 지원")은 가리지 않는다 */
function personNames(messages: readonly MailMessage[]): string[] {
  const out = new Set<string>();
  for (const m of messages) {
    for (const part of [m.from, ...m.to.split(/,(?![^<]*>)/)]) {
      const name = plainNames(headerName(part)).join(', ');
      if (/^[가-힣]{2,4}$/.test(name) || /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(name)) out.add(name);
    }
  }
  return [...out];
}

function mailText(messages: readonly MailMessage[], hide: (s: string) => string): { text: string; cut: boolean } {
  const label = (addr: string) => hide(headerName(addr)) || '(이름 없음)';
  const blocks = messages.map((m) => {
    const to = m.to
      .split(/,(?![^<]*>)/)
      .map((x) => headerName(x))
      .filter(Boolean)
      .slice(0, 4)
      .map(hide)
      .join(', ');
    const who = m.mine ? '나' : `상대 — ${label(m.from)}`;
    return `[${who}${to ? ` → ${to}` : ''}] ${m.date}\n${hide(m.body)}`.trim();
  });
  let total = blocks.reduce((n, b) => n + b.length, 0);
  if (total <= MAIL_MAX_CHARS) return { text: blocks.join('\n\n'), cut: false };
  // 길면 가운데(오래된 왕복)부터 뺀다 — 첫 메일(원 문의)과 최근 메일이 판단에 가장 쓸모 있다
  const keep = blocks.map(() => true);
  for (let i = 1; i < blocks.length - 1 && total > MAIL_MAX_CHARS; i++) {
    keep[i] = false;
    total -= blocks[i].length;
  }
  const kept = blocks.filter((_b, i) => keep[i]).map((b) => (b.length > MAIL_MAX_CHARS / 2 ? `${b.slice(0, MAIL_MAX_CHARS / 2)}\n[뒤는 길어 생략]` : b));
  return { text: kept.join('\n\n[사이의 메일 생략]\n\n'), cut: true };
}

/** 보낼 것이 없으면 null — 메모도 메일도 없으면 대조할 것이 없다 */
export function planTaskLog(input: TaskLogInput, model: AiModelId): TaskLogPlan | null {
  const memo = input.memo.trim();
  // 걸러졌다는 표시가 없는 메일은 쓰지 않는다
  const mail = input.mail?.sanitized === true && input.mail.messages.length > 0 ? input.mail : null;
  if (!memo && !mail) return null;
  const masker = new Masker();
  const allText = [memo, input.title, headOf(input.head), ...input.cases.map((c) => c.text), ...(mail ? mail.messages.map((m) => m.body) : [])].join('\n');
  const names = [...input.knownNames, input.myName, ...(mail ? personNames(mail.messages) : []), ...titledNames(allText)].flatMap((n) => n.split(/\s*[,·]\s*/));
  const hide = (s: string) => masker.mask(maskNames(s, names, masker));
  const parts: string[] = [
    `오늘: ${input.today}`,
    `할 일: ${hide(input.title)}`,
    `상태: ${input.done ? '끝냄 (이번에 마무리한 일이다)' : '진행 중 (아직 끝나지 않았다)'}`,
    `사안 줄(앱이 붙인다): ${hide(headOf(input.head))}`,
    '',
    '<메모>',
    memo ? hide(memo) : '(메모 없음)',
    '</메모>',
  ];
  if (input.cases.length) {
    parts.push('', '<이전 기록>', ...input.cases.map((c) => `[${c.date} 일지]\n${hide(c.text.trim())}`), '</이전 기록>');
  }
  let mailCut = false;
  if (mail) {
    const body = mailText(mail.messages, hide);
    mailCut = body.cut;
    parts.push('', `<메일 제목="${hide(mail.subject)}">`, body.text, '</메일>');
  }
  parts.push('', '메모를 이전 기록·메일과 대조해 오늘 일지에 덧붙일 블록을 JSON으로 돌려줘.');
  const user = parts.join('\n');
  return {
    request: aiRequest('taskLog', { model, system: taskLogSystem(), user, schema: TASKLOG_SCHEMA }),
    masker,
    sentText: user,
    input,
    mailCut,
  };
}

type TaskLogResponse = Pick<CaseDraft, 'notes' | 'acts' | 'deliverables'> & { summary: string; questions: string[] };

function isTaskLogResponse(v: unknown): v is TaskLogResponse {
  const o = v as Partial<TaskLogResponse>;
  return isDraftBody(v) && typeof o.summary === 'string' && Array.isArray(o.questions);
}

export interface TaskLogResult extends AiMeta {
  /** 오늘 일지에 덧붙일 블록 (■ 머리줄 포함) */
  text: string;
  /** 오늘 일지의 첫 줄 제목과 파일 이름에 더할 요약 */
  summary: string;
  warnings: string[];
  questions: string[];
  /** ▶ 줄 수 */
  acts: number;
}

/** 응답 → 일지 블록 — 초안으로 받아 규칙 검사를 거쳐 글로 만든다(worklogAi.ts와 같은 길) */
export function renderTaskLog(plan: TaskLogPlan, res: OkResult): TaskLogResult {
  if (!isTaskLogResponse(res.json)) throw new Error('응답 형식이 예상과 다릅니다.');
  const { masker, sentText, input } = plan;
  const { summary, notes, acts, deliverables, questions } = res.json;
  // 사안 줄은 앱이 정한 것이라 응답의 검사에 넣지 않는다
  const { draft, warnings } = settleDraft({ summary, notes, acts, deliverables }, { masker, sent: sentText, src: '메모·메일' });
  if (input.done) {
    if (draft.acts.length === 0) {
      // 한 일을 찾지 못했다 — 끝낸 할 일이면 완료만 적는다
      draft.acts.push({ text: '처리 완료', facts: [] });
      warnings.push('메모·메일에서 이번에 한 일을 찾지 못해 완료만 적었습니다 — 필요하면 직접 덧붙이세요.');
    } else {
      // 마지막 줄이 닫는 상태로 끝나지 않으면 한 줄을 붙인다 — 홈이 이 사안을 다시 열린 후보로 올리지 않게
      const last = draftLines(draft).filter((l) => l.mark === '▶' || l.mark === '-').pop();
      if (last && lineStatus(last.text)?.cls !== 'done') draft.acts[draft.acts.length - 1].facts.push({ text: '처리 완료', details: [] });
    }
  }
  if (plan.mailCut) warnings.push('메일이 길어 첫 메일과 최근 메일 위주로 보냈습니다 — 빠진 경과가 없는지 확인하세요.');
  return {
    text: draft.acts.length > 0 ? renderCase({ ...input.head, ...draft }) : '',
    summary: draft.summary ?? '',
    warnings,
    questions: questions.map((q) => masker.unmask(q.trim())).filter(Boolean),
    ...aiMeta(res, masker),
    acts: draft.acts.length,
  };
}
