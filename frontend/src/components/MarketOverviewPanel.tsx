import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Globe,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { useMarketOverview } from '../hooks/useMarketOverview';
import type {
  MarketIndexQuote,
  MarketRegion,
  MarketSectorQuote,
  SectorCategory,
} from '../types/market';
import { formatPercent, trendTextClass } from '../utils/calc';

type RegionFilter = 'ALL' | MarketRegion;
type SectorSortMode = 'change_desc' | 'change_asc' | 'flow_desc' | 'flow_asc';

const REGION_TABS: { id: RegionFilter; label: string }[] = [
  { id: 'ALL', label: '全部指数' },
  { id: 'A', label: 'A 股' },
  { id: 'HK', label: '港股' },
  { id: 'US', label: '美股' },
];

const REGION_BADGE: Record<MarketRegion, { label: string; cls: string }> = {
  A: { label: 'A股', cls: 'bg-red-500/15 text-red-300 border-red-500/25' },
  HK: { label: '港股', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/25' },
  US: { label: '美股', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/25' },
};

const SECTOR_SORT_OPTIONS: { id: SectorSortMode; label: string }[] = [
  { id: 'change_desc', label: '涨幅榜' },
  { id: 'change_asc', label: '跌幅榜' },
  { id: 'flow_desc', label: '主力流入' },
  { id: 'flow_asc', label: '主力流出' },
];

/** 格式化成交额 / 资金流向（元/港元 -> 万亿/亿/万） */
function formatCompactAmount(
  value: number | null,
  options?: { signed?: boolean; currency?: string },
): string {
  if (value === null || !Number.isFinite(value)) return '--';
  const signed = options?.signed ?? false;
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '-' : '') : value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const suffix = options?.currency === 'HKD' ? '港元' : '';

  if (abs >= 1e12) return `${sign}${(abs / 1e12).toFixed(2)}万亿${suffix}`;
  if (abs >= 1e8) {
    const num = abs / 1e8;
    return `${sign}${num >= 100 ? num.toFixed(1) : num.toFixed(2)}亿${suffix}`;
  }
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(0)}万${suffix}`;
  return `${sign}${abs.toFixed(0)}${suffix}`;
}

/** 格式化成交量（手/股 -> 亿/万） */
function formatCompactVolume(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value) || value <= 0) return '--';
  if (value >= 1e8) return `${(value / 1e8).toFixed(2)}亿${unit}`;
  if (value >= 1e4) return `${(value / 1e4).toFixed(1)}万${unit}`;
  return `${value.toFixed(0)}${unit}`;
}

function formatIndexPrice(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '--';
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface IndexCardProps {
  index: MarketIndexQuote;
}

function IndexCard({ index }: IndexCardProps) {
  const badge = REGION_BADGE[index.region];
  const changeSign =
    index.change !== null ? `${index.change > 0 ? '+' : ''}${index.change.toFixed(2)}` : '--';

  return (
    <div className="mobile-surface flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#0E1223] p-3.5 md:rounded-xl">
      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate text-[13px] font-semibold text-slate-100">{index.name}</span>
        <span
          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}
        >
          {badge.label}
        </span>
      </div>

      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span
          className={`font-mono-num text-[17px] font-bold tracking-tight ${trendTextClass(
            index.change_pct,
          )}`}
        >
          {formatIndexPrice(index.price)}
        </span>
        <span
          className={`font-mono-num text-xs font-semibold ${trendTextClass(index.change_pct)}`}
        >
          {formatPercent(index.change_pct)}
        </span>
      </div>

      <div className="mt-1 flex items-center justify-between font-mono-num text-[11px] text-slate-400">
        <span>{changeSign}</span>
        <span>
          {index.turnover !== null
            ? `额 ${formatCompactAmount(index.turnover, { currency: index.currency })}`
            : index.volume !== null
              ? `量 ${formatCompactVolume(index.volume, index.volume_unit)}`
              : '--'}
        </span>
      </div>

      {index.region === 'A' ? (
        <div className="mt-2 flex items-center justify-between border-t border-slate-800/60 pt-1.5 font-mono-num text-[10.5px]">
          <span className="text-slate-500">
            {index.volume !== null ? `量 ${formatCompactVolume(index.volume, index.volume_unit)}` : '主力资金'}
          </span>
          {index.main_net_inflow !== null ? (
            <span className={`font-medium ${trendTextClass(index.main_net_inflow)}`}>
              主力 {formatCompactAmount(index.main_net_inflow, { signed: true })}
            </span>
          ) : (
            <span className="text-slate-500">主力 --</span>
          )}
        </div>
      ) : null}
    </div>
  );
}

interface MarketOverviewContentProps {
  active: boolean;
  refreshTick?: number;
}

export function MarketOverviewContent({
  active,
  refreshTick = 0,
}: MarketOverviewContentProps) {
  const { data, loading, error, refresh } = useMarketOverview(active, refreshTick);
  const [regionFilter, setRegionFilter] = useState<RegionFilter>('ALL');
  const [sectorCategory, setSectorCategory] = useState<SectorCategory>('industry');
  const [sectorSort, setSectorSort] = useState<SectorSortMode>('change_desc');
  const [expandedSectors, setExpandedSectors] = useState(false);

  const filteredIndices = useMemo(() => {
    const list = data?.indices ?? [];
    if (regionFilter === 'ALL') return list;
    return list.filter((x) => x.region === regionFilter);
  }, [data?.indices, regionFilter]);

  const sortedSectors = useMemo(() => {
    const raw: MarketSectorQuote[] =
      sectorCategory === 'industry'
        ? (data?.industry_sectors ?? [])
        : (data?.concept_sectors ?? []);

    return [...raw].sort((a, b) => {
      if (sectorSort === 'change_desc') return (b.change_pct ?? -999) - (a.change_pct ?? -999);
      if (sectorSort === 'change_asc') return (a.change_pct ?? 999) - (b.change_pct ?? 999);
      if (sectorSort === 'flow_desc') {
        return (b.main_net_inflow ?? -1e18) - (a.main_net_inflow ?? -1e18);
      }
      return (a.main_net_inflow ?? 1e18) - (b.main_net_inflow ?? 1e18);
    });
  }, [data?.industry_sectors, data?.concept_sectors, sectorCategory, sectorSort]);

  const maxAbsFlow = useMemo(() => {
    let maxVal = 0;
    for (const s of sortedSectors) {
      if (s.main_net_inflow !== null) {
        maxVal = Math.max(maxVal, Math.abs(s.main_net_inflow));
      }
    }
    return maxVal > 0 ? maxVal : 1;
  }, [sortedSectors]);

  const visibleSectors = expandedSectors ? sortedSectors : sortedSectors.slice(0, 15);
  const summary = data?.summary;
  const totalBreadth =
    summary?.up_count !== null &&
    summary?.up_count !== undefined &&
    summary?.down_count !== null &&
    summary?.down_count !== undefined
      ? summary.up_count + summary.down_count + (summary.flat_count ?? 0)
      : 0;

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-xs text-slate-400">
        <Loader2 className="mb-2 h-6 w-6 animate-spin text-sky-400" />
        正在加载全球核心指数与 A 股板块资金流…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <button
            type="button"
            onClick={refresh}
            className="shrink-0 cursor-pointer rounded-lg border border-red-400/30 px-2.5 py-1 text-[11px] font-medium hover:bg-red-500/15"
          >
            重试
          </button>
        </div>
      ) : null}

      {/* 区块 1：A 股两市量能与主力资金总览卡 */}
      {summary ? (
        <section className="mobile-surface rounded-2xl border border-slate-800 bg-[#0E1223] p-4 md:rounded-xl">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <BarChart3 className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              A 股两市量能与资金流向
            </span>
            <span className="font-mono-num text-[11px] text-slate-500">
              {data?.updated_at ? data.updated_at.slice(11, 16) : ''}
              {loading ? ' 刷新中…' : ''}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <div className="text-[11px] text-slate-400">沪深两市成交额</div>
              <div className="mt-0.5 font-mono-num text-xl font-bold text-slate-50">
                {formatCompactAmount(summary.a_total_turnover)}
              </div>
            </div>
            <div className="border-l border-slate-800/70 pl-3">
              <div className="text-[11px] text-slate-400">两市主力资金净流入</div>
              <div
                className={`mt-0.5 font-mono-num text-xl font-bold ${trendTextClass(
                  summary.a_main_net_inflow,
                )}`}
              >
                {formatCompactAmount(summary.a_main_net_inflow, { signed: true })}
              </div>
            </div>
          </div>

          {totalBreadth > 0 && summary.up_count !== null && summary.down_count !== null ? (
            <div className="mt-3.5 border-t border-slate-800/60 pt-3">
              <div className="flex items-center justify-between font-mono-num text-[11px]">
                <span className="text-[#EF4444]">上涨 {summary.up_count}</span>
                {summary.flat_count ? (
                  <span className="text-slate-400">平盘 {summary.flat_count}</span>
                ) : null}
                <span className="text-[#22C55E]">下跌 {summary.down_count}</span>
              </div>
              <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="bg-[#EF4444]"
                  style={{ width: `${(summary.up_count / totalBreadth) * 100}%` }}
                />
                {summary.flat_count ? (
                  <div
                    className="bg-slate-500"
                    style={{ width: `${(summary.flat_count / totalBreadth) * 100}%` }}
                  />
                ) : null}
                <div
                  className="bg-[#22C55E]"
                  style={{ width: `${(summary.down_count / totalBreadth) * 100}%` }}
                />
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* 区块 2：A 股 / 港股 / 美股全球核心指数 */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-100">
            <Globe className="h-4 w-4 text-sky-400" aria-hidden="true" />
            全球核心指数
          </h2>
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
            {REGION_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRegionFilter(tab.id)}
                className={`shrink-0 cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  regionFilter === tab.id
                    ? 'bg-sky-500 text-slate-950'
                    : 'mobile-surface border border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {filteredIndices.map((idx) => (
            <IndexCard key={idx.secid} index={idx} />
          ))}
        </div>
      </section>

      {/* 区块 3：主要板块涨跌幅与资金流向排行榜 */}
      <section className="mobile-surface overflow-hidden rounded-2xl border border-slate-800 bg-[#0E1223] md:rounded-xl">
        <div className="space-y-2.5 border-b border-slate-800/70 p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950/70 p-0.5 text-xs">
              {(
                [
                  { id: 'industry', label: '行业板块' },
                  { id: 'concept', label: '概念板块' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setSectorCategory(cat.id);
                    setExpandedSectors(false);
                  }}
                  className={`cursor-pointer rounded-lg px-3 py-1 font-medium transition-colors ${
                    sectorCategory === cat.id
                      ? 'bg-slate-800 text-slate-50 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {summary?.sector_source ? (
              <span className="text-[11px] text-slate-500">{summary.sector_source}</span>
            ) : null}
          </div>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {SECTOR_SORT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSectorSort(opt.id)}
                className={`shrink-0 cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  sectorSort === opt.id
                    ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-slate-900/50 text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 表头 */}
        <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b border-slate-800/60 px-3.5 py-2 text-[11px] text-slate-400 sm:px-4">
          <span>板块 / 领涨股</span>
          <span className="w-24 text-right">主力净流入</span>
          <span className="w-16 text-right">涨跌幅</span>
        </div>

        {visibleSectors.length > 0 ? (
          <div className="mobile-divider divide-y divide-slate-800/60">
            {visibleSectors.map((sec) => {
              const flowVal = sec.main_net_inflow;
              const barPct =
                flowVal !== null ? Math.min(100, Math.round((Math.abs(flowVal) / maxAbsFlow) * 100)) : 0;
              const isFlowPositive = (flowVal ?? 0) >= 0;

              return (
                <div
                  key={`${sec.category}-${sec.code}`}
                  className="grid grid-cols-[1fr_auto_auto] items-center gap-3 px-3.5 py-2.5 sm:px-4"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-medium text-slate-100">
                      {sec.name}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-slate-400">
                      {sec.lead_stock_name ? (
                        <>
                          <span className="truncate">领涨 {sec.lead_stock_name}</span>
                          {sec.lead_stock_change_pct !== null ? (
                            <span
                              className={`shrink-0 font-mono-num ${trendTextClass(
                                sec.lead_stock_change_pct,
                              )}`}
                            >
                              {formatPercent(sec.lead_stock_change_pct)}
                            </span>
                          ) : null}
                        </>
                      ) : sec.turnover !== null ? (
                        <span className="font-mono-num">
                          成交 {formatCompactAmount(sec.turnover)}
                        </span>
                      ) : (
                        <span>--</span>
                      )}
                    </div>
                  </div>

                  {/* 主力资金净流入 + 强弱微条 */}
                  <div className="w-24 text-right">
                    <div
                      className={`font-mono-num text-xs font-semibold ${trendTextClass(flowVal)}`}
                    >
                      {formatCompactAmount(flowVal, { signed: true })}
                    </div>
                    <div className="mt-1 flex items-center justify-end gap-1.5">
                      <div className="h-1 w-12 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full rounded-full ${
                            isFlowPositive ? 'bg-[#EF4444]/80' : 'bg-[#22C55E]/80'
                          }`}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                      {sec.main_net_ratio !== null ? (
                        <span className="font-mono-num text-[10px] text-slate-500">
                          {sec.main_net_ratio > 0 ? '+' : ''}
                          {sec.main_net_ratio.toFixed(1)}%
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* 板块涨跌幅 */}
                  <div
                    className={`w-16 text-right font-mono-num text-[14px] font-bold ${trendTextClass(
                      sec.change_pct,
                    )}`}
                  >
                    {formatPercent(sec.change_pct)}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="py-10 text-center text-xs text-slate-500">
            暂无板块资金流数据，请稍后刷新重试
          </div>
        )}

        {sortedSectors.length > 15 ? (
          <button
            type="button"
            onClick={() => setExpandedSectors((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-center gap-1 border-t border-slate-800/60 py-2.5 text-xs font-medium text-sky-400 transition-colors hover:bg-slate-800/30"
          >
            {expandedSectors ? (
              <>
                收起部分板块
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              </>
            ) : (
              <>
                展开全部（共 {sortedSectors.length} 个板块）
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </>
            )}
          </button>
        ) : null}
      </section>
    </div>
  );
}

interface MarketOverviewDrawerProps {
  open: boolean;
  onClose: () => void;
}

/** 桌面端宽屏抽屉入口，与「今日复盘」抽屉保持一致交互体验 */
export function MarketOverviewDrawer({ open, onClose }: MarketOverviewDrawerProps) {
  const [tick, setTick] = useState(0);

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
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="全球指数与板块资金流向"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-3xl flex-col border-l border-slate-800 bg-[#0B1020] shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-sky-400/25 bg-sky-500/10 text-sky-400">
              <Globe className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-50">全球指数与板块资金流</h2>
              <p className="text-xs text-slate-400">A 股 · 港股 · 美股主要指数、量能及行业/概念主力流向</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTick((t) => t + 1)}
              aria-label="立即刷新全球行情"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              刷新
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭全球行情抽屉"
              className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <MarketOverviewContent active={open} refreshTick={tick} />
        </div>
      </aside>
    </div>
  );
}
