import { useEffect, useMemo, useRef, useState } from 'react';
import { CandlestickChart, Loader2, X } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type {
  HoldingStock,
  StockKlineBar,
  StockKlinePeriod,
  StockKlineResponse,
  StockMarket,
} from '../types/fund';
import { formatPercent, trendTextClass } from '../utils/calc';

interface StockKlineModalProps {
  stock: HoldingStock | null;
  holdings: HoldingStock[];
  theme: ThemeMode;
  onSelectStock: (stock: HoldingStock) => void;
  onClose: () => void;
}

const PERIOD_OPTIONS: Array<{ key: StockKlinePeriod; label: string; limit: number }> = [
  { key: 'day', label: '日 K', limit: 90 },
  { key: 'week', label: '周 K', limit: 80 },
  { key: 'month', label: '月 K', limit: 60 },
];

const MARKET_BADGE: Record<StockMarket, { label: string; cls: string }> = {
  A: { label: 'A股', cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
  HK: { label: '港股', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/30' },
  US: { label: '美股', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
};

/** 计算简单移动平均线（MA） */
function calcMA(bars: StockKlineBar[], windowSize: number): Array<number | null> {
  const result: Array<number | null> = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= windowSize) {
      sum -= bars[i - windowSize].close;
    }
    if (i >= windowSize - 1) {
      result.push(sum / windowSize);
    } else {
      result.push(null);
    }
  }
  return result;
}

function formatPrice(val: number | null | undefined, market: StockMarket): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '--';
  if (market === 'HK' && val < 10) return val.toFixed(3);
  return val.toFixed(2);
}

function formatVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (vol >= 1e8) return `${(vol / 1e8).toFixed(2)}亿`;
  if (vol >= 1e4) return `${(vol / 1e4).toFixed(1)}万`;
  return Math.round(vol).toString();
}

export function StockKlineModal({
  stock,
  holdings,
  theme,
  onSelectStock,
  onClose,
}: StockKlineModalProps) {
  const [period, setPeriod] = useState<StockKlinePeriod>('day');
  const [data, setData] = useState<StockKlineResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!stock) {
      setData(null);
      setActiveIndex(null);
      return;
    }

    const controller = new AbortController();
    const limit = PERIOD_OPTIONS.find((item) => item.key === period)?.limit ?? 90;
    const params = new URLSearchParams({
      secid: stock.secid || stock.code,
      period,
      limit: String(limit),
      name: stock.name,
    });

    setLoading(true);
    setError(null);
    setActiveIndex(null);

    fetch(`/api/funds/stock/kline?${params.toString()}`, { signal: controller.signal })
      .then(async (resp) => {
        if (!resp.ok) throw new Error(`K 线加载失败 (${resp.status})`);
        return (await resp.json()) as StockKlineResponse;
      })
      .then((res) => {
        setData(res);
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'K 线加载失败');
        }
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [stock, period]);

  useEffect(() => {
    if (!stock) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [stock, onClose]);

  const bars = data?.bars ?? [];

  const { ma5, ma10, ma20, minPrice, maxPrice, maxVol } = useMemo(() => {
    if (bars.length === 0) {
      return {
        ma5: [] as Array<number | null>,
        ma10: [] as Array<number | null>,
        ma20: [] as Array<number | null>,
        minPrice: 0,
        maxPrice: 1,
        maxVol: 1,
      };
    }
    const m5 = calcMA(bars, 5);
    const m10 = calcMA(bars, 10);
    const m20 = calcMA(bars, 20);

    let lo = Infinity;
    let hi = -Infinity;
    let mv = 0;

    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (b.low < lo) lo = b.low;
      if (b.high > hi) hi = b.high;
      if (b.volume > mv) mv = b.volume;
      for (const ma of [m5[i], m10[i], m20[i]]) {
        if (ma !== null) {
          if (ma < lo) lo = ma;
          if (ma > hi) hi = ma;
        }
      }
    }

    const pad = Math.max((hi - lo) * 0.06, hi * 0.005, 0.01);
    return {
      ma5: m5,
      ma10: m10,
      ma20: m20,
      minPrice: Math.max(0, lo - pad),
      maxPrice: hi + pad,
      maxVol: mv > 0 ? mv : 1,
    };
  }, [bars]);

  if (!stock) return null;

  const isLight = theme === 'light';
  const riseColor = isLight ? '#DC2626' : '#EF4444';
  const fallColor = isLight ? '#16A34A' : '#22C55E';
  const gridColor = isLight ? '#E2E8F0' : '#1E293B';
  const textColor = isLight ? '#64748B' : '#94A3B8';
  const crossColor = isLight ? '#94A3B8' : '#475569';
  const mBadge = MARKET_BADGE[stock.market];

  // SVG 画布坐标系
  const VB_W = 720;
  const VB_H = 340;
  const PAD_L = 56;
  const PAD_R = 14;
  const CHART_W = VB_W - PAD_L - PAD_R;
  const PRICE_TOP = 16;
  const PRICE_H = 206;
  const VOL_TOP = 246;
  const VOL_H = 66;
  const VOL_BOTTOM = VOL_TOP + VOL_H;

  const stepX = bars.length > 0 ? CHART_W / bars.length : CHART_W;
  const candleW = Math.max(2.2, Math.min(10, stepX * 0.66));
  const priceSpan = Math.max(maxPrice - minPrice, 1e-6);

  const getX = (idx: number) => PAD_L + idx * stepX + stepX / 2;
  const getPriceY = (price: number) => PRICE_TOP + ((maxPrice - price) / priceSpan) * PRICE_H;
  const getVolY = (vol: number) => VOL_BOTTOM - (vol / maxVol) * VOL_H;

  const buildLinePath = (series: Array<number | null>) => {
    let path = '';
    let penDown = false;
    for (let i = 0; i < series.length; i++) {
      const val = series[i];
      if (val === null) {
        penDown = false;
        continue;
      }
      const x = getX(i).toFixed(1);
      const y = getPriceY(val).toFixed(1);
      path += penDown ? ` L${x},${y}` : ` M${x},${y}`;
      penDown = true;
    }
    return path;
  };

  const updatePointerIndex = (clientX: number) => {
    if (!svgRef.current || bars.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * VB_W;
    const rawIdx = Math.floor((relX - PAD_L) / stepX);
    const clamped = Math.max(0, Math.min(bars.length - 1, rawIdx));
    setActiveIndex(clamped);
  };

  const displayIdx =
    activeIndex !== null && activeIndex < bars.length ? activeIndex : bars.length - 1;
  const currentBar = bars.length > 0 ? bars[displayIdx] : null;
  const currentMa5 = bars.length > 0 ? ma5[displayIdx] : null;
  const currentMa10 = bars.length > 0 ? ma10[displayIdx] : null;
  const currentMa20 = bars.length > 0 ? ma20[displayIdx] : null;

  // 水平价格刻度（4 条）
  const priceTicks = [0, 1, 2, 3].map((i) => {
    const ratio = i / 3;
    const price = maxPrice - priceSpan * ratio;
    const y = PRICE_TOP + PRICE_H * ratio;
    return { price, y };
  });

  // 底部日期刻度（最多 5 个均匀采样）
  const dateTickIndices =
    bars.length <= 1
      ? bars.map((_, i) => i)
      : Array.from(
          new Set(
            [0, 0.25, 0.5, 0.75, 1].map((r) =>
              Math.min(bars.length - 1, Math.round(r * (bars.length - 1))),
            ),
          ),
        );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-3 backdrop-blur-sm sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${stock.name} K 线走势图`}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0B1020] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部标题与周期切换 */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${mBadge.cls}`}>
                {mBadge.label}
              </span>
              <h3 className="truncate text-base font-semibold text-slate-50 sm:text-lg">
                {data?.name || stock.name}
              </h3>
              <span className="font-mono-num text-xs text-slate-400">{stock.code}</span>
              <span className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono-num text-[11px] text-amber-300">
                持仓 {stock.weight_pct.toFixed(2)}%
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono-num text-xs">
              <span className="text-slate-400">
                最新价{' '}
                <strong className="text-sm text-slate-100">
                  {formatPrice(stock.price ?? currentBar?.close ?? null, stock.market)}
                </strong>
              </span>
              <span className={`font-semibold ${trendTextClass(stock.change_pct ?? currentBar?.change_pct ?? null)}`}>
                {formatPercent(stock.change_pct ?? currentBar?.change_pct ?? null)}
              </span>
              <span className="text-[11px] text-slate-500">前复权</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 p-1">
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setPeriod(opt.key)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    period === opt.key
                      ? 'bg-slate-800 text-slate-50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭 K 线弹窗"
              className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 主体内容区 */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {loading ? (
            <div className="flex h-72 items-center justify-center text-sm text-slate-400">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-sky-400" />
              正在加载 {stock.name} K 线数据…
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
              {error}
            </div>
          ) : bars.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-slate-800 bg-[#0E1223] text-center text-xs text-slate-400">
              <CandlestickChart className="mb-2 h-7 w-7 text-slate-500" />
              暂无该股票的 K 线历史数据，请稍后重试。
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-[#0E1223] p-3 sm:p-4">
              {/* OHLCV 实时指标读数条 */}
              {currentBar ? (
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-slate-800/70 pb-2.5 font-mono-num text-[11px] sm:text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-300">
                    <span className="font-semibold text-slate-100">{currentBar.date}</span>
                    <span>
                      开 <strong className="text-slate-100">{formatPrice(currentBar.open, stock.market)}</strong>
                    </span>
                    <span>
                      高 <strong className="text-[#EF4444]">{formatPrice(currentBar.high, stock.market)}</strong>
                    </span>
                    <span>
                      低 <strong className="text-[#22C55E]">{formatPrice(currentBar.low, stock.market)}</strong>
                    </span>
                    <span>
                      收{' '}
                      <strong className={currentBar.close >= currentBar.open ? 'text-[#EF4444]' : 'text-[#22C55E]'}>
                        {formatPrice(currentBar.close, stock.market)}
                      </strong>
                    </span>
                    {currentBar.change_pct !== null ? (
                      <span className={`font-semibold ${trendTextClass(currentBar.change_pct)}`}>
                        {formatPercent(currentBar.change_pct)}
                      </span>
                    ) : null}
                    <span className="text-slate-400">量 {formatVolume(currentBar.volume)}</span>
                  </div>
                  <div className="flex items-center gap-2.5 text-[11px]">
                    <span className="text-amber-300">
                      MA5 {currentMa5 !== null ? formatPrice(currentMa5, stock.market) : '--'}
                    </span>
                    <span className="text-sky-400">
                      MA10 {currentMa10 !== null ? formatPrice(currentMa10, stock.market) : '--'}
                    </span>
                    <span className="text-violet-300">
                      MA20 {currentMa20 !== null ? formatPrice(currentMa20, stock.market) : '--'}
                    </span>
                  </div>
                </div>
              ) : null}

              {/* 交互式纯 SVG K 线 + 均线 + 成交量副图 */}
              <div className="relative w-full select-none">
                <svg
                  ref={svgRef}
                  viewBox={`0 0 ${VB_W} ${VB_H}`}
                  className="h-auto w-full touch-pan-y"
                  onMouseMove={(e) => updatePointerIndex(e.clientX)}
                  onMouseLeave={() => setActiveIndex(null)}
                  onTouchStart={(e) => {
                    if (e.touches[0]) updatePointerIndex(e.touches[0].clientX);
                  }}
                  onTouchMove={(e) => {
                    if (e.touches[0]) updatePointerIndex(e.touches[0].clientX);
                  }}
                >
                  {/* 价格水平网格线与左侧刻度 */}
                  {priceTicks.map((tick, idx) => (
                    <g key={idx}>
                      <line
                        x1={PAD_L}
                        x2={VB_W - PAD_R}
                        y1={tick.y}
                        y2={tick.y}
                        stroke={gridColor}
                        strokeDasharray="3 3"
                        strokeWidth={1}
                      />
                      <text
                        x={PAD_L - 6}
                        y={tick.y + 3.5}
                        textAnchor="end"
                        fill={textColor}
                        fontSize={10}
                        className="font-mono-num"
                      >
                        {formatPrice(tick.price, stock.market)}
                      </text>
                    </g>
                  ))}

                  {/* 成交量副图分隔线与标签 */}
                  <line
                    x1={PAD_L}
                    x2={VB_W - PAD_R}
                    y1={VOL_TOP - 8}
                    y2={VOL_TOP - 8}
                    stroke={gridColor}
                    strokeWidth={1}
                  />
                  <text
                    x={PAD_L - 6}
                    y={VOL_TOP + 6}
                    textAnchor="end"
                    fill={textColor}
                    fontSize={9.5}
                    className="font-mono-num"
                  >
                    {formatVolume(maxVol)}
                  </text>
                  <text
                    x={PAD_L - 6}
                    y={VOL_BOTTOM}
                    textAnchor="end"
                    fill={textColor}
                    fontSize={9.5}
                  >
                    成交量
                  </text>

                  {/* 当前悬停高亮列与十字准星 */}
                  {activeIndex !== null && bars[activeIndex] ? (
                    <g>
                      <rect
                        x={getX(activeIndex) - stepX / 2}
                        y={PRICE_TOP}
                        width={stepX}
                        height={VOL_BOTTOM - PRICE_TOP}
                        fill={isLight ? 'rgba(14,165,233,0.08)' : 'rgba(56,189,248,0.08)'}
                      />
                      <line
                        x1={getX(activeIndex)}
                        x2={getX(activeIndex)}
                        y1={PRICE_TOP}
                        y2={VOL_BOTTOM}
                        stroke={crossColor}
                        strokeDasharray="3 3"
                        strokeWidth={1}
                      />
                      <line
                        x1={PAD_L}
                        x2={VB_W - PAD_R}
                        y1={getPriceY(bars[activeIndex].close)}
                        y2={getPriceY(bars[activeIndex].close)}
                        stroke={crossColor}
                        strokeDasharray="3 3"
                        strokeWidth={1}
                      />
                    </g>
                  ) : null}

                  {/* K 线蜡烛实体与上下影线 + 成交量柱 */}
                  {bars.map((bar, idx) => {
                    const cx = getX(idx);
                    const isRise = bar.close >= bar.open;
                    const color = isRise ? riseColor : fallColor;
                    const yHigh = getPriceY(bar.high);
                    const yLow = getPriceY(bar.low);
                    const yOpen = getPriceY(bar.open);
                    const yClose = getPriceY(bar.close);
                    const bodyTop = Math.min(yOpen, yClose);
                    const bodyHeight = Math.max(1.5, Math.abs(yClose - yOpen));
                    const volY = getVolY(bar.volume);
                    const volH = Math.max(1, VOL_BOTTOM - volY);

                    return (
                      <g key={bar.date}>
                        {/* 上下影线 */}
                        <line
                          x1={cx}
                          x2={cx}
                          y1={yHigh}
                          y2={yLow}
                          stroke={color}
                          strokeWidth={1.2}
                        />
                        {/* 实体蜡烛 */}
                        <rect
                          x={cx - candleW / 2}
                          y={bodyTop}
                          width={candleW}
                          height={bodyHeight}
                          fill={color}
                          rx={0.6}
                        />
                        {/* 底部成交量柱 */}
                        <rect
                          x={cx - candleW / 2}
                          y={volY}
                          width={candleW}
                          height={volH}
                          fill={color}
                          fillOpacity={isLight ? 0.55 : 0.48}
                          rx={0.5}
                        />
                      </g>
                    );
                  })}

                  {/* MA5 / MA10 / MA20 均线 */}
                  <path
                    d={buildLinePath(ma5)}
                    fill="none"
                    stroke={isLight ? '#D97706' : '#FBBF24'}
                    strokeWidth={1.3}
                  />
                  <path
                    d={buildLinePath(ma10)}
                    fill="none"
                    stroke={isLight ? '#0284C7' : '#38BDF8'}
                    strokeWidth={1.3}
                  />
                  <path
                    d={buildLinePath(ma20)}
                    fill="none"
                    stroke={isLight ? '#7C3AED' : '#A78BFA'}
                    strokeWidth={1.3}
                  />

                  {/* 底部日期刻度 */}
                  {dateTickIndices.map((idx) => (
                    <text
                      key={idx}
                      x={getX(idx)}
                      y={VB_H - 6}
                      textAnchor={
                        idx === 0 ? 'start' : idx === bars.length - 1 ? 'end' : 'middle'
                      }
                      fill={textColor}
                      fontSize={10}
                      className="font-mono-num"
                    >
                      {period === 'month' ? bars[idx].date.slice(0, 7) : bars[idx].date.slice(5)}
                    </text>
                  ))}
                </svg>
              </div>
            </div>
          )}

          {/* 同基金前十大重仓股快捷切换栏 */}
          {holdings.length > 1 ? (
            <div className="mt-4">
              <div className="mb-2 text-[11px] font-medium text-slate-400">
                快捷切换同基金重仓股
              </div>
              <div className="flex flex-wrap gap-1.5">
                {holdings.map((item) => {
                  const isCurrent = item.secid === stock.secid && item.code === stock.code;
                  return (
                    <button
                      key={`${item.market}-${item.code}`}
                      type="button"
                      onClick={() => onSelectStock(item)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                        isCurrent
                          ? 'border-sky-500/60 bg-sky-500/15 font-medium text-sky-300'
                          : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:bg-slate-800/80'
                      }`}
                    >
                      <span>{item.name}</span>
                      <span className={`font-mono-num text-[11px] ${trendTextClass(item.change_pct)}`}>
                        {formatPercent(item.change_pct)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
