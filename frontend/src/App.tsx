import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CloudUpload, Loader2, X } from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { FundSearchModal } from './components/FundSearchModal';
import { FundTable } from './components/FundTable';
import { HomeIndexTickerStrip } from './components/HomeIndexTickerStrip';
import { MobileBottomTabBar, MobileTopBar, type MobileTab } from './components/MobileShell';
import { SummaryHeader } from './components/SummaryHeader';
import type { TradeModalTab } from './components/TradeAndAipModal';
import { useAuth } from './hooks/useAuth';
import { useCloudPortfolio } from './hooks/useCloudPortfolio';
import { useFundStream } from './hooks/useFundStream';
import { useMarketOverview } from './hooks/useMarketOverview';
import { type ThemeMode, useTheme } from './hooks/useTheme';
import type { FundSearchItem, WatchlistItem } from './types/fund';
import type { UserProfile } from './types/portfolio';
import { computePortfolioSummary } from './utils/calc';
import { decodeWatchlistFromHash } from './utils/syncCodec';

// 按需懒加载重型抽屉与弹窗组件，大幅降低首屏加载体积
const FundDetailDrawer = lazy(() =>
  import('./components/FundDetailDrawer').then((m) => ({ default: m.FundDetailDrawer })),
);
const TradeAndAipModal = lazy(() =>
  import('./components/TradeAndAipModal').then((m) => ({ default: m.TradeAndAipModal })),
);
const DailyBriefDrawer = lazy(() =>
  import('./components/DailyBriefDrawer').then((m) => ({ default: m.DailyBriefDrawer })),
);
const DailyBriefContent = lazy(() =>
  import('./components/DailyBriefDrawer').then((m) => ({ default: m.DailyBriefContent })),
);
const MarketOverviewContent = lazy(() =>
  import('./components/MarketOverviewPanel').then((m) => ({ default: m.MarketOverviewContent })),
);
const MarketOverviewDrawer = lazy(() =>
  import('./components/MarketOverviewPanel').then((m) => ({ default: m.MarketOverviewDrawer })),
);
const ScreenshotImportModal = lazy(() =>
  import('./components/ScreenshotImportModal').then((m) => ({ default: m.ScreenshotImportModal })),
);
const SyncModal = lazy(() =>
  import('./components/SyncModal').then((m) => ({ default: m.SyncModal })),
);
const HashImportConfirmModal = lazy(() =>
  import('./components/SyncModal').then((m) => ({ default: m.HashImportConfirmModal })),
);
const CumulativeProfitModal = lazy(() =>
  import('./components/CumulativeProfitModal').then((m) => ({ default: m.CumulativeProfitModal })),
);

interface AuthenticatedDashboardProps {
  user: UserProfile;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onLogout: () => void;
}

function AuthenticatedDashboard({
  user,
  theme,
  onToggleTheme,
  onLogout,
}: AuthenticatedDashboardProps) {
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleAipSettled = useCallback(
    (count: number) => {
      showToast(`已按最新交易日净值自动执行 ${count} 笔定投扣款`);
    },
    [showToast],
  );

  const {
    items,
    aipPlans,
    aipMap,
    recentTrades,
    realizedProfit,
    portfolioLoading,
    legacyLocalItems,
    dismissLegacyMigration,
    refreshPortfolio,
    addFund,
    updateHolding,
    togglePin,
    removeFund,
    importFunds,
    buyFund,
    sellFund,
    saveAipPlan,
    deleteAipPlan,
    updateRealizedProfit,
  } = useCloudPortfolio(user.username, handleAipSettled);

  const codes = useMemo(() => items.map((x) => x.code), [items]);
  const existingCodes = useMemo(() => new Set(codes), [codes]);
  const itemsMap = useMemo(() => new Map(items.map((x) => [x.code, x])), [items]);
  const holdingCount = useMemo(() => items.filter((x) => x.shares > 0).length, [items]);
  const watchingCount = useMemo(() => items.filter((x) => x.shares <= 0).length, [items]);
  const activeAipCount = useMemo(() => aipPlans.filter((p) => p.enabled).length, [aipPlans]);

  const { quotesMap, meta, streamState, loading, error, lastUpdatedAt, refreshNow } =
    useFundStream(codes);
  const marketOverview = useMarketOverview(true);

  // 监听晚间实际收益自动更新进度：同一交易日内新增已确认基金时弹出轻提示
  const prevConfirmedRef = useRef<{ date: string; count: number } | null>(null);
  useEffect(() => {
    if (!meta || meta.total_count <= 0) return;
    const prev = prevConfirmedRef.current;
    if (prev && prev.date === meta.today_date && meta.confirmed_count > prev.count) {
      const delta = meta.confirmed_count - prev.count;
      if (meta.confirmed_count >= meta.total_count) {
        showToast(`今日全部 ${meta.total_count} 只基金的实际收益已更新`);
      } else {
        showToast(
          `新获取 ${delta} 只基金的实际收益（当前 ${meta.confirmed_count}/${meta.total_count}）`,
        );
      }
    }
    prevConfirmedRef.current = { date: meta.today_date, count: meta.confirmed_count };
  }, [meta, showToast]);

  const summary = useMemo(
    () => computePortfolioSummary(items, quotesMap, realizedProfit),
    [items, quotesMap, realizedProfit],
  );

  const [mobileTab, setMobileTab] = useState<MobileTab>('holdings');
  const [marketTabVisited, setMarketTabVisited] = useState(false);
  const [mobileBriefTick, setMobileBriefTick] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dailyBriefOpen, setDailyBriefOpen] = useState(false);
  const [marketOverviewOpen, setMarketOverviewOpen] = useState(false);

  const handleChangeMobileTab = useCallback((nextTab: MobileTab) => {
    if (nextTab === 'market') {
      setMarketTabVisited(true);
    }
    setMobileTab(nextTab);
  }, []);
  const [screenshotImportOpen, setScreenshotImportOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [cumulativeModalOpen, setCumulativeModalOpen] = useState(false);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [tradeModalState, setTradeModalState] = useState<{
    code: string;
    tab: TradeModalTab;
    nameHint?: string;
  } | null>(null);
  const [pendingHashImport, setPendingHashImport] = useState<WatchlistItem[] | null>(null);
  const [migratingLegacy, setMigratingLegacy] = useState(false);

  // 识别分享链接 `#sync=...` 导入至当前云端账号
  useEffect(() => {
    const checkHash = () => {
      const incoming = decodeWatchlistFromHash(window.location.hash);
      if (incoming && incoming.length > 0) {
        setPendingHashImport(incoming);
      }
    };
    checkHash();
    window.addEventListener('hashchange', checkHash);
    return () => window.removeEventListener('hashchange', checkHash);
  }, []);

  const clearPendingHashImport = useCallback(() => {
    setPendingHashImport(null);
    if (window.location.hash.startsWith('#sync=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  // 全局快捷键 `/` 唤起搜索框
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (
        e.key === '/' &&
        !searchOpen &&
        !dailyBriefOpen &&
        !marketOverviewOpen &&
        !screenshotImportOpen &&
        !tradeModalState &&
        !syncOpen &&
        !cumulativeModalOpen
      ) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    searchOpen,
    dailyBriefOpen,
    marketOverviewOpen,
    screenshotImportOpen,
    tradeModalState,
    syncOpen,
    cumulativeModalOpen,
  ]);

  const handleOpenTrade = useCallback((code: string, tab: TradeModalTab, nameHint?: string) => {
    setTradeModalState({ code, tab, nameHint });
  }, []);

  const handleAddFromSearch = useCallback(
    async (fund: FundSearchItem) => {
      try {
        await addFund(fund.code, fund.name);
        showToast(`已添加 ${fund.name}（${fund.code}）至云端`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '添加基金失败');
      }
    },
    [addFund, showToast],
  );

  const handleTogglePin = useCallback(
    async (code: string) => {
      try {
        await togglePin(code);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '更新置顶失败');
      }
    },
    [togglePin, showToast],
  );

  const handleRemoveFund = useCallback(
    async (code: string) => {
      try {
        await removeFund(code);
        showToast(`已移除基金 ${code}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '移除基金失败');
      }
    },
    [removeFund, showToast],
  );

  const handleConfirmHashImport = useCallback(
    async (mode: 'merge' | 'replace') => {
      if (!pendingHashImport) return;
      try {
        await importFunds(pendingHashImport, mode);
        clearPendingHashImport();
        showToast(
          `已成功${mode === 'merge' ? '合并' : '覆盖'}导入 ${pendingHashImport.length} 只基金至云端`,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导入失败');
      }
    },
    [pendingHashImport, importFunds, clearPendingHashImport, showToast],
  );

  const handleMigrateLegacy = useCallback(async () => {
    if (!legacyLocalItems || legacyLocalItems.length === 0) return;
    setMigratingLegacy(true);
    try {
      await importFunds(legacyLocalItems, 'merge');
      showToast(`已将本机旧版 ${legacyLocalItems.length} 只基金迁入当前云端账号`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '迁移本地持仓失败');
    } finally {
      setMigratingLegacy(false);
    }
  }, [legacyLocalItems, importFunds, showToast]);

  const handleRefreshAll = useCallback(() => {
    refreshNow();
    marketOverview.refresh(true);
    void refreshPortfolio().catch(() => {
      // 忽略静默后台刷新错误
    });
  }, [refreshNow, marketOverview, refreshPortfolio]);

  const handleMobileRefresh = useCallback(() => {
    if (mobileTab === 'market') {
      marketOverview.refresh(true);
      return;
    }
    handleRefreshAll();
    if (mobileTab === 'brief') {
      setMobileBriefTick((t) => t + 1);
    }
  }, [handleRefreshAll, marketOverview, mobileTab]);

  const selectedFundTrades = useMemo(() => {
    if (!selectedCode) return [];
    return recentTrades.filter((t) => t.code === selectedCode);
  }, [selectedCode, recentTrades]);

  const isBusy =
    mobileTab === 'market' ? marketOverview.loading : loading || portfolioLoading;

  return (
    <div className="mx-auto flex min-h-screen max-w-7xl flex-col px-3.5 pb-20 pt-3.5 sm:px-6 sm:pt-5 md:pb-6 lg:px-8">
      {/* 手机端极简原生顶栏（标题 + 轻状态 + 刷新按钮 + `···` 更多菜单） */}
      <MobileTopBar
        activeTab={mobileTab}
        userDisplayName={user.display_name}
        meta={meta}
        loading={isBusy}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenScreenshotImport={() => setScreenshotImportOpen(true)}
        onOpenSync={() => setSyncOpen(true)}
        onRefresh={handleMobileRefresh}
        onLogout={onLogout}
      />

      {/* 手机端：持仓页顶部先展示「上证指数 | 创业板指」精简条，再展示总资产卡；桌面端位于三联资产卡下方 */}
      <div className="flex flex-col">
        <div className="order-2 md:order-1">
          <SummaryHeader
            summary={summary}
            userDisplayName={user.display_name}
            activeAipCount={activeAipCount}
            meta={meta}
            streamState={streamState}
            lastUpdatedAt={lastUpdatedAt}
            loading={loading || portfolioLoading}
            theme={theme}
            showMobileAssetCard={mobileTab === 'holdings'}
            onToggleTheme={onToggleTheme}
            onOpenMarketOverview={() => setMarketOverviewOpen(true)}
            onOpenDailyBrief={() => setDailyBriefOpen(true)}
            onOpenSearch={() => setSearchOpen(true)}
            onOpenScreenshotImport={() => setScreenshotImportOpen(true)}
            onOpenSync={() => setSyncOpen(true)}
            onEditCumulativeProfit={() => setCumulativeModalOpen(true)}
            onRefresh={handleRefreshAll}
            onLogout={onLogout}
          />
        </div>

        <HomeIndexTickerStrip
          indices={marketOverview.data?.indices ?? []}
          theme={theme}
          showOnMobile={mobileTab === 'holdings'}
          className="order-1 mb-3 md:order-2 md:mb-0 md:mt-4"
        />
      </div>

      {/* 首次登录空账号时：检测本机旧版缓存持仓并提供一键上云迁移 */}
      {legacyLocalItems && legacyLocalItems.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-200 md:mt-4">
          <div className="flex items-center gap-2">
            <CloudUpload className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
            <span>
              检测到当前浏览器存有旧版本地数据（共 {legacyLocalItems.length} 只基金），是否一键迁入当前云端账号？
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={migratingLegacy}
              onClick={() => void handleMigrateLegacy()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-sky-500 px-3 py-1 font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              {migratingLegacy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              一键迁入云端
            </button>
            <button
              type="button"
              onClick={dismissLegacyMigration}
              aria-label="忽略本地旧数据迁移提示"
              className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300 md:mt-4 md:text-sm"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      <main className="mt-3 flex-1 md:mt-5">
        {/* 手机端「今日复盘 / 行情」Tab 直接内联全屏呈现，桌面端始终展示主行情表 */}
        <div
          className={
            mobileTab === 'brief' || mobileTab === 'market' ? 'hidden md:block' : 'block'
          }
        >
          <FundTable
            items={items}
            quotesMap={quotesMap}
            aipMap={aipMap}
            loading={isBusy}
            mobileMode={mobileTab === 'watchlist' ? 'watching' : 'holding'}
            onSelect={setSelectedCode}
            onOpenTrade={handleOpenTrade}
            onTogglePin={(code) => void handleTogglePin(code)}
            onRemove={(code) => void handleRemoveFund(code)}
            onOpenSearch={() => setSearchOpen(true)}
          />
        </div>

        {mobileTab === 'brief' ? (
          <div className="md:hidden">
            <Suspense fallback={null}>
              <DailyBriefContent
                active={mobileTab === 'brief'}
                codes={codes}
                refreshTick={mobileBriefTick}
                onSelectFund={setSelectedCode}
              />
            </Suspense>
          </div>
        ) : null}

        {marketTabVisited ? (
          <div className={mobileTab === 'market' ? 'md:hidden' : 'hidden'}>
            <Suspense fallback={null}>
              <MarketOverviewContent overview={marketOverview} theme={theme} />
            </Suspense>
          </div>
        ) : null}
      </main>

      <footer className="mt-10 hidden border-t border-slate-800/80 pt-4 text-center text-xs text-slate-500 md:block">
        FundPulse · 多端云数据库实时同步 · 盘中估值仅供参考，定投与交易折算以基金公司正式净值为准
      </footer>

      {/* 手机端固定底部 4-Tab 原生导航栏 */}
      <MobileBottomTabBar
        activeTab={mobileTab}
        holdingCount={holdingCount}
        watchingCount={watchingCount}
        onChangeTab={handleChangeMobileTab}
      />

      <FundSearchModal
        open={searchOpen}
        existingCodes={existingCodes}
        onClose={() => setSearchOpen(false)}
        onAdd={(fund) => void handleAddFromSearch(fund)}
      />

      {/* 按需挂载懒加载弹窗与抽屉 */}
      {tradeModalState ? (
        <Suspense fallback={null}>
          <TradeAndAipModal
            open={Boolean(tradeModalState)}
            initialTab={tradeModalState.tab}
            code={tradeModalState.code}
            nameHint={tradeModalState.nameHint}
            item={itemsMap.get(tradeModalState.code)}
            quote={quotesMap.get(tradeModalState.code)}
            aipPlan={aipMap.get(tradeModalState.code)}
            onClose={() => setTradeModalState(null)}
            onBuy={async (input) => {
              await buyFund(input);
              showToast(`已成功记录加仓 ¥${input.amount} 并更新摊薄均价`);
            }}
            onSell={async (input) => {
              await sellFund(input);
              showToast(`已成功记录卖出 ${input.shares.toFixed(2)} 份`);
            }}
            onSaveAip={async (input) => {
              await saveAipPlan(input);
              showToast(
                input.enabled
                  ? `已开启自动定投（每期 ¥${input.amount}）`
                  : '定投计划已暂停',
              );
            }}
            onDeleteAip={async (code) => {
              await deleteAipPlan(code);
              showToast('已终止并移除该基金的定投计划');
            }}
            onCalibrate={async (code, shares, costPrice) => {
              await updateHolding(code, shares, costPrice);
              showToast('持仓份额与成本校准已同步至云端');
            }}
          />
        </Suspense>
      ) : null}

      {screenshotImportOpen ? (
        <Suspense fallback={null}>
          <ScreenshotImportModal
            open={screenshotImportOpen}
            onClose={() => setScreenshotImportOpen(false)}
            onImport={(incoming, mode) => {
              void importFunds(incoming, mode)
                .then(() => {
                  const actionLabel =
                    mode === 'merge'
                      ? '合并'
                      : mode === 'replace_holdings'
                        ? '更新持仓（已保留自选关注）'
                        : '覆盖';
                  showToast(`已从截图${actionLabel}同步 ${incoming.length} 只基金至云端`);
                })
                .catch((err) => {
                  showToast(err instanceof Error ? err.message : '导入云端失败');
                });
            }}
          />
        </Suspense>
      ) : null}

      {selectedCode ? (
        <Suspense fallback={null}>
          <FundDetailDrawer
            code={selectedCode}
            item={itemsMap.get(selectedCode)}
            quote={quotesMap.get(selectedCode)}
            aipPlan={aipMap.get(selectedCode)}
            trades={selectedFundTrades}
            theme={theme}
            onClose={() => setSelectedCode(null)}
            onOpenTrade={(code, tab) => handleOpenTrade(code, tab)}
            onTogglePin={(code) => void handleTogglePin(code)}
            onRemove={(code) => void handleRemoveFund(code)}
          />
        </Suspense>
      ) : null}

      {dailyBriefOpen ? (
        <Suspense fallback={null}>
          <DailyBriefDrawer
            open={dailyBriefOpen}
            codes={codes}
            onClose={() => setDailyBriefOpen(false)}
            onSelectFund={(code) => setSelectedCode(code)}
          />
        </Suspense>
      ) : null}

      {marketOverviewOpen ? (
        <Suspense fallback={null}>
          <MarketOverviewDrawer
            open={marketOverviewOpen}
            overview={marketOverview}
            theme={theme}
            onClose={() => setMarketOverviewOpen(false)}
          />
        </Suspense>
      ) : null}

      {syncOpen ? (
        <Suspense fallback={null}>
          <SyncModal
            open={syncOpen}
            items={items}
            onClose={() => setSyncOpen(false)}
            onImport={(incoming, mode) => {
              void importFunds(incoming, mode)
                .then(() => {
                  showToast(
                    `已成功${mode === 'merge' ? '合并' : '覆盖'}导入 ${incoming.length} 只基金至云端`,
                  );
                })
                .catch((err) => {
                  showToast(err instanceof Error ? err.message : '导入失败');
                });
            }}
          />
        </Suspense>
      ) : null}

      {pendingHashImport ? (
        <Suspense fallback={null}>
          <HashImportConfirmModal
            incoming={pendingHashImport}
            onConfirm={(mode) => void handleConfirmHashImport(mode)}
            onCancel={clearPendingHashImport}
          />
        </Suspense>
      ) : null}

      {cumulativeModalOpen ? (
        <Suspense fallback={null}>
          <CumulativeProfitModal
            open={cumulativeModalOpen}
            holdingProfit={summary.totalProfit}
            realizedProfit={realizedProfit}
            onClose={() => setCumulativeModalOpen(false)}
            onSave={async (nextRealized) => {
              await updateRealizedProfit(nextRealized);
              showToast(
                nextRealized !== null
                  ? '累计收益初始值已同步至云端'
                  : '已清空累计收益校准基准',
              );
            }}
          />
        </Suspense>
      ) : null}

      {toast ? (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full border border-sky-500/40 bg-slate-900/95 px-4 py-2 text-xs font-medium text-sky-200 shadow-xl backdrop-blur md:bottom-5 md:left-auto md:right-5 md:translate-x-0 md:rounded-xl md:py-2.5"
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}

export function App() {
  const { theme, toggleTheme } = useTheme();
  const { user, checking, isAuthenticated, login, register, logout } = useAuth();

  if (checking && !isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center text-xs text-slate-400">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-sky-400" />
        正在验证登录状态…
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return (
      <AuthScreen
        theme={theme}
        onToggleTheme={toggleTheme}
        onLogin={login}
        onRegister={register}
      />
    );
  }

  return (
    <AuthenticatedDashboard
      key={user.username}
      user={user}
      theme={theme}
      onToggleTheme={toggleTheme}
      onLogout={logout}
    />
  );
}

export default App;
