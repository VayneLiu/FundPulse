import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { FundQuote, WatchlistItem } from '../types/fund';
import { formatNav, sharesFromAmount } from '../utils/calc';

interface FundEditModalProps {
  item: WatchlistItem | null;
  quote: FundQuote | undefined;
  onClose: () => void;
  onSave: (code: string, shares: number, costPrice: number | null) => void;
}

export function FundEditModal({ item, quote, onClose, onSave }: FundEditModalProps) {
  const [inputMode, setInputMode] = useState<'shares' | 'amount'>('shares');
  const [sharesInput, setSharesInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [costInput, setCostInput] = useState('');

  useEffect(() => {
    if (!item) return;
    setInputMode('shares');
    setSharesInput(item.shares > 0 ? String(item.shares) : '');
    const baseNav = quote?.nav ?? quote?.estimated_nav ?? null;
    setAmountInput(
      item.shares > 0 && baseNav ? (item.shares * baseNav).toFixed(2) : '',
    );
    setCostInput(item.costPrice !== null ? String(item.costPrice) : '');
  }, [item, quote]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const baseNav = quote?.nav ?? quote?.estimated_nav ?? null;
  const computedShares =
    inputMode === 'shares'
      ? Math.max(0, Number(sharesInput) || 0)
      : sharesFromAmount(Number(amountInput) || 0, quote);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedCost = Number(costInput);
    const costPrice =
      costInput.trim() !== '' && Number.isFinite(parsedCost) && parsedCost > 0
        ? Number(parsedCost.toFixed(4))
        : null;
    onSave(item.code, Number(computedShares.toFixed(2)), costPrice);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="编辑基金持仓"
        className="w-full max-w-md rounded-2xl border border-slate-700/80 bg-[#0E1223] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              {quote?.name ?? item.nameHint ?? item.code}
            </h2>
            <p className="mt-0.5 font-mono-num text-xs text-slate-400">
              {item.code} · 基准净值 {formatNav(baseNav)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 模式切换：按份额精确录入 vs 按当前持有金额快捷反推 */}
        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 p-1">
          <button
            type="button"
            onClick={() => setInputMode('shares')}
            className={`cursor-pointer rounded-md py-1.5 text-xs font-medium transition-colors ${
              inputMode === 'shares'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            按持有份额（推荐）
          </button>
          <button
            type="button"
            onClick={() => setInputMode('amount')}
            className={`cursor-pointer rounded-md py-1.5 text-xs font-medium transition-colors ${
              inputMode === 'amount'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            按持有金额自动折算
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {inputMode === 'shares' ? (
            <div>
              <label
                htmlFor="holding-shares"
                className="block text-xs font-medium text-slate-300"
              >
                持有份额（份）
              </label>
              <input
                id="holding-shares"
                type="number"
                step="0.01"
                min="0"
                value={sharesInput}
                onChange={(e) => setSharesInput(e.target.value)}
                placeholder="输入持有份额，填 0 表示仅关注"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 font-mono-num text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>
          ) : (
            <div>
              <label
                htmlFor="holding-amount"
                className="block text-xs font-medium text-slate-300"
              >
                当前持有金额（元）
              </label>
              <input
                id="holding-amount"
                type="number"
                step="0.01"
                min="0"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="例如：10000"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 font-mono-num text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
              />
              <p className="mt-1.5 text-xs text-slate-400">
                将按基准净值 {formatNav(baseNav)} 自动折算为{' '}
                <span className="font-mono-num font-semibold text-sky-300">
                  {computedShares.toFixed(2)}
                </span>{' '}
                份持久化存储，避免次日净值变动导致失真。
              </p>
            </div>
          )}

          <div>
            <label
              htmlFor="holding-cost"
              className="block text-xs font-medium text-slate-300"
            >
              持仓成本单价（选填，用于计算累计盈亏）
            </label>
            <input
              id="holding-cost"
              type="number"
              step="0.0001"
              min="0"
              value={costInput}
              onChange={(e) => setCostInput(e.target.value)}
              placeholder="例如：1.2500，留空则不计入累计盈亏"
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 font-mono-num text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="submit"
              className="cursor-pointer rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              保存持仓
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
