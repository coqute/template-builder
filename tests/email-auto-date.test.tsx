/**
 * 손대지 않은 날짜 칸은 오늘을 따라간다 (v0.34.2).
 * 전에는 새 글을 만들 때 한 번만 오늘로 채워서, 남아 있던 글에 이어 쓰면 글을 시작한 날의 날짜가 그대로 나갔다
 * (12/08에 시작한 글로 12/11에 보낸 문의가 12/08로 나감). 여기서는 그 길들을 날짜를 바꿔 가며 고정한다.
 * 픽스처의 이름·값은 모두 합성 값이다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { coerceDocState, useEmailDoc } from '../src/email/useEmailDoc';
import { followToday, followsToday, withField, withTodayFollowed } from '../src/email/autoDate';
import { applyCompose } from '../src/ai/emailCompose';
import { getTemplate, setTemplateOverlays, todayDateKeys } from '../src/email/templates';
import { renderEmailPlain } from '../src/email/render';
import { EmailFieldForm } from '../src/email/components/EmailFieldForm';
import type { EmailDocState, EmailTemplateData } from '../src/email/types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const KEY = 'tb:email-doc:v1';
const DEC8 = new Date(2026, 11, 8, 10, 0);
const DEC11 = new Date(2026, 11, 11, 11, 30);
const on = (d: Date) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(d);
};
const saved = () => JSON.parse(store.get(KEY)!) as EmailDocState;
const doc = (over: Partial<EmailDocState> = {}): EmailDocState => ({
  templateId: 'tech-inquiry',
  fieldValues: { requestDate: '2026-12-08', customer: 'AB Z+' },
  bodyHtml: '',
  ...over,
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  store.clear();
  setTemplateOverlays([], []);
});

describe('followToday — 글 하나를 오늘에 맞추기', () => {
  it('따라가는 날짜 칸만 오늘로 바꾸고, 바꿀 것이 없으면 받은 글을 그대로 돌려준다', () => {
    const a = doc({ autoDates: ['requestDate'] });
    const b = followToday(a, ['requestDate'], '2026-12-11');
    expect(b.fieldValues).toEqual({ requestDate: '2026-12-11', customer: 'AB Z+' });
    expect(b.autoDates).toEqual(['requestDate']);
    expect(a.fieldValues.requestDate).toBe('2026-12-08'); // 받은 글은 그대로
    expect(followToday(b, ['requestDate'], '2026-12-11')).toBe(b); // 같은 객체 — 다시 그리지 않는다
  });

  it('손으로 고른 날짜(표시에서 빠진 칸)는 그대로 둔다', () => {
    const a = doc({ autoDates: [] });
    expect(followToday(a, ['requestDate'], '2026-12-11')).toBe(a);
  });

  it('표시가 없는 옛 글 — 앞날이 아닌 날짜는 손대지 않은 것으로 보고, 앞날은 고른 것으로 본다', () => {
    const past = followToday(doc(), ['requestDate'], '2026-12-11');
    expect(past.fieldValues.requestDate).toBe('2026-12-11');
    expect(past.autoDates).toEqual(['requestDate']);

    const empty = followToday(doc({ fieldValues: {} }), ['requestDate'], '2026-12-11');
    expect(empty.fieldValues.requestDate).toBe('2026-12-11');

    const future = followToday(doc({ fieldValues: { requestDate: '2026-12-20' } }), ['requestDate'], '2026-12-11');
    expect(future.fieldValues.requestDate).toBe('2026-12-20');
    expect(future.autoDates).toEqual([]); // 한 번 정해지면 다시 묻지 않는다
  });

  it('서식을 아직 모르면 그대로 두고, 서식에 없는 칸은 표시에서 뺀다', () => {
    const a = doc({ templateId: 'team-later' });
    expect(todayDateKeys('team-later')).toBeNull();
    expect(followToday(a)).toBe(a);

    const b = followToday(doc({ autoDates: ['requestDate', 'gone'] }), ['requestDate'], '2026-12-08');
    expect(b.autoDates).toEqual(['requestDate']);
  });

  it('서식에서 오늘이 기본값인 날짜 칸만 대상이다 — 기간을 적는 날짜 칸은 아니다', () => {
    expect(todayDateKeys('tech-inquiry')).toEqual(['requestDate']);
    expect(todayDateKeys('license-delivery')).toEqual([]);
    const lic = doc({ templateId: 'license-delivery', fieldValues: { startDate: '2026-01-01', endDate: '2026-06-30' } });
    const out = followToday(lic, todayDateKeys('license-delivery'), '2026-12-11');
    expect(out.fieldValues).toEqual({ startDate: '2026-01-01', endDate: '2026-06-30' });
  });

  it('withField — 따라가던 날짜 칸을 손으로 고치면 고정, 다른 칸은 표시를 건드리지 않는다', () => {
    const a = doc({ autoDates: ['requestDate'] });
    const picked = withField(a, 'requestDate', '2026-12-01');
    expect(picked.fieldValues.requestDate).toBe('2026-12-01');
    expect(followsToday(picked, 'requestDate')).toBe(false);
    const other = withField(a, 'customer', '가나스토어');
    expect(followsToday(other, 'requestDate')).toBe(true);
  });

  it('withTodayFollowed — [오늘로]: 오늘로 바꾸고 다시 따라가게, 대상이 아닌 칸은 그대로', () => {
    const fixed = doc({ autoDates: [] });
    const back = withTodayFollowed(fixed, 'requestDate', ['requestDate'], '2026-12-11');
    expect(back.fieldValues.requestDate).toBe('2026-12-11');
    expect(back.autoDates).toEqual(['requestDate']);
    expect(withTodayFollowed(fixed, 'customer', ['requestDate'], '2026-12-11')).toBe(fixed);
  });
});

describe('useEmailDoc — 남아 있던 글의 요청일자', () => {
  it('12/08에 시작한 글을 12/11에 다시 켜면 12/11이다 (전에는 12/08 그대로 나갔다)', () => {
    on(DEC8);
    const first = renderHook(() => useEmailDoc());
    expect(first.result.current.doc.fieldValues.requestDate).toBe('2026-12-08');
    expect(first.result.current.doc.autoDates).toEqual(['requestDate']);
    act(() => first.result.current.setField('customer', 'AB Z+'));
    first.unmount(); // 앱을 끔 — 글은 남는다

    vi.setSystemTime(DEC11);
    const again = renderHook(() => useEmailDoc());
    expect(again.result.current.doc.fieldValues.requestDate).toBe('2026-12-11');
    expect(again.result.current.doc.fieldValues.customer).toBe('AB Z+'); // 다른 칸은 그대로
    expect(saved().fieldValues.requestDate).toBe('2026-12-11');
    // 나가는 글에도 오늘 날짜
    const text = renderEmailPlain(getTemplate('tech-inquiry')!, again.result.current.doc.fieldValues, '');
    expect(text).toContain('2026-12-11');
    expect(text).not.toContain('2026-12-08');
  });

  it('표시가 없는 옛 글(이 기능 앞에 저장된 것)도 다시 켜면 오늘로 맞추고 표시를 적는다', () => {
    on(DEC11);
    store.set(KEY, JSON.stringify(doc({ bodyHtml: '<p>앞 문의의 글</p>' })));
    const { result } = renderHook(() => useEmailDoc());
    expect(result.current.doc.fieldValues.requestDate).toBe('2026-12-11');
    expect(result.current.doc.bodyHtml).toBe('<p>앞 문의의 글</p>');
    expect(saved().autoDates).toEqual(['requestDate']);
  });

  it('앱을 켜 둔 채 날이 바뀌면 — 창으로 돌아올 때, 다른 칸을 고칠 때 오늘로 맞춘다', () => {
    on(DEC8);
    const a = renderHook(() => useEmailDoc());
    vi.setSystemTime(DEC11);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(a.result.current.doc.fieldValues.requestDate).toBe('2026-12-11');
    a.unmount();
    store.clear();

    vi.setSystemTime(DEC8);
    const b = renderHook(() => useEmailDoc());
    vi.setSystemTime(DEC11);
    act(() => b.result.current.setField('customer', 'AB Z+'));
    expect(b.result.current.doc.fieldValues.requestDate).toBe('2026-12-11');
    b.unmount();
    store.clear();

    vi.setSystemTime(DEC8);
    const c = renderHook(() => useEmailDoc());
    vi.setSystemTime(DEC11);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(c.result.current.doc.fieldValues.requestDate).toBe('2026-12-11');
  });

  it('[서술 → 문의]로 넣어도 손대지 않은 날짜는 오늘이다 — 날짜 칸은 여전히 보내지도 받지도 않는다', () => {
    on(DEC8);
    const h = renderHook(() => useEmailDoc());
    vi.setSystemTime(DEC11);
    const t = getTemplate('tech-inquiry')!;
    // 창을 열어 둔 사이 날이 바뀐 글(12/08) 그대로 넣기를 누른 경우
    const stale = h.result.current.doc;
    expect(stale.fieldValues.requestDate).toBe('2026-12-08');
    const next = applyCompose(t, stale, { fields: { topic: '새 문의', issue: '새 이슈', requestDate: '2026-01-01' }, body: '본문' });
    expect(next.fieldValues.requestDate).toBe('2026-12-08'); // 받은 날짜 값은 넣지 않는다
    expect(next.autoDates).toEqual(['requestDate']); // 표시는 이어진다
    act(() => h.result.current.loadDoc(next));
    expect(h.result.current.doc.fieldValues.requestDate).toBe('2026-12-11');
    expect(h.result.current.doc.fieldValues.topic).toBe('새 문의');
  });

  it('손으로 고른 날짜는 날이 바뀌어도, 다시 켜도, [서술 → 문의]로 넣어도 그대로다', () => {
    on(DEC8);
    const h = renderHook(() => useEmailDoc());
    act(() => h.result.current.setField('requestDate', '2026-12-07')); // 고객이 물어 온 날로 고름
    expect(h.result.current.doc.autoDates).toEqual([]);
    vi.setSystemTime(DEC11);
    act(() => void window.dispatchEvent(new Event('focus')));
    act(() => h.result.current.setField('customer', 'AB Z+'));
    expect(h.result.current.doc.fieldValues.requestDate).toBe('2026-12-07');
    const next = applyCompose(getTemplate('tech-inquiry')!, h.result.current.doc, { fields: { topic: '새 문의' } });
    act(() => h.result.current.loadDoc(next));
    expect(h.result.current.doc.fieldValues.requestDate).toBe('2026-12-07');
    h.unmount();
    const again = renderHook(() => useEmailDoc());
    expect(again.result.current.doc.fieldValues.requestDate).toBe('2026-12-07');
    expect(saved().autoDates).toEqual([]);
  });

  it('[오늘로] — 고른 날짜를 오늘로 바꾸고 다시 따라가게 한다', () => {
    on(DEC8);
    const h = renderHook(() => useEmailDoc());
    act(() => h.result.current.setField('requestDate', '2026-12-01'));
    act(() => h.result.current.followTodayField('requestDate'));
    expect(h.result.current.doc.fieldValues.requestDate).toBe('2026-12-08');
    expect(h.result.current.doc.autoDates).toEqual(['requestDate']);
    vi.setSystemTime(DEC11);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(h.result.current.doc.fieldValues.requestDate).toBe('2026-12-11');
  });

  it('날짜 칸을 지우는 중(빈 값)에는 오늘로 되돌려 넣지 않는다 — 칸을 나눠 치는 입력을 막지 않게', () => {
    on(DEC11);
    const h = renderHook(() => useEmailDoc());
    act(() => h.result.current.setField('requestDate', ''));
    expect(h.result.current.doc.fieldValues.requestDate).toBe('');
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(h.result.current.doc.fieldValues.requestDate).toBe('');
  });

  it('[새 이메일]·서식 바꾸기로 만든 글은 다시 오늘을 따라간다', () => {
    on(DEC8);
    const h = renderHook(() => useEmailDoc());
    act(() => h.result.current.setField('requestDate', '2026-12-01'));
    vi.setSystemTime(DEC11);
    act(() => h.result.current.resetDoc());
    expect(h.result.current.doc.fieldValues.requestDate).toBe('2026-12-11');
    expect(h.result.current.doc.autoDates).toEqual(['requestDate']);
    act(() => h.result.current.setTemplateId('license-delivery'));
    expect(h.result.current.doc.autoDates).toEqual([]);
    act(() => h.result.current.setTemplateId('tech-inquiry'));
    expect(h.result.current.doc.autoDates).toEqual(['requestDate']);
  });

  it('저장한 입력값 파일 — 표시가 그대로 오가고, 열면 손대지 않은 날짜는 여는 날이 된다', () => {
    on(DEC11);
    const kept = coerceDocState(JSON.parse(JSON.stringify(doc({ autoDates: ['requestDate'] }))));
    expect(kept?.autoDates).toEqual(['requestDate']);
    expect(coerceDocState(doc())).not.toHaveProperty('autoDates'); // 옛 파일 — 표시 없음
    expect(coerceDocState({ ...doc(), autoDates: ['requestDate', 3, null] })?.autoDates).toEqual(['requestDate']);

    const h = renderHook(() => useEmailDoc());
    act(() => h.result.current.loadDoc(kept!, { fresh: true }));
    expect(h.result.current.doc.fieldValues.requestDate).toBe('2026-12-11');
    // 고른 날짜로 저장한 파일은 그 날짜 그대로
    act(() => h.result.current.loadDoc(doc({ fieldValues: { requestDate: '2026-12-01' }, autoDates: [] }), { fresh: true }));
    expect(h.result.current.doc.fieldValues.requestDate).toBe('2026-12-01');
  });

  it('나중에 실리는 서식(팀·개인)의 글은 서식이 실린 뒤에 맞춘다', () => {
    on(DEC11);
    const team: EmailTemplateData = {
      id: 'team-later',
      name: '팀 서식',
      subjectPattern: '{topic}',
      sections: [
        {
          title: '',
          fields: [
            { key: 'topic', label: '주제', type: 'text' },
            { key: 'sentOn', label: '보내는 날', type: 'date', default: 'today' },
          ],
        },
      ],
      hasBody: false,
    };
    store.set(KEY, JSON.stringify({ templateId: 'team-later', fieldValues: { topic: '점검', sentOn: '2026-12-08' }, bodyHtml: '' }));
    const h = renderHook(({ v }) => useEmailDoc(v), { initialProps: { v: 0 } });
    expect(h.result.current.doc.fieldValues.sentOn).toBe('2026-12-08'); // 서식을 모르는 동안은 그대로
    expect(saved().templateId).toBe('team-later');
    setTemplateOverlays([team], []);
    h.rerender({ v: 1 });
    expect(h.result.current.doc.fieldValues.sentOn).toBe('2026-12-11');
    expect(h.result.current.doc.autoDates).toEqual(['sentOn']);
  });
});

describe('입력항목의 날짜 칸 — 따라가는지 보이고, 고른 날짜는 [오늘로]로 돌린다', () => {
  const t = getTemplate('tech-inquiry')!;

  it('손대지 않은 칸은 "오늘을 따라감", 단추는 없다', () => {
    render(<EmailFieldForm template={t} values={{ requestDate: '2026-12-11' }} onChange={() => {}} autoDates={['requestDate']} onFollowToday={() => {}} />);
    expect(screen.getByTestId('date-follows-requestDate').textContent).toContain('오늘을 따라감');
    expect(screen.queryByRole('button', { name: '오늘로' })).toBeNull();
  });

  it('고른 날짜는 "직접 고른 날짜"와 [오늘로] — 누르면 그 칸을 알려 준다', () => {
    const follow = vi.fn();
    const change = vi.fn();
    render(<EmailFieldForm template={t} values={{ requestDate: '2026-12-01' }} onChange={change} autoDates={[]} onFollowToday={follow} />);
    expect(screen.getByTestId('date-fixed-requestDate').textContent).toContain('직접 고른 날짜');
    fireEvent.click(screen.getByRole('button', { name: '오늘로' }));
    expect(follow).toHaveBeenCalledWith('requestDate');
    expect(change).not.toHaveBeenCalled();
  });

  it('날짜를 고르는 순간 상태가 바뀌어도 날짜 칸은 같은 요소다(초점이 남는다) · 이름표를 눌러도 [오늘로]는 눌리지 않는다', () => {
    on(DEC11);
    const follow = vi.fn();
    function Form() {
      const d = useEmailDoc();
      return (
        <EmailFieldForm
          template={t}
          values={d.doc.fieldValues}
          onChange={d.setField}
          autoDates={d.doc.autoDates}
          onFollowToday={(k) => {
            follow(k);
            d.followTodayField(k);
          }}
        />
      );
    }
    render(<Form />);
    const input = screen.getByLabelText(/요청일자/) as HTMLInputElement;
    expect(input.type).toBe('date');
    expect(input.value).toBe('2026-12-11');
    input.focus();
    fireEvent.change(input, { target: { value: '2026-12-01' } });
    expect(screen.getByLabelText(/요청일자/)).toBe(input); // 다시 만들어지지 않았다
    expect(document.activeElement).toBe(input);
    expect(screen.getByTestId('date-fixed-requestDate')).toBeTruthy();

    fireEvent.click(screen.getByText('요청일자', { exact: false, selector: 'label b' }));
    expect(follow).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '오늘로' }));
    expect(follow).toHaveBeenCalledWith('requestDate');
    expect((screen.getByLabelText(/요청일자/) as HTMLInputElement).value).toBe('2026-12-11');
    expect(screen.getByLabelText(/요청일자/)).toBe(input);
    expect(screen.queryByRole('button', { name: '오늘로' })).toBeNull();
    expect(screen.getByTestId('date-follows-requestDate')).toBeTruthy();
  });

  it('오늘이 기본값이 아닌 날짜 칸(기간)에는 표시도 단추도 없다', () => {
    render(<EmailFieldForm template={getTemplate('license-delivery')!} values={{}} onChange={() => {}} autoDates={[]} onFollowToday={() => {}} />);
    expect(screen.queryByText(/오늘을 따라감|직접 고른 날짜/)).toBeNull();
    expect(screen.queryByRole('button', { name: '오늘로' })).toBeNull();
  });
});
