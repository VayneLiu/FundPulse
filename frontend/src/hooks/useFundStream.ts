import { useCallback, useEffect, useRef, useState } from 'react';
import type { FundQuote, QuotesBatchResponse, StreamState } from '../types/fund';

interface UseFundStreamResult {
  quotesMap: Map<string, FundQuote>;
  meta: Omit<QuotesBatchResponse, 'quotes'> | null;
  streamState: StreamState;
  loading: boolean;
  error: string | null;
  lastUpdatedAt: string | null;
  refreshNow: () => Promise<void>;
}

const BACKGROUND_GRACE_MS = 30_000;

export function useFundStream(codes: string[]): UseFundStreamResult {
  const codesKey = codes.join(',');
  const [quotesMap, setQuotesMap] = useState<Map<string, FundQuote>>(() => new Map());
  const [meta, setMeta] = useState<Omit<QuotesBatchResponse, 'quotes'> | null>(null);
  const [streamState, setStreamState] = useState<StreamState>('connecting');
  const [loading, setLoading] = useState<boolean>(codes.length > 0);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const bgTimerRef = useRef<number | null>(null);
  const backoffRef = useRef<number>(2000);

  const applyBatch = useCallback((batch: QuotesBatchResponse) => {
    const nextMap = new Map<string, FundQuote>();
    for (const q of batch.quotes) {
      nextMap.set(q.code, q);
    }
    setQuotesMap(nextMap);
    setMeta({
      market_status: batch.market_status,
      market_label: batch.market_label,
      server_time: batch.server_time,
      today_date: batch.today_date,
      confirmed_count: batch.confirmed_count,
      total_count: batch.total_count,
    });
    setLastUpdatedAt(batch.server_time.slice(11));
    setError(null);
    setLoading(false);
  }, []);

  const closeStream = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
  }, []);

  const fetchSnapshot = useCallback(
    async (forceRefresh = false): Promise<QuotesBatchResponse | null> => {
      if (!codesKey) {
        setQuotesMap(new Map());
        setLoading(false);
        setStreamState('sleeping');
        return null;
      }
      try {
        const refreshParam = forceRefresh ? '&refresh=true' : '';
        const resp = await fetch(
          `/api/funds/quotes?codes=${encodeURIComponent(codesKey)}${refreshParam}`,
        );
        if (!resp.ok) {
          throw new Error(`行情请求失败 (${resp.status})`);
        }
        const data = (await resp.json()) as QuotesBatchResponse;
        applyBatch(data);
        return data;
      } catch (err) {
        setLoading(false);
        setError(err instanceof Error ? err.message : '行情加载失败，请稍后重试');
        setStreamState('error');
        return null;
      }
    },
    [codesKey, applyBatch],
  );

  const openStream = useCallback(() => {
    if (!codesKey || document.visibilityState === 'hidden') return;
    closeStream();
    setStreamState('connecting');

    const es = new EventSource(`/api/funds/stream?codes=${encodeURIComponent(codesKey)}`);
    eventSourceRef.current = es;

    es.addEventListener('quotes', (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent).data) as QuotesBatchResponse;
        applyBatch(payload);
        backoffRef.current = 2000;
        setStreamState(
          payload.market_status === 'trading' || payload.market_status === 'after_hours_settlement'
            ? 'live'
            : 'sleeping',
        );
      } catch {
        // 忽略格式异常帧
      }
    });

    es.addEventListener('sleep', () => {
      closeStream();
      setStreamState('sleeping');
    });

    es.addEventListener('reconnect', () => {
      closeStream();
      reconnectTimerRef.current = window.setTimeout(() => {
        openStream();
      }, 800);
    });

    es.onerror = () => {
      closeStream();
      if (document.visibilityState === 'hidden') {
        setStreamState('paused_background');
        return;
      }
      setStreamState('error');
      const delay = Math.min(backoffRef.current, 30_000);
      backoffRef.current = Math.min(backoffRef.current * 2, 30_000);
      reconnectTimerRef.current = window.setTimeout(() => {
        openStream();
      }, delay);
    };
  }, [codesKey, applyBatch, closeStream]);

  // 初始加载：先拉快照，再仅在交易或开奖窗口开启 SSE（防呆控费护栏 1）
  useEffect(() => {
    let cancelled = false;
    if (!codesKey) {
      closeStream();
      setQuotesMap(new Map());
      setLoading(false);
      setStreamState('sleeping');
      return;
    }

    setLoading(true);
    fetchSnapshot().then((batch) => {
      if (cancelled || !batch) return;
      if (
        (batch.market_status === 'trading' || batch.market_status === 'after_hours_settlement') &&
        document.visibilityState === 'visible'
      ) {
        openStream();
      } else {
        setStreamState('sleeping');
      }
    });

    return () => {
      cancelled = true;
      closeStream();
    };
  }, [codesKey, fetchSnapshot, openStream, closeStream]);

  // 防呆控费护栏 2：切后台 30 秒自动关闭 SSE，切回前台立刻刷新并恢复
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (bgTimerRef.current !== null) window.clearTimeout(bgTimerRef.current);
        bgTimerRef.current = window.setTimeout(() => {
          if (eventSourceRef.current) {
            closeStream();
            setStreamState('paused_background');
          }
        }, BACKGROUND_GRACE_MS);
      } else {
        if (bgTimerRef.current !== null) {
          window.clearTimeout(bgTimerRef.current);
          bgTimerRef.current = null;
        }
        if (!codesKey) return;
        fetchSnapshot().then((batch) => {
          if (!batch) return;
          if (
            batch.market_status === 'trading' ||
            batch.market_status === 'after_hours_settlement'
          ) {
            if (!eventSourceRef.current) {
              openStream();
            }
          } else {
            setStreamState('sleeping');
          }
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (bgTimerRef.current !== null) window.clearTimeout(bgTimerRef.current);
    };
  }, [codesKey, closeStream, fetchSnapshot, openStream]);

  const refreshNow = useCallback(async () => {
    setLoading(true);
    const batch = await fetchSnapshot(true);
    if (
      batch &&
      (batch.market_status === 'trading' || batch.market_status === 'after_hours_settlement') &&
      !eventSourceRef.current
    ) {
      openStream();
    }
  }, [fetchSnapshot, openStream]);

  return {
    quotesMap,
    meta,
    streamState,
    loading,
    error,
    lastUpdatedAt,
    refreshNow,
  };
}
