import { Suspense, lazy, useMemo, useState } from 'react';
import type { ThemeMode } from '../hooks/useTheme';
import type { HoldingStock } from '../types/fund';
import type { MarketIndexQuote } from '../types/market';
import { formatPercent, trendTextClass } from '../utils/calc';

const StockKlineModal = lazy(() =>
  import('./StockKlineModal').then((m) => ({ default: m.StockKlineModal })),
);

const HOME_INDEX_SECIDS = ['1.000001', '0.399006'] as const;

function indexToStock(idx: MarketIndexQuote): HoldingStock {
  return {
    code: idx.code,
    name: idx.name,
    market: idx.region,
    secid: idx.secid,
    weight_pct: 0,
    price: idx.price,
    change_pct: idx.change_pct,
  };
}

function formatPoint(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '--';
  return val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface HomeIndexTickerStripProps {
  indices: MarketIndexQuote[];
  theme: ThemeMode;
  /** 手机端仅在「持仓」Tab 展示；桌面端始终展示 */
  showOnMobile: boolean;
  className?: string;
}

/**
 * 持仓页顶部极简双指数行情条（上证指数 + 创业板指），点击可直接查看分时/K 线/资金流
 */
export function HomeIndexTickerStrip({
  indices,
  theme,
  showOnMobile,
  className = '',
}: HomeIndexTickerStripProps) {
  const [selectedSecid, setSelectedSecid] = useState<string | null>(null);

  const pair = useMemo(() => {
    const bySecid = new Map(indices.map((x) => [x.secid, x]));
    return HOME_INDEX_SECIDS.map(
      (secid) =>
        bySecid.get(secid) ?? {
          secid,
          code: secid === '1.000001' ? '000001' : '399006',
          name: secid === '1.000001' ? '上证指数' : '创业板指',
          region: 'A' as const,
          price: null,
          prev_close: null,
          change: null,
          change_pct: null,
          volume: null,
          volume_unit: '手',
          turnover: null,
          currency: 'CNY',
          main_net_inflow: null,
          main_net_ratio: null,
          up_count: null,
          down_count: null,
          flat_count: null,
        },
    );
  }, [indices]);

  const allIndexStocks = useMemo(
    () => (indices.length > 0 ? indices.map(indexToStock) : pair.map(indexToStock)),
    [indices, pair],
  );
  const selectedStock = useMemo(() => {
    if (!selectedSecid) return null;
    const found = indices.find((x) => x.secid === selectedSecid) ?? pair.find((x) => x.secid === selectedSecid);
    return found ? indexToStock(found) : null;
  }, [selectedSecid, indices, pair]);

  return (
    <>
      <div
        className={`${
          showOnMobile ? 'grid' : 'hidden md:grid'
        } mobile-surface grid-cols-2 divide-x divide-slate-800/70 rounded-xl border border-slate-800 bg-[#0E1223] ${className}`}
      >
        {pair.map((idx) => (
          <button
            key={idx.secid}
            type="button"
            onClick={() => setSelectedSecid(idx.secid)}
            title={`点击查看 ${idx.name} 分时图、K 线与主力资金流向`}
            className="flex cursor-pointer flex-col justify-center gap-0.5 px-3 py-2 text-left transition-colors hover:bg-slate-800/35 active:bg-slate-800/50 sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:px-4"
          >
            <span className="shrink-0 text-xs font-medium text-slate-300">
              {idx.name}
            </span>
            <div className="flex w-full items-baseline justify-between gap-1.5 sm:w-auto sm:flex-1 sm:justify-between">
              <span
                className={`whitespace-nowrap font-mono-num text-[14px] font-bold tracking-tight sm:text-[13px] sm:font-semibold ${trendTextClass(
                  idx.change_pct,
                )}`}
              >
                {formatPoint(idx.price)}
              </span>
              <span
                className={`shrink-0 whitespace-nowrap font-mono-num text-xs font-bold ${trendTextClass(
                  idx.change_pct,
                )}`}
              >
                {formatPercent(idx.change_pct)}
              </span>
            </div>
          </button>
        ))}
      </div>

      {selectedStock ? (
        <Suspense fallback={null}>
          <StockKlineModal
            stock={selectedStock}
            holdings={allIndexStocks}
            theme={theme}
            priceLabel="最新点位"
            switcherLabel="快捷切换全球主要指数"
            onSelectStock={(next) => setSelectedSecid(next.secid)}
            onClose={() => setSelectedSecid(null)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
