import { useCallback, useEffect, useState } from 'react';
import {
  ChevronRight,
  Flame,
  Loader2,
  Newspaper,
  Radio,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  AiAnalysisSummary,
  DailyBriefFundItem,
  DailyBriefResponse,
} from '../types/fund';
import { formatPercent, trendTextClass } from '../utils/calc';
import { AiSummaryCard } from './AiSummaryCard';
import { NewsListSection } from './NewsListSection';

interface DailyBriefDrawerProps {
  open: boolean;
  codes: string[];
  onClose: () => void;
  onSelectFund: (code: string) => void;
}

type BriefTab = 'attribution' | 'theme_news' | 'market_flash';

function FundBriefCard({
  item,
  onClick,
}: {
  item: DailyBriefFundItem;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group w-full cursor-pointer rounded-xl border border-slate-800/90 bg-slate-900/50 p-3 text-left transition-colors hover:border-sky-500/40 hover:bg-slate-800/45"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-slate-100 group-hover:text-sky-300 sm:text-[13px]">
              {item.name}
            </span>
            <ChevronRight
              className="h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform group-hover:translate-x-0.5 group-hover:text-sky-400"
              aria-hidden="true"
            />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="font-mono-num text-slate-500">{item.code}</span>
            {item.theme_tags.slice(0, 2).map((tag) => (
              <span
                key={tag}
                className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 font-medium text-sky-300"
              >
                {tag}
              </span>
            ))}
            {item.lead_stock_name ? (
              <span className="rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.5 text-slate-300">
                焦点股：{item.lead_stock_name}
                {item.lead_stock_change_pct !== null ? (
                  <span
                    className={`ml-1 font-mono-num font-semibold ${trendTextClass(
                      item.lead_stock_change_pct,
                    )}`}
                  >
                    {formatPercent(item.lead_stock_change_pct)}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
        </div>

        <div className="shrink-0 text-right">
          <div
            className={`font-mono-num text-sm font-bold ${trendTextClass(item.change_pct)}`}
          >
            {formatPercent(item.change_pct)}
          </div>
          <div className="text-[10px] text-slate-500">{item.change_label}</div>
        </div>
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-slate-300">{item.auto_reason}</p>
    </button>
  );
}

export function DailyBriefDrawer({
  open,
  codes,
  onClose,
  onSelectFund,
}: DailyBriefDrawerProps) {
  const [data, setData] = useState<DailyBriefResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<BriefTab>('attribution');
  const [refreshTick, setRefreshTick] = useState(0);

  const codesKey = codes.join(',');

  useEffect(() => {
    if (!open) return;
    if (!codesKey) {
      setData(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/funds/daily-brief?codes=${encodeURIComponent(codesKey)}`, {
      signal: controller.signal,
    })
      .then(async (resp) => {
        if (!resp.ok) throw new Error(`今日复盘加载失败 (${resp.status})`);
        return (await resp.json()) as DailyBriefResponse;
      })
      .then((res) => setData(res))
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : '加载失败');
        }
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [open, codesKey, refreshTick]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleRequestAi = useCallback(
    async ({ passcode, userApiKey }: { passcode?: string; userApiKey?: string }) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (userApiKey) headers['X-Gemini-Api-Key'] = userApiKey;
      if (passcode) headers['X-Import-Passcode'] = passcode;

      const resp = await fetch('/api/funds/daily-brief/ai-summary', {
        method: 'POST',
        headers,
        body: JSON.stringify({ codes, passcode: passcode || null }),
      });
      if (!resp.ok) {
        const body = (await resp.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(body?.detail || `AI 组合复盘生成失败 (${resp.status})`);
      }
      return (await resp.json()) as AiAnalysisSummary;
    },
    [codes],
  );

  if (!open) return null;

  const totalFunds = (data?.up_count ?? 0) + (data?.down_count ?? 0) + (data?.flat_count ?? 0);
  const upRatio = totalFunds > 0 ? ((data?.up_count ?? 0) / totalFunds) * 100 : 0;
  const downRatio = totalFunds > 0 ? ((data?.down_count ?? 0) / totalFunds) * 100 : 0;
  const todayThemeNewsCount = data?.theme_news.filter((n) => n.is_today).length ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="今日涨跌复盘中心"
        className="flex h-full w-full max-w-3xl flex-col border-l border-slate-800 bg-[#0B1020] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部栏 */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Flame className="h-4 w-4 text-[#EF4444]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-50 sm:text-lg">
                今日涨跌复盘 & 相关新闻
              </h2>
              {data ? (
                <span className="rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono-num text-[11px] text-slate-300">
                  {data.today_date} · {data.market_label}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              自动拆解自选基金今日为什么涨跌，并聚合推送当天关联财经新闻
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading || codes.length === 0}
              onClick={() => setRefreshTick((t) => t + 1)}
              aria-label="刷新今日复盘"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 py-1.5 text-xs text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-sky-400' : ''}`} />
              <span className="hidden sm:inline">刷新</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭今日复盘中心"
              className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 主体内容 */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {codes.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-[#0E1223] p-10 text-center text-sm text-slate-400">
              当前还没有自选或持仓基金，请先添加基金或通过截图导入后再查看今日复盘。
            </div>
          ) : loading && !data ? (
            <div className="flex flex-col items-center justify-center gap-3 py-20 text-xs text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
              <span>正在分析自选基金重仓归因并聚合当天财经新闻…</span>
            </div>
          ) : error && !data ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
              {error}
            </div>
          ) : data ? (
            <>
              {/* 今日涨跌总览条 */}
              <section className="rounded-xl border border-slate-800 bg-[#0E1223] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#EF4444]">
                      <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                      上涨 <strong className="font-mono-num text-sm">{data.up_count}</strong> 只
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#22C55E]">
                      <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                      下跌 <strong className="font-mono-num text-sm">{data.down_count}</strong> 只
                    </span>
                    {data.flat_count > 0 ? (
                      <span className="text-slate-400">
                        平盘/未知 <strong className="font-mono-num">{data.flat_count}</strong> 只
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-slate-400">
                    自选均涨跌{' '}
                    <span
                      className={`font-mono-num text-sm font-bold ${trendTextClass(
                        data.avg_change_pct,
                      )}`}
                    >
                      {formatPercent(data.avg_change_pct)}
                    </span>
                  </div>
                </div>

                {totalFunds > 0 ? (
                  <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full bg-[#EF4444]"
                      style={{ width: `${upRatio}%` }}
                      title={`上涨 ${data.up_count} 只`}
                    />
                    <div
                      className="h-full bg-[#22C55E]"
                      style={{ width: `${downRatio}%` }}
                      title={`下跌 ${data.down_count} 只`}
                    />
                  </div>
                ) : null}
              </section>

              {/* 可选 AI 组合复盘点评 */}
              <AiSummaryCard
                contextKey={`brief-${codesKey}`}
                title="AI 今日组合复盘报告"
                buttonLabel="生成 AI 复盘"
                description="结合你全部持仓今日涨跌排行、重仓归因与当日相关新闻，生成全局总结"
                onRequestAi={handleRequestAi}
              />

              {/* 三标签页切换 */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-1.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('attribution')}
                  className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                    activeTab === 'attribution'
                      ? 'bg-slate-800 text-slate-50 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <TrendingUp className="h-3.5 w-3.5 text-[#EF4444]" aria-hidden="true" />
                  涨跌归因榜 ({data.all_funds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('theme_news')}
                  className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                    activeTab === 'theme_news'
                      ? 'bg-slate-800 text-slate-50 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Newspaper className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                  持仓相关新闻 ({data.theme_news.length})
                  {todayThemeNewsCount > 0 ? (
                    <span className="rounded bg-red-500/20 px-1 py-0.5 font-mono-num text-[10px] text-red-300">
                      今日{todayThemeNewsCount}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('market_flash')}
                  className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                    activeTab === 'market_flash'
                      ? 'bg-slate-800 text-slate-50 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  7×24 快讯 ({data.market_flash.length})
                </button>
              </div>

              {/* Tab 1：今日领涨 & 领跌归因榜 */}
              {activeTab === 'attribution' ? (
                <div className="space-y-5">
                  {data.top_gainers.length > 0 ? (
                    <section className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <h3 className="inline-flex items-center gap-1.5 font-semibold text-[#EF4444]">
                          <TrendingUp className="h-4 w-4" aria-hidden="true" />
                          今日领涨基金（点击看详情与个股 K 线）
                        </h3>
                        <span className="text-[11px] text-slate-500">按涨幅由高到低</span>
                      </div>
                      <div className="space-y-2">
                        {data.top_gainers.map((item) => (
                          <FundBriefCard
                            key={item.code}
                            item={item}
                            onClick={() => {
                              onClose();
                              onSelectFund(item.code);
                            }}
                          />
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {data.top_losers.length > 0 ? (
                    <section className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <h3 className="inline-flex items-center gap-1.5 font-semibold text-[#22C55E]">
                          <TrendingDown className="h-4 w-4" aria-hidden="true" />
                          今日领跌基金（点击看详情与拖累原因）
                        </h3>
                        <span className="text-[11px] text-slate-500">按跌幅由深到浅</span>
                      </div>
                      <div className="space-y-2">
                        {data.top_losers.map((item) => (
                          <FundBriefCard
                            key={item.code}
                            item={item}
                            onClick={() => {
                              onClose();
                              onSelectFund(item.code);
                            }}
                          />
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {data.top_gainers.length === 0 && data.top_losers.length === 0 ? (
                    <div className="space-y-2">
                      {data.all_funds.map((item) => (
                        <FundBriefCard
                          key={item.code}
                          item={item}
                          onClick={() => {
                            onClose();
                            onSelectFund(item.code);
                          }}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Tab 2：持仓相关当天新闻推送 */}
              {activeTab === 'theme_news' ? (
                <section className="space-y-2.5">
                  <p className="text-xs text-slate-400">
                    根据你自选基金的所属行业板块与核心异动重仓股，自动聚合去重并优先置顶今日新闻：
                  </p>
                  <NewsListSection
                    items={data.theme_news}
                    initialCount={10}
                    emptyText="暂未匹配到与当前自选基金强相关的财经新闻，可切换至 7×24 快讯查看全市场动态"
                  />
                </section>
              ) : null}

              {/* Tab 3：全市场 7x24 实时快讯 */}
              {activeTab === 'market_flash' ? (
                <section className="space-y-2.5">
                  <p className="text-xs text-slate-400">
                    全市场 7×24 滚动财经快讯（东方财富快讯 / 新浪电报双通道容灾）：
                  </p>
                  <NewsListSection
                    items={data.market_flash}
                    initialCount={12}
                    emptyText="暂无最新 7×24 市场快讯"
                  />
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
