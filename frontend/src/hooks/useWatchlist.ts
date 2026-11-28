import { useCallback, useEffect, useState } from 'react';
import type { WatchlistItem } from '../types/fund';
import { decodeWatchlistFromHash } from '../utils/syncCodec';

const STORAGE_KEY = 'fundpulse:watchlist:v1';

/**
 * 首次访问默认展示 4 只覆盖全品类的代表性基金：
 * - 161725 招商中证白酒指数（官方实时估值代表）
 * - 110022 易方达消费行业股票（A股主动权益 + 重仓股估算代表）
 * - 000171 易方达裕丰回报债券（债券/固收+代表）
 * - 270042 广发纳斯达克100ETF联接（QDII 海外代表）
 */
export const DEFAULT_WATCHLIST: WatchlistItem[] = [
  {
    code: '161725',
    nameHint: '招商中证白酒指数(LOF)A',
    shares: 10000,
    costPrice: 0.56,
    pinned: true,
    addedAt: 1700000001000,
  },
  {
    code: '110022',
    nameHint: '易方达消费行业股票',
    shares: 3000,
    costPrice: 2.85,
    pinned: false,
    addedAt: 1700000002000,
  },
  {
    code: '000171',
    nameHint: '易方达裕丰回报债券A',
    shares: 5000,
    costPrice: 1.55,
    pinned: false,
    addedAt: 1700000003000,
  },
  {
    code: '270042',
    nameHint: '广发纳斯达克100ETF联接人民币(QDII)A',
    shares: 1500,
    costPrice: 6.8,
    pinned: false,
    addedAt: 1700000004000,
  },
];

function loadInitialWatchlist(): WatchlistItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_WATCHLIST;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_WATCHLIST;
    return parsed.filter(
      (item): item is WatchlistItem =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as WatchlistItem).code === 'string' &&
        /^\d{6}$/.test((item as WatchlistItem).code),
    );
  } catch {
    return DEFAULT_WATCHLIST;
  }
}

export function useWatchlist() {
  const [items, setItems] = useState<WatchlistItem[]>(loadInitialWatchlist);
  const [pendingHashImport, setPendingHashImport] = useState<WatchlistItem[] | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // 隐私模式下忽略存储写入失败
    }
  }, [items]);

  // 监听首次加载或扫码打开的 URL Hash 同步参数
  useEffect(() => {
    const checkHash = () => {
      const decoded = decodeWatchlistFromHash(window.location.hash);
      if (decoded && decoded.length > 0) {
        setPendingHashImport(decoded);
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

  const addFund = useCallback(
    (code: string, nameHint?: string, shares = 0, costPrice: number | null = null) => {
      setItems((prev) => {
        if (prev.some((x) => x.code === code)) return prev;
        return [
          {
            code,
            nameHint,
            shares,
            costPrice,
            pinned: false,
            addedAt: Date.now(),
          },
          ...prev,
        ];
      });
    },
    [],
  );

  const removeFund = useCallback((code: string) => {
    setItems((prev) => prev.filter((x) => x.code !== code));
  }, []);

  const updateHolding = useCallback((code: string, shares: number, costPrice: number | null) => {
    setItems((prev) =>
      prev.map((x) => (x.code === code ? { ...x, shares, costPrice } : x)),
    );
  }, []);

  const togglePin = useCallback((code: string) => {
    setItems((prev) =>
      prev.map((x) => (x.code === code ? { ...x, pinned: !x.pinned } : x)),
    );
  }, []);

  const importFunds = useCallback(
    (incoming: WatchlistItem[], mode: 'merge' | 'replace' | 'replace_holdings') => {
      setItems((prev) => {
        if (mode === 'replace') {
          return incoming;
        }
        if (mode === 'replace_holdings') {
          // 仅覆盖持仓基金，保留原有的未持有自选观察基金（避免重传持仓截图冲掉观察池）
          const incomingCodes = new Set(incoming.map((x) => x.code));
          const preservedWatching = prev.filter(
            (x) => x.shares <= 0 && !incomingCodes.has(x.code),
          );
          return [...incoming, ...preservedWatching];
        }
        const map = new Map<string, WatchlistItem>();
        for (const item of prev) {
          map.set(item.code, item);
        }
        for (const item of incoming) {
          map.set(item.code, item);
        }
        return Array.from(map.values());
      });
    },
    [],
  );

  return {
    items,
    addFund,
    removeFund,
    updateHolding,
    togglePin,
    importFunds,
    pendingHashImport,
    clearPendingHashImport,
  };
}
