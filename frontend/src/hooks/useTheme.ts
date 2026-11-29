import { useCallback, useEffect, useState } from 'react';
import { syncNativeSystemBars } from '../utils/nativeBridge';
import { STORAGE_KEYS, safeGetStorage, safeSetStorage } from '../utils/storage';

export type ThemeMode = 'dark' | 'light';

function getInitialTheme(): ThemeMode {
  const saved = safeGetStorage(STORAGE_KEYS.THEME);
  if (saved === 'light' || saved === 'dark') return saved;
  return 'dark';
}

function applyStatusBarColor(color: string): void {
  // 部分国产安卓浏览器在 PWA 模式下仅在重建 meta 标签时触发原生状态栏重绘
  const existing = document.querySelector('meta[name="theme-color"]');
  if (existing) existing.remove();
  const next = document.createElement('meta');
  next.name = 'theme-color';
  next.content = color;
  document.head.appendChild(next);
}

export function useTheme() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light') {
      root.classList.remove('dark');
      root.classList.add('light');
      applyStatusBarColor('#F5F6F8');
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
      applyStatusBarColor('#000000');
    }
    syncNativeSystemBars(theme);
    safeSetStorage(STORAGE_KEYS.THEME, theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  return { theme, setTheme, toggleTheme };
}
