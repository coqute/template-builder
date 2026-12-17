/**
 * 주간보고 규칙 — 주간 루틴이 읽고, 앱의 주간보고 정돈 지침이 문체 부분을 함께 쓴다. 파일 검사는 weeklyCheck.ts.
 * 앱의 [일지에서 주간보고 가져오기](src/worklog/toWeekly.ts)는 추리지 않고 그대로 옮긴다 — 표지 대응(weekly.from-log)만 같다.
 *
 * 왜 정했는지: 방향 2026-09-29 · 대시 나눔 2026-08-24 · 추리기와 제조사 칸 2026-12-01 · 확인만 한 것 빼기 2026-12-09 · 꼬리 금지 2026-12-16
 */
import { site } from '../core/site-config';
import { MAKER_CUS } from '../core/types';
import type { Rule } from './types';

const PICK = '무엇을 싣나';
const FORM = '줄과 표지';
const STYLE = '문체';

/** 항목 본문 줄 수 상한 — weeklyCheck도 이 값을 쓴다 */
export const ITEM_MAX_LINES = 6;

const customer = (): string => site().customers[0]?.canonical ?? '고객사';

export const WEEKLY_RULES: readonly Rule[] = [
  {
    id: 'weekly.done-only',
    scope: 'weekly',
    part: PICK,
    only: 'tool',
    say: '실제로 한 작업만 싣는다. 지원 일정을 확정하거나 조율한 회신은 싣지 않는다 — 그것뿐인 사안은 통째로, 다른 작업과 섞여 있으면 그 줄과 딸린 줄만 뺀다. 그 일정에 한 작업은 실제로 한 날에 싣는다.',
    onTool: 'tell',
    since: '2026-12-01',
  },
  {
    id: 'weekly.no-check-only',
    scope: 'weekly',
    part: PICK,
    only: 'tool',
    say: '현상·진행 상황을 확인만 한 것("… 현황 확인"·"… 회신 확인")은 싣지 않는다. 조치한 결과를 확인한 줄("재기동 후 정상 조회 확인")은 남긴다. 제조사 회신을 받은 것은 예외로 제조사 칸에 싣는다.',
    onTool: 'tell',
    since: '2026-12-09',
  },
  {
    id: 'weekly.no-plan',
    scope: 'weekly',
    part: PICK,
    only: 'tool',
    say: '하지 않은 계획("~ 예정"·"~ 필요")과 기다림("제조사지원 회신 대기"·"고객 회신 대기")은 뺀다. 문의를 보냈으면 "<- 문의 핵심"("문의 발송"이라고 쓰지 않는다), 다시 물었으면 "<- 리마인드", 회신이 왔으면 "-> 회신 핵심"으로 쓴다.',
    onTool: 'tell',
    since: '2026-12-01',
  },
  {
    id: 'weekly.merge',
    scope: 'weekly',
    part: PICK,
    only: 'tool',
    say: '같은 날 같은 대상·같은 목적의 일은 항목(@SUM) 하나로 합친다. 담당자나 대상이 다르면 합치지 않는다. 여러 날에 걸친 일은 날마다 그날 한 일만 쓰고, 다른 날 이미 쓴 내용은 되풀이하지 않는다.',
    onTool: 'tell',
    since: '2026-12-01',
  },
  {
    id: 'weekly.maker-split',
    scope: 'weekly',
    part: PICK,
    only: 'tool',
    say: `제조사(제조사지원)에 보낸 문의와 받은 회신은 고객 항목과 나눠 "@CUS ${MAKER_CUS}" 아래 "[${MAKER_CUS}] (제조사지원/메일) {메일 제목}"으로 쓴다. 본문은 "<- 문의 핵심" 한 줄과 "> 현상" 한두 줄이다. 고객 항목에는 고객과 주고받은 줄만 남긴다. 다른 팀원이 보낸 문의는 싣지 않는다.`,
    onTool: 'tell',
    since: '2026-12-01',
  },
  {
    id: 'weekly.title',
    scope: 'weekly',
    part: PICK,
    only: 'tool',
    say: '제목은 대상과 작업을 넣어 40자 안팎으로 쓴다. 긴 문의 제목을 옮기지 말고 무엇을 했는지로 고친다("… 설치 필요 여부 문의" → "… 설치 필요 여부 안내"). "(11/18 문의 후속)"·"(후속)"·"(11/18 접수)"는 떼고, 이어지는 사안은 지난주와 같은 제목을 쓴다.',
    onTool: 'tell',
    since: '2026-12-16',
  },
  {
    id: 'weekly.size',
    scope: 'weekly',
    part: PICK,
    only: 'tool',
    say: `본문에는 한 일·결과·남은 상태만 쓴다. "-"는 항목당 셋까지, ">"는 "-"마다 둘까지, 본문 합계 ${ITEM_MAX_LINES}줄까지. 같은 작업의 ▶ 여럿은 "-" 한 줄로 합친다. 설치·전달·안내 한 건이면 한두 줄, 회의 참석처럼 제목으로 충분하면 본문 없이 머리만 둔다.`,
    onTool: 'reject',
    since: '2026-12-01',
  },
  {
    id: 'weekly.shorten',
    scope: 'weekly',
    part: PICK,
    only: 'tool',
    say: '줄여 쓴다: 사양·포트·컬럼·경로 나열은 한 줄로 묶고, 호스트명 목록은 대수와 업무 이름으로("수집서버 4대", "결제 개발 서버"), 명령어·설정·오류 원문과 URL은 무엇을 바꿨는지 한 줄로, 안내한 절차는 결론 한 줄로. 제품·구성요소 이름과 버전, 전달한 문서 이름은 남긴다.',
    onTool: 'tell',
    since: '2026-12-01',
  },

  {
    id: 'weekly.direction',
    scope: 'weekly',
    part: FORM,
    only: 'tool',
    say: '"-> "는 상대가 한 말(문의·요청·회신·제보), "<- "는 내가 한 대응(안내·전달·조치·확인·내가 보낸 문의)이다. 시간순으로 쓰고 반대로 쓰지 않는다. 문의와 회신이 오간 건에만 쓰고, 작업 내역은 "- " 한 일과 "> " 상세로 쓴다. "1)"·"*<-"·"*==>"·"@PLAN"은 쓰지 않는다.',
    onTool: 'tell',
    since: '2026-09-29',
  },
  {
    id: 'weekly.dash',
    scope: 'weekly',
    part: FORM,
    only: 'tool',
    say: '"- "·"-> "·"<- " 줄에는 한 가지만 한 줄로 쓴다. 상세를 줄표(—)로 이어 붙이지 말고 아래 "> " 줄로 나눈다.',
    onTool: 'tell',
    since: '2026-08-24',
  },
  {
    id: 'weekly.from-log',
    scope: 'weekly',
    part: FORM,
    only: 'tool',
    say: () =>
      [
        '작업일지의 줄은 이렇게 옮긴다(무엇을 남길지는 위의 규칙이 정한다):',
        `  "■ (요청자/채널) 사안" → "@SUM [${customer()}] (요청자/채널) 사안" · "■ 사안" → "@SUM [${customer()}] 사안" · "■ [고객사] …" → "@SUM [고객사] …"`,
        '  "■ … 회의 (캘린더 일정)" → "… 회의 참석" · 사안 바로 아래 "※ 배경" → "- 배경"("※ 회의록: …"은 뺀다)',
        '  "▶ 한 일" → "- 한 일" · "- 사실"과 "  > 부연" → "> 사실" · "※ 전달물"과 원문 → 뺀다',
        '  고객사 일지 폴더가 아닌 폴더의 사안 → "[사내]"(제목에 고객사 이름이 있으면 "[그 고객사]")',
      ].join('\n'),
    onTool: 'tell',
    since: '2026-11-13',
  },
  {
    id: 'weekly.head',
    scope: 'weekly',
    part: FORM,
    only: 'tool',
    say: () =>
      `머리(@SUM)는 "[고객사] (담당자/채널) 제목"이다. 현장·내부 작업은 괄호 없이 "[고객사] 제목", 채널을 모르면 "(담당자)"만 쓴다. 담당자는 호칭·직급·소속 없이 이름만, 채널은 실제로 오간 길(메일·유선·메신저·현장, 둘이면 "유선&메일")만 쓴다. 괄호에 팀명을 쓰지 않는다 — 팀은 @CUS에만 쓴다. 고객사는 표준 표기("${customer()}")로 쓰고, 고객사 일이 아니면 "[사내]"로 쓴다. 대괄호가 없는 머리는 검사에서 걸린다.`,
    onTool: 'reject',
    since: '2026-11-10',
  },
  {
    id: 'weekly.day',
    scope: 'weekly',
    part: FORM,
    only: 'tool',
    say: '월요일부터 일요일까지 7일을 모두 쓴다. 일한 것이 없는 평일은 날짜 줄만, 토·일은 @HOLIDAY, 평일 휴무는 "@HOLIDAY 휴가"처럼 사유를 쓴다. 반차는 날짜 줄 바로 아래 "@HALFDAY 오후 반차(13:00~18:00)". 지시어 줄 끝에 설명을 붙이지 않는다(값으로 읽힌다). 장소나 성격이 다른 작업은 빈 줄 뒤 새 @CUS로 나눈다.',
    onTool: 'reject',
    since: '2026-11-13',
  },

  {
    id: 'weekly.noun',
    scope: 'weekly',
    part: STYLE,
    say: '개조식으로 쓴다. 짧은 구나 명사형으로 끝낸다. 예: "호스트 선택 기능 통합", "스크립트 신규 작성 및 공유", "테스트 결과 정상 확인", "디스크 장애 시 동작 확인 요청". "~합니다", "~했습니다", "~드립니다" 같은 문장 끝은 개조식으로 바꾼다.',
    onTool: 'tell',
    since: '2026-10-20',
  },
  {
    id: 'weekly.ending',
    scope: 'weekly',
    part: STYLE,
    say: '알린 일은 "… 안내"·"… 전달"·"… 회신"·"… 공유"로 끝낸다. 알리는 일에 "완료"를 붙이거나 줄 끝에 줄표(—)로 상태 꼬리를 달지 않는다. "완료"는 끝난 작업("적용 완료"·"패치 완료")에만 쓴다.',
    onTool: 'tell',
    since: '2026-12-04',
  },
  {
    id: 'weekly.no-speaker-tail',
    scope: 'weekly',
    part: STYLE,
    say: '줄 끝에 말한 사람을 괄호로 달지 않는다. 항목의 담당자가 아닌 사람의 말이면 줄 앞에 (이름/채널)을 둔다.',
    only: 'tool',
    onTool: 'tell',
    since: '2026-12-16',
  },
];

/** 본보기 — 검사에 하나도 걸리지 않는 한 주. 값은 모두 합성이고 고객사 표기만 설정에서 온다 */
export function exampleWeek(): string {
  const c = customer();
  return `@PREV 2026-11-09 ~ 2026-11-15
@CURRENT 2026-11-16 ~ 2026-11-22
@AUTHOR 홍길동

# 2026-11-09(월)
@LOC 본사 4F
@CUS 운영팀
@SUM [${c}] 수집 서버 에이전트 패치
- 수집 서버 2대 에이전트 2.9.5 패치 적용
> 2.9.4의 수집 스레드 멈춤 해소

@CUS 서비스팀
@SUM [${c}] (김철수/메일) 알림 메일 미수신 문의
-> 이벤트 알림이 메일로 오지 않는 원인 문의
<- 수신 대상에 메일 그룹 추가 방법 안내

@CUS ${MAKER_CUS}
@SUM [${MAKER_CUS}] (제조사지원/메일) 수집 누락 원인 문의
<- 수집 누락 원인 문의
> 02시부터 2시간 동안 지표 누락

# 2026-11-10(화)
@HALFDAY 오후 반차(13:00~18:00)
@LOC 본사 4F
@CUS 운영팀
@SUM [${c}] 수집 서버 증설 회의 참석

# 2026-11-11(수)

# 2026-11-12(목)
@HOLIDAY 휴가

# 2026-11-13(금)

# 2026-11-14(토)
@HOLIDAY

# 2026-11-15(일)
@HOLIDAY
`;
}
