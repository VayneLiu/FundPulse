import { useCallback, useEffect, useState } from 'react';
import { STORAGE_KEYS, safeGetStorage, safeSetStorage } from '../utils/storage';

export type ThemeMode = 'dark' | 'light';

function getInitialTheme(): ThemeMode {
  const saved = safeGetStorage(STORAGE_KEYS.THEME);
  if (saved === 'light' || saved === 'dark') return saved;
  return 'dark';
}

export function useTheme() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);

  useEffect(() => {
    const root = document.documentElement;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (theme === 'light') {
      root.classList.remove('dark');
      root.classList.add('light');
      themeMeta?.setAttribute('content', '#F3F5F9');
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
      themeMeta?.setAttribute('content', '#020617');
    }
    safeSetStorage(STORAGE_KEYS.THEME, theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  return { theme, setTheme, toggleTheme };
}
