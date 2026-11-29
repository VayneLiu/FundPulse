import { CalendarClock, History, MinusCircle, PlusCircle } from 'lucide-react';
import type { TradeRecord } from '../types/portfolio';
import { formatMoney, formatNav } from '../utils/calc';

interface FundTradeHistoryCardProps {
  trades: TradeRecord[];
}

export function FundTradeHistoryCard({ trades }: FundTradeHistoryCardProps) {
  if (trades.length === 0) return null;

  return (
    <section className="mobile-surface rounded-2xl border border-slate-800 bg-[#0E1223] p-4 md:rounded-xl">
      <div className="flex items-center justify-between">
        <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-100">
          <History className="h-4 w-4 text-sky-400" aria-hidden="true" />
          近期交易与定投流水
        </h3>
        <span className="font-mono-num text-[11px] text-slate-500">最近 {trades.length} 笔</span>
      </div>

      <div className="mt-3 divide-y divide-slate-800/60 text-xs">
        {trades.slice(0, 10).map((tr) => {
          const isSell = tr.trade_type === 'sell';
          const isAip = tr.trade_type === 'aip';
          return (
            <div key={tr.id} className="flex items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-medium text-slate-200">
                  {isAip ? (
                    <CalendarClock className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                  ) : isSell ? (
                    <MinusCircle className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
                  ) : (
                    <PlusCircle className="h-3.5 w-3.5 text-[#EF4444]" aria-hidden="true" />
                  )}
                  <span>{isAip ? '自动定投' : isSell ? '手动卖出' : '手动加仓'}</span>
                  <span className="font-mono-num text-[11px] text-slate-500">{tr.trade_date}</span>
                </div>
                <div className="mt-0.5 font-mono-num text-[11px] text-slate-400">
                  确认净值 {formatNav(tr.nav)} · {isSell ? '-' : '+'}
                  {tr.shares.toFixed(2)} 份
                </div>
              </div>

              <div
                className={`shrink-0 font-mono-num font-semibold ${
                  isSell ? 'text-[#22C55E]' : 'text-[#EF4444]'
                }`}
              >
                {isSell ? `赎回 ${formatMoney(tr.amount)}` : `投入 ${formatMoney(tr.amount)}`}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
