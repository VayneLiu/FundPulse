import { useCallback, useEffect, useState } from 'react';
import type { AuthResponse, UserProfile } from '../types/portfolio';
import { UNAUTHORIZED_EVENT, authFetch, readApiError } from '../utils/apiClient';
import {
  STORAGE_KEYS,
  safeGetStorage,
  safeRemoveStorage,
  safeSetStorage,
} from '../utils/storage';

function loadCachedUser(): UserProfile | null {
  try {
    const raw = safeGetStorage(STORAGE_KEYS.AUTH_USER);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    if (parsed && typeof parsed.username === 'string') return parsed;
  } catch {
    // 忽略损坏缓存
  }
  return null;
}

export function useAuth() {
  const [token, setToken] = useState<string | null>(() => safeGetStorage(STORAGE_KEYS.AUTH_TOKEN));
  const [user, setUser] = useState<UserProfile | null>(loadCachedUser);
  const [checking, setChecking] = useState<boolean>(() =>
    Boolean(safeGetStorage(STORAGE_KEYS.AUTH_TOKEN)),
  );

  const clearSession = useCallback(() => {
    safeRemoveStorage(STORAGE_KEYS.AUTH_TOKEN);
    safeRemoveStorage(STORAGE_KEYS.AUTH_USER);
    setToken(null);
    setUser(null);
  }, []);

  const saveSession = useCallback((auth: AuthResponse) => {
    safeSetStorage(STORAGE_KEYS.AUTH_TOKEN, auth.token);
    safeSetStorage(STORAGE_KEYS.AUTH_USER, JSON.stringify(auth.user));
    setToken(auth.token);
    setUser(auth.user);
  }, []);

  // 启动时核验缓存令牌是否依然有效
  useEffect(() => {
    const savedToken = safeGetStorage(STORAGE_KEYS.AUTH_TOKEN);
    if (!savedToken) {
      setChecking(false);
      return;
    }

    const controller = new AbortController();
    authFetch('/api/auth/me', { signal: controller.signal }, { triggerLogoutOn401: false })
      .then(async (resp) => {
        if (!resp.ok) {
          clearSession();
          return;
        }
        const profile = (await resp.json()) as UserProfile;
        safeSetStorage(STORAGE_KEYS.AUTH_USER, JSON.stringify(profile));
        setUser(profile);
      })
      .catch(() => {
        // 网络瞬断时保留本地缓存用户信息，避免闪烁登出
      })
      .finally(() => setChecking(false));

    return () => controller.abort();
  }, [clearSession]);

  // 监听业务接口 401 自动登出
  useEffect(() => {
    const onUnauthorized = () => clearSession();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [clearSession]);

  const login = useCallback(
    async (username: string, password: string) => {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      if (!resp.ok) {
        throw new Error(await readApiError(resp, '登录失败'));
      }
      const data = (await resp.json()) as AuthResponse;
      saveSession(data);
      return data.user;
    },
    [saveSession],
  );

  const register = useCallback(
    async (username: string, password: string, inviteCode: string) => {
      const resp = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
          invite_code: inviteCode.trim(),
        }),
      });
      if (!resp.ok) {
        throw new Error(await readApiError(resp, '创建账号失败'));
      }
      const data = (await resp.json()) as AuthResponse;
      saveSession(data);
      return data.user;
    },
    [saveSession],
  );

  return {
    user,
    token,
    checking,
    isAuthenticated: Boolean(token && user),
    login,
    register,
    logout: clearSession,
  };
}
