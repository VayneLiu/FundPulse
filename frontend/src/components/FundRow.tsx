import { memo } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  Layers,
  Pencil,
  Pin,
  PlusCircle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { FundQuote, QuoteSource, WatchlistItem } from '../types/fund';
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
  onSelect: (code: string) => void;
  onEdit: (item: WatchlistItem) => void;
  onTogglePin: (code: string) => void;
  onRemove: (code: string) => void;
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
      label: '已更新净值',
      className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
      title: `当日正式单位净值已公布（${quote.nav_date ?? ''}），今日盈亏按真实日涨跌幅计算`,
      icon: <CheckCircle2 className="h-3 w-3" aria-hidden="true" />,
    },
    official: {
      label: '实时估值',
      className: 'border-indigo-400/35 bg-indigo-500/12 text-indigo-300',
      title: `官方盘中实时估值（更新时间：${quote.estimate_time ?? '--'}）`,
      icon: <Sparkles className="h-3 w-3" aria-hidden="true" />,
    },
    holdings_estimate: {
      label: '重仓估算',
      className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
      title: `官方未公布盘中估值，已按最新季报（${quote.holdings_report_date ?? '--'}）前十大重仓股（占净值 ${quote.holdings_coverage_pct ?? '--'}%）实时加权估算，存在一定参考误差`,
      icon: <Layers className="h-3 w-3" aria-hidden="true" />,
    },
    nav_only: {
      label: quote.nav_date ? `${quote.nav_date.slice(5)} 净值` : '最新净值',
      className: 'border-slate-700 bg-slate-800/80 text-slate-400',
      title: `暂无盘中估值或重仓股票明细（如债基或联接 QDII），展示最新一期官方净值（${quote.nav_date ?? '--'}）`,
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
  onSelect,
  onEdit,
  onTogglePin,
  onRemove,
}: FundRowProps) {
  const m = computeFundMetrics(item, quote);
  const name = quote?.name ?? item.nameHint ?? item.code;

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
              onEdit(item);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/80 px-2 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-sky-500/50 hover:text-sky-300"
          >
            <Eye className="h-3 w-3 text-sky-400" aria-hidden="true" />
            自选 · 建仓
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
            ? '正式确认'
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
              onEdit(item);
            }}
            aria-label={`编辑 ${name} 持仓`}
            title="编辑持仓份额与成本"
            className="cursor-pointer rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-700/70 hover:text-sky-300"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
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
  onSelect,
  onEdit,
  onTogglePin,
  onRemove,
}: FundRowProps) {
  const m = computeFundMetrics(item, quote);
  const name = quote?.name ?? item.nameHint ?? item.code;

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
              onEdit(item);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 transition-colors hover:bg-sky-500/20"
          >
            <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
            建仓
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

export const FundMobileCard = memo(function FundMobileCard({
  item,
  quote,
  onSelect,
  onEdit,
  onTogglePin,
  onRemove,
}: FundRowProps) {
  const m = computeFundMetrics(item, quote);
  const name = quote?.name ?? item.nameHint ?? item.code;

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
      className="cursor-pointer rounded-xl border border-slate-800 bg-[#0E1223] p-4 transition-colors active:bg-slate-800/60"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {item.pinned ? <Pin className="h-3.5 w-3.5 shrink-0 text-sky-400" /> : null}
            <h3 className="truncate text-sm font-semibold text-slate-100">{name}</h3>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="font-mono-num text-xs text-slate-400">{item.code}</span>
            {renderSourceBadge(quote)}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <Sparkline data={quote?.sparkline} width={68} height={26} />
          <span
            className={`rounded-lg border px-2 py-1 font-mono-num text-sm font-bold ${trendBadgeClass(
              m.displayChangePct,
            )}`}
          >
            {formatPercent(m.displayChangePct)}
          </span>
        </div>
      </div>

      {item.shares > 0 ? (
        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-800/80 pt-3 text-xs">
          <div>
            <div className="text-slate-500">当前市值</div>
            <div className="mt-0.5 font-mono-num font-medium text-slate-200">
              {formatMoney(m.holdingValue)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">今日盈亏</div>
            <div className={`mt-0.5 font-mono-num font-semibold ${trendTextClass(m.todayProfit)}`}>
              {formatMoney(m.todayProfit, true)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-slate-500">累计收益</div>
            <div className={`mt-0.5 font-mono-num font-medium ${trendTextClass(m.totalProfit)}`}>
              {m.totalProfit !== null ? formatMoney(m.totalProfit, true) : '--'}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex items-center justify-between border-t border-slate-800/80 pt-2.5 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1 text-sky-300">
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            自选观察（未持有）
          </span>
          <span className="font-mono-num text-slate-400">
            昨净 {formatNav(quote?.nav ?? null)} ({quote?.nav_date?.slice(5) ?? '--'})
          </span>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between border-t border-slate-800/60 pt-2.5 text-xs text-slate-400">
        <span className="font-mono-num">
          净值 {formatNav(m.displayNav)}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(item.code);
            }}
            className={`cursor-pointer rounded px-2 py-1 ${
              item.pinned ? 'bg-sky-500/15 text-sky-300' : 'bg-slate-800/80 text-slate-400'
            }`}
          >
            {item.pinned ? '已置顶' : '置顶'}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(item);
            }}
            className={`cursor-pointer rounded px-2 py-1 ${
              item.shares > 0
                ? 'bg-slate-800/80 text-slate-200'
                : 'bg-sky-500/15 text-sky-300'
            }`}
          >
            {item.shares > 0 ? '持仓' : '+ 建仓'}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.code);
            }}
            className="cursor-pointer rounded bg-slate-800/80 px-2 py-1 text-red-400"
          >
            删除
          </button>
        </div>
      </div>
    </div>
  );
});
