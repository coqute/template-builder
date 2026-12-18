/**
 * 확인 절차(v0.38.0) — 매뉴얼 .md 읽기(절·카드·이름표 줄·표·코드)·복사할 글·찾기 글, 화면 그리기, 폴더 읽기(app.json의 고른 폴더 → 기본 폴더).
 * 내용은 모두 합성 값이다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SAMPLE_MANUAL } from '../src/manual/api';
import { caseSearchText, itemText, parseBlocks, parseManual } from '../src/manual/parse';
import { ManualView, branchName, isCopyLabel, plain, toFlow } from '../src/manual/ManualView';
import { isManualName, manualFolder, readManualFolder } from '../electron/manual-core';
import { writeAppInfo } from '../electron/planner-store';
import { allowSlowDisk, removeDir } from './disk';

const app = SAMPLE_MANUAL[0];

describe('매뉴얼 읽기', () => {
  it('제목·설명·절·카드를 나눈다', () => {
    const doc = parseManual(app.name, app.text);
    expect(doc.title).toBe('앱 모니터링');
    expect(doc.subtitle).toBe('애플리케이션 에이전트');
    expect(doc.lead).toEqual([{ kind: 'p', text: '에이전트가 수집 서버로 보내고, 프로젝트 화면의 에이전트 목록에 보인다.' }]);
    expect(doc.sections.map((s) => s.title)).toEqual(['구성 한눈에', '문의 유형별 첫 확인', '회신에 쓸 수 있는 명령·설정', '확인하지 못한 것']);
    const cases = doc.sections[1].cases;
    expect(cases.map((c) => c.title)).toEqual(['설치 후 에이전트가 목록에 안 보임', '일부 지표만 안 보임']);
    expect(new Set(doc.sections.flatMap((s) => [s.id, ...s.cases.map((c) => c.id)])).size).toBe(6);
  });

  it('이름표 줄과 하위 목록', () => {
    const [list] = parseManual(app.name, app.text).sections[1].cases[0].blocks;
    expect(list.kind).toBe('list');
    if (list.kind !== 'list') return;
    expect(list.items.map((i) => i.label)).toEqual(['회신 전에 우리가 볼 것', '첫 회신에서 물을 것', '첫 회신 문장', '실제 회신 원문', '답에 따른 다음 단계', '흔한 원인', '근거']);
    const next = list.items[4];
    expect(next.text).toBe('');
    expect(next.children.map((c) => c.text)).toEqual(['연결 실패 → 수집 서버 주소와 포트를 확인한다', '로그가 없으면 기동 옵션을 받는다']);
  });

  it('표 — 칸 안의 \\|는 글자', () => {
    const [table] = parseManual(app.name, app.text).sections[2].blocks;
    expect(table).toEqual({ kind: 'table', head: ['목적', '명령·설정', '근거'], rows: [['에이전트 기동 확인', '`ps -ef | grep agent`', '예시 사례 A-002']] });
  });

  it('코드 블록 안의 # 줄은 제목이 아니다', () => {
    const doc = parseManual('x.md', '# 제목\n## 절\n```bash\n# 주석\n## 이것도\n```\n');
    expect(doc.sections).toHaveLength(1);
    expect(doc.sections[0].blocks).toEqual([{ kind: 'code', lang: 'bash', text: '# 주석\n## 이것도' }]);
  });

  it('번호 목록·이어 쓴 줄·빈 줄 뒤의 들여 쓴 하위 목록', () => {
    const blocks = parseBlocks(['1. 하나', '   이어서', '', '   - 아래', '2. 둘']);
    expect(blocks).toEqual([
      {
        kind: 'list',
        ordered: true,
        items: [
          { text: '하나 이어서', children: [{ text: '아래', children: [] }] },
          { text: '둘', children: [] },
        ],
      },
    ]);
  });

  it('제목이 없으면 파일 이름', () => {
    expect(parseManual('03-망.md', '## 절\n본문').title).toBe('03-망');
  });

  it('복사할 글 — 따옴표를 벗기고 하위 줄은 들여 쓴다', () => {
    expect(itemText({ label: '첫 회신 문장', text: '"확인 부탁드립니다."', children: [] })).toBe('확인 부탁드립니다.');
    expect(itemText({ text: '1. 상태', children: [{ text: 'kubectl get pods', children: [] }] })).toBe('1. 상태\n  kubectl get pods');
    expect(isCopyLabel('첫 회신 문장')).toBe(true);
    expect(isCopyLabel('흔한 원인')).toBe(false);
  });

  it('찾기 글은 카드 제목·이름표·내용을 담는다', () => {
    const c = parseManual(app.name, app.text).sections[1].cases[0];
    const t = caseSearchText(c);
    for (const w of ['설치 후', '흔한 원인', '다른 프로젝트의 키', '기동 옵션']) expect(t).toContain(w);
  });
});

describe('매뉴얼 그리기 — 흐름도', () => {
  const nodesOf = (card: Element) => Array.from(card.querySelectorAll<HTMLElement>('[data-node]')).map((n) => n.dataset.node);

  it('이름표 줄을 단계 상자로 — 문의 → 먼저 확인 → 첫 회신 → 답에 따라(묶음) ┄ 흔한 원인', () => {
    const flow = toFlow(parseManual(app.name, app.text).sections[1].cases[0].blocks);
    expect(flow && { look: flow.look.length, reply: flow.reply.length, origin: flow.origin.length, answer: flow.answer.length, cause: flow.cause.length, source: flow.source.length }).toEqual({ look: 1, reply: 2, origin: 1, answer: 1, cause: 1, source: 1 });
    render(<ManualView doc={parseManual(app.name, app.text)} />);
    const [first] = document.querySelectorAll('[data-case]');
    expect(nodesOf(first)).toEqual(['ask', 'look', 'reply', 'branch-0', 'branch-1', 'cause']);
    expect(first.querySelectorAll('.mn-group [data-node]')).toHaveLength(2);
    expect(first.querySelector('.mn-link[data-loose]')).not.toBeNull();
    expect(first.querySelector('.mn-link-dot')).not.toBeNull();
    expect(first.querySelector('.mn-source')?.textContent).toContain('예시 사례 A-001');
  });

  it('처음에는 먼저 확인이 열리고, 첫 회신을 누르면 복사할 문장이 열린다', () => {
    render(<ManualView doc={parseManual(app.name, app.text)} />);
    const [first] = document.querySelectorAll<HTMLElement>('[data-case]');
    const detail = () => first.querySelector<HTMLElement>('.mn-detail')!;
    expect(detail().dataset.detail).toBe('look');
    expect(first.querySelector('[data-testid="manual-copy"]')).toBeNull();
    fireEvent.click(first.querySelector('[data-node="reply"]')!);
    expect(detail().dataset.detail).toBe('reply');
    expect(first.querySelector('[data-node="reply"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(first.querySelector('[data-testid="manual-copy"]')).not.toBeNull();
    // 실제로 보낸 회신은 상자가 아니라 첫 회신의 글 아래에 (복사 단추 없이)
    expect(detail().querySelector('.mn-origin')?.textContent).toContain('연결 기록이 보이지 않았습니다');
    expect(first.querySelectorAll('[data-testid="manual-copy"]')).toHaveLength(1);
    fireEvent.click(first.querySelector('[data-node="branch-1"]')!);
    expect(detail().textContent).toContain('기동 옵션');
  });

  it('상자의 두 줄은 서식 기호를 뗀 글', () => {
    render(<ManualView doc={parseManual(app.name, app.text)} />);
    const reply = document.querySelector('[data-case] [data-node="reply"] b');
    expect(reply?.textContent).toBe('에이전트 기동 로그 한 부분');
    expect(plain('"`ps` 확인 **꼭**"')).toBe('ps 확인 꼭');
    // 갈래 상자에는 `조건 → 조치`의 조건만
    expect(document.querySelector('[data-case] [data-node="branch-0"] b')?.textContent).toBe('연결 실패');
    expect(branchName('키가 다름 -> 바꾸고 재기동')).toBe('키가 다름');
    expect(branchName('조건 없는 글')).toBe('조건 없는 글');
  });

  it('이름표 줄이 없는 유형은 보통 글로', () => {
    const doc = parseManual('x.md', '# 제목\n## 절\n### 유형\n그냥 문단\n');
    render(<ManualView doc={doc} />);
    expect(document.querySelector('[data-case] [data-node]')).toBeNull();
    expect(document.querySelector('.mn-case-h')?.textContent).toContain('유형');
  });

  it('표의 코드', () => {
    render(<ManualView doc={parseManual(app.name, app.text)} />);
    expect(document.querySelector('.mn-table td code')?.textContent).toBe('ps -ef | grep agent');
  });
});

describe('매뉴얼 폴더', () => {
  allowSlowDisk();
  let tmp = '';
  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'tb-manual-'));
  });
  afterEach(async () => {
    await removeDir(tmp);
  });

  it('바로 아래의 .md만, 이름순(수는 수로), BOM은 떼고', async () => {
    await writeFile(path.join(tmp, '10-열.md'), '# 열');
    await writeFile(path.join(tmp, '2-둘.md'), '﻿# 둘');
    await writeFile(path.join(tmp, '~$임시.md'), 'x');
    await writeFile(path.join(tmp, '메모.txt'), 'x');
    const files = await readManualFolder(tmp);
    expect(files.map((f) => f.name)).toEqual(['2-둘.md', '10-열.md']);
    expect(files[0].text).toBe('# 둘');
    expect(isManualName('.숨김.md')).toBe(false);
  });

  it('고른 폴더가 먼저, 없으면 홈 기준 기본 폴더', async () => {
    const home = path.join(tmp, 'home');
    expect(await manualFolder(tmp, home)).toEqual({ folder: path.join(home, '.template-builder', 'manual'), picked: false });
    const mine = path.join(tmp, '내 매뉴얼');
    await writeAppInfo(tmp, { manualFolder: mine });
    expect(await manualFolder(tmp, home)).toEqual({ folder: mine, picked: true });
  });
});
