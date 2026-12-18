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
import { ManualView, coreOf, isCopyLabel, plain, quotesOf, readable, splitBranch, splitRefs, stripRefs, toFlow } from '../src/manual/ManualView';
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
    expect(list.items.map((i) => i.label)).toEqual(['핵심 확인', '핵심 질문', '핵심 갈래', '핵심 원인', '회신 전에 우리가 볼 것', '첫 회신에서 물을 것', '첫 회신 문장', '실제 회신 원문', '답에 따른 다음 단계', '흔한 원인', '근거']);
    const next = list.items[8];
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
          { text: '하나 이어서', ordered: true, children: [{ text: '아래', children: [] }] },
          { text: '둘', ordered: true, children: [] },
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

describe('매뉴얼 그리기 — 한눈에 · 네 칸 흐름', () => {
  const doc = () => parseManual(app.name, app.text);

  it('핵심 줄이 있으면 그것을, 없으면 상세 줄의 첫 글(근거 표기를 뗀)을 쓴다', () => {
    const [withCore, noCore] = doc().sections[1].cases.map((c) => coreOf(toFlow(c.blocks)!));
    expect(withCore).toMatchObject({
      look: '꺼진 에이전트라도 목록에 있는지 · 액세스 키 대조',
      ask: '에이전트 로그의 연결 실패 줄',
      branches: ['연결 실패 → 수집 서버 주소·포트 확인', '로그 없음 → 기동 옵션 받기'],
      cause: '다른 프로젝트의 키로 설치',
    });
    expect(withCore.say).toContain('확인 부탁드립니다.');
    expect(noCore).toMatchObject({ look: '같은 프로젝트의 다른 에이전트는 보이는지', ask: '', branches: [], cause: '' });
    expect(noCore.say).toBe('혹시 해당 에이전트만 버전이 다른 지 확인 부탁드립니다.');
  });

  it('한눈에 표 — 유형마다 한 줄, ` · `로 이은 글은 줄을 나눈다, 누르면 그 유형을 알린다', () => {
    const picked: string[] = [];
    render(<ManualView doc={doc()} onPickCase={(id) => picked.push(id)} />);
    const rows = document.querySelectorAll('[data-glance]');
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelectorAll('td')[0].querySelectorAll('.mn-lines > li')).toHaveLength(2);
    fireEvent.click(rows[1].querySelector('button')!);
    expect(picked).toEqual([doc().sections[1].cases[1].id]);
  });

  it('유형 카드 — 네 칸과 갈래(조건 → 조치), 첫 회신 문장 복사, 칸의 머리를 누르면 그 칸의 상세만 열린다', () => {
    render(<ManualView doc={doc()} />);
    const [first, second] = document.querySelectorAll<HTMLElement>('[data-case]');
    expect(Array.from(first.querySelectorAll<HTMLElement>('.mn-stepbox')).map((b) => b.dataset.step)).toEqual(['look', 'reply', 'answer', 'cause']);
    const branch = first.querySelector('.mn-branches > li');
    expect(branch?.querySelector('.mn-when')?.textContent).toBe('연결 실패');
    expect(branch?.textContent).toContain('수집 서버 주소·포트 확인');
    expect(first.querySelectorAll('[data-testid="manual-copy"]')).toHaveLength(1);
    const detail = () => first.querySelector<HTMLElement>('[data-testid="manual-detail"]');
    const head = (part: string) => first.querySelector<HTMLElement>(`.mn-stepbox[data-step="${part}"] button.mn-stepbox-h`)!;
    expect(detail()).toBeNull();

    // ② — 물을 것과, 실제로 보낸 회신은 인용 블록 + 덧말
    fireEvent.click(head('reply'));
    expect(detail()?.dataset.detail).toBe('reply');
    expect(head('reply').getAttribute('aria-expanded')).toBe('true');
    expect(detail()!.querySelector('.mn-q blockquote')?.textContent).toBe('우선 확인해보았으나 연결 기록이 보이지 않았습니다.');
    expect(detail()!.querySelector('.mn-q figcaption')?.textContent).toBe('예시 메일 A-001');

    // ① — 한 번에 한 칸. 근거는 문장에서 떼어 항목 아래 작은 줄로
    fireEvent.click(head('look'));
    expect(detail()?.dataset.detail).toBe('look');
    expect(detail()!.querySelector('.mn-d-main')?.textContent).toBe('프로젝트 > 에이전트 목록에 꺼진 에이전트라도 있는지');
    expect(detail()!.querySelector('.mn-d-refs')?.textContent).toBe('근거KB A-003, 예시 메일');

    // ③ — 조건 | 조치 두 칸, 화살표가 없는 줄은 한 칸
    fireEvent.click(head('answer'));
    const rows = detail()!.querySelectorAll('.mn-br-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('.mn-br-when')?.textContent).toBe('연결 실패');
    expect(rows[0].querySelector('.mn-br-then')?.textContent).toBe('수집 서버 주소와 포트를 확인한다');
    expect(rows[1].hasAttribute('data-plain')).toBe(true);

    // 같은 머리를 다시 누르면 닫힌다
    fireEvent.click(head('answer'));
    expect(detail()).toBeNull();
    // 상세가 없는 칸의 머리는 단추가 아니다
    expect(second.querySelector('.mn-stepbox[data-step="look"] button.mn-stepbox-h')).not.toBeNull();
    expect(second.querySelector('.mn-stepbox[data-step="answer"] button.mn-stepbox-h')).toBeNull();
  });

  it('유형이 없는 절은 접혀 있고 누르면 펴진다', () => {
    render(<ManualView doc={doc()} />);
    expect(document.querySelectorAll('.mn-fold')).toHaveLength(3);
    expect(document.querySelector('.mn-table')).toBeNull();
    const fold = Array.from(document.querySelectorAll<HTMLElement>('.mn-fold')).find((f) => f.textContent?.includes('명령'))!;
    fireEvent.click(fold.querySelector('button')!);
    expect(fold.querySelector('.mn-table td code')?.textContent).toBe('ps -ef | grep agent');
  });

  it('이름표 줄이 없는 유형은 보통 글로', () => {
    render(<ManualView doc={parseManual('x.md', '# 제목\n## 절\n### 유형\n그냥 문단\n')} />);
    expect(document.querySelector('[data-case] .mn-stepbox')).toBeNull();
    expect(document.querySelector('.mn-case-h')?.textContent).toContain('유형');
    expect(document.querySelector('[data-glance]')).toBeNull();
  });

  it('읽기 좋게 — 문장 끝과 ` — `에서 줄을 나누고 근거는 따로, 코드·인용 안에서는 나누지 않는다', () => {
    expect(readable('목록을 본다(KB 19ab). 없으면 `a — b. c` 옵션을 받는다 — 로그도 함께 — KB 1a2b (고객)')).toEqual({
      lines: ['목록을 본다', '없으면 `a — b. c` 옵션을 받는다', '로그도 함께'],
      refs: ['KB 19ab', 'KB 1a2b (고객)'],
    });
    // 괄호 안에서는 나누지 않는다
    expect(readable('env에 값을 넣는다(직접 쓴다 — 참조는 미지원). 파드를 재생성한다').lines).toEqual(['env에 값을 넣는다(직접 쓴다 — 참조는 미지원)', '파드를 재생성한다']);
    // 버전의 점 · 머리글자의 점에서는 나누지 않는다
    expect(readable('A. 에이전트 2.2.74 이상으로 올린다').lines).toEqual(['A. 에이전트 2.2.74 이상으로 올린다']);
    expect(quotesOf('"첫 문장입니다." — 2026-10-20 · RE: 제목 / "둘째 문장입니다." (12-10 「제목」)')).toEqual([
      { quote: '첫 문장입니다.', meta: '2026-10-20 · RE: 제목' },
      { quote: '둘째 문장입니다.', meta: '12-10 「제목」' },
    ]);
  });

  it('근거 표기 떼기 · 갈래 나누기', () => {
    expect(stripRefs('목록에 있는지(KB 19ab, 고객 A) 본다 — KB 1a2b (고객)')).toBe('목록에 있는지 본다');
    // 사이트 설정의 출처 낱말(작성자 표기)이 든 괄호 · 꼬리도 근거
    expect(stripRefs('옵션을 받는다(hgd 09-21 원문) — hgd 방식')).toBe('옵션을 받는다');
    expect(stripRefs('옵션을 받는다(abc 09-21 원문)')).toBe('옵션을 받는다(abc 09-21 원문)');
    expect(stripRefs('Java(17 이상)에서')).toBe('Java(17 이상)에서');
    // '메모리' 낱말이 든 본문 괄호는 근거가 아니다 · 줄 끝 '— 메모리 …' 꼬리는 근거
    expect(stripRefs('그래프가 0인지(CPU·메모리만 나오는지)')).toBe('그래프가 0인지(CPU·메모리만 나오는지)');
    expect(stripRefs('옵션을 넣는다 — 메모리 reference_x')).toBe('옵션을 넣는다');
    expect(splitRefs('a (docs java/install) b').map((p) => p.ref)).toEqual([false, true, false]);
    expect(splitBranch('키가 다름 -> 바꾸고 재기동')).toEqual(['키가 다름', '바꾸고 재기동']);
    expect(splitBranch('조건 없는 글')).toEqual(['조건 없는 글', '']);
    expect(plain('"`ps` 확인 **꼭**"')).toBe('ps 확인 꼭');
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
