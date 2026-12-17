/**
 * 작업일지·주간보고·할 일 규칙의 모양 — 규칙은 이 폴더(src/rules)에만 둔다. 설계: docs/rules-interface-design.md
 *
 * 규칙 하나 = 지침 문장(say) + 검사(check)·고침(fix) + 좋은 예·나쁜 예. 앱 화면, 앱이 Claude에 보내는 지침,
 * 플래너 도구(MCP·명령줄), 예약 루틴이 모두 여기서 불러 쓴다 — 다른 자리에 규칙을 옮겨 적지 않는다.
 */
import type { WorklogAnchor } from '../planner/types';

export type Scope = 'common' | 'worklog' | 'weekly' | 'task';

/** 일지 초안에서 규칙이 보는 글 — case는 ■ 사안, summary는 제목에 더할 요약, who는 출처 괄호의 이름 하나 */
export type LineKind = 'case' | 'summary' | 'who' | 'note' | 'act' | 'fact' | 'detail';

/** 지침을 읽는 쪽 — 같은 규칙을 그 자리의 말로 옮긴다 */
export interface Voice {
  /** 근거가 되는 글을 부르는 말 — "대화", "메모·메일", "근거" */
  src: string;
  /** 사람이 확인할 점을 적는 자리 — "questions", "완료 보고" */
  ask: string;
  /** api: 앱이 Claude에 보내는 지침(가린 값 ⟦P1⟧이 들어 있다) · tool: 채팅과 루틴이 도구로 받아 보는 글 */
  to: 'api' | 'tool';
}

export interface RuleContext {
  /** 그 사안의 요청자·알고 있는 이름 — 줄 끝 괄호가 사람인지 가릴 때 쓴다 */
  names: readonly string[];
}

/** 어긋난 글을 쓰는 문에서 다루는 법 — fix: 고쳐서 쓴다 · reject: 쓰지 않고 돌려보낸다 · tell: 쓰고 알린다 */
export type OnTool = 'fix' | 'reject' | 'tell';

export interface Rule {
  /** `worklog.no-waiting` — 결과의 알림과 테스트가 이 이름으로 가리킨다 */
  id: string;
  scope: Scope;
  /** 지침에서 묶이는 소제목 */
  part: string;
  say: string | ((v: Voice) => string);
  /** 한쪽에만 보이는 규칙 */
  only?: Voice['to'];
  /** 검사할 줄 */
  lines?: readonly LineKind[];
  /** 어긋난 까닭과 고치는 법 — 맞으면 null */
  check?: (line: string, ctx: RuleContext) => string | null;
  /** 뜻이 바뀌지 않게 고친 글 — ''이면 그 줄을 버린다 */
  fix?: (line: string, ctx: RuleContext) => string;
  onTool: OnTool;
  /** 앱 화면의 알림 문구 — 없으면 check의 까닭을 보인다 */
  warn?: string;
  /** 지침에 함께 실리고, 테스트가 검사에 넣어 본다 */
  good?: readonly string[];
  bad?: readonly string[];
  /** 정한 날 */
  since: string;
}

/**
 * 일지 사안 하나의 초안 — 누가 쓰든(앱의 AI 응답·끝낸 할 일·달력 일정·채팅·루틴) 이 모양으로 내고,
 * checkDraft가 검사해 renderCase가 글로 만든다. 기호와 빈 줄은 renderCase만 붙인다.
 */
export interface CaseDraft {
  /** 이어지는 사안 — 제목·출처·고객사 표지를 지난 일지에서 그대로 가져온다 */
  case?: Pick<WorklogAnchor, 'title' | 'source' | 'client'>;
  /** 새 사안 */
  title?: string;
  /** 요청자 이름 */
  who?: string[];
  /** 메일·메신저·유선·현장 */
  channel?: string;
  /** 사안 줄에 적을 고객사 표지 — caseTag를 거친 값(기본 고객사면 '') */
  client?: string;
  /** 달력에서 온 회의·방문 */
  calendar?: boolean;
  /** 그 작업의 핵심 요약 — 블록이 아니라 일지의 첫 줄 제목과 파일 이름에 더한다(src/worklog/titleSummary.ts). ''이면 더하지 않는다 */
  summary?: string;
  notes: string[];
  acts: DraftAct[];
  deliverables: DraftDeliverable[];
}

export interface DraftAct {
  text: string;
  facts: DraftFact[];
}

export interface DraftFact {
  text: string;
  details: string[];
}

export interface DraftDeliverable {
  name: string;
  /** 보낸 원문 그대로 — 검사하지도 고치지도 않는다 */
  raw: string;
}

/** 검사 결과 한 건 */
export interface Finding {
  rule: string;
  action: 'fixed' | OnTool;
  kind: LineKind;
  /** 들어온 글 */
  line: string;
  /** 고친 글 — 버린 줄이면 '' */
  now?: string;
  why?: string;
}
