import { useCallback, useEffect, useRef, useState } from 'react';
import type { MarketOverviewResponse } from '../types/market';

/**
 * 全球指数与 A 股板块资金流数据 Hook：
 * 仅在视图激活时加载，交易时段每 30 秒自动刷新，切走自动停止避免额外开销。
 */
export function useMarketOverview(active: boolean, externalRefreshTick = 0) {
  const [data, setData] = useState<MarketOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastExternalTickRef = useRef(externalRefreshTick);

  const loadOverview = useCallback(async (forceRefresh: boolean, signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const url = forceRefresh ? '/api/market/overview?refresh=true' : '/api/market/overview';
      const resp = await fetch(url, { signal });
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
      setLoading(false);
    }
  }, []);

  // 视图激活或外部刷新按钮点击时拉取最新行情
  useEffect(() => {
    if (!active) return;
    const isManualTrigger = externalRefreshTick !== lastExternalTickRef.current;
    lastExternalTickRef.current = externalRefreshTick;

    const controller = new AbortController();
    void loadOverview(isManualTrigger, controller.signal);
    return () => controller.abort();
  }, [active, externalRefreshTick, loadOverview]);

  // 交易时段在当前页面停留时每 30 秒自动刷新
  useEffect(() => {
    if (!active || data?.market_status !== 'trading') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadOverview(false);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [active, data?.market_status, loadOverview]);

  const refresh = useCallback(() => {
    void loadOverview(true);
  }, [loadOverview]);

  return { data, loading, error, refresh };
}
