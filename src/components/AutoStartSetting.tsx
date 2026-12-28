/** 설정 — Windows에 로그인하면 앱 켜기. 설치한 앱에서만 보인다(개발 실행·웹 미리보기에서는 켤 수 없다) */
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { routinesApi } from '../routines/api';
import { Segmented } from './Segmented';

export function AutoStartSetting({ open }: { open: boolean }) {
  const api = useMemo(routinesApi, []);
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    if (!open || !api) return;
    let alive = true;
    void api.autoStartGet().then((s) => alive && setOn(s.supported ? s.on : null));
    return () => {
      alive = false;
    };
  }, [api, open]);
  if (!api || on === null) return null;
  const change = async (next: boolean) => {
    const s = await api.autoStartSet(next);
    setOn(s.supported ? s.on : null);
    if (s.error) toast.error(s.error);
  };
  return (
    <section className="dr-sec flex items-center justify-between gap-2" data-testid="autostart">
      <div>
        <h3>로그인하면 켜기</h3>
        <p className="text-note text-fg-muted">Windows에 로그인하면 이 앱을 켜서 아침 브리핑을 보여 줍니다.</p>
      </div>
      <Segmented
        label="로그인하면 켜기"
        value={on ? 'on' : 'off'}
        onChange={(v) => void change(v === 'on')}
        options={[
          { value: 'off', label: '끔' },
          { value: 'on', label: '켬' },
        ]}
      />
    </section>
  );
}
