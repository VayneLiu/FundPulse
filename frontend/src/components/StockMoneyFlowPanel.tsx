import { useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Info } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { StockMoneyFlowPoint, StockMoneyFlowSummary } from '../types/fund';

interface StockMoneyFlowPanelProps {
  summary: StockMoneyFlowSummary | null;
  series: StockMoneyFlowPoint[];
  loading: boolean;
  theme: ThemeMode;
}

/** 将以“元”为单位的资金额格式化为中文金融金额（万 / 亿） */
export function formatFlowAmount(value: number, withSign = false): string {
  if (!Number.isFinite(value)) return '--';
  const sign = withSign ? (value > 0 ? '+' : value < 0 ? '-' : '') : value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(1)}万`;
  return `${sign}${Math.round(abs)}`;
}

function netColorClass(val: number): string {
  if (val > 0) return 'text-[#EF4444]';
  if (val < 0) return 'text-[#22C55E]';
  return 'text-slate-400';
}

export function StockMoneyFlowPanel({
  summary,
  series,
  loading,
  theme,
}: StockMoneyFlowPanelProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const isLight = theme === 'light';
  const riseColor = isLight ? '#DC2626' : '#EF4444';
  const fallColor = isLight ? '#16A34A' : '#22C55E';
  const gridColor = isLight ? '#E2E8F0' : '#1E293B';
  const textColor = isLight ? '#64748B' : '#94A3B8';

  const seriesBounds = useMemo(() => {
    if (series.length === 0) return { maxAbs: 1 };
    let maxAbs = 0;
    for (const pt of series) {
      const a = Math.abs(pt.main_net);
      if (a > maxAbs) maxAbs = a;
    }
    return { maxAbs: maxAbs > 0 ? maxAbs * 1.12 : 1 };
  }, [series]);

  if (loading && !summary) {
    return (
      <section className="mt-4 rounded-xl border border-slate-800 bg-[#0E1223] p-4 text-xs text-slate-400">
        正在加载实时资金流入流出…
      </section>
    );
  }

  if (!summary) return null;

  if (!summary.available) {
    return (
      <section className="mt-4 rounded-xl border border-slate-800 bg-[#0E1223] px-4 py-3 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <Info className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
          <span>{summary.note || '暂未披露该标的盘中主力资金流向数据'}</span>
        </div>
      </section>
    );
  }

  const currencyLabel =
    summary.currency === 'HKD' ? '港元' : summary.currency === 'USD' ? '美元' : '元';
  const totalVol = summary.total_inflow + summary.total_outflow;
  const inflowRatio = totalVol > 0 ? (summary.total_inflow / totalVol) * 100 : 50;

  const tiers = [
    {
      key: 'super',
      label: '超大单',
      inflow: summary.super_large_inflow,
      outflow: summary.super_large_outflow,
      net: summary.super_large_net,
    },
    {
      key: 'large',
      label: '大单',
      inflow: summary.large_inflow,
      outflow: summary.large_outflow,
      net: summary.large_net,
    },
    {
      key: 'medium',
      label: '中单',
      inflow: summary.medium_inflow,
      outflow: summary.medium_outflow,
      net: summary.medium_net,
    },
    {
      key: 'small',
      label: '小单',
      inflow: summary.small_inflow,
      outflow: summary.small_outflow,
      net: summary.small_net,
    },
  ];
  const maxTierAbs = Math.max(1, ...tiers.map((t) => Math.abs(t.net)));

  // 盘中主力资金净流入迷你 SVG 坐标
  const VB_W = 720;
  const VB_H = 128;
  const PAD_L = 56;
  const PAD_R = 14;
  const TOP = 14;
  const H = 86;
  const MID_Y = TOP + H / 2;
  const CHART_W = VB_W - PAD_L - PAD_R;

  const getX = (idx: number) =>
    series.length <= 1 ? PAD_L : PAD_L + (idx / (series.length - 1)) * CHART_W;
  const getY = (val: number) => MID_Y - (val / seriesBounds.maxAbs) * (H / 2);

  const linePath = series
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${getX(idx).toFixed(1)},${getY(pt.main_net).toFixed(1)}`)
    .join(' ');
  const areaPath =
    series.length > 1
      ? `${linePath} L${getX(series.length - 1).toFixed(1)},${MID_Y.toFixed(1)} L${getX(0).toFixed(1)},${MID_Y.toFixed(1)} Z`
      : '';

  const activeIdx =
    hoverIdx !== null && hoverIdx < series.length ? hoverIdx : series.length - 1;
  const activePt = series.length > 0 ? series[activeIdx] : null;
  const latestMainIsRise = (series[series.length - 1]?.main_net ?? summary.main_net) >= 0;

  const updatePointer = (clientX: number) => {
    if (!svgRef.current || series.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * VB_W;
    const ratio = (relX - PAD_L) / CHART_W;
    const idx = Math.round(ratio * (series.length - 1));
    setHoverIdx(Math.max(0, Math.min(series.length - 1, idx)));
  };

  return (
    <section className="mt-4 rounded-xl border border-slate-800 bg-[#0E1223] p-3.5 sm:p-4">
      {/* 头部：主力净流入总览 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 pb-3">
        <div className="flex items-center gap-2">
          <h4 className="text-xs font-semibold text-slate-100 sm:text-sm">实时资金流入流出</h4>
          <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400">
            单位：{currencyLabel}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono-num text-xs">
          <span className="inline-flex items-center gap-1">
            <span className="text-slate-400">主力净额</span>
            <strong className={`text-sm font-bold ${netColorClass(summary.main_net)}`}>
              {formatFlowAmount(summary.main_net, true)}
            </strong>
            {summary.main_net >= 0 ? (
              <ArrowUpRight className="h-3.5 w-3.5 text-[#EF4444]" aria-hidden="true" />
            ) : (
              <ArrowDownRight className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
            )}
          </span>
          {totalVol > 0 ? (
            <span className="text-[11px] text-slate-400">
              主力流入 <span className="text-[#EF4444]">{formatFlowAmount(summary.main_inflow)}</span>
              {' / '}
              流出 <span className="text-[#22C55E]">{formatFlowAmount(summary.main_outflow)}</span>
            </span>
          ) : null}
        </div>
      </div>

      {/* 全市场总流入 vs 总流出对比条 */}
      {totalVol > 0 ? (
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between font-mono-num text-[11px]">
            <span className="text-[#EF4444]">
              总流入 {formatFlowAmount(summary.total_inflow)} ({inflowRatio.toFixed(1)}%)
            </span>
            <span className="text-[#22C55E]">
              总流出 {formatFlowAmount(summary.total_outflow)} ({(100 - inflowRatio).toFixed(1)}%)
            </span>
          </div>
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full transition-all"
              style={{ width: `${inflowRatio}%`, backgroundColor: riseColor }}
            />
            <div
              className="h-full transition-all"
              style={{ width: `${100 - inflowRatio}%`, backgroundColor: fallColor }}
            />
          </div>
        </div>
      ) : null}

      {/* 超大单 / 大单 / 中单 / 小单 四档净额与流入流出明细 */}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiers.map((tier) => {
          const pct = Math.min(100, (Math.abs(tier.net) / maxTierAbs) * 100);
          const isPos = tier.net >= 0;
          return (
            <div
              key={tier.key}
              className="rounded-lg border border-slate-800/80 bg-slate-900/60 px-2.5 py-2"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-300">{tier.label}</span>
                <span className={`font-mono-num font-semibold ${netColorClass(tier.net)}`}>
                  {formatFlowAmount(tier.net, true)}
                </span>
              </div>
              <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div className="flex w-1/2 justify-end">
                  {!isPos ? (
                    <div
                      className="h-full rounded-l-full"
                      style={{ width: `${pct}%`, backgroundColor: fallColor }}
                    />
                  ) : null}
                </div>
                <div className="flex w-1/2 justify-start">
                  {isPos ? (
                    <div
                      className="h-full rounded-r-full"
                      style={{ width: `${pct}%`, backgroundColor: riseColor }}
                    />
                  ) : null}
                </div>
              </div>
              {tier.inflow > 0 || tier.outflow > 0 ? (
                <div className="mt-1.5 flex items-center justify-between font-mono-num text-[10px] text-slate-400">
                  <span>入 {formatFlowAmount(tier.inflow)}</span>
                  <span>出 {formatFlowAmount(tier.outflow)}</span>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* 盘中主力资金净流入走势折线图 */}
      {series.length > 1 ? (
        <div className="mt-3.5 border-t border-slate-800/70 pt-3">
          {activePt ? (
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 font-mono-num text-[11px]">
              <span className="text-slate-400">
                盘中主力资金走势 <strong className="text-slate-200">{activePt.time}</strong>
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  主力{' '}
                  <strong className={netColorClass(activePt.main_net)}>
                    {formatFlowAmount(activePt.main_net, true)}
                  </strong>
                </span>
                <span>
                  超大单{' '}
                  <strong className={netColorClass(activePt.super_large_net)}>
                    {formatFlowAmount(activePt.super_large_net, true)}
                  </strong>
                </span>
                <span>
                  大单{' '}
                  <strong className={netColorClass(activePt.large_net)}>
                    {formatFlowAmount(activePt.large_net, true)}
                  </strong>
                </span>
              </div>
            </div>
          ) : null}

          <svg
            ref={svgRef}
            viewBox={`0 0 ${VB_W} ${VB_H}`}
            className="h-auto w-full select-none touch-pan-y"
            onMouseMove={(e) => updatePointer(e.clientX)}
            onMouseLeave={() => setHoverIdx(null)}
            onTouchStart={(e) => {
              if (e.touches[0]) updatePointer(e.touches[0].clientX);
            }}
            onTouchMove={(e) => {
              if (e.touches[0]) updatePointer(e.touches[0].clientX);
            }}
          >
            {/* 上下边界与 0 轴参考线 */}
            <line
              x1={PAD_L}
              x2={VB_W - PAD_R}
              y1={TOP}
              y2={TOP}
              stroke={gridColor}
              strokeDasharray="3 3"
              strokeWidth={1}
            />
            <line
              x1={PAD_L}
              x2={VB_W - PAD_R}
              y1={MID_Y}
              y2={MID_Y}
              stroke={textColor}
              strokeOpacity={0.5}
              strokeDasharray="4 3"
              strokeWidth={1}
            />
            <line
              x1={PAD_L}
              x2={VB_W - PAD_R}
              y1={TOP + H}
              y2={TOP + H}
              stroke={gridColor}
              strokeDasharray="3 3"
              strokeWidth={1}
            />

            <text
              x={PAD_L - 6}
              y={TOP + 4}
              textAnchor="end"
              fill={riseColor}
              fontSize={9.5}
              className="font-mono-num"
            >
              +{formatFlowAmount(seriesBounds.maxAbs)}
            </text>
            <text
              x={PAD_L - 6}
              y={MID_Y + 3.5}
              textAnchor="end"
              fill={textColor}
              fontSize={9.5}
              className="font-mono-num"
            >
              0
            </text>
            <text
              x={PAD_L - 6}
              y={TOP + H + 3}
              textAnchor="end"
              fill={fallColor}
              fontSize={9.5}
              className="font-mono-num"
            >
              -{formatFlowAmount(seriesBounds.maxAbs)}
            </text>

            {/* 净流入面积与折线 */}
            {areaPath ? (
              <path
                d={areaPath}
                fill={latestMainIsRise ? riseColor : fallColor}
                fillOpacity={isLight ? 0.14 : 0.16}
              />
            ) : null}
            <path
              d={linePath}
              fill="none"
              stroke={latestMainIsRise ? riseColor : fallColor}
              strokeWidth={1.6}
            />

            {/* 悬停垂直参考线与圆点 */}
            {hoverIdx !== null && series[hoverIdx] ? (
              <g>
                <line
                  x1={getX(hoverIdx)}
                  x2={getX(hoverIdx)}
                  y1={TOP}
                  y2={TOP + H}
                  stroke={textColor}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                <circle
                  cx={getX(hoverIdx)}
                  cy={getY(series[hoverIdx].main_net)}
                  r={3.2}
                  fill={series[hoverIdx].main_net >= 0 ? riseColor : fallColor}
                />
              </g>
            ) : null}

            {/* 时间刻度 */}
            {[0, Math.floor(series.length / 2), series.length - 1].map((idx, i) => (
              <text
                key={`${idx}-${i}`}
                x={getX(idx)}
                y={VB_H - 4}
                textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}
                fill={textColor}
                fontSize={9.5}
                className="font-mono-num"
              >
                {series[idx]?.time}
              </text>
            ))}
          </svg>
        </div>
      ) : null}
    </section>
  );
}
