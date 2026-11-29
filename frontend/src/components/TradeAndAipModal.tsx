import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Loader2,
  MinusCircle,
  PlusCircle,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { FundQuote, WatchlistItem } from '../types/fund';
import type {
  AipPlan,
  AipPlanUpsertInput,
  ManualBuyInput,
  ManualSellInput,
} from '../types/portfolio';
import { formatMoney, formatNav, sharesFromAmount } from '../utils/calc';
import { AipPlanForm } from './AipPlanForm';

export type TradeModalTab = 'buy' | 'sell' | 'aip' | 'calibrate';

interface TradeAndAipModalProps {
  open: boolean;
  initialTab: TradeModalTab;
  code: string | null;
  nameHint?: string;
  item: WatchlistItem | undefined;
  quote: FundQuote | undefined;
  aipPlan: AipPlan | undefined;
  onClose: () => void;
  onBuy: (input: ManualBuyInput) => Promise<void>;
  onSell: (input: ManualSellInput) => Promise<void>;
  onSaveAip: (input: AipPlanUpsertInput) => Promise<void>;
  onDeleteAip: (code: string) => Promise<void>;
  onCalibrate: (code: string, shares: number, costPrice: number | null) => Promise<void>;
}

function localTodayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

export function TradeAndAipModal({
  open,
  initialTab,
  code,
  nameHint,
  item,
  quote,
  aipPlan,
  onClose,
  onBuy,
  onSell,
  onSaveAip,
  onDeleteAip,
  onCalibrate,
}: TradeAndAipModalProps) {
  const [tab, setTab] = useState<TradeModalTab>(initialTab);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 1. 加仓表单状态
  const [buyAmount, setBuyAmount] = useState('');
  const [buyDate, setBuyDate] = useState(localTodayStr);
  const [buyFeeRate, setBuyFeeRate] = useState('0');

  // 2. 卖出表单状态
  const [sellShares, setSellShares] = useState('');
  const [keepWatching, setKeepWatching] = useState(true);

  // 3. 直接校准份额/成本状态
  const [calibMode, setCalibMode] = useState<'shares' | 'amount'>('shares');
  const [calibShares, setCalibShares] = useState('');
  const [calibAmount, setCalibAmount] = useState('');
  const [calibCost, setCalibCost] = useState('');

  const baseNav = quote?.nav ?? quote?.estimated_nav ?? null;
  const currentShares = item?.shares ?? 0;
  const currentCost = item?.costPrice ?? null;
  const displayName = quote?.name ?? item?.nameHint ?? nameHint ?? code ?? '';

  useEffect(() => {
    if (!open || !code) return;
    setTab(initialTab);
    setError(null);
    setSubmitting(false);

    const defaultDate = quote?.nav_date ?? localTodayStr();
    setBuyAmount('');
    setBuyDate(defaultDate);
    setBuyFeeRate('0');

    setSellShares('');
    setKeepWatching(true);

    setCalibMode('shares');
    setCalibShares(currentShares > 0 ? String(currentShares) : '');
    setCalibAmount(currentShares > 0 && baseNav ? (currentShares * baseNav).toFixed(2) : '');
    setCalibCost(currentCost !== null ? String(currentCost) : '');
  }, [open, code, initialTab, quote?.nav_date, currentShares, currentCost, baseNav]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // 加仓实时折算预览
  const buyPreview = useMemo(() => {
    const amt = Number(buyAmount);
    const fee = Math.max(0, Number(buyFeeRate) || 0);
    if (!amt || amt <= 0 || !baseNav || baseNav <= 0) return null;
    const netAmt = amt / (1 + fee / 100);
    const addSh = netAmt / baseNav;
    const totalSh = currentShares + addSh;
    const effOldCost = currentShares > 0 ? (currentCost && currentCost > 0 ? currentCost : baseNav) : 0;
    const nextCost = (currentShares * effOldCost + amt) / totalSh;
    return {
      addedShares: addSh,
      totalShares: totalSh,
      nextCostPrice: nextCost,
    };
  }, [buyAmount, buyFeeRate, baseNav, currentShares, currentCost]);

  if (!open || !code) return null;

  const handleBuySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(buyAmount);
    if (!amt || amt <= 0) {
      setError('请输入大于 0 的加仓买入金额');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onBuy({
        code,
        name_hint: displayName,
        amount: amt,
        trade_date: buyDate || undefined,
        fee_rate_pct: Math.max(0, Number(buyFeeRate) || 0),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '加仓失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSellSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const sh = Number(sellShares);
    if (!sh || sh <= 0) {
      setError('请输入大于 0 的卖出份额');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSell({
        code,
        shares: sh,
        keep_watching: keepWatching,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '卖出失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCalibrateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const computedSh =
      calibMode === 'shares'
        ? Math.max(0, Number(calibShares) || 0)
        : sharesFromAmount(Number(calibAmount) || 0, quote);
    const parsedCost = Number(calibCost);
    const nextCost =
      calibCost.trim() !== '' && Number.isFinite(parsedCost) && parsedCost > 0
        ? Number(parsedCost.toFixed(4))
        : null;

    setSubmitting(true);
    setError(null);
    try {
      await onCalibrate(code, Number(computedSh.toFixed(2)), nextCost);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '校准持仓失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 px-3.5 py-5 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="加减仓与自动定投管理"
        className="mobile-surface w-full max-w-md overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0E1223] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-slate-100">{displayName}</h2>
            <p className="mt-0.5 font-mono-num text-xs text-slate-400">
              {code} · 持有 {currentShares.toFixed(2)} 份 · 参考净值 {formatNav(baseNav)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭交易弹窗"
            className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 四合一分段 Tab */}
        <div className="grid grid-cols-4 gap-1 border-b border-slate-800/80 bg-slate-950/60 p-1.5 text-xs">
          {(
            [
              { id: 'buy', label: '加仓', icon: <PlusCircle className="h-3.5 w-3.5" /> },
              {
                id: 'sell',
                label: '卖出',
                icon: <MinusCircle className="h-3.5 w-3.5" />,
                disabled: currentShares <= 0,
              },
              { id: 'aip', label: '定投', icon: <CalendarClock className="h-3.5 w-3.5" /> },
              { id: 'calibrate', label: '校准', icon: <SlidersHorizontal className="h-3.5 w-3.5" /> },
            ] as const
          ).map((itemTab) => {
            const active = tab === itemTab.id;
            const disabled = 'disabled' in itemTab && Boolean(itemTab.disabled);
            return (
              <button
                key={itemTab.id}
                type="button"
                disabled={disabled}
                onClick={() => {
                  setTab(itemTab.id);
                  setError(null);
                }}
                className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg py-2 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
                  active
                    ? 'bg-slate-800 text-slate-50 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {itemTab.icon}
                {itemTab.label}
              </button>
            );
          })}
        </div>

        <div className="max-h-[75vh] overflow-y-auto p-5">
          {/* ==================== Tab 1：手动加仓买入 ==================== */}
          {tab === 'buy' ? (
            <form onSubmit={handleBuySubmit} className="space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="buy-amount" className="text-xs font-medium text-slate-300">
                    加仓买入金额（元）
                  </label>
                  <div className="flex gap-1.5">
                    {[200, 500, 1000, 2000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setBuyAmount(String(preset))}
                        className="cursor-pointer rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono-num text-[11px] text-slate-300 hover:border-sky-500/50 hover:text-sky-300"
                      >
                        ¥{preset}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="buy-amount"
                  type="number"
                  step="0.01"
                  min="1"
                  value={buyAmount}
                  onChange={(e) => setBuyAmount(e.target.value)}
                  placeholder="请输入支付宝买入金额，如 1000"
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 font-mono-num text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="buy-date" className="block text-xs font-medium text-slate-300">
                    确认净值日期
                  </label>
                  <input
                    id="buy-date"
                    type="date"
                    value={buyDate}
                    onChange={(e) => setBuyDate(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 font-mono-num text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="buy-fee" className="block text-xs font-medium text-slate-300">
                    申购费率 (%)
                  </label>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <input
                      id="buy-fee"
                      type="number"
                      step="0.01"
                      min="0"
                      max="5"
                      value={buyFeeRate}
                      onChange={(e) => setBuyFeeRate(e.target.value)}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 font-mono-num text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setBuyFeeRate(buyFeeRate === '0' ? '0.12' : '0')}
                      className="shrink-0 cursor-pointer rounded-lg border border-slate-700 px-2 py-2 text-[11px] text-slate-400 hover:text-sky-300"
                    >
                      {buyFeeRate === '0' ? '设0.12%' : '免申费'}
                    </button>
                  </div>
                </div>
              </div>

              {buyPreview ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs space-y-1">
                  <div className="flex justify-between text-slate-400">
                    <span>预计确认份额（按参考净值估算）</span>
                    <span className="font-mono-num font-semibold text-slate-100">
                      +{buyPreview.addedShares.toFixed(2)} 份
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>加仓后预计总份额 / 新摊薄成本</span>
                    <span className="font-mono-num text-sky-300">
                      {buyPreview.totalShares.toFixed(2)} 份 · 均价{' '}
                      {buyPreview.nextCostPrice.toFixed(4)}
                    </span>
                  </div>
                </div>
              ) : null}

              {error ? (
                <div className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#EF4444] py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                确认加仓买入
              </button>
            </form>
          ) : null}

          {/* ==================== Tab 2：手动卖出减仓 ==================== */}
          {tab === 'sell' ? (
            <form onSubmit={handleSellSubmit} className="space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="sell-shares" className="text-xs font-medium text-slate-300">
                    卖出份额（可用 {currentShares.toFixed(2)} 份）
                  </label>
                  <div className="flex gap-1.5">
                    {[
                      { label: '1/4', ratio: 0.25 },
                      { label: '1/3', ratio: 1 / 3 },
                      { label: '1/2', ratio: 0.5 },
                      { label: '清仓', ratio: 1 },
                    ].map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        onClick={() => setSellShares((currentShares * btn.ratio).toFixed(2))}
                        className="cursor-pointer rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300"
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="sell-shares"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={currentShares}
                  value={sellShares}
                  onChange={(e) => setSellShares(e.target.value)}
                  placeholder="输入赎回份额"
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 font-mono-num text-sm text-slate-100 focus:border-emerald-400 focus:outline-none"
                />
              </div>

              {Number(sellShares) > 0 && baseNav ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs space-y-1">
                  <div className="flex justify-between text-slate-400">
                    <span>预计赎回金额（按参考净值）</span>
                    <span className="font-mono-num font-semibold text-slate-100">
                      {formatMoney(Math.min(Number(sellShares), currentShares) * baseNav)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>卖出后剩余份额</span>
                    <span className="font-mono-num text-slate-200">
                      {Math.max(0, currentShares - Number(sellShares)).toFixed(2)} 份
                    </span>
                  </div>
                </div>
              ) : null}

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={keepWatching}
                  onChange={(e) => setKeepWatching(e.target.checked)}
                  className="h-3.5 w-3.5 accent-sky-400"
                />
                全部清仓后仍保留在「自选」列表中观察行情
              </label>

              {error ? (
                <div className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#22C55E] py-2.5 text-sm font-semibold text-slate-950 transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                确认卖出减仓
              </button>
            </form>
          ) : null}

          {/* ==================== Tab 3：自动定投计划 ==================== */}
          {tab === 'aip' ? (
            <AipPlanForm
              code={code}
              displayName={displayName}
              aipPlan={aipPlan}
              onSaveAip={onSaveAip}
              onDeleteAip={onDeleteAip}
              onDone={onClose}
            />
          ) : null}

          {/* ==================== Tab 4：直接校准总份额与成本 ==================== */}
          {tab === 'calibrate' ? (
            <form onSubmit={handleCalibrateSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setCalibMode('shares')}
                  className={`cursor-pointer rounded-lg py-1.5 font-medium ${
                    calibMode === 'shares' ? 'bg-sky-500 text-slate-950' : 'text-slate-400'
                  }`}
                >
                  按总份额校准
                </button>
                <button
                  type="button"
                  onClick={() => setCalibMode('amount')}
                  className={`cursor-pointer rounded-lg py-1.5 font-medium ${
                    calibMode === 'amount' ? 'bg-sky-500 text-slate-950' : 'text-slate-400'
                  }`}
                >
                  按当前总金额折算
                </button>
              </div>

              {calibMode === 'shares' ? (
                <div>
                  <label htmlFor="calib-shares" className="block text-xs font-medium text-slate-300">
                    最新总持有份额（填 0 转为仅自选关注）
                  </label>
                  <input
                    id="calib-shares"
                    type="number"
                    step="0.01"
                    min="0"
                    value={calibShares}
                    onChange={(e) => setCalibShares(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 font-mono-num text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor="calib-amount" className="block text-xs font-medium text-slate-300">
                    最新总持有金额（元）
                  </label>
                  <input
                    id="calib-amount"
                    type="number"
                    step="0.01"
                    min="0"
                    value={calibAmount}
                    onChange={(e) => setCalibAmount(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 font-mono-num text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label htmlFor="calib-cost" className="block text-xs font-medium text-slate-300">
                  持仓成本单价（选填）
                </label>
                <input
                  id="calib-cost"
                  type="number"
                  step="0.0001"
                  min="0"
                  value={calibCost}
                  onChange={(e) => setCalibCost(e.target.value)}
                  placeholder="例如 1.2500"
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 font-mono-num text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
                />
              </div>

              {error ? (
                <div className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-sky-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                保存持仓校准
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </div>
  );
}
