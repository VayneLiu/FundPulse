import { useCallback, useEffect, useRef, useState } from 'react';
import type { MarketOverviewResponse } from '../types/market';

export interface MarketOverviewState {
  data: MarketOverviewResponse | null;
  loading: boolean;
  error: string | null;
  refresh: (force?: boolean) => void;
}

/**
 * 全球指数与 A 股板块资金流顶层常驻 Hook：
 * - 登录进入应用即静默预加载，为「持仓」页顶部指数条与「行情」Tab 共享同一份数据；
 * - 切换 Tab 不丢失已加载数据，实现 0 毫秒瞬切；
 * - 交易时段页面可见时每 30 秒静默增量刷新，不闪烁不清空旧数据。
 */
export function useMarketOverview(enabled: boolean): MarketOverviewState {
  const [data, setData] = useState<MarketOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inflightRef = useRef<AbortController | null>(null);

  const loadOverview = useCallback(async (forceRefresh: boolean) => {
    inflightRef.current?.abort();
    const controller = new AbortController();
    inflightRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const url = forceRefresh ? '/api/market/overview?refresh=true' : '/api/market/overview';
      const resp = await fetch(url, { signal: controller.signal });
      if (!resp.ok) {
        throw new Error(`行情数据加载失败 (${resp.status})`);
      }
      const payload = (await resp.json()) as MarketOverviewResponse;
      setData(payload);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError(err instanceof Error ? err.message : '行情数据加载失败');
      }
    } finally {
      if (inflightRef.current === controller) {
        inflightRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  // 启用时立即预加载一次（利用服务端缓存，毫秒级返回）
  useEffect(() => {
    if (!enabled) return;
    void loadOverview(false);
    return () => {
      inflightRef.current?.abort();
      inflightRef.current = null;
    };
  }, [enabled, loadOverview]);

  // 交易时段在页面可见时每 30 秒静默刷新一次
  useEffect(() => {
    if (!enabled || data?.market_status !== 'trading') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadOverview(false);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [enabled, data?.market_status, loadOverview]);

  const refresh = useCallback(
    (force = true) => {
      void loadOverview(force);
    },
    [loadOverview],
  );

  return { data, loading, error, refresh };
}
