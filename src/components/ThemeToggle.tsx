import { Moon, Sun } from 'lucide-react';
import type { Theme } from '../hooks/useTheme';
import { Segmented } from './Segmented';

interface Props {
  theme: Theme;
  onChange: (next: Theme) => void;
}

/** 밝게 · 어둡게 — 글꼴과 배치는 같고 색만 다르다. 저장 값(paper · mono)은 예전 그대로 쓴다 */
export function ThemeToggle({ theme, onChange }: Props) {
  return (
    <Segmented
      label="화면 밝기"
      value={theme}
      onChange={onChange}
      options={[
        { value: 'paper', label: '밝게', icon: <Sun size={13} /> },
        { value: 'mono', label: '어둡게', icon: <Moon size={13} /> },
      ]}
    />
  );
}
