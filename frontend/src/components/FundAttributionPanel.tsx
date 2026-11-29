import { useCallback, useEffect, useState } from 'react';
import {
  CandlestickChart,
  Loader2,
  Newspaper,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  AiAnalysisSummary,
  FundAttributionResponse,
  HoldingStock,
  StockAttributionItem,
} from '../types/fund';
import { formatPercent, trendTextClass } from '../utils/calc';
import { authFetch } from '../utils/apiClient';
import { AiSummaryCard } from './AiSummaryCard';
import { NewsListSection } from './NewsListSection';

interface FundAttributionPanelProps {
  code: string;
  holdings: HoldingStock[];
  onSelectStock: (stock: HoldingStock) => void;
}

function toHoldingStock(item: StockAttributionItem, holdings: HoldingStock[]): HoldingStock {
  const existing = holdings.find((h) => h.secid === item.secid || h.code === item.code);
  if (existing) return existing;
  return {
    code: item.code,
    secid: item.secid,
    market: item.market,
    name: item.name,
    weight_pct: item.weight_pct,
    price: item.price,
    change_pct: item.change_pct,
  };
}

export function FundAttributionPanel({
  code,
  holdings,
  onSelectStock,
}: FundAttributionPanelProps) {
  const [data, setData] = useState<FundAttributionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/funds/${code}/analysis`, { signal: controller.signal })
      .then(async (resp) => {
        if (!resp.ok) throw new Error(`涨跌归因加载失败 (${resp.status})`);
        return (await resp.json()) as FundAttributionResponse;
      })
      .then((res) => setData(res))
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : '加载失败');
        }
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [code, refreshTick]);

  const handleRequestAi = useCallback(
    async ({ passcode, userApiKey }: { passcode?: string; userApiKey?: string }) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (userApiKey) headers['X-Gemini-Api-Key'] = userApiKey;
      if (passcode) headers['X-Import-Passcode'] = passcode;

      const resp = await authFetch(
        `/api/funds/${code}/ai-analysis`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ passcode: passcode || null }),
        },
        { triggerLogoutOn401: false },
      );
      if (!resp.ok) {
        const body = (await resp.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(body?.detail || `AI 解读请求失败 (${resp.status})`);
      }
      return (await resp.json()) as AiAnalysisSummary;
    },
    [code],
  );

  const maxContrib = Math.max(
    0.05,
    ...(data?.top_drivers ?? []).map((x) => Math.abs(x.contribution_pct ?? 0)),
    ...(data?.top_drags ?? []).map((x) => Math.abs(x.contribution_pct ?? 0)),
  );

  const todayNewsCount = data?.news.filter((n) => n.is_today).length ?? 0;

  return (
    <section className="rounded-xl border border-slate-800 bg-[#0E1223] p-4 space-y-4">
      {/* 头部标题与主题标签 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-100">今日涨跌归因 & 相关新闻</h3>
          {data?.theme_tags.map((tag) => (
            <span
              key={tag}
              className="rounded-md border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300"
            >
              {tag}
            </span>
          ))}
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => setRefreshTick((t) => t + 1)}
          aria-label="刷新涨跌归因与新闻"
          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin text-sky-400' : ''}`} />
          刷新资讯
        </button>
      </div>

      {loading && !data ? (
        <div className="flex items-center justify-center py-8 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" />
          正在分析重仓涨跌贡献并抓取相关财经新闻…
        </div>
      ) : error && !data ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          {error}
        </div>
      ) : data ? (
        <>
          {/* 一句话自动定量归因结论 */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>{data.change_label}</span>
              {data.change_pct !== null ? (
                <span className={`font-mono-num text-sm font-bold ${trendTextClass(data.change_pct)}`}>
                  {formatPercent(data.change_pct)}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-200">{data.auto_summary}</p>
          </div>

          {/* 可选 AI 深度解读卡片 */}
          <AiSummaryCard
            contextKey={`fund-${code}`}
            title="AI 涨跌深度归因"
            buttonLabel="生成 AI 解读"
            description="结合重仓贡献拆解与下方实时新闻，用人话总结今日核心涨跌逻辑"
            onRequestAi={handleRequestAi}
          />

          {/* 重仓股拉动 / 拖累双向贡献拆解 */}
          {data.top_drivers.length > 0 || data.top_drags.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* 领涨拉动 */}
              <div className="rounded-lg border border-slate-800/80 bg-slate-900/40 p-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#EF4444]">
                    <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                    领涨拉动重仓
                  </span>
                  <span className="text-[10px] text-slate-500">点击看 K 线</span>
                </div>
                {data.top_drivers.length > 0 ? (
                  <div className="space-y-2">
                    {data.top_drivers.slice(0, 4).map((st) => {
                      const pctWidth = Math.min(
                        100,
                        Math.max(10, (Math.abs(st.contribution_pct ?? 0) / maxContrib) * 100),
                      );
                      return (
                        <button
                          key={st.secid}
                          type="button"
                          onClick={() => onSelectStock(toHoldingStock(st, holdings))}
                          className="group block w-full cursor-pointer rounded-md p-1.5 text-left transition-colors hover:bg-slate-800/60"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex items-center gap-1 truncate font-medium text-slate-200 group-hover:text-sky-300">
                              <span className="truncate">{st.name}</span>
                              <CandlestickChart className="h-3 w-3 shrink-0 text-slate-500 opacity-70 group-hover:text-sky-400" />
                            </span>
                            <span className="shrink-0 font-mono-num text-[11px] font-semibold text-[#EF4444]">
                              {formatPercent(st.change_pct)}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-[#EF4444]/85"
                                style={{ width: `${pctWidth}%` }}
                              />
                            </div>
                            <span className="w-16 shrink-0 text-right font-mono-num text-[10px] text-slate-400">
                              贡献 {st.contribution_pct !== null ? `+${st.contribution_pct.toFixed(2)}%` : '--'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="py-3 text-center text-[11px] text-slate-500">当前无明显上涨重仓股</p>
                )}
              </div>

              {/* 领跌拖累 */}
              <div className="rounded-lg border border-slate-800/80 bg-slate-900/40 p-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#22C55E]">
                    <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                    领跌拖累重仓
                  </span>
                  <span className="text-[10px] text-slate-500">点击看 K 线</span>
                </div>
                {data.top_drags.length > 0 ? (
                  <div className="space-y-2">
                    {data.top_drags.slice(0, 4).map((st) => {
                      const pctWidth = Math.min(
                        100,
                        Math.max(10, (Math.abs(st.contribution_pct ?? 0) / maxContrib) * 100),
                      );
                      return (
                        <button
                          key={st.secid}
                          type="button"
                          onClick={() => onSelectStock(toHoldingStock(st, holdings))}
                          className="group block w-full cursor-pointer rounded-md p-1.5 text-left transition-colors hover:bg-slate-800/60"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex items-center gap-1 truncate font-medium text-slate-200 group-hover:text-sky-300">
                              <span className="truncate">{st.name}</span>
                              <CandlestickChart className="h-3 w-3 shrink-0 text-slate-500 opacity-70 group-hover:text-sky-400" />
                            </span>
                            <span className="shrink-0 font-mono-num text-[11px] font-semibold text-[#22C55E]">
                              {formatPercent(st.change_pct)}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-[#22C55E]/85"
                                style={{ width: `${pctWidth}%` }}
                              />
                            </div>
                            <span className="w-16 shrink-0 text-right font-mono-num text-[10px] text-slate-400">
                              贡献 {st.contribution_pct !== null ? `${st.contribution_pct.toFixed(2)}%` : '--'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="py-3 text-center text-[11px] text-slate-500">当前无明显下跌重仓股</p>
                )}
              </div>
            </div>
          ) : null}

          {/* 当天相关财经新闻列表 */}
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                <Newspaper className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                相关实时新闻（{data.news.length}）
              </span>
              {todayNewsCount > 0 ? (
                <span className="text-[11px] text-red-300">其中今日新发 {todayNewsCount} 条</span>
              ) : (
                <span className="text-[11px] text-slate-500">按主题与核心重仓自动匹配</span>
              )}
            </div>
            <NewsListSection
              items={data.news}
              initialCount={4}
              emptyText="暂未匹配到该基金相关的近期财经新闻，可点击上方刷新重试"
            />
          </div>
        </>
      ) : null}
    </section>
  );
}
