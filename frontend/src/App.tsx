import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { DailyBriefDrawer } from './components/DailyBriefDrawer';
import { FundDetailDrawer } from './components/FundDetailDrawer';
import { FundEditModal } from './components/FundEditModal';
import { FundSearchModal } from './components/FundSearchModal';
import { FundTable } from './components/FundTable';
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

  const { quotesMap, meta, streamState, loading, error, lastUpdatedAt, refreshNow } =
    useFundStream(codes);

  const summary = useMemo(
    () => computePortfolioSummary(items, quotesMap),
    [items, quotesMap],
  );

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

  return (
    <div className="mx-auto flex min-h-screen max-w-7xl flex-col px-4 py-5 sm:px-6 lg:px-8">
      <SummaryHeader
        summary={summary}
        meta={meta}
        streamState={streamState}
        lastUpdatedAt={lastUpdatedAt}
        loading={loading}
        theme={theme}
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
          className="mt-4 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      <main className="mt-5 flex-1">
        <FundTable
          items={items}
          quotesMap={quotesMap}
          loading={loading}
          onSelect={setSelectedCode}
          onEdit={setEditingItem}
          onTogglePin={togglePin}
          onRemove={removeFund}
          onOpenSearch={() => setSearchOpen(true)}
        />
      </main>

      <footer className="mt-10 border-t border-slate-800/80 pt-4 text-center text-xs text-slate-500">
        FundPulse · 盘中估值与重仓加权估算仅供参考，最终收益以基金公司晚间公布正式净值为准
      </footer>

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
        quote={selectedCode ? quotesMap.get(selectedCode) : undefined}
        theme={theme}
        onClose={() => setSelectedCode(null)}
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
          className="fixed bottom-5 right-5 z-50 rounded-xl border border-sky-500/40 bg-slate-900/95 px-4 py-2.5 text-xs font-medium text-sky-200 shadow-xl backdrop-blur"
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}

export default App;
