import { useEffect, useMemo, useState } from 'react';
import { CandlestickChart, Loader2, X } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ThemeMode } from '../hooks/useTheme';
import type { FundDetail, FundQuote, HoldingStock, StockMarket } from '../types/fund';
import { formatNav, formatPercent, trendTextClass } from '../utils/calc';
import { FundAttributionPanel } from './FundAttributionPanel';
import { StockKlineModal } from './StockKlineModal';

interface FundDetailDrawerProps {
  code: string | null;
  quote: FundQuote | undefined;
  theme: ThemeMode;
  onClose: () => void;
}

type RangeKey = '1m' | '3m' | '6m' | '1y';

const RANGE_DAYS: Record<RangeKey, { label: string; count: number }> = {
  '1m': { label: '近 1 月', count: 22 },
  '3m': { label: '近 3 月', count: 66 },
  '6m': { label: '近 6 月', count: 130 },
  '1y': { label: '近 1 年', count: 250 },
};

const MARKET_BADGE: Record<StockMarket, { label: string; cls: string }> = {
  A: { label: 'A股', cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
  HK: { label: '港股', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/30' },
  US: { label: '美股', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
};

export function FundDetailDrawer({ code, quote, theme, onClose }: FundDetailDrawerProps) {
  const [detail, setDetail] = useState<FundDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>('3m');
  const [selectedStock, setSelectedStock] = useState<HoldingStock | null>(null);

  useEffect(() => {
    setSelectedStock(null);
    if (!code) {
      setDetail(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/funds/${code}/detail`, { signal: controller.signal })
      .then(async (resp) => {
        if (!resp.ok) throw new Error(`详情加载失败 (${resp.status})`);
        return (await resp.json()) as FundDetail;
      })
      .then((data) => {
        setDetail(data);
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : '加载失败');
        }
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [code]);

  useEffect(() => {
    if (!code || selectedStock) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [code, selectedStock, onClose]);

  const chartData = useMemo(() => {
    if (!detail?.history?.length) return [];
    const n = RANGE_DAYS[range].count;
    return detail.history.slice(-n);
  }, [detail, range]);

  const periodReturn = useMemo(() => {
    if (chartData.length < 2) return null;
    const first = chartData[0].nav;
    const last = chartData[chartData.length - 1].nav;
    if (!first || first <= 0) return null;
    return ((last - first) / first) * 100;
  }, [chartData]);

  if (!code) return null;

  const isPositive = (periodReturn ?? 0) >= 0;
  const strokeColor = isPositive ? '#EF4444' : '#22C55E';
  const isLight = theme === 'light';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="基金详情与走势"
        className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-[#0B1020] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 抽屉头部 */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-slate-50 sm:text-lg">
              {detail?.name ?? quote?.name ?? code}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-3 font-mono-num text-xs text-slate-400">
              <span>{code}</span>
              <span>
                最新净值 <strong className="text-slate-100">{formatNav(quote?.nav ?? detail?.nav ?? null)}</strong>
              </span>
              {quote?.nav_date ?? detail?.nav_date ? (
                <span>日期 {quote?.nav_date ?? detail?.nav_date}</span>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭详情抽屉"
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* 抽屉主体 */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {loading ? (
            <div className="flex items-center justify-center py-20 text-slate-400">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-sky-400" />
              正在加载历史净值与前十大重仓股…
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
              {error}
            </div>
          ) : (
            <>
              {/* 历史净值走势图 */}
              <section className="rounded-xl border border-slate-800 bg-[#0E1223] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">单位净值走势</h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {RANGE_DAYS[range].label}区间涨跌幅：
                      <span className={`font-mono-num font-semibold ${trendTextClass(periodReturn)}`}>
                        {formatPercent(periodReturn)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 p-1">
                    {(Object.keys(RANGE_DAYS) as RangeKey[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setRange(key)}
                        className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          range === key
                            ? 'bg-slate-800 text-slate-50'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {RANGE_DAYS[key].label}
                      </button>
                    ))}
                  </div>
                </div>

                {chartData.length > 0 ? (
                  <div className="mt-4 h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                        <defs>
                          <linearGradient id="navAreaGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={strokeColor} stopOpacity={0.32} />
                            <stop offset="95%" stopColor={strokeColor} stopOpacity={0.0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={isLight ? '#E2E8F0' : '#1E293B'}
                          vertical={false}
                        />
                        <XAxis
                          dataKey="date"
                          tick={{ fill: isLight ? '#64748B' : '#64748B', fontSize: 11 }}
                          tickFormatter={(val: string) => val.slice(5)}
                          minTickGap={28}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          domain={['auto', 'auto']}
                          tick={{ fill: isLight ? '#64748B' : '#64748B', fontSize: 11 }}
                          tickFormatter={(v: number) => v.toFixed(2)}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: isLight ? '#FFFFFF' : '#0F172A',
                            borderColor: isLight ? '#CBD5E1' : '#334155',
                            borderRadius: '10px',
                            fontSize: '12px',
                            color: isLight ? '#0F172A' : '#F8FAFC',
                          }}
                          formatter={(value: number) => [formatNav(value), '单位净值']}
                          labelFormatter={(label: string) => `日期：${label}`}
                        />
                        <Area
                          type="monotone"
                          dataKey="nav"
                          stroke={strokeColor}
                          strokeWidth={2}
                          fill="url(#navAreaGrad)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="py-12 text-center text-xs text-slate-500">
                    暂无历史净值走势数据
                  </div>
                )}
              </section>

              {/* 今日涨跌归因与相关实时新闻 */}
              <FundAttributionPanel
                code={code}
                holdings={detail?.holdings ?? []}
                onSelectStock={setSelectedStock}
              />

              {/* 前十大重仓股与三市场实时表现 */}
              <section className="rounded-xl border border-slate-800 bg-[#0E1223] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-100">前十大重仓股（实时行情）</h3>
                    {detail?.holdings && detail.holdings.length > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                        <CandlestickChart className="h-3 w-3" aria-hidden="true" />
                        点击看分时 / K 线 / 资金
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-slate-400">
                    {detail?.holdings_report_date ? (
                      <span>季报截止 {detail.holdings_report_date}</span>
                    ) : null}
                    {detail?.holdings_coverage_pct ? (
                      <span className="ml-2 font-mono-num text-amber-300">
                        合计占比 {detail.holdings_coverage_pct.toFixed(2)}%
                      </span>
                    ) : null}
                  </div>
                </div>

                {detail?.holdings && detail.holdings.length > 0 ? (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400">
                          <th className="py-2 pr-2">股票名称 / 代码</th>
                          <th className="px-2 py-2 text-right">占净值比</th>
                          <th className="px-2 py-2 text-right">最新价</th>
                          <th className="py-2 pl-2 text-right">实时涨跌</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {detail.holdings.map((stock) => {
                          const mBadge = MARKET_BADGE[stock.market];
                          return (
                            <tr
                              key={`${stock.market}-${stock.code}`}
                              role="button"
                              tabIndex={0}
                              onClick={() => setSelectedStock(stock)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedStock(stock);
                                }
                              }}
                              title={`点击查看 ${stock.name} K 线图`}
                              className="group cursor-pointer transition-colors hover:bg-slate-800/45 focus-visible:bg-slate-800/45 focus-visible:outline-none"
                            >
                              <td className="py-2.5 pr-2">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${mBadge.cls}`}
                                  >
                                    {mBadge.label}
                                  </span>
                                  <span className="font-medium text-slate-100 transition-colors group-hover:text-sky-300">
                                    {stock.name}
                                  </span>
                                  <span className="font-mono-num text-slate-500">{stock.code}</span>
                                  <CandlestickChart
                                    className="h-3.5 w-3.5 shrink-0 text-slate-500 opacity-60 transition-all group-hover:text-sky-400 group-hover:opacity-100"
                                    aria-hidden="true"
                                  />
                                </div>
                              </td>
                              <td className="px-2 py-2.5 text-right">
                                <div className="flex items-center justify-end gap-2">
                                  <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-slate-800 sm:block">
                                    <div
                                      className="h-full rounded-full bg-sky-400/80"
                                      style={{ width: `${Math.min(100, stock.weight_pct * 8)}%` }}
                                    />
                                  </div>
                                  <span className="font-mono-num text-slate-300">
                                    {stock.weight_pct.toFixed(2)}%
                                  </span>
                                </div>
                              </td>
                              <td className="px-2 py-2.5 text-right font-mono-num text-slate-300">
                                {stock.price !== null ? stock.price.toFixed(2) : '--'}
                              </td>
                              <td
                                className={`py-2.5 pl-2 text-right font-mono-num font-semibold ${trendTextClass(
                                  stock.change_pct,
                                )}`}
                              >
                                {formatPercent(stock.change_pct)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="mt-3 rounded-lg bg-slate-900/60 px-4 py-6 text-center text-xs text-slate-400">
                    该基金为纯债型、货币型或场内 ETF 联接基金，最新季报未直接披露前十大重仓股票。
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </aside>

      {/* 股票前复权 K 线弹窗 */}
      <StockKlineModal
        stock={selectedStock}
        holdings={detail?.holdings ?? []}
        theme={theme}
        onSelectStock={setSelectedStock}
        onClose={() => setSelectedStock(null)}
      />
    </div>
  );
}
