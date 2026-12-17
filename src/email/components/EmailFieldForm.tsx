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
    // 보낼 메일의 표와 같은 순서 · 같은 모양(왼쪽 칸 이름, 오른쪽 값) — 어느 칸이 메일의 어디로 가는지 눈으로 이어진다.
    // 칸 이름을 입력 칸 위에 얹던 때보다 한 줄이 절반 높이라 서식 하나가 한 화면에 든다(v0.35.0).
    <div className="em-form">
      {template.sections.map((section, si) => (
        <fieldset key={si}>
          {section.title && <legend>{section.title}</legend>}
          <div>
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
  // 오늘이 기본값인 날짜 칸(요청일자) — 손대지 않으면 글을 쓰는 날의 날짜가 되고, 직접 고르면 그 날짜로 남는다
  const todayDate = field.type === 'date' && field.default === 'today';
  // 주간보고 비주얼 편집기와 같은 입력 칸(ms-input·ms-area)을 쓴다
  const inputCls = 'ms-input w-full';
  const id = useId();
  if (todayDate) {
    // 날짜 칸과 [오늘로]는 한 줄에 나란히 — 단추는 이름표(label) 밖에 둔다(안에 두면 이름표를 누를 때 단추가 눌린다).
    // 따라가는 중이든 고정이든 날짜 칸은 같은 자리의 같은 요소다 — 날짜를 치는 도중 상태가 바뀌어도 초점이 남는다.
    const fixed = !followsToday;
    return (
      <div className="em-row">
        <label htmlFor={id} className="em-name">
          <b>
            {field.label}
            {field.required && <Must />}
          </b>
          {fixed ? (
            <span
              data-testid={`date-fixed-${field.key}`}
              title="이 날짜 그대로 나갑니다. [오늘로]를 누르면 다시 메일을 쓰는 날의 날짜를 따라갑니다."
            >
              직접 고른 날짜
            </span>
          ) : (
            <span
              data-testid={`date-follows-${field.key}`}
              title="손대지 않으면 메일을 쓰는 날의 날짜가 됩니다. 날짜를 직접 고르면 그 날짜로 남습니다."
            >
              오늘을 따라감
            </span>
          )}
        </label>
        <div className="flex min-w-0 gap-1.5">
        <input
          id={id}
          type="date"
          className="ms-input w-[160px]"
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
      </div>
    );
  }
  return (
    <label className="em-row">
      <span className="em-name">
        <b>
          {field.label}
          {field.required && <Must />}
        </b>
        {field.introLead && <span>표 위의 문단</span>}
        {field.bodyLead && <span>요청내용의 첫머리</span>}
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

/** 꼭 채울 칸 — 별표를 읽지 않아도 알게 이름을 단다 */
function Must() {
  return (
    <i title="꼭 채울 칸" aria-label="꼭 채울 칸">
      *
    </i>
  );
}
