import { useId } from 'react';
import type { EmailField, EmailTemplate } from '../types';

interface Props {
  template: EmailTemplate;
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  /** 손대지 않아 오늘을 따라가는 날짜 칸의 키 (src/email/autoDate.ts) */
  autoDates?: string[];
  /** 손으로 고른 날짜 칸을 다시 오늘을 따라가게 */
  onFollowToday?: (key: string) => void;
}

export function EmailFieldForm({ template, values, onChange, autoDates, onFollowToday }: Props) {
  return (
    <div className="space-y-3">
      {template.sections.map((section, si) => (
        <fieldset key={si}>
          {section.title && (
            <legend className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
              {section.title}
            </legend>
          )}
          {/* 2단 그리드 — 짧은 필드 반폭, wide/textarea 전폭 */}
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            {section.fields.map((field) => (
              <Field
                key={field.key}
                field={field}
                value={values[field.key] ?? field.default ?? ''}
                onChange={(v) => onChange(field.key, v)}
                followsToday={autoDates?.includes(field.key) ?? false}
                onFollowToday={onFollowToday ? () => onFollowToday(field.key) : undefined}
              />
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function Field({
  field,
  value,
  onChange,
  followsToday,
  onFollowToday,
}: {
  field: EmailField;
  value: string;
  onChange: (v: string) => void;
  followsToday: boolean;
  onFollowToday?: () => void;
}) {
  const fullWidth = field.wide || field.type === 'textarea';
  // 오늘이 기본값인 날짜 칸(요청일자) — 손대지 않으면 글을 쓰는 날의 날짜가 되고, 직접 고르면 그 날짜로 남는다
  const todayDate = field.type === 'date' && field.default === 'today';
  // 주간보고 비주얼 편집기와 같은 입력(ms-input·ms-area)·캡션(ms-caption) — 두 모드의 인상을 통일
  const inputCls = 'ms-input w-full';
  const id = useId();
  if (todayDate) {
    // 날짜 칸과 [오늘로]는 한 줄에 나란히 — 단추는 이름표(label) 밖에 둔다(안에 두면 이름표를 누를 때 단추가 눌린다).
    // 따라가는 중이든 고정이든 날짜 칸은 같은 자리의 같은 요소다 — 날짜를 치는 도중 상태가 바뀌어도 초점이 남는다.
    const fixed = !followsToday;
    return (
      <div
        className={['grid gap-x-1.5 gap-y-0.5', fullWidth ? 'col-span-2' : ''].join(' ')}
        style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}
      >
        <label htmlFor={id} className="ms-caption col-span-2">
          {field.label}
          {fixed ? (
            <span
              className="font-normal text-fg-muted"
              data-testid={`date-fixed-${field.key}`}
              title="이 날짜 그대로 나갑니다. [오늘로]를 누르면 다시 메일을 쓰는 날의 날짜를 따라갑니다."
            >
              {' '}
              · 직접 고른 날짜
            </span>
          ) : (
            <span
              className="font-normal text-fg-muted"
              data-testid={`date-follows-${field.key}`}
              title="손대지 않으면 메일을 쓰는 날의 날짜가 됩니다. 날짜를 직접 고르면 그 날짜로 남습니다."
            >
              {' '}
              · 오늘을 따라감
            </span>
          )}
          {field.required && <span style={{ color: 'var(--stamp-red)' }}> *</span>}
        </label>
        <input
          id={id}
          type="date"
          className="ms-input min-w-0"
          style={fixed && onFollowToday ? undefined : { gridColumn: '1 / -1' }}
          value={value === 'today' ? '' : value}
          onChange={(e) => onChange(e.target.value)}
        />
        {fixed && onFollowToday && (
          <button
            type="button"
            className="ms-today"
            title="오늘 날짜로 바꾸고, 다시 오늘을 따라가게 합니다"
            onClick={onFollowToday}
          >
            오늘로
          </button>
        )}
      </div>
    );
  }
  return (
    <label className={['flex flex-col gap-0.5', fullWidth ? 'col-span-2' : ''].join(' ')}>
      <span className="ms-caption">
        {field.label}
        {field.subjectOnly && <span className="text-fg-muted"> · 제목용</span>}
        {field.bodyLead && <span className="text-fg-muted"> · 본문 서두</span>}
        {field.introLead && <span className="text-fg-muted"> · 표 위 문단</span>}
        {field.required && <span style={{ color: 'var(--stamp-red)' }}> *</span>}
      </span>
      {field.type === 'select' ? (
        <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">(선택)</option>
          {field.options?.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      ) : field.type === 'date' ? (
        <input
          type="date"
          className={inputCls}
          value={value === 'today' ? '' : value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : field.type === 'textarea' ? (
        <textarea
          className="ms-area"
          rows={2}
          placeholder={field.placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        // text — options가 있으면 datalist로 자유입력+추천 (문의 제품처럼 값이 다양한 필드)
        <>
          <input
            type="text"
            className={inputCls}
            placeholder={field.placeholder}
            value={value}
            list={field.options ? `dl-${field.key}` : undefined}
            onChange={(e) => onChange(e.target.value)}
          />
          {field.options && (
            <datalist id={`dl-${field.key}`}>
              {field.options.map((opt) => (
                <option key={opt} value={opt} />
              ))}
            </datalist>
          )}
        </>
      )}
    </label>
  );
}
