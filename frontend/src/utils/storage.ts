/**
 * 本地浏览器安全存储工具（兼容隐私无痕模式与存储配额异常）
 */

export const STORAGE_KEYS = {
  WATCHLIST: 'fundpulse:watchlist:v1',
  LEGACY_MIGRATED_PREFIX: 'fundpulse:migrated:',
  THEME: 'fundpulse:theme',
  IMPORT_PASSCODE: 'fundpulse:import_passcode',
  USER_GEMINI_KEY: 'fundpulse:user_gemini_key',
  AUTH_TOKEN: 'fundpulse:auth_token',
  AUTH_USER: 'fundpulse:auth_user',
} as const;

export function safeGetStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSetStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 忽略无痕模式或存储配额受限异常
  }
}

export function safeRemoveStorage(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // 忽略无痕模式受限异常
  }
}
