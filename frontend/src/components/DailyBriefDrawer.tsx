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
import { authFetch } from '../utils/apiClient';
import { AiSummaryCard } from './AiSummaryCard';
import { NewsListSection } from './NewsListSection';

interface DailyBriefContentProps {
  active: boolean;
  codes: string[];
  refreshTick: number;
  onSelectFund: (code: string) => void;
  onMetaLoaded?: (data: DailyBriefResponse) => void;
  onLoadingChange?: (loading: boolean) => void;
}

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
      className="mobile-surface group w-full cursor-pointer rounded-2xl border border-slate-800/90 bg-slate-900/50 p-3.5 text-left transition-colors hover:border-sky-500/40 hover:bg-slate-800/45 md:rounded-xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold text-slate-100 group-hover:text-sky-300">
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
          <div className={`font-mono-num text-sm font-bold ${trendTextClass(item.change_pct)}`}>
            {formatPercent(item.change_pct)}
          </div>
          <div className="text-[10px] text-slate-500">{item.change_label}</div>
        </div>
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-slate-300">{item.auto_reason}</p>
    </button>
  );
}

/** 可复用的今日涨跌复盘与新闻主体（桌面端用于侧滑抽屉，手机端直接内嵌「今日复盘」Tab 页） */
export function DailyBriefContent({
  active,
  codes,
  refreshTick,
  onSelectFund,
  onMetaLoaded,
  onLoadingChange,
}: DailyBriefContentProps) {
  const [data, setData] = useState<DailyBriefResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<BriefTab>('attribution');

  const codesKey = codes.join(',');

  useEffect(() => {
    if (!active) return;
    if (!codesKey) {
      setData(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    onLoadingChange?.(true);
    setError(null);

    fetch(`/api/funds/daily-brief?codes=${encodeURIComponent(codesKey)}`, {
      signal: controller.signal,
    })
      .then(async (resp) => {
        if (!resp.ok) throw new Error(`今日复盘加载失败 (${resp.status})`);
        return (await resp.json()) as DailyBriefResponse;
      })
      .then((res) => {
        setData(res);
        onMetaLoaded?.(res);
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : '加载失败');
        }
      })
      .finally(() => {
        setLoading(false);
        onLoadingChange?.(false);
      });

    return () => controller.abort();
  }, [active, codesKey, refreshTick, onMetaLoaded, onLoadingChange]);

  const handleRequestAi = useCallback(
    async ({ passcode, userApiKey }: { passcode?: string; userApiKey?: string }) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (userApiKey) headers['X-Gemini-Api-Key'] = userApiKey;
      if (passcode) headers['X-Import-Passcode'] = passcode;

      const resp = await authFetch(
        '/api/funds/daily-brief/ai-summary',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ codes, passcode: passcode || null }),
        },
        { triggerLogoutOn401: false },
      );
      if (!resp.ok) {
        const body = (await resp.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(body?.detail || `AI 组合复盘生成失败 (${resp.status})`);
      }
      return (await resp.json()) as AiAnalysisSummary;
    },
    [codes],
  );

  if (codes.length === 0) {
    return (
      <div className="mobile-surface rounded-2xl border border-slate-800 bg-[#0E1223] p-10 text-center text-xs text-slate-400 sm:text-sm">
        当前还没有自选或持仓基金，请先在右上角「···」菜单中添加基金后再查看今日复盘。
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-xs text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
        <span>正在分析自选基金重仓归因并聚合当天财经新闻…</span>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-300">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const totalFunds = data.up_count + data.down_count + data.flat_count;
  const upRatio = totalFunds > 0 ? (data.up_count / totalFunds) * 100 : 0;
  const downRatio = totalFunds > 0 ? (data.down_count / totalFunds) * 100 : 0;
  const todayThemeNewsCount = data.theme_news.filter((n) => n.is_today).length;

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* 今日涨跌总览条 */}
      <section className="mobile-surface rounded-2xl border border-slate-800 bg-[#0E1223] p-3.5 sm:rounded-xl sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3.5 text-xs">
            <span className="inline-flex items-center gap-1 font-medium text-[#EF4444]">
              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              涨 <strong className="font-mono-num text-sm">{data.up_count}</strong>
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-[#22C55E]">
              <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
              跌 <strong className="font-mono-num text-sm">{data.down_count}</strong>
            </span>
            {data.flat_count > 0 ? (
              <span className="text-slate-400">
                平 <strong className="font-mono-num">{data.flat_count}</strong>
              </span>
            ) : null}
          </div>
          <div className="text-xs text-slate-400">
            均涨跌{' '}
            <span
              className={`font-mono-num text-sm font-bold ${trendTextClass(data.avg_change_pct)}`}
            >
              {formatPercent(data.avg_change_pct)}
            </span>
          </div>
        </div>

        {totalFunds > 0 ? (
          <div className="mt-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div className="h-full bg-[#EF4444]" style={{ width: `${upRatio}%` }} />
            <div className="h-full bg-[#22C55E]" style={{ width: `${downRatio}%` }} />
          </div>
        ) : null}
      </section>

      {/* 可选 AI 组合复盘点评 */}
      <AiSummaryCard
        contextKey={`brief-${codesKey}`}
        title="AI 今日组合复盘"
        buttonLabel="生成 AI 复盘"
        description="结合全持仓涨跌排行、重仓归因与当日新闻一键总结"
        onRequestAi={handleRequestAi}
      />

      {/* 三标签页切换（单行齐整） */}
      <div className="no-scrollbar mobile-surface flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/70 p-1">
        <button
          type="button"
          onClick={() => setActiveTab('attribution')}
          className={`inline-flex flex-1 shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
            activeTab === 'attribution'
              ? 'bg-slate-800 text-slate-50 shadow-sm'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <TrendingUp className="h-3.5 w-3.5 text-[#EF4444]" aria-hidden="true" />
          <span>归因榜</span>
          <span className="font-mono-num text-[11px] opacity-80">({data.all_funds.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('theme_news')}
          className={`inline-flex flex-1 shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
            activeTab === 'theme_news'
              ? 'bg-slate-800 text-slate-50 shadow-sm'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Newspaper className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
          <span>相关新闻</span>
          {todayThemeNewsCount > 0 ? (
            <span className="rounded bg-red-500/20 px-1 py-0.5 font-mono-num text-[10px] text-red-300">
              {todayThemeNewsCount}
            </span>
          ) : (
            <span className="font-mono-num text-[11px] opacity-80">({data.theme_news.length})</span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('market_flash')}
          className={`inline-flex flex-1 shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
            activeTab === 'market_flash'
              ? 'bg-slate-800 text-slate-50 shadow-sm'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Radio className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
          <span>7×24快讯</span>
        </button>
      </div>

      {/* Tab 1：今日领涨 & 领跌归因榜 */}
      {activeTab === 'attribution' ? (
        <div className="space-y-4">
          {data.top_gainers.length > 0 ? (
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1 text-xs">
                <h3 className="inline-flex items-center gap-1.5 font-semibold text-[#EF4444]">
                  <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                  今日领涨
                </h3>
                <span className="text-[11px] text-slate-500">点击看详情</span>
              </div>
              <div className="space-y-2">
                {data.top_gainers.map((item) => (
                  <FundBriefCard
                    key={item.code}
                    item={item}
                    onClick={() => onSelectFund(item.code)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {data.top_losers.length > 0 ? (
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1 text-xs">
                <h3 className="inline-flex items-center gap-1.5 font-semibold text-[#22C55E]">
                  <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                  今日领跌
                </h3>
                <span className="text-[11px] text-slate-500">点击看详情</span>
              </div>
              <div className="space-y-2">
                {data.top_losers.map((item) => (
                  <FundBriefCard
                    key={item.code}
                    item={item}
                    onClick={() => onSelectFund(item.code)}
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
                  onClick={() => onSelectFund(item.code)}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Tab 2：持仓相关当天新闻推送 */}
      {activeTab === 'theme_news' ? (
        <NewsListSection
          items={data.theme_news}
          initialCount={10}
          emptyText="暂未匹配到与当前自选基金强相关的财经新闻，可切换至 7×24 快讯查看全市场动态"
        />
      ) : null}

      {/* Tab 3：全市场 7x24 实时快讯 */}
      {activeTab === 'market_flash' ? (
        <NewsListSection
          items={data.market_flash}
          initialCount={12}
          emptyText="暂无最新 7×24 市场快讯"
        />
      ) : null}
    </div>
  );
}

/** 桌面端右侧滑出抽屉封装 */
export function DailyBriefDrawer({
  open,
  codes,
  onClose,
  onSelectFund,
}: DailyBriefDrawerProps) {
  const [meta, setMeta] = useState<DailyBriefResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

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
        <div className="flex items-start justify-between gap-2.5 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Flame className="h-4 w-4 shrink-0 text-[#EF4444]" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-slate-50">今日涨跌复盘 & 相关新闻</h2>
              {meta ? (
                <span className="rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono-num text-[11px] text-slate-300">
                  {meta.today_date} · {meta.market_label}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              自动拆解自选基金今日为什么涨跌，并聚合推送当天关联财经新闻
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={loading || codes.length === 0}
              onClick={() => setRefreshTick((t) => t + 1)}
              aria-label="刷新今日复盘"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 py-1.5 text-xs text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-sky-400' : ''}`} />
              <span>刷新</span>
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

        <div className="flex-1 overflow-y-auto p-5">
          <DailyBriefContent
            active={open}
            codes={codes}
            refreshTick={refreshTick}
            onMetaLoaded={setMeta}
            onLoadingChange={setLoading}
            onSelectFund={(code) => {
              onClose();
              onSelectFund(code);
            }}
          />
        </div>
      </aside>
    </div>
  );
}
