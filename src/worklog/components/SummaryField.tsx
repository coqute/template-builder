import { INPUT } from '../../components/Modal';

/** 일지의 첫 줄 제목과 파일 이름에 더할 요약 — 대화 → 블록과 할 일 → 일지의 창이 함께 쓴다 */
export function SummaryField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <label className="block">
      <span className="mb-1 block text-note leading-4 font-semibold text-fg">제목에 더할 요약 — 일지의 첫 줄 제목과 파일 이름 끝에 이어 붙습니다</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} className={INPUT} data-testid="title-summary" placeholder="비우면 제목을 바꾸지 않습니다" spellCheck={false} />
    </label>
  );
}
