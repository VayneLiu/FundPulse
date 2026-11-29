import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { DailyBriefContent, DailyBriefDrawer } from './components/DailyBriefDrawer';
import { FundDetailDrawer } from './components/FundDetailDrawer';
import { FundEditModal } from './components/FundEditModal';
import { FundSearchModal } from './components/FundSearchModal';
import { FundTable } from './components/FundTable';
import { MobileBottomTabBar, MobileTopBar, type MobileTab } from './components/MobileShell';
import { ScreenshotImportModal } from './components/ScreenshotImportModal';
import { SummaryHeader } from './components/SummaryHeader';
import { HashImportConfirmModal, SyncModal } from './components/SyncModal';
import { useFundStream } from './hooks/useFundStream';
import { useTheme } from './hooks/useTheme';
import { useWatchlist } from './hooks/useWatchlist';
import type { FundSearchItem, WatchlistItem } from './types/fund';
import { computePortfolioSummary } from './utils/calc';

export function App() {
  const { theme, toggleTheme } = useTheme();
  const {
    items,
    addFund,
    removeFund,
    updateHolding,
    togglePin,
    importFunds,
    pendingHashImport,
    clearPendingHashImport,
  } = useWatchlist();

  const codes = useMemo(() => items.map((x) => x.code), [items]);
  const existingCodes = useMemo(() => new Set(codes), [codes]);
  const itemsMap = useMemo(() => new Map(items.map((x) => [x.code, x])), [items]);
  const holdingCount = useMemo(() => items.filter((x) => x.shares > 0).length, [items]);
  const watchingCount = useMemo(() => items.filter((x) => x.shares <= 0).length, [items]);

  const { quotesMap, meta, streamState, loading, error, lastUpdatedAt, refreshNow } =
    useFundStream(codes);

  const summary = useMemo(
    () => computePortfolioSummary(items, quotesMap),
    [items, quotesMap],
  );

  const [mobileTab, setMobileTab] = useState<MobileTab>('holdings');
  const [mobileBriefTick, setMobileBriefTick] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dailyBriefOpen, setDailyBriefOpen] = useState(false);
  const [screenshotImportOpen, setScreenshotImportOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<WatchlistItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2800);
  }, []);

  // 全局快捷键 `/` 唤起搜索框
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (
        e.key === '/' &&
        !searchOpen &&
        !dailyBriefOpen &&
        !screenshotImportOpen &&
        !editingItem &&
        !syncOpen
      ) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, dailyBriefOpen, screenshotImportOpen, editingItem, syncOpen]);

  const handleAddFromSearch = useCallback(
    (fund: FundSearchItem) => {
      addFund(fund.code, fund.name);
      showToast(`已添加 ${fund.name}（${fund.code}）`);
    },
    [addFund, showToast],
  );

  const handleSaveHolding = useCallback(
    (code: string, shares: number, costPrice: number | null) => {
      updateHolding(code, shares, costPrice);
      showToast('持仓信息已更新并保存至本地');
    },
    [updateHolding, showToast],
  );

  const handleConfirmHashImport = useCallback(
    (mode: 'merge' | 'replace') => {
      if (!pendingHashImport) return;
      importFunds(pendingHashImport, mode);
      clearPendingHashImport();
      showToast(`已成功${mode === 'merge' ? '合并' : '覆盖'}导入 ${pendingHashImport.length} 只基金`);
    },
    [pendingHashImport, importFunds, clearPendingHashImport, showToast],
  );

  const handleMobileRefresh = useCallback(() => {
    refreshNow();
    if (mobileTab === 'brief') {
      setMobileBriefTick((t) => t + 1);
    }
  }, [refreshNow, mobileTab]);

  return (
    <div className="mx-auto flex min-h-screen max-w-7xl flex-col px-3.5 pb-20 pt-3.5 sm:px-6 sm:pt-5 md:pb-6 lg:px-8">
      {/* 手机端极简原生顶栏（标题 + 轻状态 + `+` + `···` 更多菜单） */}
      <MobileTopBar
        activeTab={mobileTab}
        meta={meta}
        loading={loading}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenScreenshotImport={() => setScreenshotImportOpen(true)}
        onOpenSync={() => setSyncOpen(true)}
        onRefresh={handleMobileRefresh}
      />

      {/* 桌面端完整顶栏 + 三联资产卡 / 手机端「持仓」Tab 极简一体资产卡 */}
      <SummaryHeader
        summary={summary}
        meta={meta}
        streamState={streamState}
        lastUpdatedAt={lastUpdatedAt}
        loading={loading}
        theme={theme}
        showMobileAssetCard={mobileTab === 'holdings'}
        onToggleTheme={toggleTheme}
        onOpenDailyBrief={() => setDailyBriefOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenScreenshotImport={() => setScreenshotImportOpen(true)}
        onOpenSync={() => setSyncOpen(true)}
        onRefresh={refreshNow}
      />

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
        {/* 手机端「今日复盘」Tab 直接内联全屏呈现，桌面端始终展示主行情表 */}
        <div className={mobileTab === 'brief' ? 'hidden md:block' : 'block'}>
          <FundTable
            items={items}
            quotesMap={quotesMap}
            loading={loading}
            mobileMode={mobileTab === 'watchlist' ? 'watching' : 'holding'}
            onSelect={setSelectedCode}
            onEdit={setEditingItem}
            onTogglePin={togglePin}
            onRemove={removeFund}
            onOpenSearch={() => setSearchOpen(true)}
          />
        </div>

        {mobileTab === 'brief' ? (
          <div className="md:hidden">
            <DailyBriefContent
              active={mobileTab === 'brief'}
              codes={codes}
              refreshTick={mobileBriefTick}
              onSelectFund={setSelectedCode}
            />
          </div>
        ) : null}
      </main>

      <footer className="mt-10 hidden border-t border-slate-800/80 pt-4 text-center text-xs text-slate-500 md:block">
        FundPulse · 盘中估值与重仓加权估算仅供参考，最终收益以基金公司晚间公布正式净值为准
      </footer>

      {/* 手机端固定底部 3-Tab 原生导航栏 */}
      <MobileBottomTabBar
        activeTab={mobileTab}
        holdingCount={holdingCount}
        watchingCount={watchingCount}
        onChangeTab={setMobileTab}
      />

      <FundSearchModal
        open={searchOpen}
        existingCodes={existingCodes}
        onClose={() => setSearchOpen(false)}
        onAdd={handleAddFromSearch}
      />

      <ScreenshotImportModal
        open={screenshotImportOpen}
        onClose={() => setScreenshotImportOpen(false)}
        onImport={(incoming, mode) => {
          importFunds(incoming, mode);
          const actionLabel =
            mode === 'merge'
              ? '合并'
              : mode === 'replace_holdings'
                ? '更新持仓（已保留自选关注）'
                : '覆盖';
          showToast(`已从截图${actionLabel}导入 ${incoming.length} 只基金`);
        }}
      />

      <FundEditModal
        item={editingItem}
        quote={editingItem ? quotesMap.get(editingItem.code) : undefined}
        onClose={() => setEditingItem(null)}
        onSave={handleSaveHolding}
      />

      <FundDetailDrawer
        code={selectedCode}
        item={selectedCode ? itemsMap.get(selectedCode) : undefined}
        quote={selectedCode ? quotesMap.get(selectedCode) : undefined}
        theme={theme}
        onClose={() => setSelectedCode(null)}
        onEdit={setEditingItem}
        onTogglePin={togglePin}
        onRemove={removeFund}
      />

      <DailyBriefDrawer
        open={dailyBriefOpen}
        codes={codes}
        onClose={() => setDailyBriefOpen(false)}
        onSelectFund={(code) => setSelectedCode(code)}
      />

      <SyncModal
        open={syncOpen}
        items={items}
        onClose={() => setSyncOpen(false)}
        onImport={(incoming, mode) => {
          importFunds(incoming, mode);
          showToast(`已成功${mode === 'merge' ? '合并' : '覆盖'}导入 ${incoming.length} 只基金`);
        }}
      />

      <HashImportConfirmModal
        incoming={pendingHashImport}
        onConfirm={handleConfirmHashImport}
        onCancel={clearPendingHashImport}
      />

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

export default App;
