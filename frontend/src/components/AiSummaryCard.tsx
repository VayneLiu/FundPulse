import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  Newspaper,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { AiAnalysisSummary } from '../types/fund';

const PASSCODE_STORAGE_KEY = 'fundpulse:import_passcode';
const USER_KEY_STORAGE_KEY = 'fundpulse:user_gemini_key';

interface AiSummaryCardProps {
  /** 用于重置内部状态的唯一标识（例如基金代码或复盘标识） */
  contextKey: string;
  title: string;
  buttonLabel: string;
  description: string;
  /** 发起 AI 请求的回调，传入当前口令或个人 API Key */
  onRequestAi: (auth: { passcode?: string; userApiKey?: string }) => Promise<AiAnalysisSummary>;
}

export function AiSummaryCard({
  contextKey,
  title,
  buttonLabel,
  description,
  onRequestAi,
}: AiSummaryCardProps) {
  const [summary, setSummary] = useState<AiAnalysisSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needAuth, setNeedAuth] = useState(false);
  const [authMode, setAuthMode] = useState<'passcode' | 'apikey'>('passcode');
  const [passcode, setPasscode] = useState(
    () => window.localStorage.getItem(PASSCODE_STORAGE_KEY) ?? '',
  );
  const [userApiKey, setUserApiKey] = useState(
    () => window.localStorage.getItem(USER_KEY_STORAGE_KEY) ?? '',
  );

  useEffect(() => {
    setSummary(null);
    setError(null);
    setNeedAuth(false);
    setLoading(false);
  }, [contextKey]);

  const runGenerate = useCallback(
    async (overridePasscode?: string, overrideKey?: string) => {
      const effectivePass = (overridePasscode ?? passcode).trim();
      const effectiveKey = (overrideKey ?? userApiKey).trim();
      setLoading(true);
      setError(null);

      try {
        const res = await onRequestAi({
          passcode: effectivePass || undefined,
          userApiKey: effectiveKey || undefined,
        });
        setSummary(res);
        setNeedAuth(false);
        if (effectivePass) {
          window.localStorage.setItem(PASSCODE_STORAGE_KEY, effectivePass);
        }
        if (effectiveKey) {
          window.localStorage.setItem(USER_KEY_STORAGE_KEY, effectiveKey);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI 分析生成失败';
        setError(msg);
        if (msg.includes('口令') || msg.includes('Key') || msg.includes('401') || msg.includes('400')) {
          setNeedAuth(true);
        }
      } finally {
        setLoading(false);
      }
    },
    [onRequestAi, passcode, userApiKey],
  );

  return (
    <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/8 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-300">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div>
            <h4 className="text-xs font-semibold text-slate-100">{title}</h4>
            {!summary ? <p className="text-[11px] text-slate-400">{description}</p> : null}
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void runGenerate()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-medium text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              AI 归纳中…
            </>
          ) : summary ? (
            <>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              重新生成
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {buttonLabel}
            </>
          )}
        </button>
      </div>

      {/* 口令或个人 Key 内联解锁区（仅在服务端要求口令且本地未解锁时展开） */}
      {needAuth ? (
        <div className="mt-3 rounded-lg border border-slate-700/80 bg-slate-950/70 p-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1 text-slate-300">
              {authMode === 'passcode' ? (
                <Lock className="h-3 w-3 text-amber-300" aria-hidden="true" />
              ) : (
                <KeyRound className="h-3 w-3 text-sky-400" aria-hidden="true" />
              )}
              {authMode === 'passcode'
                ? '输入解锁口令（与截图导入共用，输入一次本地记住）'
                : '使用你的个人 Gemini API Key（仅存本地）'}
            </span>
            <button
              type="button"
              onClick={() => setAuthMode((m) => (m === 'passcode' ? 'apikey' : 'passcode'))}
              className="cursor-pointer text-sky-400 hover:underline"
            >
              {authMode === 'passcode' ? '改用个人 Key' : '改用口令'}
            </button>
          </div>
          <div className="flex gap-2">
            {authMode === 'passcode' ? (
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runGenerate(e.currentTarget.value, '');
                }}
                placeholder="请输入防刷解锁口令"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
            ) : (
              <input
                type="password"
                value={userApiKey}
                onChange={(e) => setUserApiKey(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runGenerate('', e.currentTarget.value);
                }}
                placeholder="AIza..."
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() =>
                void runGenerate(
                  authMode === 'passcode' ? passcode : '',
                  authMode === 'apikey' ? userApiKey : '',
                )
              }
              className="cursor-pointer rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
            >
              确认生成
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-xs text-red-300">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {summary ? (
        <div className="mt-3 space-y-2.5 border-t border-indigo-500/20 pt-3 text-xs">
          <p className="font-semibold leading-relaxed text-slate-50">{summary.headline}</p>

          {summary.key_drivers.length > 0 ? (
            <ul className="space-y-1 text-slate-300">
              {summary.key_drivers.map((item, idx) => (
                <li key={idx} className="flex items-start gap-1.5 leading-relaxed">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {summary.news_impact ? (
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-2 text-slate-300 leading-relaxed">
              <span className="mr-1.5 inline-flex items-center gap-1 font-medium text-sky-300">
                <Newspaper className="h-3 w-3" aria-hidden="true" />
                消息面解读：
              </span>
              {summary.news_impact}
            </div>
          ) : null}

          {summary.watch_points.length > 0 ? (
            <div className="flex flex-wrap items-start gap-1.5 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1 font-medium text-amber-300">
                <Eye className="h-3 w-3" aria-hidden="true" />
                后续关注：
              </span>
              <span>{summary.watch_points.join('；')}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-between pt-1 text-[10px] text-slate-500">
            <span>AI 仅基于实时行情与新闻做客观归因，不构成投资建议</span>
            <span className="font-mono-num">
              {summary.model} · {summary.generated_at}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
