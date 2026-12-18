/**
 * 확인 절차 화면이 쓰는 main 쪽 통로. 앱에서는 preload의 `window.reportApi`,
 * 웹 미리보기(vite dev)처럼 그것이 없으면 합성 매뉴얼로 도는 가짜 통로를 쓴다 — 화면 확인용이다.
 */
import type { ManualActionResult, ManualReadResult } from '../../electron/manual-types';

export interface ManualApi {
  preview: boolean;
  read(): Promise<ManualReadResult>;
  pick(): Promise<ManualActionResult>;
  open(name: string): Promise<ManualActionResult>;
  reveal(): Promise<ManualActionResult>;
}

/** 합성 매뉴얼 — 미리보기·테스트용 (실제 제품·고객 이름을 쓰지 않는다) */
export const SAMPLE_MANUAL: Array<{ name: string; text: string }> = [
  {
    name: '01-앱.md',
    text: [
      '# 앱 모니터링 — 애플리케이션 에이전트',
      '',
      '에이전트가 수집 서버로 보내고, 프로젝트 화면의 에이전트 목록에 보인다.',
      '',
      '## 구성 한눈에',
      '애플리케이션과 함께 뜬 에이전트가 수집 서버의 6600 포트로 데이터를 보낸다.',
      '',
      '## 문의 유형별 첫 확인',
      '',
      '### 설치 후 에이전트가 목록에 안 보임',
      '- **핵심 확인**: 꺼진 에이전트라도 목록에 있는지 · 액세스 키 대조',
      '- **핵심 질문**: 에이전트 로그의 연결 실패 줄',
      '- **핵심 갈래**:',
      '  - 연결 실패 → 수집 서버 주소·포트 확인',
      '  - 로그 없음 → 기동 옵션 받기',
      '- **핵심 원인**: 다른 프로젝트의 키로 설치',
      '- **회신 전에 우리가 볼 것**: 프로젝트 > 에이전트 목록에 꺼진 에이전트라도 있는지(KB A-003, 예시 메일)',
      '- **첫 회신에서 물을 것**: 에이전트 기동 로그 한 부분',
      '- **첫 회신 문장**: "해당 프로젝트에 에이전트가 보이지 않아 문의를 주신 것으로 보여집니다. 혹시 에이전트 로그에 연결 실패가 있는 지 확인 부탁드립니다."',
      '- **실제 회신 원문**: "우선 확인해보았으나 연결 기록이 보이지 않았습니다." (예시 메일 A-001)',
      '- **답에 따른 다음 단계**:',
      '  - 연결 실패 → 수집 서버 주소와 포트를 확인한다',
      '  - 로그가 없으면 기동 옵션을 받는다',
      '- **흔한 원인**: 다른 프로젝트의 키로 설치함',
      '- **근거**: 예시 사례 A-001',
      '',
      '### 일부 지표만 안 보임',
      '- **회신 전에 우리가 볼 것**: 같은 프로젝트의 다른 에이전트는 보이는지',
      '- **첫 회신 문장**: "혹시 해당 에이전트만 버전이 다른 지 확인 부탁드립니다."',
      '',
      '## 회신에 쓸 수 있는 명령·설정',
      '| 목적 | 명령·설정 | 근거 |',
      '|---|---|---|',
      '| 에이전트 기동 확인 | `ps -ef \\| grep agent` | 예시 사례 A-002 |',
      '',
      '## 확인하지 못한 것',
      '- 로그 파일의 기본 위치',
    ].join('\n'),
  },
  {
    name: '02-서버.md',
    text: [
      '# 서버 모니터링 — 서버 에이전트',
      '',
      '## 문의 유형별 첫 확인',
      '',
      '### 서버가 목록에 안 보임',
      '- **회신 전에 우리가 볼 것**: 서버 목록에서 이름으로 찾기',
      '- **첫 회신 문장**: "혹시 서버 에이전트 서비스가 기동되어 있는 지 확인 부탁드립니다."',
    ].join('\n'),
  },
];

function createPreview(): ManualApi {
  return {
    preview: true,
    read: async () => ({
      ok: true,
      folder: '(미리보기 — 합성 매뉴얼)',
      picked: false,
      exists: true,
      files: SAMPLE_MANUAL.map((f) => ({ ...f, mtime: 0 })),
    }),
    pick: async () => ({ ok: false, error: '미리보기에서는 폴더를 고를 수 없습니다.' }),
    open: async () => ({ ok: false, error: '미리보기에서는 파일을 열 수 없습니다.' }),
    reveal: async () => ({ ok: false, error: '미리보기에서는 폴더를 열 수 없습니다.' }),
  };
}

let preview: ManualApi | null = null;

export function manualApi(): ManualApi {
  const api = typeof window === 'undefined' ? undefined : window.reportApi;
  if (api?.manualRead) {
    return {
      preview: false,
      read: () => api.manualRead(),
      pick: () => api.manualPick(),
      open: (name) => api.manualOpen(name),
      reveal: () => api.manualReveal(),
    };
  }
  preview ??= createPreview();
  return preview;
}
