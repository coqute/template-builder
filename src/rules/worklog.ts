/**
 * 작업일지 규칙 — 앱의 대화 → 블록·할 일 → 일지, 채팅에서 등록하는 일지, 일일 루틴이 같은 글을 읽고 같은 검사를 거친다.
 * 사람이 앱에서 직접 적는 글은 막지 않는다(형식 제안은 src/worklog/lint.ts).
 *
 * 왜 정했는지: 추정 금지 2026-11-24 · 기다림·끝맺음 2026-12-04(팀 기준 보고서 38주 실측) · 꼬리 금지 2026-12-16(같은 보고서 30통 실측)
 */
import type { CaseDraft, Rule } from './types';
import {
  CLOCK_RE,
  dropWaiting,
  hasWaiting,
  looksGuessed,
  MARKDOWN_RE,
  plainEnding,
  plainNames,
  SANITIZED_MARK_RE,
  speakerTail,
  stripFollowTail,
  URL_RE,
} from './words';

const FIELDS = '칸의 뜻';
const STYLE = '문체';
const KEEP = '지킬 것';
const PLACE = '어디에 적나';

const BODY = ['note', 'act', 'fact', 'detail'] as const;
const ALL_LINES = ['case', 'summary', ...BODY] as const;

/** 일지 파일 이름에 쓰는 제목의 길이 — 넘게 되면 파일 이름에는 더하지 않는다(경로 전체가 Windows의 260자를 넘지 않게) */
export const FILE_TITLE_MAX = 200;
/** 요약 하나의 길이 — 넘으면 알린다 */
export const SUMMARY_MAX = 50;

/** 사안 하나의 모양 — 기호는 draft.ts의 renderCase가 붙인다 */
export const CASE_SHAPE = `■ (요청자/채널) 사안
※ 배경·참고 한 줄

▶ 내가 한 일
- 그 결과 확정된 사실
  > 그 사실에 꼭 필요한 부연

※ 전달물 이름
(전달물 원문)`;

export const WORKLOG_RULES: readonly Rule[] = [
  // ── 칸의 뜻 ──
  {
    id: 'worklog.title',
    scope: 'worklog',
    part: FIELDS,
    say: "title(■ 사안): 무엇을 해야 했는가 — 요청·문의·장애·패치 한 줄. '메시지 수신'·'안내 수신'처럼 받았다는 사실은 쓰지 않는다. 회의·방문이면 \"{회의명} 회의\", \"{고객팀} 방문\"으로, 달력에 잡힌 설치·패치 작업이면 그 작업 이름으로 쓴다. 패치로 무엇이 바뀌었는지는 사실 줄에 나열하지 않고 제목 끝 괄호에 핵심만 짧게 둔다.",
    lines: ['case', 'summary'],
    check: (l) => (/(?:안내|메일|메시지|회신)\s*수신$/.test(l.trim()) ? '받았다는 사실은 사안이 아닙니다 — 무엇을 해야 했는지로 쓰세요(예: "… 패치 적용").' : null),
    onTool: 'tell',
    good: ['프로세스 감시 이벤트 발송 설정 문의', '이상 탐지 v1.1.6 패치 적용 (알림 구조 재편, 심각도 일치)', '수집서버 전체 프로젝트를 조회해 목록으로 만드는 방법 문의'],
    bad: ['이상 탐지 v1.1.6 패치 안내 수신'],
    since: '2026-09-10',
  },
  {
    id: 'worklog.summary',
    scope: 'worklog',
    part: FIELDS,
    say: (v) =>
      `summary(제목에 더할 요약): 그 작업을 한눈에 알아볼 핵심 한 구 — 그날 일지의 첫 줄 제목과 파일 이름 끝에 쉼표로 이어 붙는다. "{고객팀} {핵심 작업}"으로 30자 안팎, 기본 고객사가 아니면 고객사 이름으로 시작한다. 요청자·날짜·경위와 괄호 설명은 넣지 않는다.${v.to === 'tool' ? ' 그날 일지의 제목에 이 작업이 이미 들어 있을 때만 ""을 준다.' : ''}`,
    lines: ['summary'],
    check: (l) => (l.trim().length > SUMMARY_MAX ? `제목에 더할 요약이 ${SUMMARY_MAX}자를 넘습니다 — 대상과 핵심 작업만 남기세요.` : null),
    onTool: 'tell',
    good: ['IT 인프라 수집 서버 v3.1.13 패치', '운영팀 알림 수신 설정 전수 확인'],
    bad: ['수집 서버 패치 뒤 알림이 오지 않아 설정을 확인하고 플러그인을 임시로 조치한 다음 다시 점검한 내용'],
    since: '2026-12-17',
  },
  {
    id: 'worklog.who-name',
    scope: 'worklog',
    part: FIELDS,
    say: (v) =>
      `who: 요청한 상대(고객·제조사 담당자)의 이름만, 호칭·직급·소속 없이 한 사람씩.${v.to === 'api' ? ' 자리표시(⟦P1⟧)로 있으면 그 자리표시를 그대로 쓴다.' : ''} 우리 팀 안에서 누가 요청하거나 인계했는지는 쓰지 않는다. 요청자 없이 스스로 한 작업이나 회의·방문이면 비운다.`,
    lines: ['who'],
    fix: (l) => plainNames(l).join(', '),
    onTool: 'fix',
    good: ['⟦P1⟧', 'Vendor 제조사지원'],
    bad: ['⟦P1⟧ 책임님'],
    since: '2026-09-11',
  },
  {
    id: 'worklog.notes',
    scope: 'worklog',
    part: FIELDS,
    say: (v) =>
      `notes(※): 사안 바로 아래에 두는 배경·참고 — ${v.src}에 그렇게 적혀 있는 것만. 필요할 때만 쓰고 보통 한 줄, 많아야 두 줄. 다음 할 일이나 확인 사항을 지어 쓰지 않는다.`,
    onTool: 'tell',
    since: '2026-11-24',
  },
  {
    id: 'worklog.source-note',
    scope: 'worklog',
    part: FIELDS,
    only: 'tool',
    say: '자료의 출처를 알리는 notes는 "회의록: Notion {DB 이름} > {페이지 제목}"만 쓴다. "작업 정리: 12/16 메일" 같은 줄은 일지에 쓰지 않는다. 회의록이 없는 회의는 사안 한 줄만 둔다. 회의록에 제목만 있고 내용이 없는 안건은 "{안건} — 회의록 세부 미기재" 사실 한 줄로만 둔다.',
    lines: ['note'],
    check: (l) => (/^작업 정리\s*:/.test(l.trim()) ? '자료의 출처를 알리는 줄입니다 — 일지에서 빼고 완료 보고에 적으세요.' : null),
    onTool: 'reject',
    good: ['회의록: Notion 예시 회의 > 수집 서버 증설 회의'],
    bad: ['작업 정리: 12/16 메일'],
    since: '2026-12-16',
  },
  {
    id: 'worklog.acts',
    scope: 'worklog',
    part: FIELDS,
    say: 'acts(▶): 내가 한 일만, 시간 순서로 — 검토, 패치 적용, 오류 조치, 문의·리마인드, 원인·조치 방법 확인, 안내·회신, 자료 전달, 회의에서의 정리·협의. 내가 문의했거나 다루던 문제의 답으로 받은 안내·회신은 그것을 받아 내가 한 일로 쓴다(예: "원인 및 조치 방법 확인", "제조사지원 회신 내용 고객 안내"). 상대가 먼저 보낸 패치·설정·작업 안내("이렇게 적용하세요")를 받기만 한 것은 한 일이 아니다 — "네"·"확인했습니다"라고 답했어도 "안내 확인"·"적용 방법 확인"으로 쓰지 않는다.',
    onTool: 'tell',
    since: '2026-11-13',
  },
  {
    id: 'worklog.facts',
    scope: 'worklog',
    part: FIELDS,
    say: 'facts(-): 그 ▶의 결과로 확정된 사실 — 결정 사항, 대상 서버·pid·Job명, 버전·파일명, 원인 한 줄, 조치 한 줄, 현재 상태. "원인: …", "조치: …", "대상: …"처럼 머리말을 붙여도 된다. 전달한 것은 "2.9.5 패치파일 전달"처럼 무엇을 전했는지, 문의한 것은 무엇을 물었는지 쓴다. 내가 직접 확인한 설정·옵션 이름은 식별자이므로 남긴다. ▶ 없이 사실만 두지 않는다.',
    onTool: 'tell',
    since: '2026-11-13',
  },
  {
    id: 'worklog.details',
    scope: 'worklog',
    part: FIELDS,
    say: 'details(>): 그 사실을 이해하는 데 꼭 필요한 부연 한 줄씩.',
    onTool: 'tell',
    since: '2026-09-10',
  },
  {
    id: 'worklog.deliverables',
    scope: 'worklog',
    part: FIELDS,
    say: (v) =>
      `deliverables(※ 전달물): 내가 직접 작성해 상대에게 보낸 쿼리·스크립트·설정 스니펫·명령어 묶음. raw에는 ${v.src}에 있는 원문을 한 글자도 바꾸지 않고 그대로 넣는다. 전달물로 남긴 내용은 facts로 다시 요약하지 않는다(대상 범위·목적처럼 원문에 드러나지 않는 것만 사실 한 줄로 쓴다). 없으면 빈 배열.`,
    onTool: 'tell',
    since: '2026-09-11',
  },

  // ── 문체 ──
  {
    id: 'worklog.noun',
    scope: 'worklog',
    part: STYLE,
    say: '개조식, 명사형으로 끝낸다("~ 확인", "~ 안내", "~ 적용", "~하여 해소", "~ 확인 요청"). "~했습니다" 같은 문장 끝은 쓰지 않는다.',
    lines: ['act', 'fact', 'detail', 'note'],
    check: (l) => (/(?:습니다|했다|됐다|드립니다)\s*\.?\s*$/.test(l.trim()) ? '문장으로 끝났습니다 — 명사형으로 끝내세요(예: "… 확인", "… 안내").' : null),
    onTool: 'tell',
    good: ['임계치 설정 방법 안내', '재기동하여 해소'],
    bad: ['임계치 설정 방법을 안내했습니다'],
    since: '2026-11-13',
  },
  {
    id: 'worklog.ending',
    scope: 'worklog',
    part: STYLE,
    say: '한 일 줄은 한 일을 가리키는 낱말로 끝낸다: 알린 일은 "… 안내"·"… 전달"·"… 회신"·"… 공유", 상대에게 청한 일은 "… 요청"·"… 확인 요청", 끝난 작업은 "… 적용 완료"·"… 패치 완료". 알리는 일에 "완료"를 붙이지 않고, 줄 끝에 줄표(—)로 상태 꼬리를 달지 않는다.',
    lines: ['act', 'fact'],
    fix: plainEnding,
    onTool: 'fix',
    good: ['조치 방법 고객 안내', '2.9.5 패치파일 전달', '수집 서버 2대 적용 완료'],
    bad: ['조치 방법 고객 안내 완료', '2.9.5 패치파일 전달 — 안내 완료', '기술 문의 발송'],
    since: '2026-12-04',
  },
  {
    id: 'worklog.no-waiting',
    scope: 'worklog',
    part: STYLE,
    say: (v) =>
      `기다림과 회신 계획은 쓰지 않는다 — ${v.src}에 그렇게 적혀 있어도 옮기지 않는다. 문의·요청을 보냈으면 보낸 것까지만 쓴다("기술 문의"와 문의한 내용). 답이 없어 다시 물었으면 "제조사지원 리마인드"로 쓴다.${v.to === 'tool' ? ' 답을 기다리는 일은 할 일(waiting_on)이나 완료 보고에 둔다.' : ''}`,
    lines: BODY,
    fix: dropWaiting,
    check: (l) => (hasWaiting(l) ? '기다림·회신 계획은 일지에 적지 않습니다 — 그 말을 지우고 한 일만 남기세요(보낸 문의는 "기술 문의"까지만).' : null),
    onTool: 'reject',
    warn: '‘회신 대기’·‘회신 예정’ 같은 기다림 표현이 들어 있습니다 — 일지에는 한 일과 그 결과만 적습니다. 그 말을 지우고 넣으세요.',
    good: ['기술 문의', '응답 대기 시간 30초로 변경'],
    bad: ['제조사지원 회신 대기', '원인 확인 중 — 고객 회신 대기', '담당자 확인 후 회신 예정'],
    since: '2026-12-04',
  },
  {
    id: 'worklog.no-guess',
    scope: 'worklog',
    part: STYLE,
    say: (v) =>
      `"문의 예정"·"대응 예정"·"안내 예정"·"확인 필요" 같은 계획·확인 사항은 ${v.src}에 사람이 그렇게 말한 문장이 있을 때만 그 말을 사실로 옮긴다. 없는데 "곧 하겠지"로 붙이지 않는다 — 작업일지는 기록이고, 이런 말은 나중에 남은 할 일로 읽힌다. 확인이 필요한 점은 ${v.ask}에 쓴다.`,
    lines: BODY,
    check: (l) => (looksGuessed(l) ? '계획·확인 사항으로 끝난 줄입니다 — 사람이 그렇게 말한 것이 아니면 지우세요.' : null),
    onTool: 'tell',
    good: ['11/18 패치 적용 예정'],
    bad: ['현장 적용 여부 확인 필요', '고객 안내 예정'],
    since: '2026-11-24',
  },
  {
    id: 'worklog.no-speaker-tail',
    scope: 'worklog',
    part: STYLE,
    say: '줄 끝에 말한 사람을 괄호로 달지 않는다. 사안의 요청자가 한 말이면 사실만 쓰고, 다른 사람이 한 말이면 줄 앞에 (이름/채널)을 둔다. 줄 끝 괄호는 대상을 특정하는 값(버전·파일명·서버·환경)에만 쓴다. 행위의 상대는 문장에 넣는다("⟦P2⟧ 대리님에게 조회 요청" — 이때는 호칭을 붙여도 된다).',
    lines: BODY,
    check: (l, ctx) => (speakerTail(l, ctx.names) ? '줄 끝에 말한 사람이 달려 있습니다 — 지우세요. 요청자가 아닌 사람의 말이면 줄 앞에 "(이름/채널)"을 두세요.' : null),
    onTool: 'reject',
    good: ['(⟦P2⟧/메일) USB 반입 가능', '패치 파일 전달 (v2.9.13)', '설정 변경 (IT 인프라)'],
    bad: ['USB 반입 가능 (⟦P2⟧ 회신)'],
    since: '2026-12-16',
  },
  {
    id: 'worklog.no-clock',
    scope: 'worklog',
    part: STYLE,
    say: (v) =>
      `메시지가 오간 시각과 요일은 쓰지 않는다. 정해진 일정은 날짜를 M/D로 쓴다("11/18 패치 적용 예정"). "다음 주 화요일"·"내일"처럼 날짜 없이 적힌 일정은 ${v.to === 'api' ? `날짜를 계산해 넣지 말고 ${v.src}의 표현 그대로 쓰고, ${v.ask}에 날짜 확인을 남긴다` : '그 글이 쓰인 날을 기준으로 M/D로 바꾸고, 바꿀 수 없으면 적힌 표현 그대로 둔다'}.`,
    lines: ALL_LINES,
    check: (l) => (CLOCK_RE.test(l) ? '시각이나 요일이 들어 있습니다 — 장애 발생 시각처럼 사안의 사실이 아니면 지우세요.' : null),
    onTool: 'tell',
    good: ['11/18 패치 적용 예정'],
    bad: ['설정 방법 안내 (21:12)', '오후 3시 안내'],
    since: '2026-09-10',
  },
  {
    id: 'worklog.no-arrow',
    scope: 'worklog',
    part: STYLE,
    say: '줄 앞에 "->"·"<-"를 붙이지 않는다 — 주간보고에서만 쓰는 표지다. 일지에서는 내가 한 대응은 한 일(▶)로, 상대에게서 확인한 것은 사실(-)로 쓴다.',
    lines: BODY,
    check: (l) => (/^(?:->|<-)/.test(l.trim()) ? '"->"·"<-"는 주간보고에서만 씁니다 — 표지를 지우고, 내가 한 일이면 ▶로, 상대에게서 확인한 것이면 사실로 쓰세요.' : null),
    onTool: 'reject',
    good: ['1.1.4 → 1.1.6 패치 적용'],
    bad: ['-> 알림이 오지 않는 원인 문의', '<- 수신 대상 추가 방법 안내'],
    since: '2026-12-17',
  },
  {
    id: 'worklog.plain-text',
    scope: 'worklog',
    part: STYLE,
    say: (v) => `마크다운 기호·이모지·URL을 쓰지 않는다(전달물 원문 안은 예외${v.to === 'api' ? ' — ⟦URL1⟧은 전달물 원문에만 둔다' : ''}).`,
    lines: ALL_LINES,
    check: (l) => (URL_RE.test(l) ? 'URL이 들어 있습니다 — 지우거나 전달물 원문으로 옮기세요.' : MARKDOWN_RE.test(l) ? '마크다운 기호가 들어 있습니다 — 지우세요.' : null),
    onTool: 'reject',
    warn: 'URL이나 마크다운 기호가 본문 줄에 들어갔습니다 — 작업일지에는 쓰지 않습니다(전달물 원문만 예외). 지우거나 전달물로 옮기세요.',
    good: ['설치 안내서 전달'],
    bad: ['설치 안내서 https://example.com/guide 전달', '**긴급** 패치 적용'],
    since: '2026-09-10',
  },
  {
    id: 'worklog.short',
    scope: 'worklog',
    part: STYLE,
    say: '핵심만 쓴다. 분량은 내용이 정한다. 인사·잡담·확인 응답("네", "감사합니다"), 배경 설명, 상대의 사과·안내 문구는 버린다.',
    onTool: 'tell',
    since: '2026-09-10',
  },
  {
    id: 'worklog.guide-min',
    scope: 'worklog',
    part: STYLE,
    say: '상대가 보낸 절차·설정 안내는 조치를 특정하는 최소한만 옮긴다 — 원인 한 줄과 조치 한 줄, 결정적인 키=값 한두 개(셋 이상 받았어도 둘까지만 — 나머지는 이름도 쓰지 않는다). 옵션·명령어를 나열하지 않는다.',
    onTool: 'tell',
    since: '2026-09-10',
  },

  // ── 지킬 것 ──
  {
    id: 'worklog.one-case',
    scope: 'worklog',
    part: KEEP,
    say: '사안 하나는 ■ 하나다. 서로 다른 사안이 여럿이면 나누고, 한 사안에 관한 여러 메시지는 하나로 묶는다. 시간 순서를 이유로 한 사안을 여러 ■로 쪼개지 않는다. 회의는 주제가 같은 사안이 있어도 따로 ■을 세운다.',
    onTool: 'tell',
    since: '2026-09-10',
  },
  {
    id: 'worklog.same-title',
    scope: 'worklog',
    part: KEEP,
    say: (v) =>
      `title에는 사안만 쓴다. "(11/18 문의 후속)"·"(후속)"·"(11/18 접수)" 같은 경위를 붙이지 않는다 — ${v.to === 'tool' ? '이어지는 사안은 planner_worklog_find_case가 돌려준 case를 넘긴다(지난 제목이 그대로 쓰인다)' : '이전에 하던 일이어도 같은 사안 이름을 쓴다'}.`,
    lines: ['case', 'summary'],
    fix: stripFollowTail,
    onTool: 'fix',
    good: ['수집 누락 원인 문의'],
    bad: ['수집 누락 원인 문의 (11/18 문의 후속)', '수집 누락 원인 문의 (후속)', '수집 누락 원인 문의 (11/18 접수)'],
    since: '2026-12-16',
  },
  {
    id: 'worklog.no-act',
    scope: 'worklog',
    part: KEEP,
    say: (v) =>
      `내가 무엇을 했는지 ${v.src}로 알 수 없으면 acts와 notes를 비운다(사안 한 줄만 남는다). 상대가 패치·설정·작업 안내를 보냈고 나는 받았다는 답("네", "확인했습니다")만 한 것이 그렇다 — 안내대로 했는지 알 수 없으므로 ▶를 쓰지 않고, 안내에 든 설정·명령도 옮기지 않는다(버전처럼 사안을 특정하는 값은 title에 둔다). 확인이 필요한 점은 ${v.ask}에 쓴다.`,
    onTool: 'tell',
    since: '2026-11-24',
  },
  {
    id: 'worklog.no-mask',
    scope: 'worklog',
    part: KEEP,
    say: '[IP주소]·[사용자]·[전화번호]·[호스트명]·[내부URL]·[UUID]·[MASKED] 같은 대괄호 표식은 이미 지워진 값이다. 일지에 옮겨 적지 않는다 — 그 표현을 빼거나 "대상 서버 2대"처럼 일반 낱말로 쓴다.',
    lines: ALL_LINES,
    check: (l) => (SANITIZED_MARK_RE.test(l) ? '가려진 값의 표식이 들어 있습니다 — 그 표현을 빼거나 일반 낱말로 바꾸세요.' : null),
    onTool: 'reject',
    warn: '메일에서 가려진 값의 표식([IP주소]·[사용자] 등)이 들어 있습니다 — 지우거나 실제 값을 직접 적으세요.',
    good: ['대상 서버 2대 점검'],
    bad: ['대상 서버 [IP주소] 점검'],
    since: '2026-11-27',
  },

  // ── 어디에 적나 (도구가 정한다) ──
  {
    id: 'worklog.client-tag',
    scope: 'worklog',
    part: PLACE,
    only: 'tool',
    say: '모든 고객사의 일지는 고객사 폴더 하나에 쓴다. 기본 고객사가 아니면 client에 그 이름을 준다 — 사안 줄에 [고객사] 표지가 붙는다. 고객사 일이 아닌 것(사내 공유·자료 작성·사내 회의)과 앱에 등록하지 않은 고객사의 일만 folder로 기타 폴더를 고른다(등록하지 않은 고객사는 제목에 이름을 넣는다).',
    onTool: 'fix',
    since: '2026-12-03',
  },
  {
    id: 'worklog.append-only',
    scope: 'worklog',
    part: PLACE,
    only: 'tool',
    say: '그 날짜의 일지가 있으면 덧붙이고, 없으면 새로 만든다. 그날 일지에 같은 사안의 ■ 블록이 이미 있으면 도구가 그 블록 안에 덧붙인다(■ 줄은 다시 쓰지 않는다 — 메모는 있던 메모 뒤, ▶는 있던 ▶ 뒤, 전달물은 블록 끝). 같은 사안이 없으면 일지 끝에 새 블록으로 붙인다. 이미 적힌 줄은 고치지 않는다 — 첫 줄 제목과 파일 이름도 이번 작업의 summary를 끝에 더하기만 한다. 사람이 이미 적어 둔 내용과 겹치는 것은 쓰지 않는다 — 먼저 그날 일지를 읽고, 새로 확인된 것만 같은 사안(case)으로 덧붙인다.',
    onTool: 'reject',
    since: '2026-12-21',
  },
  {
    id: 'worklog.file-title',
    scope: 'worklog',
    part: PLACE,
    only: 'tool',
    say: `새 일지의 제목은 첫 사안의 summary고, 그 뒤 사안의 summary가 ", "로 이어진다. 파일 이름의 제목이 ${FILE_TITLE_MAX}자를 넘게 되면 첫 줄 제목에만 더하고 파일 이름은 그대로 둔다. 그날 일지에 있는 사안은 누가 적었든 모두 제목에 요약이 있어야 한다 — 결과의 untitled에 사안이 나오면 planner_worklog_title로 그 사안의 summary를 더한다.`,
    onTool: 'tell',
    since: '2026-12-17',
  },
];

const fact = (text: string, ...details: string[]) => ({ text, details });

/** 본보기 — 메일로 오간 사안, 내가 만들어 보낸 전달물이 있는 사안, 회의록이 있는 회의. 값은 모두 합성이다 */
export const EXAMPLE_DRAFTS: readonly CaseDraft[] = [
  {
    title: '수집 서버 설치파일 전달',
    summary: '수집 서버 설치파일 전달',
    who: ['홍길동'],
    channel: '메일',
    notes: ['3/5 본사 설치, 시험 3/9~12 예정'],
    acts: [
      { text: '수집 서버·DB 에이전트 설치파일 전달', facts: [fact('collector-x.y.z.tar.gz'), fact('agent.linux.23.26.4.tar.gz')] },
      { text: '설치파일 반입 방법 확인 요청', facts: [fact('설치파일 링크는 보안 정책상 접근 불가'), fact('(김철수/메일) USB 반입 가능')] },
      { text: '설치파일 USB 반입 안내', facts: [] },
    ],
    deliverables: [],
  },
  {
    title: '이벤트 알림 수신 설정 전수 확인',
    summary: '운영팀 알림 수신 설정 전수 확인',
    who: ['홍길동'],
    channel: '메신저',
    notes: [],
    acts: [
      { text: '기술 문의', facts: [fact('수신 설정을 한 번에 조회하는 화면이나 API가 있는지')] },
      { text: '알림 수신 설정 조회 쿼리 작성 및 공유', facts: [fact('대상: 전 프로젝트의 알림 수신 설정 (pid, 이름, 사용 여부)')] },
    ],
    deliverables: [{ name: '알림 수신 설정 조회 쿼리', raw: 'SELECT p.pid, c.name, c.enabled\nFROM notice_config c\nJOIN project p ON p.id = c.project_id\nORDER BY p.pid;' }],
  },
  {
    title: '수집 서버 증설 회의',
    summary: '수집 서버 증설 회의',
    calendar: true,
    notes: ['회의록: Notion 예시 회의 > 수집 서버 증설 회의'],
    acts: [{ text: '증설 대상 및 일정 협의', facts: [fact('대상: 수집 서버 2대'), fact('3/12 증설 진행', '수집이 끊기지 않게 한 대씩 교체')] }],
    deliverables: [],
  },
];
