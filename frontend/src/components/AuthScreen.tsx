import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  KeyRound,
  Loader2,
  Lock,
  Moon,
  Sun,
  UserPlus,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';

interface AuthScreenProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onLogin: (username: string, password: string) => Promise<unknown>;
  onRegister: (username: string, password: string, inviteCode: string) => Promise<unknown>;
}

export function AuthScreen({
  theme,
  onToggleTheme,
  onLogin,
  onRegister,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = username.trim();
    if (!u || !password) {
      setError('请填写用户名和密码');
      return;
    }
    if (mode === 'register' && password.length < 6) {
      setError('登录密码长度至少需要 6 位');
      return;
    }
    if (mode === 'register' && !inviteCode.trim()) {
      setError('请输入创建用户所需的邀请密码');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (mode === 'login') {
        await onLogin(u, password);
      } else {
        await onRegister(u, password, inviteCode);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-8">
      {/* 右上角深浅色切换 */}
      <div className="fixed right-4 top-4">
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? '切换为浅色模式' : '切换为暗黑模式'}
          className="mobile-surface flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-800 bg-[#0E1223] text-slate-300 transition-colors hover:bg-slate-800"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4 text-slate-600" aria-hidden="true" />
          )}
        </button>
      </div>

      <div className="mobile-surface w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0E1223] p-6 shadow-2xl">
        {/* 品牌头部 */}
        <div className="flex flex-col items-center text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-sky-400/25 bg-sky-500/10 text-sky-400">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="mt-3 text-xl font-bold tracking-tight text-slate-50">FundPulse</h1>
          <p className="mt-1 text-xs text-slate-400">
            实时基金估值 · 自动定投记账 · 云端多端同步
          </p>
        </div>

        {/* 登录 / 注册模式切换 */}
        <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`cursor-pointer rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === 'login'
                ? 'bg-slate-800 text-slate-50 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            账号登录
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`cursor-pointer rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === 'register'
                ? 'bg-slate-800 text-slate-50 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            创建账号
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          <div>
            <label htmlFor="auth-username" className="block text-xs font-medium text-slate-300">
              用户名
            </label>
            <input
              id="auth-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="2~24 位中英文、数字或下划线"
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
              登录密码
            </label>
            <input
              id="auth-password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? '请设置至少 6 位登录密码' : '请输入登录密码'}
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          {mode === 'register' ? (
            <div>
              <label htmlFor="auth-invite" className="flex items-center gap-1 text-xs font-medium text-amber-300">
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                创建用户邀请密码
              </label>
              <input
                id="auth-invite"
                type="password"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="请输入管理员分享的邀请密码"
                className="mt-1.5 w-full rounded-xl border border-amber-500/40 bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2.5 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="mt-1 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-sky-500 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : mode === 'login' ? (
              <Lock className="h-4 w-4" aria-hidden="true" />
            ) : (
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            )}
            {mode === 'login' ? '进入我的看板' : '验证邀请码并创建'}
          </button>
        </form>

        <p className="mt-4 text-center text-[11px] text-slate-500">
          每个账号拥有完全隔离的独立持仓、定投计划与交易流水，手机与电脑登录同一账号自动实时同步
        </p>
      </div>
    </div>
  );
}
