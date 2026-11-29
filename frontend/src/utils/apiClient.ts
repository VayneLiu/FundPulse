import { STORAGE_KEYS, safeGetStorage } from './storage';

export const UNAUTHORIZED_EVENT = 'fundpulse:unauthorized';

/**
 * 自动携带当前登录用户 Bearer 令牌的请求工具：
 * - 若服务端返回 401 且非口令/登录校验接口，派发全局未授权事件以便切回登录界面
 */
export async function authFetch(
  input: string,
  init: RequestInit = {},
  options: { triggerLogoutOn401?: boolean } = {},
): Promise<Response> {
  const token = safeGetStorage(STORAGE_KEYS.AUTH_TOKEN);
  const headers = new Headers(init.headers);
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const resp = await fetch(input, {
    ...init,
    headers,
  });

  if (resp.status === 401 && (options.triggerLogoutOn401 ?? true)) {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
  }
  return resp;
}

export async function readApiError(resp: Response, fallback: string): Promise<string> {
  try {
    const body = (await resp.json()) as { detail?: unknown };
    if (typeof body?.detail === 'string' && body.detail.trim()) {
      return body.detail;
    }
  } catch {
    // 忽略非 JSON 错误体
  }
  return `${fallback} (${resp.status})`;
}
