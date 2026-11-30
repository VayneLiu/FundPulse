import type { FundQuote, WatchlistItem } from '../types/fund';

export interface ComputedFundMetrics {
  displayNav: number | null;
  displayChangePct: number | null;
  holdingValue: number;
  todayProfit: number | null;
  costAmount: number | null;
  totalProfit: number | null;
  totalReturnPct: number | null;
}

export interface PortfolioSummary {
  totalHoldingValue: number;
  totalTodayProfit: number;
  todayReturnPct: number | null;
  totalCostAmount: number;
  /** 当前在持基金的浮动持仓收益总和 */
  totalProfit: number | null;
  totalReturnPct: number | null;
  /** 历史已卖出落袋盈亏（未设置时为 null） */
  realizedProfit: number | null;
  /** 累计总收益 = 当前持仓收益 + 历史已实现盈亏（未设置初始值时为 null） */
  cumulativeProfit: number | null;
  holdingCount: number;
  costTrackedCount: number;
}

/**
 * 严格遵循防重复计息口径计算单只基金持仓与盈亏指标：
 * 1. confirmed（当日正式净值已更新）：由今日净值与官方日涨跌幅反推昨日净值算今日盈亏，绝不叠加估值涨幅。
 * 2. official / holdings_estimate：以上一期正式净值 * 份额 * 估算涨跌幅 计算今日预估盈亏。
 * 3. nav_only：按最新一期官方净值计算市值，今日盈亏记为 null（待更新）。
 */
export function computeFundMetrics(
  item: WatchlistItem,
  quote: FundQuote | undefined,
): ComputedFundMetrics {
  if (!quote) {
    return {
      displayNav: null,
      displayChangePct: null,
      holdingValue: 0,
      todayProfit: null,
      costAmount: item.shares > 0 && item.costPrice ? item.shares * item.costPrice : null,
      totalProfit: null,
      totalReturnPct: null,
    };
  }

  const shares = Math.max(0, item.shares);
  const nav = quote.nav;

  let displayNav: number | null = nav;
  let displayChangePct: number | null = quote.nav_change_pct;
  let holdingValue = 0;
  let todayProfit: number | null = null;

  if (quote.source === 'confirmed') {
    displayNav = nav;
    displayChangePct = quote.nav_change_pct;
    if (nav !== null && shares > 0) {
      holdingValue = shares * nav;
      if (quote.nav_change_pct !== null && 1 + quote.nav_change_pct / 100 > 0) {
        const prevNav = nav / (1 + quote.nav_change_pct / 100);
        todayProfit = shares * (nav - prevNav);
      }
    }
  } else if (quote.source === 'official' || quote.source === 'holdings_estimate') {
    displayNav = quote.estimated_nav ?? nav;
    displayChangePct = quote.estimated_change_pct;
    if (shares > 0) {
      if (displayNav !== null) {
        holdingValue = shares * displayNav;
      }
      if (nav !== null && quote.estimated_change_pct !== null) {
        todayProfit = shares * nav * (quote.estimated_change_pct / 100);
      }
    }
  } else {
    // nav_only：仅展示最近一期官方净值
    displayNav = nav;
    displayChangePct = quote.nav_change_pct;
    if (nav !== null && shares > 0) {
      holdingValue = shares * nav;
    }
    todayProfit = null;
  }

  let costAmount: number | null = null;
  let totalProfit: number | null = null;
  let totalReturnPct: number | null = null;
  if (shares > 0 && item.costPrice !== null && item.costPrice > 0) {
    costAmount = shares * item.costPrice;
    if (holdingValue > 0) {
      totalProfit = holdingValue - costAmount;
      totalReturnPct = (totalProfit / costAmount) * 100;
    }
  }

  return {
    displayNav,
    displayChangePct,
    holdingValue,
    todayProfit,
    costAmount,
    totalProfit,
    totalReturnPct,
  };
}

/**
 * 汇总全组合资产市值、今日盈亏、持仓收益与累计总收益（含历史已实现盈亏）
 */
export function computePortfolioSummary(
  items: WatchlistItem[],
  quotesMap: Map<string, FundQuote>,
  realizedProfit: number | null = null,
): PortfolioSummary {
  let totalHoldingValue = 0;
  let totalTodayProfit = 0;
  let todayBaseValue = 0;
  let totalCostAmount = 0;
  let costTrackedValue = 0;
  let holdingCount = 0;
  let costTrackedCount = 0;

  for (const item of items) {
    const quote = quotesMap.get(item.code);
    const m = computeFundMetrics(item, quote);

    if (item.shares > 0) {
      holdingCount += 1;
      totalHoldingValue += m.holdingValue;
      if (m.todayProfit !== null) {
        totalTodayProfit += m.todayProfit;
        // 昨日基数市值 = 当前市值 - 今日盈亏
        todayBaseValue += Math.max(0, m.holdingValue - m.todayProfit);
      }
      if (m.costAmount !== null && m.holdingValue > 0) {
        totalCostAmount += m.costAmount;
        costTrackedValue += m.holdingValue;
        costTrackedCount += 1;
      }
    }
  }

  const todayReturnPct = todayBaseValue > 0 ? (totalTodayProfit / todayBaseValue) * 100 : null;
  const totalProfit = costTrackedCount > 0 ? costTrackedValue - totalCostAmount : null;
  const totalReturnPct =
    totalProfit !== null && totalCostAmount > 0 ? (totalProfit / totalCostAmount) * 100 : null;
  const normalizedRealized =
    realizedProfit !== null && Number.isFinite(realizedProfit) ? realizedProfit : null;
  const cumulativeProfit =
    normalizedRealized !== null ? (totalProfit ?? 0) + normalizedRealized : null;

  return {
    totalHoldingValue,
    totalTodayProfit,
    todayReturnPct,
    totalCostAmount,
    totalProfit,
    totalReturnPct,
    realizedProfit: normalizedRealized,
    cumulativeProfit,
    holdingCount,
    costTrackedCount,
  };
}

/**
 * 按当前持有金额自动反推持有份额
 */
export function sharesFromAmount(amount: number, quote: FundQuote | undefined): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const baseNav = quote?.nav ?? quote?.estimated_nav ?? null;
  if (!baseNav || baseNav <= 0) return 0;
  return Number((amount / baseNav).toFixed(2));
}

export function formatMoney(value: number | null, signed = false): string {
  if (value === null || !Number.isFinite(value)) return '--';
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (signed) {
    if (value > 0.004) return `+¥${formatted}`;
    if (value < -0.004) return `-¥${formatted}`;
    return `¥${formatted}`;
  }
  return `¥${formatted}`;
}

export function formatPercent(value: number | null, signed = true): string {
  if (value === null || !Number.isFinite(value)) return '--';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function formatNav(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '--';
  return value.toFixed(4);
}

/**
 * A 股红涨绿跌文字语义色
 */
export function trendTextClass(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'text-slate-400';
  if (value > 0.0001) return 'text-[#EF4444]';
  if (value < -0.0001) return 'text-[#22C55E]';
  return 'text-slate-300';
}

export function trendBadgeClass(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return 'bg-slate-800/80 text-slate-400 border-slate-700/70';
  }
  if (value > 0.0001) {
    return 'bg-red-500/15 text-[#F87171] border-red-500/30';
  }
  if (value < -0.0001) {
    return 'bg-emerald-500/15 text-[#4ADE80] border-emerald-500/30';
  }
  return 'bg-slate-800/80 text-slate-300 border-slate-700/70';
}
