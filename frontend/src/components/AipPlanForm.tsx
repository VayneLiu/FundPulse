import { useEffect, useState } from 'react';
import { AlertCircle, Loader2, Trash2 } from 'lucide-react';
import type { AipFrequency, AipPlan, AipPlanUpsertInput } from '../types/portfolio';
import { formatMoney } from '../utils/calc';

const WEEKDAY_LABELS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
];

function localTodayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

interface AipPlanFormProps {
  code: string;
  displayName: string;
  aipPlan: AipPlan | undefined;
  onSaveAip: (input: AipPlanUpsertInput) => Promise<void>;
  onDeleteAip: (code: string) => Promise<void>;
  onDone: () => void;
}

export function AipPlanForm({
  code,
  displayName,
  aipPlan,
  onSaveAip,
  onDeleteAip,
  onDone,
}: AipPlanFormProps) {
  const [aipAmount, setAipAmount] = useState('200');
  const [aipFreq, setAipFreq] = useState<AipFrequency>('daily');
  const [aipWeekday, setAipWeekday] = useState(1);
  const [aipDom, setAipDom] = useState(1);
  const [aipFeeRate, setAipFeeRate] = useState('0');
  const [aipStartDate, setAipStartDate] = useState(localTodayStr);
  const [aipEnabled, setAipEnabled] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (aipPlan) {
      setAipAmount(String(aipPlan.amount));
      setAipFreq(aipPlan.frequency);
      setAipWeekday(aipPlan.day_of_week);
      setAipDom(aipPlan.day_of_month);
      setAipFeeRate(String(aipPlan.fee_rate_pct));
      setAipStartDate(aipPlan.start_date);
      setAipEnabled(aipPlan.enabled);
    } else {
      setAipAmount('200');
      setAipFreq('daily');
      setAipWeekday(1);
      setAipDom(1);
      setAipFeeRate('0');
      setAipStartDate(localTodayStr());
      setAipEnabled(true);
    }
  }, [code, aipPlan]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(aipAmount);
    if (!amt || amt <= 0) {
      setError('请输入大于 0 的每期定投金额');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSaveAip({
        code,
        name_hint: displayName,
        amount: amt,
        frequency: aipFreq,
        day_of_week: aipWeekday,
        day_of_month: aipDom,
        fee_rate_pct: Math.max(0, Number(aipFeeRate) || 0),
        enabled: aipEnabled,
        start_date: aipStartDate || undefined,
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存定投计划失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteClick = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onDeleteAip(code);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : '终止定投失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {aipPlan ? (
        <div className="flex items-center justify-between rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-xs">
          <div>
            <div className="font-semibold text-sky-300">
              {aipPlan.enabled ? '定投运行中' : '定投已暂停'} · 已投 {aipPlan.executed_count} 期
            </div>
            <div className="mt-0.5 font-mono-num text-[11px] text-slate-400">
              累计投入 {formatMoney(aipPlan.total_invested)}
              {aipPlan.last_executed_date ? ` · 最近扣款 ${aipPlan.last_executed_date}` : ''}
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={handleDeleteClick}
            title="终止并删除该定投计划"
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-medium text-red-300 hover:bg-red-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
            终止
          </button>
        </div>
      ) : null}

      <div>
        <div className="flex items-center justify-between">
          <label htmlFor="aip-amount" className="text-xs font-medium text-slate-300">
            每期定投金额（元）
          </label>
          <div className="flex gap-1.5">
            {[100, 200, 500, 1000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAipAmount(String(preset))}
                className="cursor-pointer rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono-num text-[11px] text-slate-300 hover:border-sky-500/50 hover:text-sky-300"
              >
                ¥{preset}
              </button>
            ))}
          </div>
        </div>
        <input
          id="aip-amount"
          type="number"
          step="1"
          min="1"
          value={aipAmount}
          onChange={(e) => setAipAmount(e.target.value)}
          className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 font-mono-num text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
        />
      </div>

      <div>
        <span className="block text-xs font-medium text-slate-300">定投扣款周期</span>
        <div className="mt-1.5 grid grid-cols-3 gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-1 text-xs">
          {(
            [
              { id: 'daily', label: '每交易日' },
              { id: 'weekly', label: '每周' },
              { id: 'monthly', label: '每月' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setAipFreq(f.id)}
              className={`cursor-pointer rounded-lg py-1.5 font-medium transition-colors ${
                aipFreq === f.id
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {aipFreq === 'weekly' ? (
        <div>
          <label htmlFor="aip-weekday" className="block text-xs font-medium text-slate-300">
            每周扣款日
          </label>
          <select
            id="aip-weekday"
            value={aipWeekday}
            onChange={(e) => setAipWeekday(Number(e.target.value))}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            {WEEKDAY_LABELS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}（遇休市顺延至下一交易日）
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {aipFreq === 'monthly' ? (
        <div>
          <label htmlFor="aip-dom" className="block text-xs font-medium text-slate-300">
            每月扣款日（1~28 号）
          </label>
          <input
            id="aip-dom"
            type="number"
            min="1"
            max="28"
            value={aipDom}
            onChange={(e) => setAipDom(Math.max(1, Math.min(28, Number(e.target.value) || 1)))}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 font-mono-num text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="aip-start" className="block text-xs font-medium text-slate-300">
            开始日期
          </label>
          <input
            id="aip-start"
            type="date"
            value={aipStartDate}
            onChange={(e) => setAipStartDate(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 font-mono-num text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="aip-fee" className="block text-xs font-medium text-slate-300">
            申购费率 (%)
          </label>
          <input
            id="aip-fee"
            type="number"
            step="0.01"
            min="0"
            max="5"
            value={aipFeeRate}
            onChange={(e) => setAipFeeRate(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 font-mono-num text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
        </div>
      </div>

      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5 text-xs text-slate-200">
        <span>启用自动定投结算</span>
        <input
          type="checkbox"
          checked={aipEnabled}
          onChange={(e) => setAipEnabled(e.target.checked)}
          className="h-4 w-4 accent-sky-400"
        />
      </label>

      <p className="text-[11px] leading-relaxed text-slate-500">
        对齐支付宝定投规则：周末及法定节假日休市不扣款（每周/每月遇休市自动顺延至下一交易日），按对应交易日正式单位净值自动折算份额并更新均价。
      </p>

      {error ? (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-sky-500 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:opacity-50"
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {aipPlan ? '保存定投修改' : '开启自动定投'}
      </button>
    </form>
  );
}
