import { memo } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  Layers,
  Pencil,
  Pin,
  PlusCircle,
  Trash2,
  Zap,
} from 'lucide-react';
import type { FundQuote, QuoteSource, WatchlistItem } from '../types/fund';
import type { AipPlan } from '../types/portfolio';
import type { TradeModalTab } from './TradeAndAipModal';
import {
  computeFundMetrics,
  formatMoney,
  formatNav,
  formatPercent,
  trendBadgeClass,
  trendTextClass,
} from '../utils/calc';
import { Sparkline } from './Sparkline';

interface FundRowProps {
  item: WatchlistItem;
  quote: FundQuote | undefined;
  aipPlan?: AipPlan;
  onSelect: (code: string) => void;
  onOpenTrade: (code: string, tab: TradeModalTab) => void;
  onTogglePin: (code: string) => void;
  onRemove: (code: string) => void;
}

function formatAipShort(plan: AipPlan | undefined): string | null {
  if (!plan || !plan.enabled) return null;
  const unit = plan.frequency === 'daily' ? '日' : plan.frequency === 'weekly' ? '周' : '月';
  return `定投 ¥${plan.amount}/${unit}`;
}

function renderSourceBadge(quote: FundQuote | undefined) {
  if (!quote) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-slate-700/70 bg-slate-800/70 px-1.5 py-0.5 text-[11px] text-slate-400">
        加载中
      </span>
    );
  }

  const map: Record<
    QuoteSource,
    { label: string; className: string; title: string; icon: React.ReactNode }
  > = {
    confirmed: {
      label: '实际',
      className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
      title: `已获取实际收益（${quote.nav_date ?? ''} 正式单位净值）`,
      icon: <CheckCircle2 className="h-3 w-3" aria-hidden="true" />,
    },
    official: {
      label: '估值',
      className: 'border-indigo-400/35 bg-indigo-500/12 text-indigo-300',
      title: `盘中实时估值（更新时间：${quote.estimate_time ?? '--'}）`,
      icon: <Zap className="h-3 w-3" aria-hidden="true" />,
    },
    holdings_estimate: {
      label: '估算',
      className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
      title: `按最新重仓或跟踪指数估算（${quote.estimate_time ?? '--'}）`,
      icon: <Layers className="h-3 w-3" aria-hidden="true" />,
    },
    nav_only: {
      label: '净值',
      className: 'border-slate-700 bg-slate-800/80 text-slate-400',
      title: `暂无盘中估值，展示最近一期官方净值（${quote.nav_date ?? '--'}）`,
      icon: <Clock className="h-3 w-3" aria-hidden="true" />,
    },
  };

  const meta = map[quote.source];
  return (
    <span
      title={meta.title}
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${meta.className}`}
    >
      {meta.icon}
      {meta.label}
    </span>
  );
}

export const FundDesktopRow = memo(function FundDesktopRow({
  item,
  quote,
  aipPlan,
  onSelect,
  onOpenTrade,
  onTogglePin,
  onRemove,
}: FundRowProps) {
  const m = computeFundMetrics(item, quote);
  const name = quote?.name ?? item.nameHint ?? item.code;
  const aipBadge = formatAipShort(aipPlan);

  return (
    <tr
      onClick={() => onSelect(item.code)}
      className="group cursor-pointer border-b border-slate-800/80 transition-colors hover:bg-slate-800/45"
    >
      {/* 基金名称 + 代码 + 四态来源 */}
      <td className="py-3.5 pl-4 pr-3">
        <div className="flex items-start gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(item.code);
            }}
            aria-label={item.pinned ? '取消置顶' : '置顶基金'}
            className={`mt-0.5 cursor-pointer rounded p-1 transition-colors ${
              item.pinned
                ? 'text-sky-400 hover:bg-sky-500/15'
                : 'text-slate-600 opacity-0 group-hover:opacity-100 hover:bg-slate-700/60 hover:text-slate-300'
            }`}
          >
            <Pin className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <div className="truncate font-medium text-slate-100 group-hover:text-sky-300 transition-colors max-w-[260px]">
              {name}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono-num text-xs text-slate-400">{item.code}</span>
              {renderSourceBadge(quote)}
              {aipBadge ? (
                <span className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-mono-num text-[11px] font-medium text-sky-300">
                  <CalendarClock className="h-3 w-3" aria-hidden="true" />
                  {aipBadge}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </td>

      {/* 近 20 日迷你走势 */}
      <td className="px-3 py-3.5 text-center">
        <Sparkline data={quote?.sparkline} width={86} height={28} />
      </td>

      {/* 最新估值 / 净值 */}
      <td className="px-3 py-3.5 text-right">
        <div className="font-mono-num text-sm font-medium text-slate-100">
          {formatNav(m.displayNav)}
        </div>
        <div className="mt-0.5 font-mono-num text-[11px] text-slate-500">
          {quote?.source === 'official' || quote?.source === 'holdings_estimate'
            ? `昨净 ${formatNav(quote.nav)}`
            : quote?.nav_date ?? '--'}
        </div>
      </td>

      {/* 涨跌幅 */}
      <td className="px-3 py-3.5 text-right">
        <span
          className={`inline-flex min-w-[78px] justify-center rounded-md border px-2 py-1 font-mono-num text-sm font-semibold ${trendBadgeClass(
            m.displayChangePct,
          )}`}
        >
          {formatPercent(m.displayChangePct)}
        </span>
      </td>

      {/* 持有市值 / 份额 */}
      <td className="px-3 py-3.5 text-right">
        {item.shares > 0 ? (
          <>
            <div className="font-mono-num text-sm font-medium text-slate-200">
              {formatMoney(m.holdingValue)}
            </div>
            <div className="mt-0.5 font-mono-num text-[11px] text-slate-500">
              {item.shares.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 份
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTrade(item.code, 'buy');
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/80 px-2 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-sky-500/50 hover:text-sky-300"
          >
            <Eye className="h-3 w-3 text-sky-400" aria-hidden="true" />
            自选 · 加仓/定投
          </button>
        )}
      </td>

      {/* 今日预估/确认盈亏 */}
      <td className="px-3 py-3.5 text-right">
        <div className={`font-mono-num text-sm font-semibold ${trendTextClass(m.todayProfit)}`}>
          {item.shares > 0 ? formatMoney(m.todayProfit, true) : '--'}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500">
          {quote?.source === 'confirmed'
            ? '实际收益已更新'
            : quote?.source === 'nav_only'
              ? '待更新'
              : item.shares > 0
                ? '实时预估'
                : ''}
        </div>
      </td>

      {/* 累计收益 / 收益率 */}
      <td className="px-3 py-3.5 text-right">
        <div className={`font-mono-num text-sm font-medium ${trendTextClass(m.totalProfit)}`}>
          {m.totalProfit !== null ? formatMoney(m.totalProfit, true) : '--'}
        </div>
        {m.totalReturnPct !== null ? (
          <div className={`mt-0.5 font-mono-num text-[11px] ${trendTextClass(m.totalReturnPct)}`}>
            {formatPercent(m.totalReturnPct)}
          </div>
        ) : null}
      </td>

      {/* 行内快捷操作 */}
      <td className="py-3.5 pl-2 pr-4 text-right">
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTrade(item.code, 'buy');
            }}
            aria-label={`加减仓或定投 ${name}`}
            title="加仓 / 卖出 / 自动定投 / 校准"
            className="cursor-pointer rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-700/70 hover:text-sky-300"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTrade(item.code, 'aip');
            }}
            aria-label={`设置 ${name} 自动定投`}
            title="设置自动定投计划"
            className={`cursor-pointer rounded-md p-1.5 transition-colors hover:bg-slate-700/70 ${
              aipPlan?.enabled ? 'text-sky-400' : 'text-slate-400 hover:text-sky-300'
            }`}
          >
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.code);
            }}
            aria-label={`移除 ${name}`}
            title="从自选移除"
            className="cursor-pointer rounded-md p-1.5 text-slate-500 transition-colors hover:bg-red-500/15 hover:text-red-400"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </td>
    </tr>
  );
});

export const FundWatchDesktopRow = memo(function FundWatchDesktopRow({
  item,
  quote,
  aipPlan,
  onSelect,
  onOpenTrade,
  onTogglePin,
  onRemove,
}: FundRowProps) {
  const m = computeFundMetrics(item, quote);
  const name = quote?.name ?? item.nameHint ?? item.code;
  const aipBadge = formatAipShort(aipPlan);

  return (
    <tr
      onClick={() => onSelect(item.code)}
      className="group cursor-pointer border-b border-slate-800/80 transition-colors hover:bg-slate-800/45"
    >
      {/* 基金名称 + 代码 + 四态来源 */}
      <td className="py-3.5 pl-4 pr-3">
        <div className="flex items-start gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(item.code);
            }}
            aria-label={item.pinned ? '取消置顶' : '置顶基金'}
            className={`mt-0.5 cursor-pointer rounded p-1 transition-colors ${
              item.pinned
                ? 'text-sky-400 hover:bg-sky-500/15'
                : 'text-slate-600 opacity-0 group-hover:opacity-100 hover:bg-slate-700/60 hover:text-slate-300'
            }`}
          >
            <Pin className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <div className="truncate font-medium text-slate-100 transition-colors group-hover:text-sky-300 max-w-[300px]">
              {name}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono-num text-xs text-slate-400">{item.code}</span>
              {renderSourceBadge(quote)}
              {aipBadge ? (
                <span className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-mono-num text-[11px] font-medium text-sky-300">
                  <CalendarClock className="h-3 w-3" aria-hidden="true" />
                  {aipBadge}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </td>

      {/* 近 20 日迷你走势 */}
      <td className="px-3 py-3.5 text-center">
        <Sparkline data={quote?.sparkline} width={96} height={30} />
      </td>

      {/* 最新估值 / 净值 */}
      <td className="px-3 py-3.5 text-right">
        <div className="font-mono-num text-sm font-medium text-slate-100">
          {formatNav(m.displayNav)}
        </div>
        <div className="mt-0.5 font-mono-num text-[11px] text-slate-500">
          {quote?.estimate_time ?? quote?.nav_date ?? '--'}
        </div>
      </td>

      {/* 实时 / 日涨跌幅 */}
      <td className="px-3 py-3.5 text-right">
        <span
          className={`inline-flex min-w-[84px] justify-center rounded-md border px-2.5 py-1 font-mono-num text-sm font-semibold ${trendBadgeClass(
            m.displayChangePct,
          )}`}
        >
          {formatPercent(m.displayChangePct)}
        </span>
      </td>

      {/* 最新官方净值与日涨跌 */}
      <td className="px-3 py-3.5 text-right">
        <div className="font-mono-num text-sm text-slate-200">{formatNav(quote?.nav ?? null)}</div>
        <div className="mt-0.5 flex items-center justify-end gap-1.5 font-mono-num text-[11px]">
          <span className="text-slate-500">{quote?.nav_date ?? '--'}</span>
          <span className={trendTextClass(quote?.nav_change_pct ?? null)}>
            {formatPercent(quote?.nav_change_pct ?? null)}
          </span>
        </div>
      </td>

      {/* 操作：一键转持仓 / 移除 */}
      <td className="py-3.5 pl-2 pr-4 text-right">
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTrade(item.code, 'buy');
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 transition-colors hover:bg-sky-500/20"
          >
            <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
            建仓/定投
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.code);
            }}
            aria-label={`移除 ${name}`}
            title="取消自选关注"
            className="cursor-pointer rounded-md p-1.5 text-slate-500 transition-colors hover:bg-red-500/15 hover:text-red-400"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </td>
    </tr>
  );
});

interface FundMobileCardProps {
  item: WatchlistItem;
  quote: FundQuote | undefined;
  aipPlan?: AipPlan;
  onSelect: (code: string) => void;
}

/** 手机端极简语义状态圆标（✓ 已获取实际收益 / ⚡ 盘中估值 / ◫ 重仓或指数估算 / 🕒 最新净值） */
function renderMobileSourceTag(quote: FundQuote | undefined) {
  if (!quote) {
    return null;
  }
  if (quote.source === 'confirmed') {
    return (
      <span
        title={`已获取实际收益（${quote.nav_date ?? ''}）`}
        aria-label="已获取实际收益"
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-sky-500/35 bg-sky-500/15 text-sky-400"
      >
        <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
      </span>
    );
  }
  if (quote.source === 'official') {
    return (
      <span
        title={`盘中实时估值（${quote.estimate_time ?? '--'}）`}
        aria-label="盘中实时估值"
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-indigo-400/35 bg-indigo-500/12 text-indigo-300"
      >
        <Zap className="h-2.5 w-2.5" aria-hidden="true" />
      </span>
    );
  }
  if (quote.source === 'holdings_estimate') {
    return (
      <span
        title={`重仓/指数估算（${quote.estimate_time ?? '--'}）`}
        aria-label="重仓或指数估算"
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-amber-500/35 bg-amber-500/15 text-amber-300"
      >
        <Layers className="h-2.5 w-2.5" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      title={`最新官方净值（${quote.nav_date ?? '--'}）`}
      aria-label="最新官方净值"
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-slate-700/70 bg-slate-800/70 text-slate-400"
    >
      <Clock className="h-2.5 w-2.5" aria-hidden="true" />
    </span>
  );
}

/** 手机端极简原生基金行（0 按钮、完整基金名称、持仓三指标工整对齐、轻点进全屏详情） */
export const FundMobileCard = memo(function FundMobileCard({
  item,
  quote,
  aipPlan,
  onSelect,
}: FundMobileCardProps) {
  const m = computeFundMetrics(item, quote);
  const name = quote?.name ?? item.nameHint ?? item.code;
  const isHolding = item.shares > 0;
  const hasActiveAip = Boolean(aipPlan?.enabled);

  if (!isHolding) {
    return (
      <div
        onClick={() => onSelect(item.code)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(item.code);
          }
        }}
        className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3.5 transition-colors active:bg-slate-800/45"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {item.pinned ? (
              <Pin className="h-3 w-3 shrink-0 text-sky-400" aria-hidden="true" />
            ) : null}
            <h3 className="truncate text-[14.5px] font-medium leading-snug text-slate-100">
              {name}
            </h3>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400">
            <span className="font-mono-num text-slate-500">{item.code}</span>
            {renderMobileSourceTag(quote)}
            {hasActiveAip ? (
              <>
                <span className="text-slate-600">·</span>
                <span className="text-sky-400">定投</span>
              </>
            ) : null}
          </div>
        </div>

        <div className="shrink-0 text-right">
          <div
            className={`font-mono-num text-[15.5px] font-semibold leading-snug ${trendTextClass(
              m.displayChangePct,
            )}`}
          >
            {formatPercent(m.displayChangePct)}
          </div>
          <div className="mt-1 font-mono-num text-[11.5px] text-slate-400">
            净值 {formatNav(m.displayNav)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={() => onSelect(item.code)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(item.code);
        }
      }}
      className="cursor-pointer px-4 py-3 transition-colors active:bg-slate-800/45"
    >
      {/* 上半区：完整基金名称 + 代码/实际收益状态/定投标记 | 右侧大号当日涨跌幅 */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {item.pinned ? (
              <Pin className="h-3 w-3 shrink-0 text-sky-400" aria-hidden="true" />
            ) : null}
            <h3 className="truncate text-[14.5px] font-medium leading-snug text-slate-100">
              {name}
            </h3>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
            <span className="font-mono-num">{item.code}</span>
            {renderMobileSourceTag(quote)}
            {hasActiveAip ? (
              <>
                <span className="text-slate-600">·</span>
                <span className="text-sky-400">定投</span>
              </>
            ) : null}
          </div>
        </div>

        <div
          className={`shrink-0 font-mono-num text-[15.5px] font-semibold leading-snug ${trendTextClass(
            m.displayChangePct,
          )}`}
        >
          {formatPercent(m.displayChangePct)}
        </div>
      </div>

      {/* 下半区：三列工整对齐（持有金额 | 实际收益/预估收益 | 累计盈亏含收益率） */}
      <div className="mt-2 grid grid-cols-3 gap-2">
        <div className="min-w-0">
          <div className="text-[10.5px] text-slate-500">持有金额</div>
          <div className="mt-0.5 whitespace-nowrap font-mono-num text-[12.5px] font-medium text-slate-200">
            {formatMoney(m.holdingValue)}
          </div>
        </div>

        <div className="min-w-0 text-center">
          <div className="text-[10.5px] text-slate-500">
            {quote?.source === 'confirmed'
              ? '实际收益'
              : quote?.source === 'official' || quote?.source === 'holdings_estimate'
                ? '预估收益'
                : '今日盈亏'}
          </div>
          <div
            className={`mt-0.5 whitespace-nowrap font-mono-num text-[12.5px] font-semibold ${trendTextClass(
              m.todayProfit,
            )}`}
          >
            {formatMoney(m.todayProfit, true)}
          </div>
        </div>

        <div className="min-w-0 text-right">
          <div className="flex items-center justify-end gap-1 text-[10.5px] text-slate-500">
            <span>累计盈亏</span>
            {m.totalReturnPct !== null ? (
              <span
                className={`whitespace-nowrap font-mono-num font-medium ${trendTextClass(
                  m.totalReturnPct,
                )}`}
              >
                {formatPercent(m.totalReturnPct)}
              </span>
            ) : null}
          </div>
          <div
            className={`mt-0.5 whitespace-nowrap font-mono-num text-[12.5px] font-semibold ${trendTextClass(
              m.totalProfit,
            )}`}
          >
            {m.totalProfit !== null ? formatMoney(m.totalProfit, true) : '--'}
          </div>
        </div>
      </div>
    </div>
  );
});
