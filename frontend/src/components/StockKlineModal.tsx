import { useEffect, useMemo, useRef, useState } from 'react';
import { CandlestickChart, Loader2, X } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type {
  HoldingStock,
  StockChartTab,
  StockIntradayResponse,
  StockKlineBar,
  StockKlinePeriod,
  StockKlineResponse,
  StockMarket,
} from '../types/fund';
import { formatPercent, trendTextClass } from '../utils/calc';
import { StockMoneyFlowPanel, formatFlowAmount } from './StockMoneyFlowPanel';

interface StockKlineModalProps {
  stock: HoldingStock | null;
  holdings: HoldingStock[];
  theme: ThemeMode;
  priceLabel?: string;
  switcherLabel?: string;
  headerExtra?: React.ReactNode;
  onSelectStock: (stock: HoldingStock) => void;
  onClose: () => void;
}

const TAB_OPTIONS: Array<{ key: StockChartTab; label: string; limit?: number }> = [
  { key: 'intraday', label: '分时' },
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
  priceLabel = '最新价',
  switcherLabel = '快捷切换同基金重仓股',
  headerExtra,
  onSelectStock,
  onClose,
}: StockKlineModalProps) {
  const [tab, setTab] = useState<StockChartTab>('intraday');
  const [intradayData, setIntradayData] = useState<StockIntradayResponse | null>(null);
  const [intradayLoading, setIntradayLoading] = useState(false);
  const [intradayError, setIntradayError] = useState<string | null>(null);

  const [klineData, setKlineData] = useState<StockKlineResponse | null>(null);
  const [klineLoading, setKlineLoading] = useState(false);
  const [klineError, setKlineError] = useState<string | null>(null);

  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // 拉取分时走势 + 实时资金流入流出（弹窗打开期间每 30 秒静默刷新一次）
  useEffect(() => {
    if (!stock) {
      setIntradayData(null);
      setIntradayError(null);
      setActiveIndex(null);
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({
      secid: stock.secid || stock.code,
      name: stock.name,
    });

    const loadIntraday = (silent: boolean) => {
      if (!silent) {
        setIntradayLoading(true);
        setIntradayError(null);
      }
      fetch(`/api/funds/stock/intraday?${params.toString()}`, { signal: controller.signal })
        .then(async (resp) => {
          if (!resp.ok) throw new Error(`分时与资金加载失败 (${resp.status})`);
          return (await resp.json()) as StockIntradayResponse;
        })
        .then((res) => {
          setIntradayData(res);
          setIntradayError(null);
        })
        .catch((err) => {
          if ((err as Error).name !== 'AbortError' && !silent) {
            setIntradayError(err instanceof Error ? err.message : '分时与资金加载失败');
          }
        })
        .finally(() => {
          if (!silent) setIntradayLoading(false);
        });
    };

    loadIntraday(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadIntraday(true);
      }
    }, 30_000);

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [stock]);

  // 切换到日/周/月 K 线时按需加载 K 线数据
  useEffect(() => {
    setActiveIndex(null);
    if (!stock || tab === 'intraday') {
      return;
    }

    const period: StockKlinePeriod = tab;
    const controller = new AbortController();
    const limit = TAB_OPTIONS.find((item) => item.key === period)?.limit ?? 90;
    const params = new URLSearchParams({
      secid: stock.secid || stock.code,
      period,
      limit: String(limit),
      name: stock.name,
    });

    setKlineLoading(true);
    setKlineError(null);

    fetch(`/api/funds/stock/kline?${params.toString()}`, { signal: controller.signal })
      .then(async (resp) => {
        if (!resp.ok) throw new Error(`K 线加载失败 (${resp.status})`);
        return (await resp.json()) as StockKlineResponse;
      })
      .then((res) => {
        setKlineData(res);
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setKlineError(err instanceof Error ? err.message : 'K 线加载失败');
        }
      })
      .finally(() => setKlineLoading(false));

    return () => controller.abort();
  }, [stock, tab]);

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

  const bars = klineData?.bars ?? [];
  const intradayPoints = intradayData?.points ?? [];

  // K 线坐标系范围与均线
  const klineMetrics = useMemo(() => {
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

  // 分时图对称坐标系范围（以昨收价 preClose 为中心上下等距）
  const intradayMetrics = useMemo(() => {
    if (intradayPoints.length === 0) {
      return { preClose: 0, maxDelta: 1, minPrice: 0, maxPrice: 1, maxVol: 1 };
    }
    const preClose =
      intradayData && intradayData.pre_close > 0
        ? intradayData.pre_close
        : intradayPoints[0].price;
    let maxDelta = 0;
    let maxVol = 0;
    for (const pt of intradayPoints) {
      const d1 = Math.abs(pt.price - preClose);
      const d2 = Math.abs(pt.avg_price - preClose);
      if (d1 > maxDelta) maxDelta = d1;
      if (d2 > maxDelta) maxDelta = d2;
      if (pt.volume > maxVol) maxVol = pt.volume;
    }
    const minDelta = Math.max(preClose * 0.01, 0.02);
    const paddedDelta = Math.max(maxDelta * 1.12, minDelta);
    return {
      preClose,
      maxDelta: paddedDelta,
      minPrice: Math.max(0, preClose - paddedDelta),
      maxPrice: preClose + paddedDelta,
      maxVol: maxVol > 0 ? maxVol : 1,
    };
  }, [intradayData, intradayPoints]);

  if (!stock) return null;

  const isLight = theme === 'light';
  const riseColor = isLight ? '#DC2626' : '#EF4444';
  const fallColor = isLight ? '#16A34A' : '#22C55E';
  const lineBlue = isLight ? '#0284C7' : '#38BDF8';
  const avgAmber = isLight ? '#D97706' : '#FBBF24';
  const gridColor = isLight ? '#E2E8F0' : '#1E293B';
  const textColor = isLight ? '#64748B' : '#94A3B8';
  const crossColor = isLight ? '#94A3B8' : '#475569';
  const mBadge = MARKET_BADGE[stock.market];

  // SVG 公共尺寸
  const VB_W = 720;
  const VB_H = 340;
  const PAD_L = 56;
  const PAD_R = tab === 'intraday' ? 54 : 14;
  const CHART_W = VB_W - PAD_L - PAD_R;
  const PRICE_TOP = 16;
  const PRICE_H = 206;
  const VOL_TOP = 246;
  const VOL_H = 66;
  const VOL_BOTTOM = VOL_TOP + VOL_H;

  const latestIntraday = intradayPoints.length > 0 ? intradayPoints[intradayPoints.length - 1] : null;
  const latestKline = bars.length > 0 ? bars[bars.length - 1] : null;
  const displayPrice = stock.price ?? latestIntraday?.price ?? latestKline?.close ?? null;
  const displayChangePct =
    stock.change_pct ?? latestIntraday?.change_pct ?? latestKline?.change_pct ?? null;

  // 渲染分时图 SVG 区域
  const renderIntradayChart = () => {
    if (intradayLoading && intradayPoints.length === 0) {
      return (
        <div className="flex h-72 items-center justify-center text-sm text-slate-400">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-sky-400" />
          正在加载 {stock.name} 分时走势与资金流向…
        </div>
      );
    }
    if (intradayError && intradayPoints.length === 0) {
      return (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
          {intradayError}
        </div>
      );
    }
    if (intradayPoints.length === 0) {
      return (
        <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-slate-800 bg-[#0E1223] text-center text-xs text-slate-400">
          <CandlestickChart className="mb-2 h-7 w-7 text-slate-500" />
          暂无该股票的当日分时走势数据，可切换上方日 K / 周 K 查看历史行情。
        </div>
      );
    }

    const { preClose, minPrice, maxPrice, maxVol } = intradayMetrics;
    const priceSpan = Math.max(maxPrice - minPrice, 1e-6);
    const totalSlots = Math.max(intradayPoints.length, 2);
    const getX = (idx: number) => PAD_L + (idx / (totalSlots - 1)) * CHART_W;
    const getPriceY = (price: number) => PRICE_TOP + ((maxPrice - price) / priceSpan) * PRICE_H;
    const getVolY = (vol: number) => VOL_BOTTOM - (vol / maxVol) * VOL_H;
    const volBarW = Math.max(1.2, Math.min(4, (CHART_W / totalSlots) * 0.7));

    const pricePath = intradayPoints
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${getX(idx).toFixed(1)},${getPriceY(pt.price).toFixed(1)}`)
      .join(' ');
    const avgPath = intradayPoints
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${getX(idx).toFixed(1)},${getPriceY(pt.avg_price).toFixed(1)}`)
      .join(' ');
    const areaPath =
      intradayPoints.length > 1
        ? `${pricePath} L${getX(intradayPoints.length - 1).toFixed(1)},${(PRICE_TOP + PRICE_H).toFixed(1)} L${getX(0).toFixed(1)},${(PRICE_TOP + PRICE_H).toFixed(1)} Z`
        : '';

    const updateIntradayPointer = (clientX: number) => {
      if (!svgRef.current) return;
      const rect = svgRef.current.getBoundingClientRect();
      const relX = ((clientX - rect.left) / rect.width) * VB_W;
      const ratio = (relX - PAD_L) / CHART_W;
      const idx = Math.round(ratio * (intradayPoints.length - 1));
      setActiveIndex(Math.max(0, Math.min(intradayPoints.length - 1, idx)));
    };

    const idxNow =
      activeIndex !== null && activeIndex < intradayPoints.length
        ? activeIndex
        : intradayPoints.length - 1;
    const cur = intradayPoints[idxNow];

    // 5 条对称水平线（最高 / 半高 / 昨收 / 半低 / 最低）
    const tickRatios = [0, 0.25, 0.5, 0.75, 1];
    const timeTickIndices = Array.from(
      new Set(
        [0, 0.25, 0.5, 0.75, 1].map((r) =>
          Math.min(intradayPoints.length - 1, Math.round(r * (intradayPoints.length - 1))),
        ),
      ),
    );

    return (
      <div className="rounded-xl border border-slate-800 bg-[#0E1223] p-3 sm:p-4">
        {/* 分时读数条 */}
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-slate-800/70 pb-2.5 font-mono-num text-[11px] sm:text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-300">
            <span className="font-semibold text-slate-100">{cur.time}</span>
            <span>
              价{' '}
              <strong className={trendTextClass(cur.change_pct)}>
                {formatPrice(cur.price, stock.market)}
              </strong>
            </span>
            <span className={`font-semibold ${trendTextClass(cur.change_pct)}`}>
              {formatPercent(cur.change_pct)}
            </span>
            <span className="text-amber-300">
              均 {formatPrice(cur.avg_price, stock.market)}
            </span>
            <span className="text-slate-400">量 {formatVolume(cur.volume)}</span>
            {cur.amount > 0 ? (
              <span className="text-slate-400">额 {formatFlowAmount(cur.amount)}</span>
            ) : null}
          </div>
          <div className="flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1 text-sky-400">
              <span className="inline-block h-0.5 w-3 bg-sky-400" />
              分时
            </span>
            <span className="inline-flex items-center gap-1 text-amber-300">
              <span className="inline-block h-0.5 w-3 bg-amber-300" />
              均价
            </span>
            <span className="text-slate-400">昨收 {formatPrice(preClose, stock.market)}</span>
          </div>
        </div>

        {/* 分时 SVG */}
        <div className="relative w-full select-none">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${VB_W} ${VB_H}`}
            className="h-auto w-full touch-pan-y"
            onMouseMove={(e) => updateIntradayPointer(e.clientX)}
            onMouseLeave={() => setActiveIndex(null)}
            onTouchStart={(e) => {
              if (e.touches[0]) updateIntradayPointer(e.touches[0].clientX);
            }}
            onTouchMove={(e) => {
              if (e.touches[0]) updateIntradayPointer(e.touches[0].clientX);
            }}
          >
            <defs>
              <linearGradient id="intradayFillGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={lineBlue} stopOpacity={isLight ? 0.22 : 0.28} />
                <stop offset="100%" stopColor={lineBlue} stopOpacity={0.01} />
              </linearGradient>
            </defs>

            {/* 价格与涨跌幅双侧对称网格 */}
            {tickRatios.map((ratio, i) => {
              const price = maxPrice - priceSpan * ratio;
              const y = PRICE_TOP + PRICE_H * ratio;
              const pct = preClose > 0 ? ((price - preClose) / preClose) * 100 : 0;
              const isMid = i === 2;
              const labelColor = isMid ? textColor : pct > 0 ? riseColor : fallColor;
              return (
                <g key={i}>
                  <line
                    x1={PAD_L}
                    x2={VB_W - PAD_R}
                    y1={y}
                    y2={y}
                    stroke={isMid ? crossColor : gridColor}
                    strokeDasharray={isMid ? '5 3' : '3 3'}
                    strokeWidth={isMid ? 1.1 : 1}
                  />
                  <text
                    x={PAD_L - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    fill={labelColor}
                    fontSize={10}
                    className="font-mono-num"
                  >
                    {formatPrice(price, stock.market)}
                  </text>
                  <text
                    x={VB_W - PAD_R + 6}
                    y={y + 3.5}
                    textAnchor="start"
                    fill={labelColor}
                    fontSize={10}
                    className="font-mono-num"
                  >
                    {pct > 0 ? '+' : ''}
                    {pct.toFixed(2)}%
                  </text>
                </g>
              );
            })}

            {/* 成交量副图分隔线 */}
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
            <text x={PAD_L - 6} y={VOL_BOTTOM} textAnchor="end" fill={textColor} fontSize={9.5}>
              成交量
            </text>

            {/* 分时面积、价格线、均价线 */}
            {areaPath ? <path d={areaPath} fill="url(#intradayFillGrad)" /> : null}
            <path d={avgPath} fill="none" stroke={avgAmber} strokeWidth={1.25} />
            <path d={pricePath} fill="none" stroke={lineBlue} strokeWidth={1.7} />

            {/* 底部成交量柱 */}
            {intradayPoints.map((pt, idx) => {
              const prevP = idx > 0 ? intradayPoints[idx - 1].price : preClose;
              const isRise = pt.price >= prevP;
              const volY = getVolY(pt.volume);
              const volH = Math.max(1, VOL_BOTTOM - volY);
              return (
                <rect
                  key={`${pt.time}-${idx}`}
                  x={getX(idx) - volBarW / 2}
                  y={volY}
                  width={volBarW}
                  height={volH}
                  fill={isRise ? riseColor : fallColor}
                  fillOpacity={isLight ? 0.6 : 0.52}
                />
              );
            })}

            {/* 悬停十字准星 */}
            {activeIndex !== null && intradayPoints[activeIndex] ? (
              <g>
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
                  y1={getPriceY(intradayPoints[activeIndex].price)}
                  y2={getPriceY(intradayPoints[activeIndex].price)}
                  stroke={crossColor}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                <circle
                  cx={getX(activeIndex)}
                  cy={getPriceY(intradayPoints[activeIndex].price)}
                  r={3.5}
                  fill={lineBlue}
                />
              </g>
            ) : null}

            {/* 时间刻度 */}
            {timeTickIndices.map((idx) => (
              <text
                key={idx}
                x={getX(idx)}
                y={VB_H - 6}
                textAnchor={
                  idx === 0 ? 'start' : idx === intradayPoints.length - 1 ? 'end' : 'middle'
                }
                fill={textColor}
                fontSize={10}
                className="font-mono-num"
              >
                {intradayPoints[idx].time}
              </text>
            ))}
          </svg>
        </div>
      </div>
    );
  };

  // 渲染日 / 周 / 月 K 线图 SVG 区域
  const renderKlineChart = () => {
    if (klineLoading) {
      return (
        <div className="flex h-72 items-center justify-center text-sm text-slate-400">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-sky-400" />
          正在加载 {stock.name} K 线数据…
        </div>
      );
    }
    if (klineError) {
      return (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
          {klineError}
        </div>
      );
    }
    if (bars.length === 0) {
      return (
        <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-slate-800 bg-[#0E1223] text-center text-xs text-slate-400">
          <CandlestickChart className="mb-2 h-7 w-7 text-slate-500" />
          暂无该股票的 K 线历史数据，请稍后重试。
        </div>
      );
    }

    const { ma5, ma10, ma20, minPrice, maxPrice, maxVol } = klineMetrics;
    const stepX = CHART_W / bars.length;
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

    const updateKlinePointer = (clientX: number) => {
      if (!svgRef.current) return;
      const rect = svgRef.current.getBoundingClientRect();
      const relX = ((clientX - rect.left) / rect.width) * VB_W;
      const rawIdx = Math.floor((relX - PAD_L) / stepX);
      setActiveIndex(Math.max(0, Math.min(bars.length - 1, rawIdx)));
    };

    const displayIdx =
      activeIndex !== null && activeIndex < bars.length ? activeIndex : bars.length - 1;
    const currentBar = bars[displayIdx];
    const currentMa5 = ma5[displayIdx];
    const currentMa10 = ma10[displayIdx];
    const currentMa20 = ma20[displayIdx];

    const priceTicks = [0, 1, 2, 3].map((i) => {
      const ratio = i / 3;
      return { price: maxPrice - priceSpan * ratio, y: PRICE_TOP + PRICE_H * ratio };
    });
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
      <div className="rounded-xl border border-slate-800 bg-[#0E1223] p-3 sm:p-4">
        {/* OHLCV 实时指标读数条 */}
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-slate-800/70 pb-2.5 font-mono-num text-[11px] sm:text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-300">
            <span className="font-semibold text-slate-100">{currentBar.date}</span>
            <span>
              开 <strong className="text-slate-100">{formatPrice(currentBar.open, stock.market)}</strong>
            </span>
            <span>
              高{' '}
              <strong className={trendTextClass(1)}>
                {formatPrice(currentBar.high, stock.market)}
              </strong>
            </span>
            <span>
              低{' '}
              <strong className={trendTextClass(-1)}>
                {formatPrice(currentBar.low, stock.market)}
              </strong>
            </span>
            <span>
              收{' '}
              <strong className={trendTextClass(currentBar.close >= currentBar.open ? 1 : -1)}>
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

        {/* K 线 SVG */}
        <div className="relative w-full select-none">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${VB_W} ${VB_H}`}
            className="h-auto w-full touch-pan-y"
            onMouseMove={(e) => updateKlinePointer(e.clientX)}
            onMouseLeave={() => setActiveIndex(null)}
            onTouchStart={(e) => {
              if (e.touches[0]) updateKlinePointer(e.touches[0].clientX);
            }}
            onTouchMove={(e) => {
              if (e.touches[0]) updateKlinePointer(e.touches[0].clientX);
            }}
          >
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
            <text x={PAD_L - 6} y={VOL_BOTTOM} textAnchor="end" fill={textColor} fontSize={9.5}>
              成交量
            </text>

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
                  <line x1={cx} x2={cx} y1={yHigh} y2={yLow} stroke={color} strokeWidth={1.2} />
                  <rect
                    x={cx - candleW / 2}
                    y={bodyTop}
                    width={candleW}
                    height={bodyHeight}
                    fill={color}
                    rx={0.6}
                  />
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

            <path d={buildLinePath(ma5)} fill="none" stroke={avgAmber} strokeWidth={1.3} />
            <path d={buildLinePath(ma10)} fill="none" stroke={lineBlue} strokeWidth={1.3} />
            <path
              d={buildLinePath(ma20)}
              fill="none"
              stroke={isLight ? '#7C3AED' : '#A78BFA'}
              strokeWidth={1.3}
            />

            {dateTickIndices.map((idx) => (
              <text
                key={idx}
                x={getX(idx)}
                y={VB_H - 6}
                textAnchor={idx === 0 ? 'start' : idx === bars.length - 1 ? 'end' : 'middle'}
                fill={textColor}
                fontSize={10}
                className="font-mono-num"
              >
                {tab === 'month' ? bars[idx].date.slice(0, 7) : bars[idx].date.slice(5)}
              </text>
            ))}
          </svg>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-3 backdrop-blur-sm sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${stock.name} 分时与 K 线行情`}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0B1020] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部标题与分时 / K 线切换 */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${mBadge.cls}`}>
                {mBadge.label}
              </span>
              <h3 className="truncate text-base font-semibold text-slate-50 sm:text-lg">
                {intradayData?.name || klineData?.name || stock.name}
              </h3>
              <span className="font-mono-num text-xs text-slate-400">{stock.code}</span>
              {stock.weight_pct > 0 ? (
                <span className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono-num text-[11px] text-amber-300">
                  持仓 {stock.weight_pct.toFixed(2)}%
                </span>
              ) : null}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono-num text-xs">
              <span className="text-slate-400">
                {priceLabel}{' '}
                <strong className="text-sm text-slate-100">
                  {formatPrice(displayPrice, stock.market)}
                </strong>
              </span>
              <span className={`font-semibold ${trendTextClass(displayChangePct)}`}>
                {formatPercent(displayChangePct)}
              </span>
              <span className="text-[11px] text-slate-500">
                {tab === 'intraday' ? '当日分时' : '前复权'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 p-1">
              {TAB_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setTab(opt.key)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    tab === opt.key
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
              aria-label="关闭股票行情弹窗"
              className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 主体内容区：可选扩展指标卡 + 行情主图 + 实时资金流向面板 + 快捷切换条 */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {headerExtra ? <div className="mb-3.5">{headerExtra}</div> : null}

          {tab === 'intraday' ? renderIntradayChart() : renderKlineChart()}

          {/* 实时资金流入流出面板（分时与 K 线视图均可见） */}
          <StockMoneyFlowPanel
            summary={intradayData?.money_flow_summary ?? null}
            series={intradayData?.money_flow_series ?? []}
            loading={intradayLoading}
            theme={theme}
          />

          {/* 底部快捷切换栏（同基金重仓股 / 全球主要指数） */}
          {holdings.length > 1 ? (
            <div className="mt-4">
              <div className="mb-2 text-[11px] font-medium text-slate-400">{switcherLabel}</div>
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
