import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CandlestickChart,
  ChevronLeft,
  Loader2,
  MinusCircle,
  Pencil,
  Pin,
  PlusCircle,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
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
import type {
  FundDetail,
  FundQuote,
  HoldingStock,
  StockMarket,
  WatchlistItem,
} from '../types/fund';
import type { AipPlan, TradeRecord } from '../types/portfolio';
import {
  computeFundMetrics,
  formatMoney,
  formatNav,
  formatPercent,
  trendTextClass,
} from '../utils/calc';
import { FundAttributionPanel } from './FundAttributionPanel';
import { FundTradeHistoryCard } from './FundTradeHistoryCard';
import type { TradeModalTab } from './TradeAndAipModal';

const StockKlineModal = lazy(() =>
  import('./StockKlineModal').then((m) => ({ default: m.StockKlineModal })),
);

interface FundDetailDrawerProps {
  code: string | null;
  item?: WatchlistItem;
  quote: FundQuote | undefined;
  aipPlan?: AipPlan;
  trades?: TradeRecord[];
  theme: ThemeMode;
  onClose: () => void;
  onOpenTrade?: (code: string, tab: TradeModalTab) => void;
  onTogglePin?: (code: string) => void;
  onRemove?: (code: string) => void;
}

type RangeKey = '1m' | '3m' | '6m' | '1y';
type MobileDetailTab = 'chart' | 'analysis' | 'holdings';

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

export function FundDetailDrawer({
  code,
  item,
  quote,
  aipPlan,
  trades,
  theme,
  onClose,
  onOpenTrade,
  onTogglePin,
  onRemove,
}: FundDetailDrawerProps) {
  const [detail, setDetail] = useState<FundDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>('3m');
  const [mobileTab, setMobileTab] = useState<MobileDetailTab>('chart');
  const [selectedStock, setSelectedStock] = useState<HoldingStock | null>(null);

  useEffect(() => {
    setSelectedStock(null);
    setMobileTab('chart');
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

  const metrics = useMemo(() => {
    if (!item) return null;
    return computeFundMetrics(item, quote);
  }, [item, quote]);

  if (!code) return null;

  const isPositive = (periodReturn ?? 0) >= 0;
  const strokeColor = isPositive ? '#EF4444' : '#22C55E';
  const isLight = theme === 'light';
  const fundName = detail?.name ?? quote?.name ?? item?.nameHint ?? code;
  const displayChangePct = metrics?.displayChangePct ?? quote?.nav_change_pct ?? detail?.nav_change_pct ?? null;
  const displayNav = metrics?.displayNav ?? quote?.nav ?? detail?.nav ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="基金详情与走势"
        className="flex h-full w-full flex-col bg-[#0B1020] shadow-2xl md:max-w-2xl md:border-l md:border-slate-800"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ==================== 手机端原生全屏导航头（< 返回 + 置顶 / 编辑 / 删除） ==================== */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-3 py-2.5 md:hidden">
          <button
            type="button"
            onClick={onClose}
            aria-label="返回列表"
            className="inline-flex cursor-pointer items-center gap-0.5 rounded-lg py-1 pr-2 text-sm font-medium text-sky-400 active:opacity-70"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            返回
          </button>

          <span className="font-mono-num text-xs font-medium text-slate-400">{code}</span>

          <div className="flex items-center gap-1">
            {item && onTogglePin ? (
              <button
                type="button"
                onClick={() => onTogglePin(item.code)}
                aria-label={item.pinned ? '取消置顶' : '置顶基金'}
                className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                  item.pinned ? 'bg-sky-500/15 text-sky-400' : 'text-slate-400 hover:bg-slate-800'
                }`}
              >
                <Pin className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
            {item && onOpenTrade ? (
              <button
                type="button"
                onClick={() => onOpenTrade(item.code, 'calibrate')}
                aria-label="校准持仓份额与成本"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-slate-800"
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
            {item && onRemove ? (
              <button
                type="button"
                onClick={() => {
                  onRemove(item.code);
                  onClose();
                }}
                aria-label="移除该基金"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-red-400 transition-colors hover:bg-red-500/15"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        {/* ==================== 桌面端抽屉头部 ==================== */}
        <div className="hidden items-start justify-between gap-3 border-b border-slate-800 px-5 py-4 md:flex">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-slate-50">{fundName}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono-num text-xs text-slate-400">
              <span>{code}</span>
              <span>
                最新净值 <strong className="text-slate-100">{formatNav(displayNav)}</strong>
              </span>
              {quote?.nav_date ?? detail?.nav_date ? (
                <span>{quote?.nav_date ?? detail?.nav_date}</span>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {item && onOpenTrade ? (
              <button
                type="button"
                onClick={() => onOpenTrade(item.code, 'calibrate')}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                校准
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭详情抽屉"
              className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 抽屉主体 */}
        <div className="pb-safe flex-1 overflow-y-auto p-3.5 space-y-4 md:p-5 md:space-y-5">
          {/* 手机端顶部基金行情 + 个人持仓一体摘要卡 */}
          <section className="mobile-surface rounded-2xl border border-slate-800 bg-[#0E1223] p-4 md:hidden">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold leading-snug text-slate-50">{fundName}</h2>
                <div className="mt-1 flex items-center gap-2 font-mono-num text-[11px] text-slate-400">
                  <span>净值 {formatNav(displayNav)}</span>
                  {quote?.nav_date ?? detail?.nav_date ? (
                    <span>· {(quote?.nav_date ?? detail?.nav_date ?? '').slice(5)}</span>
                  ) : null}
                </div>
              </div>
              <div
                className={`shrink-0 font-mono-num text-xl font-bold ${trendTextClass(
                  displayChangePct,
                )}`}
              >
                {formatPercent(displayChangePct)}
              </div>
            </div>

            {item && metrics ? (
              item.shares > 0 ? (
                <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-slate-800/70 pt-3 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-400">持有市值</div>
                    <div className="mt-0.5 font-mono-num font-semibold text-slate-100">
                      {formatMoney(metrics.holdingValue)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">今日盈亏</div>
                    <div
                      className={`mt-0.5 font-mono-num font-semibold ${trendTextClass(
                        metrics.todayProfit,
                      )}`}
                    >
                      {formatMoney(metrics.todayProfit, true)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-400">累计收益</div>
                    <div
                      className={`mt-0.5 font-mono-num font-semibold ${trendTextClass(
                        metrics.totalProfit,
                      )}`}
                    >
                      {metrics.totalProfit !== null ? formatMoney(metrics.totalProfit, true) : '--'}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex items-center justify-between border-t border-slate-800/70 pt-2.5 text-xs">
                  <span className="text-slate-400">自选观察中（暂未持有）</span>
                  {onOpenTrade ? (
                    <button
                      type="button"
                      onClick={() => onOpenTrade(item.code, 'buy')}
                      className="inline-flex cursor-pointer items-center gap-1 font-medium text-sky-400"
                    >
                      <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      记录加仓
                    </button>
                  ) : null}
                </div>
              )
            ) : null}
          </section>

          {/* 快捷交易与自动定投操作栏（手机端与桌面端通用） */}
          {onOpenTrade ? (
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => onOpenTrade(code, 'buy')}
                className="mobile-surface inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 py-2.5 text-xs font-semibold text-red-300 transition-colors hover:bg-red-500/15"
              >
                <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                加仓买入
              </button>
              <button
                type="button"
                disabled={!item || item.shares <= 0}
                onClick={() => onOpenTrade(code, 'sell')}
                className="mobile-surface inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 py-2.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                卖出减仓
              </button>
              <button
                type="button"
                onClick={() => onOpenTrade(code, 'aip')}
                className={`mobile-surface inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition-colors ${
                  aipPlan?.enabled
                    ? 'border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/20'
                    : 'border-slate-800 bg-[#0E1223] text-slate-200 hover:bg-slate-800/80'
                }`}
              >
                <CalendarClock className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                {aipPlan?.enabled ? `定投 ¥${aipPlan.amount}` : '自动定投'}
              </button>
            </div>
          ) : null}

          {/* 手机端 3 段原生切换 Tab（每屏只聚焦 1 个模块，无需长滑） */}
          <div className="mobile-surface grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1 md:hidden">
            {(
              [
                { id: 'chart', label: '走势' },
                { id: 'analysis', label: '归因与新闻' },
                { id: 'holdings', label: '重仓股' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMobileTab(tab.id)}
                className={`cursor-pointer rounded-lg py-1.5 text-xs font-medium transition-colors ${
                  mobileTab === tab.id
                    ? 'bg-slate-800 text-slate-50 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-20 text-xs text-slate-400 sm:text-sm">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-sky-400" />
              正在加载历史净值与前十大重仓股…
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
              {error}
            </div>
          ) : (
            <>
              {/* 模块 1：历史净值走势图 + 近期加减仓/定投成交流水 */}
              <div className={mobileTab === 'chart' ? 'space-y-4 block' : 'hidden md:block md:space-y-5'}>
                <section className="mobile-surface rounded-2xl border border-slate-800 bg-[#0E1223] p-4 md:rounded-xl">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-100">单位净值走势</h3>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {RANGE_DAYS[range].label}区间：
                        <span
                          className={`font-mono-num font-semibold ${trendTextClass(periodReturn)}`}
                        >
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
                          className={`cursor-pointer rounded-md px-2 py-1 text-xs font-medium transition-colors sm:px-2.5 ${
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
                    <div className="mt-4 h-56 w-full sm:h-60">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                          data={chartData}
                          margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                        >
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
                            tick={{ fill: '#64748B', fontSize: 11 }}
                            tickFormatter={(val: string) => val.slice(5)}
                            minTickGap={28}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            domain={['auto', 'auto']}
                            tick={{ fill: '#64748B', fontSize: 11 }}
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

                <FundTradeHistoryCard trades={trades ?? []} />
              </div>

              {/* 模块 2：今日涨跌归因与相关实时新闻 */}
              <div className={mobileTab === 'analysis' ? 'block' : 'hidden md:block'}>
                <FundAttributionPanel
                  code={code}
                  holdings={detail?.holdings ?? []}
                  onSelectStock={setSelectedStock}
                />
              </div>

              {/* 模块 3：前十大重仓股与三市场实时表现 */}
              <div className={mobileTab === 'holdings' ? 'block' : 'hidden md:block'}>
                <section className="mobile-surface rounded-2xl border border-slate-800 bg-[#0E1223] p-4 md:rounded-xl">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-100">前十大重仓股</h3>
                      {detail?.holdings && detail.holdings.length > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                          <CandlestickChart className="h-3 w-3" aria-hidden="true" />
                          点个股看 K 线
                        </span>
                      ) : null}
                    </div>
                    <div className="text-xs text-slate-400">
                      {detail?.holdings_report_date ? (
                        <span>{detail.holdings_report_date}</span>
                      ) : null}
                      {detail?.holdings_coverage_pct ? (
                        <span className="ml-2 font-mono-num text-amber-300">
                          占比 {detail.holdings_coverage_pct.toFixed(1)}%
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {detail?.holdings && detail.holdings.length > 0 ? (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400">
                            <th className="py-2 pr-2">股票名称</th>
                            <th className="px-2 py-2 text-right">占净值比</th>
                            <th className="hidden px-2 py-2 text-right sm:table-cell">最新价</th>
                            <th className="py-2 pl-2 text-right">涨跌幅</th>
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
                                title={`点击查看 ${stock.name} 分时与 K 线`}
                                className="group cursor-pointer transition-colors hover:bg-slate-800/45 focus-visible:bg-slate-800/45 focus-visible:outline-none"
                              >
                                <td className="py-2.5 pr-2">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`shrink-0 rounded border px-1 py-0.5 text-[10px] font-medium ${mBadge.cls}`}
                                    >
                                      {mBadge.label}
                                    </span>
                                    <span className="truncate font-medium text-slate-100 transition-colors group-hover:text-sky-300">
                                      {stock.name}
                                    </span>
                                    <span className="hidden font-mono-num text-slate-500 sm:inline">
                                      {stock.code}
                                    </span>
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
                                <td className="hidden px-2 py-2.5 text-right font-mono-num text-slate-300 sm:table-cell">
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
              </div>
            </>
          )}
        </div>
      </aside>

      {/* 股票分时 / K 线 / 资金流弹窗（点击重仓股后按需懒加载） */}
      {selectedStock ? (
        <Suspense fallback={null}>
          <StockKlineModal
            stock={selectedStock}
            holdings={detail?.holdings ?? []}
            theme={theme}
            onSelectStock={setSelectedStock}
            onClose={() => setSelectedStock(null)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
