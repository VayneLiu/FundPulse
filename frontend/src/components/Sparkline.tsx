import { memo, useId } from 'react';

interface SparklineProps {
  data: number[] | undefined;
  width?: number;
  height?: number;
  className?: string;
}

/**
 * 零依赖轻量 SVG 迷你走势图（Sparkline）：
 * - 遵循 A 股红涨绿跌语义色（区间上涨为红、下跌为绿）
 * - 坐标精度截断至 1 位小数，保证高频行情表渲染丝滑无卡顿
 */
export const Sparkline = memo(function Sparkline({
  data,
  width = 88,
  height = 28,
  className = '',
}: SparklineProps) {
  const gradId = useId();

  if (!data || data.length < 2) {
    const midY = (height / 2).toFixed(1);
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <line
          x1="2"
          y1={midY}
          x2={width - 2}
          y2={midY}
          stroke="#334155"
          strokeWidth="1.2"
          strokeDasharray="2 2"
        />
      </svg>
    );
  }

  let min = data[0];
  let max = data[0];
  for (let i = 1; i < data.length; i += 1) {
    if (data[i] < min) min = data[i];
    if (data[i] > max) max = data[i];
  }

  const padX = 2.5;
  const padY = 3.5;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const span = max - min;
  const stepX = innerW / (data.length - 1);

  const coords = data.map((val, idx) => {
    const x = padX + idx * stepX;
    const norm = span > 1e-9 ? (val - min) / span : 0.5;
    const y = padY + innerH * (1 - norm);
    return [x, y] as const;
  });

  const linePath = coords
    .map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');

  const firstCoord = coords[0];
  const lastCoord = coords[coords.length - 1];
  const areaPath = `${linePath} L${lastCoord[0].toFixed(1)},${(height - 1).toFixed(1)} L${firstCoord[0].toFixed(1)},${(height - 1).toFixed(1)} Z`;

  const firstVal = data[0];
  const lastVal = data[data.length - 1];
  const changePct = firstVal > 0 ? ((lastVal - firstVal) / firstVal) * 100 : 0;
  const isRise = lastVal >= firstVal;
  const strokeColor = isRise ? '#EF4444' : '#22C55E';

  return (
    <div
      className={`inline-flex items-center ${className}`}
      title={`近 ${data.length} 日净值走势（区间 ${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%）`}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`近 ${data.length} 日净值走势`}
        className="overflow-visible"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx={lastCoord[0].toFixed(1)}
          cy={lastCoord[1].toFixed(1)}
          r="2.1"
          fill={strokeColor}
        />
      </svg>
    </div>
  );
});
