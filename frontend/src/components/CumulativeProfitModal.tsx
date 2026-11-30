import { useEffect, useState } from 'react';
import { Calculator, Loader2, RotateCcw, X } from 'lucide-react';
import { formatMoney, trendTextClass } from '../utils/calc';

interface CumulativeProfitModalProps {
  open: boolean;
  /** 当前在持基金的持仓收益总和 */
  holdingProfit: number | null;
  /** 当前保存的历史已实现盈亏（未设置时为 null） */
  realizedProfit: number | null;
  onClose: () => void;
  onSave: (realizedProfit: number | null) => Promise<void>;
}

type InputMode = 'cumulative' | 'realized';

/**
 * 累计收益初始值设置 / 校准弹窗：
 * 支持直接输入账户真实累计收益（自动反推历史已实现盈亏），或直接维护历史已实现盈亏金额。
 */
export function CumulativeProfitModal({
  open,
  holdingProfit,
  realizedProfit,
  onClose,
  onSave,
}: CumulativeProfitModalProps) {
  const baseHolding = holdingProfit ?? 0;
  const [mode, setMode] = useState<InputMode>('cumulative');
  const [inputText, setInputText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode('cumulative');
    setError(null);
    if (realizedProfit !== null) {
      const currentCumulative = Number((baseHolding + realizedProfit).toFixed(2));
      setInputText(String(currentCumulative));
    } else {
      setInputText('');
    }
  }, [open, baseHolding, realizedProfit]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const switchMode = (nextMode: InputMode) => {
    if (nextMode === mode) return;
    const parsed = Number(inputText.trim());
    if (inputText.trim() !== '' && Number.isFinite(parsed)) {
      if (nextMode === 'realized') {
        // 从「累计收益」切换到「已实现盈亏」
        setInputText(String(Number((parsed - baseHolding).toFixed(2))));
      } else {
        // 从「已实现盈亏」切换到「累计收益」
        setInputText(String(Number((baseHolding + parsed).toFixed(2))));
      }
    } else if (realizedProfit !== null) {
      setInputText(
        nextMode === 'realized'
          ? String(Number(realizedProfit.toFixed(2)))
          : String(Number((baseHolding + realizedProfit).toFixed(2))),
      );
    }
    setMode(nextMode);
    setError(null);
  };

  const trimmed = inputText.trim();
  const parsedVal = trimmed === '' ? null : Number(trimmed);
  const isValidNumber = parsedVal !== null && Number.isFinite(parsedVal);

  const previewRealized = isValidNumber
    ? mode === 'cumulative'
      ? Number((parsedVal - baseHolding).toFixed(2))
      : Number(parsedVal.toFixed(2))
    : null;
  const previewCumulative = isValidNumber
    ? mode === 'cumulative'
      ? Number(parsedVal.toFixed(2))
      : Number((baseHolding + parsedVal).toFixed(2))
    : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidNumber || previewRealized === null) {
      setError('请输入有效的金额数字（支持负数，例如 -18500 或 12680.5）');
      return;
    }
    if (Math.abs(previewRealized) > 1e10) {
      setError('金额超出允许范围，请核对后重新输入');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave(previewRealized);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '重置失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/75 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cumulative-profit-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-2xl border border-slate-800 bg-[#0E1223] p-5 shadow-2xl sm:rounded-2xl"
      >
        {/* 标题栏 */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/12 text-sky-400">
              <Calculator className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="cumulative-profit-modal-title"
                className="text-base font-semibold text-slate-50"
              >
                {realizedProfit !== null ? '校准累计收益' : '设置累计收益初始值'}
              </h2>
              <p className="text-[11px] text-slate-400">
                累计收益 = 当前持仓收益 + 历史已实现盈亏
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="关闭弹窗"
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-slate-200 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 当前持仓收益参考条 */}
        <div className="mt-4 flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-900/60 px-3.5 py-2.5 text-xs">
          <span className="text-slate-400">当前在持基金持仓收益</span>
          <span className={`font-mono-num text-sm font-semibold ${trendTextClass(holdingProfit)}`}>
            {holdingProfit !== null ? formatMoney(holdingProfit, true) : '¥0.00'}
          </span>
        </div>

        {/* 双模式切换 */}
        <div className="mt-3.5 grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-900/70 p-1 text-xs">
          <button
            type="button"
            onClick={() => switchMode('cumulative')}
            className={`cursor-pointer rounded-lg py-1.5 font-medium transition-colors ${
              mode === 'cumulative'
                ? 'bg-sky-500/20 text-sky-300 shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            直接填累计收益
          </button>
          <button
            type="button"
            onClick={() => switchMode('realized')}
            className={`cursor-pointer rounded-lg py-1.5 font-medium transition-colors ${
              mode === 'realized'
                ? 'bg-sky-500/20 text-sky-300 shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            填历史已实现盈亏
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
          <div>
            <label
              htmlFor="cumulative-profit-input"
              className="block text-xs font-medium text-slate-300"
            >
              {mode === 'cumulative'
                ? '当前账户真实累计收益（元，亏损填负数）'
                : '过往已卖出落袋盈亏（元，亏损填负数）'}
            </label>
            <div className="relative mt-1.5">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm text-slate-500">
                ¥
              </span>
              <input
                id="cumulative-profit-input"
                type="text"
                inputMode="decimal"
                autoFocus
                value={inputText}
                onChange={(e) => {
                  setInputText(e.target.value);
                  setError(null);
                }}
                placeholder={
                  mode === 'cumulative' ? '例如 -21500.00 或 12800.50' : '例如 12476.29 或 -3500'
                }
                className="w-full rounded-xl border border-slate-700/80 bg-slate-900/80 py-2.5 pl-7 pr-3 font-mono-num text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>

          {/* 实时换算预览 */}
          {previewRealized !== null && previewCumulative !== null ? (
            <div className="space-y-1.5 rounded-xl border border-slate-800/80 bg-slate-900/50 px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">
                  {mode === 'cumulative' ? '自动反推历史已实现盈亏' : '换算后账户累计收益'}
                </span>
                <span
                  className={`font-mono-num font-semibold ${trendTextClass(
                    mode === 'cumulative' ? previewRealized : previewCumulative,
                  )}`}
                >
                  {formatMoney(
                    mode === 'cumulative' ? previewRealized : previewCumulative,
                    true,
                  )}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500">
                保存后，累计收益将随每日持仓波动自动更新；后续在应用内记录「卖出减仓」时也会自动累加本次落袋盈亏。
              </p>
            </div>
          ) : (
            <p className="text-[11px] leading-relaxed text-slate-500">
              {mode === 'cumulative'
                ? '对照支付宝/天天基金等平台的「累计收益」填入即可，系统会自动记录差额作为历史已实现盈亏并同步至云端。'
                : '填入过往已清仓或已减仓部分累计落袋的盈亏总额，系统将自动与当前持仓收益相加展示累计收益。'}
            </p>
          )}

          {error ? (
            <p role="alert" className="text-xs text-red-400">
              {error}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-2 pt-1">
            {realizedProfit !== null ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleReset()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-700/80 px-3 py-2 text-xs font-medium text-slate-400 transition-colors hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                清空重置
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="cursor-pointer rounded-xl border border-slate-700/80 px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800/70 disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving || !isValidNumber}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                保存至云端
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
