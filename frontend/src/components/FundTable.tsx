import { useCallback, useMemo, useState } from 'react';
import { ArrowDown, ArrowDownUp, ArrowUp, Plus, SlidersHorizontal } from 'lucide-react';
import type {
  FilterMode,
  FundQuote,
  SortField,
  SortOrder,
  WatchlistItem,
} from '../types/fund';
import type { AipPlan } from '../types/portfolio';
import { computeFundMetrics } from '../utils/calc';
import { FundDesktopRow, FundMobileCard, FundWatchDesktopRow } from './FundRow';
import type { TradeModalTab } from './TradeAndAipModal';

interface FundTableProps {
  items: WatchlistItem[];
  quotesMap: Map<string, FundQuote>;
  aipMap: Map<string, AipPlan>;
  loading: boolean;
  /** 手机端由底部 Tab 控制的视图过滤：持仓 / 自选 */
  mobileMode: 'holding' | 'watching';
  onSelect: (code: string) => void;
  onOpenTrade: (code: string, tab: TradeModalTab) => void;
  onTogglePin: (code: string) => void;
  onRemove: (code: string) => void;
  onOpenSearch: () => void;
}

const SORT_OPTIONS: { value: SortField; label: string }[] = [
  { value: 'default', label: '默认排序' },
  { value: 'change_pct', label: '涨跌幅' },
  { value: 'today_profit', label: '今日盈亏' },
  { value: 'holding_value', label: '持有市值' },
  { value: 'total_profit', label: '累计收益' },
];

export function FundTable({
  items,
  quotesMap,
  aipMap,
  loading,
  mobileMode,
  onSelect,
  onOpenTrade,
  onTogglePin,
  onRemove,
  onOpenSearch,
}: FundTableProps) {
  const [sortField, setSortField] = useState<SortField>('default');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');

  const holdingCount = useMemo(() => items.filter((x) => x.shares > 0).length, [items]);
  const watchingCount = useMemo(() => items.filter((x) => x.shares <= 0).length, [items]);
  const isWatchOnlyView = filterMode === 'watching';

  const sortItems = useCallback(
    (list: WatchlistItem[]) => {
      const factor = sortOrder === 'desc' ? -1 : 1;
      return [...list].sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (sortField === 'default') return a.addedAt - b.addedAt;

        const ma = computeFundMetrics(a, quotesMap.get(a.code));
        const mb = computeFundMetrics(b, quotesMap.get(b.code));

        const getVal = (m: ReturnType<typeof computeFundMetrics>) => {
          switch (sortField) {
            case 'change_pct':
              return m.displayChangePct ?? -9999;
            case 'today_profit':
              return m.todayProfit ?? -999999999;
            case 'holding_value':
              return m.holdingValue;
            case 'total_profit':
              return m.totalProfit ?? -999999999;
            default:
              return 0;
          }
        };

        return (getVal(ma) - getVal(mb)) * factor;
      });
    },
    [quotesMap, sortField, sortOrder],
  );

  // 桌面端列表数据
  const desktopItems = useMemo(() => {
    const filtered = items.filter((item) => {
      if (filterMode === 'holding') return item.shares > 0;
      if (filterMode === 'watching') return item.shares <= 0;
      if (filterMode === 'confirmed') return quotesMap.get(item.code)?.source === 'confirmed';
      return true;
    });
    return sortItems(filtered);
  }, [items, quotesMap, filterMode, sortItems]);

  // 手机端列表数据（由底部 Tab 精准区分「持仓」与「自选」）
  const mobileItems = useMemo(() => {
    const filtered = items.filter((item) =>
      mobileMode === 'holding' ? item.shares > 0 : item.shares <= 0,
    );
    return sortItems(filtered);
  }, [items, mobileMode, sortItems]);

  const handleSortClick = (field: SortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  // 手机端表头点击排序：默认 -> 降序 -> 升序 -> 默认
  const handleMobileHeaderSort = (field: SortField) => {
    if (sortField !== field) {
      setSortField(field);
      setSortOrder('desc');
    } else if (sortOrder === 'desc') {
      setSortOrder('asc');
    } else {
      setSortField('default');
      setSortOrder('desc');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowDownUp className="h-3 w-3 opacity-40" aria-hidden="true" />;
    }
    return sortOrder === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-sky-400" aria-hidden="true" />
    ) : (
      <ArrowUp className="h-3 w-3 text-sky-400" aria-hidden="true" />
    );
  };

  if (items.length === 0) {
    return (
      <div className="mobile-surface flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-700 bg-[#0E1223]/70 px-6 py-14 text-center">
        <p className="text-base font-medium text-slate-200">还没有基金</p>
        <p className="mt-1 text-xs text-slate-400 sm:text-sm">
          搜索添加任意公募基金代码或名称，即可实时监控涨跌幅与持仓盈亏
        </p>
        <button
          type="button"
          onClick={onOpenSearch}
          className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 transition-colors hover:bg-sky-400"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          立即添加第一只基金
        </button>
      </div>
    );
  }

  return (
    <section className="space-y-3">
      {/* ==================== 桌面端筛选与排序工具条（手机端完全隐藏） ==================== */}
      <div className="hidden items-center justify-between gap-2 md:flex">
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0E1223] p-1">
          {(
            [
              { id: 'all', label: `全部 (${items.length})` },
              { id: 'holding', label: `我的持仓 (${holdingCount})` },
              { id: 'watching', label: `自选关注 (${watchingCount})` },
              { id: 'confirmed', label: '已更新净值' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                filterMode === tab.id
                  ? 'bg-slate-800 text-slate-50 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 inline-flex items-center gap-1 text-slate-500">
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            排序
          </span>
          {(isWatchOnlyView ? SORT_OPTIONS.slice(0, 2) : SORT_OPTIONS).map((opt) => {
            const active = sortField === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSortClick(opt.value)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1.5 font-medium transition-colors ${
                  active
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-[#0E1223] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                {opt.label}
                {active && opt.value !== 'default' ? (
                  <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* ==================== 桌面端高密度金融行情表 ==================== */}
      <div className="hidden overflow-hidden rounded-xl border border-slate-800 bg-[#0E1223] md:block">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              {isWatchOnlyView ? (
                <tr className="border-b border-slate-800 bg-slate-900/75 text-xs font-medium text-slate-400">
                  <th className="py-3 pl-4 pr-3">观察基金名称 / 代码</th>
                  <th className="px-3 py-3 text-center">近 20 日走势</th>
                  <th className="px-3 py-3 text-right">估算 / 最新净值</th>
                  <th className="px-3 py-3 text-right">实时 / 日涨跌</th>
                  <th className="px-3 py-3 text-right">官方净值 / 日涨跌</th>
                  <th className="py-3 pl-2 pr-4 text-right">操作</th>
                </tr>
              ) : (
                <tr className="border-b border-slate-800 bg-slate-900/75 text-xs font-medium text-slate-400">
                  <th className="py-3 pl-4 pr-3">基金名称 / 代码</th>
                  <th className="px-3 py-3 text-center">近 20 日走势</th>
                  <th className="px-3 py-3 text-right">估算 / 净值</th>
                  <th className="px-3 py-3 text-right">实时 / 日涨跌</th>
                  <th className="px-3 py-3 text-right">持有市值 / 份额</th>
                  <th className="px-3 py-3 text-right">今日盈亏</th>
                  <th className="px-3 py-3 text-right">累计收益</th>
                  <th className="py-3 pl-2 pr-4 text-right">操作</th>
                </tr>
              )}
            </thead>
            <tbody>
              {desktopItems.map((item) =>
                isWatchOnlyView ? (
                  <FundWatchDesktopRow
                    key={item.code}
                    item={item}
                    quote={quotesMap.get(item.code)}
                    aipPlan={aipMap.get(item.code)}
                    onSelect={onSelect}
                    onOpenTrade={onOpenTrade}
                    onTogglePin={onTogglePin}
                    onRemove={onRemove}
                  />
                ) : (
                  <FundDesktopRow
                    key={item.code}
                    item={item}
                    quote={quotesMap.get(item.code)}
                    aipPlan={aipMap.get(item.code)}
                    onSelect={onSelect}
                    onOpenTrade={onOpenTrade}
                    onTogglePin={onTogglePin}
                    onRemove={onRemove}
                  />
                ),
              )}
              {desktopItems.length === 0 && !loading ? (
                <tr>
                  <td colSpan={isWatchOnlyView ? 6 : 8} className="py-12 text-center">
                    {isWatchOnlyView ? (
                      <div className="space-y-3">
                        <p className="text-sm text-slate-400">
                          还没有未持有的自选观察基金，可以添加你感兴趣的基金实时盯盘（不影响持仓与盈亏）
                        </p>
                        <button
                          type="button"
                          onClick={onOpenSearch}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          添加自选观察基金
                        </button>
                      </div>
                    ) : (
                      <span className="text-sm text-slate-500">当前筛选条件下暂无匹配基金</span>
                    )}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {/* ==================== 手机端极简原生列表（0 按钮 + 表头点击排序） ==================== */}
      <div className="md:hidden">
        {mobileItems.length > 0 ? (
          <div className="mobile-surface overflow-hidden rounded-2xl border">
            {/* 单行极简可排序表头 */}
            <div className="flex items-center justify-between border-b border-slate-800/60 px-4 py-2.5 text-[11px] font-medium text-slate-400">
              <span>{mobileMode === 'holding' ? '持仓基金' : '自选基金'}</span>

              <div className="flex items-center gap-3">
                {mobileMode === 'holding' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleMobileHeaderSort('change_pct')}
                      className={`inline-flex cursor-pointer items-center gap-0.5 transition-colors ${
                        sortField === 'change_pct' ? 'text-sky-400' : 'hover:text-slate-200'
                      }`}
                    >
                      涨跌幅
                      {renderSortIcon('change_pct')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMobileHeaderSort('today_profit')}
                      className={`inline-flex cursor-pointer items-center gap-0.5 transition-colors ${
                        sortField === 'today_profit' ? 'text-sky-400' : 'hover:text-slate-200'
                      }`}
                    >
                      今日
                      {renderSortIcon('today_profit')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMobileHeaderSort('total_profit')}
                      className={`inline-flex cursor-pointer items-center gap-0.5 transition-colors ${
                        sortField === 'total_profit' ? 'text-sky-400' : 'hover:text-slate-200'
                      }`}
                    >
                      累计
                      {renderSortIcon('total_profit')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleMobileHeaderSort('change_pct')}
                    className={`inline-flex cursor-pointer items-center gap-0.5 transition-colors ${
                      sortField === 'change_pct' ? 'text-sky-400' : 'hover:text-slate-200'
                    }`}
                  >
                    涨跌幅
                    {renderSortIcon('change_pct')}
                  </button>
                )}
              </div>
            </div>

            {/* 纯净 0 按钮列表体 */}
            <div className="mobile-divider divide-y">
              {mobileItems.map((item) => (
                <FundMobileCard
                  key={item.code}
                  item={item}
                  quote={quotesMap.get(item.code)}
                  aipPlan={aipMap.get(item.code)}
                  onSelect={onSelect}
                />
              ))}
            </div>
          </div>
        ) : !loading ? (
          <div className="mobile-surface rounded-2xl border px-5 py-12 text-center">
            <p className="text-xs text-slate-400">
              {mobileMode === 'holding'
                ? '还没有持仓基金，点击下方按钮或通过右上角「···」AI 截图导入'
                : '还没有未持有的自选观察基金，点击下方按钮添加即可实时盯盘'}
            </p>
            <button
              type="button"
              onClick={onOpenSearch}
              className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {mobileMode === 'holding' ? '添加持仓基金' : '添加自选基金'}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
