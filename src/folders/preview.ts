/**
 * 웹 미리보기용 가짜 폴더 — 합성 이름만 쓴다. 디스크를 읽지 않고, 열기·붙이기는 알림만 돌려준다.
 */
import type { FolderEntry, FolderRoot } from '../../electron/folders-types';
import { WORK_ROOT_ID } from '../../electron/folders-types';
import { addDays, todayIso } from '../lib/dates';
import type { FoldersApi } from './api';

type Dir = { [name: string]: Dir | null };

const TITLES = ['에이전트 설치 지원', '수집 점검', '웹훅 점검', '패치 일정 협의', '주간 미팅', '대시보드 권한', '알림 임계값 조정', '로그 수집 지연 확인', '정기점검 방문', '저장소 사용량 점검'];

/** 오늘부터 거슬러 올라가며 평일 n일의 일지 파일 이름 */
function logNames(n: number, step = 1): string[] {
  const out: string[] = [];
  let day = todayIso();
  while (out.length < n) {
    const dow = new Date(`${day}T00:00:00`).getDay();
    if (dow !== 0 && dow !== 6) out.push(`[${day}] ${TITLES[out.length % TITLES.length]}.txt`);
    day = addDays(day, -step);
  }
  return out;
}

const files = (names: string[]): Dir => Object.fromEntries(names.map((n) => [n, null]));

function buildTree(): Record<string, Dir> {
  return {
    [WORK_ROOT_ID]: {
      '고객사 작업 내용': files(logNames(45)),
      '기타 작업 내용': files(logNames(6, 9)),
      주간보고서: files(['[2026.11.30 ~ 2026.12.06] 주간 업무보고.md', '[2026.11.23 ~ 2026.11.29] 주간 업무보고.md', '[2026.11.16 ~ 2026.11.22] 주간 업무보고.md']),
      '자주 쓰는 명령.txt': null,
      '점검 체크리스트.txt': null,
    },
    'C:\\예시\\Document': {
      '제품 소개': files(['제품 소개서.pdf', '제품 소개서_요약.pptx', '기능 비교표.xlsx']),
      '설치·운영 매뉴얼': { 서버: files(['서버 에이전트 설치.pdf', '서버 운영 점검.pdf']), DB: files(['DB 모니터링 설치.pdf']) },
      제안서: files(['제안서_예시IT.pptx', '제안서_가나스토어.pptx']),
    },
    'C:\\예시\\guide-docs': {
      '서버 에이전트 설치 가이드': { images: files(['01-설치.png', '02-확인.png']), 'server-agent-install.md': null, '서버_에이전트_설치_가이드.pdf': null, '서버_에이전트_설치_가이드.pptx': null },
      '알림 설정 가이드': files(['alert-setup.md', '알림_설정_가이드.pdf']),
      '패치 절차 가이드': files(['patch-procedure.md', '패치_절차_가이드.pdf', '패치_절차_가이드.docx']),
    },
  };
}

export function createFoldersPreview(): FoldersApi {
  const tree = buildTree();
  let roots: FolderRoot[] = [
    { id: WORK_ROOT_ID, name: '작업 폴더', path: 'C:\\예시\\작업 폴더', work: true },
    { id: 'C:\\예시\\Document', name: 'Document', path: 'C:\\예시\\Document', work: false },
    { id: 'C:\\예시\\guide-docs', name: 'guide-docs', path: 'C:\\예시\\guide-docs', work: false },
  ];
  const note = { ok: false as const, error: '웹 미리보기입니다 — 파일과 폴더는 앱에서 열립니다.' };
  const at = (root: string, rel: string): Dir | null | undefined => {
    let cur: Dir | null | undefined = tree[root];
    for (const part of rel.split('/').filter(Boolean)) cur = cur?.[part];
    return cur;
  };
  return {
    preview: true,
    roots: async () => ({ ok: true, roots }),
    attach: async () => note,
    detach: async (id) => {
      roots = roots.filter((r) => r.work || r.id !== id);
      return { ok: true, roots };
    },
    list: async ({ root, rel }) => {
      const dir = at(root, rel);
      if (!dir) return { ok: false, error: '폴더가 없습니다 — 이름이 바뀌었거나 지워졌습니다.' };
      const names = Object.keys(dir);
      const entries: FolderEntry[] = [
        ...names.filter((n) => dir[n]).map((name) => ({ name, dir: true, count: Object.keys(dir[name] ?? {}).length })),
        ...names.filter((n) => !dir[n]).map((name) => ({ name, dir: false })),
      ];
      return { ok: true, entries, more: 0 };
    },
    open: async () => note,
    reveal: async () => note,
  };
}
