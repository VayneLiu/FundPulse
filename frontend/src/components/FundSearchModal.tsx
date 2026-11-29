import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Plus, Search, X } from 'lucide-react';
import type { FundSearchItem } from '../types/fund';
import { formatNav } from '../utils/calc';

interface FundSearchModalProps {
  open: boolean;
  existingCodes: Set<string>;
  onClose: () => void;
  onAdd: (item: FundSearchItem) => void;
}

export function FundSearchModal({
  open,
  existingCodes,
  onClose,
  onAdd,
}: FundSearchModalProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<FundSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(focusTimer);
    }
    setQuery('');
    setResults([]);
    setError(null);
    return undefined;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setError(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const resp = await fetch(
          `/api/funds/search?q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal },
        );
        if (!resp.ok) throw new Error('搜索服务暂时不可用');
        const data = (await resp.json()) as { items: FundSearchItem[] };
        setResults(data.items ?? []);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : '搜索失败');
        }
      } finally {
        setLoading(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/75 px-4 pt-16 backdrop-blur-sm sm:pt-24"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="搜索添加公募基金"
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0E1223] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 搜索输入框 */}
        <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3.5">
          <Search className="h-5 w-5 shrink-0 text-sky-400" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入 6 位基金代码、基金名称或拼音缩写（如 000300 / 纳斯达克）"
            className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          {loading ? <Loader2 className="h-4 w-4 animate-spin text-sky-400" /> : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭搜索弹窗"
            className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 搜索结果列表 */}
        <div className="max-h-[60vh] overflow-y-auto p-2">
          {error ? (
            <div className="py-8 text-center text-sm text-red-400">{error}</div>
          ) : !query.trim() ? (
            <div className="px-4 py-8 text-center text-xs leading-relaxed text-slate-400">
              支持搜索全部 A 股指数、主动混合、债券及 QDII 港美股公募基金
              <br />
              <span className="text-slate-500">
                添加后默认进入「自选关注」实时看涨跌（不计入持仓盈亏），需要时可一键建仓
              </span>
            </div>
          ) : results.length === 0 && !loading ? (
            <div className="py-8 text-center text-sm text-slate-500">
              未找到匹配“{query}”的基金
            </div>
          ) : (
            <ul className="divide-y divide-slate-800/60">
              {results.map((item) => {
                const exists = existingCodes.has(item.code);
                return (
                  <li
                    key={item.code}
                    className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-slate-800/60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-slate-100">
                        {item.name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span className="font-mono-num text-sky-300">{item.code}</span>
                        {item.fund_type ? (
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                            {item.fund_type}
                          </span>
                        ) : null}
                        {item.nav !== null ? (
                          <span className="font-mono-num text-slate-500">
                            净值 {formatNav(item.nav)}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={exists}
                      onClick={() => onAdd(item)}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        exists
                          ? 'cursor-default border border-slate-700 bg-slate-800/80 text-slate-400'
                          : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                      }`}
                    >
                      {exists ? (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          已自选
                        </>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          加自选
                        </>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
