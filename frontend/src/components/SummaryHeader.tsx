import {
  Activity,
  CheckCircle2,
  Flame,
  Globe,
  ImagePlus,
  LogOut,
  Moon,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Sun,
  TrendingDown,
  TrendingUp,
  User,
  Wallet,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { QuotesBatchResponse, StreamState } from '../types/fund';
import type { PortfolioSummary } from '../utils/calc';
import { formatMoney, formatPercent, trendTextClass } from '../utils/calc';

interface SummaryHeaderProps {
  summary: PortfolioSummary;
  userDisplayName: string;
  activeAipCount: number;
  meta: Omit<QuotesBatchResponse, 'quotes'> | null;
  streamState: StreamState;
  lastUpdatedAt: string | null;
  loading: boolean;
  theme: ThemeMode;
  showMobileAssetCard?: boolean;
  onToggleTheme: () => void;
  onOpenMarketOverview: () => void;
  onOpenDailyBrief: () => void;
  onOpenSearch: () => void;
  onOpenScreenshotImport: () => void;
  onOpenSync: () => void;
  onEditCumulativeProfit: () => void;
  onRefresh: () => void;
  onLogout: () => void;
}

const STREAM_BADGE: Record<StreamState, { label: string; dotClass: string }> = {
  live: { label: 'SSE 实时推送中', dotClass: 'bg-emerald-400 animate-pulse-soft' },
  connecting: { label: '连接实时流…', dotClass: 'bg-sky-400 animate-pulse-soft' },
  sleeping: { label: '休市省流休眠', dotClass: 'bg-slate-500' },
  paused_background: { label: '后台已暂停省流', dotClass: 'bg-amber-400' },
  error: { label: '流断开·自动重连中', dotClass: 'bg-red-400' },
};

export function SummaryHeader({
  summary,
  userDisplayName,
  activeAipCount,
  meta,
  streamState,
  lastUpdatedAt,
  loading,
  theme,
  showMobileAssetCard = true,
  onToggleTheme,
  onOpenMarketOverview,
  onOpenDailyBrief,
  onOpenSearch,
  onOpenScreenshotImport,
  onOpenSync,
  onEditCumulativeProfit,
  onRefresh,
  onLogout,
}: SummaryHeaderProps) {
  const badge = STREAM_BADGE[streamState];
  const isTrading = meta?.market_status === 'trading';
  const confirmedCount = meta?.confirmed_count ?? 0;
  const totalCount = meta?.total_count ?? 0;
  const allConfirmed = totalCount > 0 && confirmedCount >= totalCount;
  const todayLabelShort = allConfirmed
    ? meta?.today_date
      ? `${meta.today_date.slice(5)} 实际收益`
      : '今日实际收益'
    : meta?.market_status === 'closed' && meta.today_date
      ? `${meta.today_date.slice(5)} 收益`
      : '今日盈亏';

  return (
    <header className="space-y-3 md:space-y-4">
      {/* ==================== 手机端：仅在「持仓」Tab 下展示极简一体资产卡片 ==================== */}
      {showMobileAssetCard ? (
        <div className="mobile-surface rounded-2xl border p-4 md:hidden">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
            <span>总持仓市值</span>
            <div className="flex items-center gap-1.5 font-mono-num text-[11px] text-slate-500">
              {allConfirmed ? (
                <span
                  title="今日全部基金均已获取实际收益"
                  className="inline-flex items-center gap-0.5 rounded-full border border-sky-500/35 bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-medium text-sky-400"
                >
                  <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                  已全出
                </span>
              ) : confirmedCount > 0 ? (
                <span
                  title={`已获取 ${confirmedCount}/${totalCount} 只基金的实际收益`}
                  className="inline-flex items-center gap-0.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-400"
                >
                  <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                  {confirmedCount}/{totalCount}
                </span>
              ) : null}
              <span>
                {summary.holdingCount} 只持仓
                {activeAipCount > 0 ? ` · ${activeAipCount} 定投` : ''}
              </span>
            </div>
          </div>

          <div className="mt-1 font-mono-num text-[30px] font-bold leading-tight tracking-tight text-slate-50">
            {summary.holdingCount > 0 ? formatMoney(summary.totalHoldingValue) : '¥0.00'}
          </div>

          <div className="mt-3.5 grid grid-cols-2 gap-3 border-t border-slate-800/60 pt-3">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <span>{todayLabelShort}</span>
                {summary.todayReturnPct !== null ? (
                  <span
                    className={`font-mono-num font-semibold ${trendTextClass(
                      summary.todayReturnPct,
                    )}`}
                  >
                    {formatPercent(summary.todayReturnPct)}
                  </span>
                ) : null}
              </div>
              <div
                className={`mt-0.5 font-mono-num text-[17px] font-bold ${
                  summary.holdingCount > 0
                    ? trendTextClass(summary.totalTodayProfit)
                    : 'text-slate-400'
                }`}
              >
                {summary.holdingCount > 0 ? formatMoney(summary.totalTodayProfit, true) : '--'}
              </div>
            </div>

            <div className="border-l border-slate-800/60 pl-3">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <span>持仓收益</span>
                {summary.totalReturnPct !== null ? (
                  <span
                    className={`font-mono-num font-semibold ${trendTextClass(
                      summary.totalReturnPct,
                    )}`}
                  >
                    {formatPercent(summary.totalReturnPct)}
                  </span>
                ) : null}
              </div>
              <div
                className={`mt-0.5 font-mono-num text-[17px] font-bold ${trendTextClass(
                  summary.totalProfit,
                )}`}
              >
                {summary.totalProfit !== null ? formatMoney(summary.totalProfit, true) : '--'}
              </div>
            </div>
          </div>

          {/* 新增：累计收益（当前持仓收益 + 历史已卖出落袋盈亏），整行点击即可设置/校准初始值 */}
          <button
            type="button"
            onClick={onEditCumulativeProfit}
            className="mt-3 flex w-full cursor-pointer items-center justify-between gap-2 border-t border-slate-800/60 pt-2.5 text-left transition-opacity active:opacity-75"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <span className="font-medium text-slate-300">累计收益</span>
                <span className="truncate text-[10.5px] text-slate-500">
                  {summary.realizedProfit !== null
                    ? `含已实现 ${formatMoney(summary.realizedProfit, true)}`
                    : '持仓 + 历史卖出'}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {summary.cumulativeProfit !== null ? (
                <span
                  className={`font-mono-num text-[16px] font-bold ${trendTextClass(
                    summary.cumulativeProfit,
                  )}`}
                >
                  {formatMoney(summary.cumulativeProfit, true)}
                </span>
              ) : (
                <span className="text-xs font-medium text-sky-400">设置初始值</span>
              )}
              <Pencil className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            </div>
          </button>
        </div>
      ) : null}

      {/* ==================== 桌面端完整专业顶栏 + 三联大数字卡片 ==================== */}
      <div className="hidden space-y-4 md:block">
        {/* 顶栏品牌与实时状态控制条 */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-400/25 bg-sky-500/10 text-sky-400 shadow-[0_0_24px_rgba(56,189,248,0.16)]">
              <Activity className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-slate-50">FundPulse</h1>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900/90 px-2.5 py-0.5 text-xs font-medium text-slate-300">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isTrading ? 'bg-red-400 animate-pulse-soft' : 'bg-slate-400'
                    }`}
                  />
                  {meta?.market_label ?? '连接中'}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
                  {badge.label}
                </span>
                {totalCount > 0 ? (
                  <span
                    className="inline-flex items-center gap-1 text-slate-300"
                    title="晚间基金公司陆续公布当日正式净值后的实时进度"
                  >
                    <CheckCircle2
                      className={`h-3.5 w-3.5 ${
                        confirmedCount === totalCount
                          ? 'text-sky-400'
                          : confirmedCount > 0
                            ? 'text-emerald-400'
                            : 'text-slate-500'
                      }`}
                      aria-hidden="true"
                    />
                    {meta?.today_date
                      ? `${meta.today_date.slice(5)} 实际收益已更新 `
                      : '实际收益已更新 '}
                    <span className="font-mono-num font-semibold text-slate-100">
                      {confirmedCount}/{totalCount}
                    </span>{' '}
                    只
                  </span>
                ) : null}
                {lastUpdatedAt ? (
                  <span className="font-mono-num text-slate-500">更新 {lastUpdatedAt}</span>
                ) : null}
              </div>
            </div>
          </div>

          {/* 右侧操作按钮组 */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenMarketOverview}
              aria-label="查看全球指数与板块资金流向"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-sm font-medium text-sky-300 transition-colors hover:border-sky-400/70 hover:bg-sky-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <Globe className="h-4 w-4 text-sky-400" aria-hidden="true" />
              <span>全球行情</span>
            </button>

            <button
              type="button"
              onClick={onOpenDailyBrief}
              aria-label="打开今日涨跌复盘与新闻推送"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/12 px-3 py-2 text-sm font-medium text-red-300 transition-colors hover:border-red-400/70 hover:bg-red-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-400"
            >
              <Flame className="h-4 w-4 text-[#EF4444]" aria-hidden="true" />
              <span>今日复盘</span>
            </button>

            <button
              type="button"
              onClick={onOpenSearch}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-sky-500 px-3.5 py-2 text-sm font-medium text-slate-950 transition-colors hover:bg-sky-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              添加基金
              <kbd className="rounded bg-slate-950/20 px-1.5 py-0.5 font-mono-num text-[11px] font-semibold">
                /
              </kbd>
            </button>

            <button
              type="button"
              onClick={onOpenScreenshotImport}
              aria-label="AI 截图识别导入持仓"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-sm font-medium text-sky-300 transition-colors hover:border-sky-400/70 hover:bg-sky-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
              <span>截图导入</span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="手动刷新行情"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0E1223] px-3 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800/80 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-sky-400' : ''}`} />
              <span>刷新</span>
            </button>

            <button
              type="button"
              onClick={onOpenSync}
              aria-label="导出或恢复备份"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0E1223] px-3 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <QrCode className="h-4 w-4 text-sky-400" aria-hidden="true" />
              <span>备份</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? '切换为浅色模式' : '切换为暗黑模式'}
              title={theme === 'dark' ? '切换为浅色模式' : '切换为暗黑模式'}
              className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-slate-700/80 bg-[#0E1223] p-2 text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" aria-hidden="true" />
              )}
            </button>

            <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0E1223] px-2.5 py-1.5 text-xs text-slate-300">
              <User className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span className="max-w-[96px] truncate font-medium">{userDisplayName}</span>
              <button
                type="button"
                onClick={onLogout}
                title="退出登录 / 切换账号"
                aria-label="退出登录"
                className="ml-1 cursor-pointer rounded p-0.5 text-slate-400 transition-colors hover:bg-red-500/15 hover:text-red-400"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* 四联资产总览大数字卡片 */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {/* 卡片 1：总持仓市值 */}
          <div className="rounded-xl border border-slate-800 bg-[#0E1223]/95 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Wallet className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                估算总持仓市值
              </span>
              <span className="font-mono-num text-slate-500">持仓 {summary.holdingCount} 只</span>
            </div>
            <div className="mt-2 font-mono-num text-[24px] font-bold tracking-tight text-slate-50">
              {summary.holdingCount > 0 ? formatMoney(summary.totalHoldingValue) : '¥0.00'}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              多端云端实时同步，自动结算到期定投
            </p>
          </div>

          {/* 卡片 2：今日预估/确认盈亏 */}
          <div className="rounded-xl border border-slate-800 bg-[#0E1223]/95 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                {summary.totalTodayProfit >= 0 ? (
                  <TrendingUp className="h-3.5 w-3.5 text-[#EF4444]" aria-hidden="true" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
                )}
                {meta?.market_status === 'closed'
                  ? `最近交易日收益（${meta.today_date.slice(5)}）`
                  : '今日预估 / 确认盈亏'}
              </span>
              <span
                className={`font-mono-num text-xs font-semibold ${trendTextClass(
                  summary.todayReturnPct,
                )}`}
              >
                {formatPercent(summary.todayReturnPct)}
              </span>
            </div>
            <div
              className={`mt-2 font-mono-num text-[24px] font-bold tracking-tight ${
                summary.holdingCount > 0
                  ? trendTextClass(summary.totalTodayProfit)
                  : 'text-slate-400'
              }`}
            >
              {summary.holdingCount > 0 ? formatMoney(summary.totalTodayProfit, true) : '--'}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              晚间正式净值更新后自动按真实日涨跌幅精准切换
            </p>
          </div>

          {/* 卡片 3：持仓收益（当前在持基金浮动盈亏） */}
          <div className="rounded-xl border border-slate-800 bg-[#0E1223]/95 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>持仓收益（当前在持）</span>
              <span
                className={`font-mono-num text-xs font-semibold ${trendTextClass(
                  summary.totalReturnPct,
                )}`}
              >
                {formatPercent(summary.totalReturnPct)}
              </span>
            </div>
            <div
              className={`mt-2 font-mono-num text-[24px] font-bold tracking-tight ${trendTextClass(
                summary.totalProfit,
              )}`}
            >
              {summary.totalProfit !== null ? formatMoney(summary.totalProfit, true) : '--'}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {summary.costTrackedCount > 0
                ? `已统计 ${summary.costTrackedCount} 只录入成本价的持仓基金`
                : '点击基金右侧编辑按钮录入成本价即可追踪持仓收益'}
            </p>
          </div>

          {/* 卡片 4：累计收益（当前持仓收益 + 历史已实现盈亏） */}
          <div className="rounded-xl border border-slate-800 bg-[#0E1223]/95 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>累计收益（含已卖出）</span>
              <button
                type="button"
                onClick={onEditCumulativeProfit}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-700/80 px-2 py-0.5 text-[11px] font-medium text-sky-400 transition-colors hover:border-sky-400/60 hover:bg-sky-500/10"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                {summary.realizedProfit !== null ? '校准' : '设置初始值'}
              </button>
            </div>
            {summary.cumulativeProfit !== null ? (
              <div
                className={`mt-2 font-mono-num text-[24px] font-bold tracking-tight ${trendTextClass(
                  summary.cumulativeProfit,
                )}`}
              >
                {formatMoney(summary.cumulativeProfit, true)}
              </div>
            ) : (
              <button
                type="button"
                onClick={onEditCumulativeProfit}
                className="mt-2 inline-flex cursor-pointer items-center gap-1.5 text-lg font-semibold text-sky-400 transition-colors hover:text-sky-300"
              >
                点击录入初始值
              </button>
            )}
            <p className="mt-1 truncate text-xs text-slate-500">
              {summary.realizedProfit !== null
                ? `含历史已实现 ${formatMoney(summary.realizedProfit, true)} · 卖出自动累加`
                : '录入账户初始累计收益，后续随持仓波动与卖出实时更新'}
            </p>
          </div>
        </div>
      </div>
    </header>
  );
}
