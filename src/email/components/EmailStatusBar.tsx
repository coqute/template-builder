import { AlertCircle, AlertTriangle, CheckCircle2, Mail } from 'lucide-react';
import type { EmailValidation } from '../validate';

interface Props {
  validation?: EmailValidation;
  recipientHint?: string;
  /** 템플릿 해석/렌더 실패 — 미리보기가 비는 원인을 사용자에게 보여준다 (이전엔 소비처가 없어 "입력 완료"로 오표시) */
  error?: string;
}

/** 이메일 모드 하단 상태바 — weekly StatusBar와 동일 높이(32px)로 전환 시 비율 점프 방지 */
export function EmailStatusBar({ validation, recipientHint, error }: Props) {
  const warnings = validation?.issues ?? [];

  return (
    <footer
      className="flex items-center justify-between border-t border-rule bg-bg-deep px-4 text-note leading-4 text-fg-soft"
      style={{ height: 'var(--gap-statusbar, 32px)' }}
    >
      <div className="flex min-w-0 items-center gap-3">
        {error ? (
          <span className="flex min-w-0 items-center gap-1.5" style={{ color: 'var(--stamp-red)' }} title={error}>
            <AlertCircle size={13} className="shrink-0" />
            <span className="truncate">
              {error}
            </span>
          </span>
        ) : warnings.length > 0 ? (
          <span className="flex min-w-0 items-center gap-1.5" style={{ color: 'var(--stamp-amber)' }}>
            <AlertTriangle size={13} className="shrink-0" />
            <span className="truncate">
              {warnings[0]?.message}
              {warnings.length > 1 && ` (그 밖에 ${warnings.length - 1}건)`}
            </span>
          </span>
        ) : (
          <span className="flex items-center gap-1.5" style={{ color: 'var(--stamp-green)' }}>
            <CheckCircle2 size={13} /> 빠진 칸이 없습니다
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3 text-fg-muted">
        {recipientHint && (
          <span className="hidden items-center gap-1 sm:flex">
            <Mail size={12} /> {recipientHint}
          </span>
        )}
        <span className="hidden md:inline">Ctrl+Enter 임시보관함</span>
      </div>
    </footer>
  );
}
