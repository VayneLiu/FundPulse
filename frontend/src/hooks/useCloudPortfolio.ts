import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WatchlistItem } from '../types/fund';
import type {
  AipPlan,
  AipPlanUpsertInput,
  ManualBuyInput,
  ManualSellInput,
  PortfolioHoldingDto,
  PortfolioStateResponse,
  TradeRecord,
} from '../types/portfolio';
import { authFetch, readApiError } from '../utils/apiClient';
import { STORAGE_KEYS, safeGetStorage, safeSetStorage } from '../utils/storage';

function dtoToItem(dto: PortfolioHoldingDto): WatchlistItem {
  return {
    code: dto.code,
    nameHint: dto.name_hint || undefined,
    shares: dto.shares,
    costPrice: dto.cost_price,
    pinned: dto.pinned,
    addedAt: dto.added_at,
  };
}

function itemToDto(item: WatchlistItem): PortfolioHoldingDto {
  return {
    code: item.code,
    name_hint: item.nameHint ?? '',
    shares: item.shares,
    cost_price: item.costPrice,
    pinned: item.pinned,
    added_at: item.addedAt,
  };
}

function readLegacyLocalWatchlist(username: string): WatchlistItem[] | null {
  const migratedFlag = safeGetStorage(`${STORAGE_KEYS.LEGACY_MIGRATED_PREFIX}${username}`);
  if (migratedFlag === '1') return null;

  try {
    const raw = safeGetStorage(STORAGE_KEYS.WATCHLIST);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const valid = parsed.filter(
      (x): x is WatchlistItem =>
        Boolean(x) &&
        typeof x === 'object' &&
        typeof (x as WatchlistItem).code === 'string' &&
        /^\d{6}$/.test((x as WatchlistItem).code),
    );
    return valid.length > 0 ? valid : null;
  } catch {
    return null;
  }
}

export function useCloudPortfolio(
  username: string | null,
  onAipSettled?: (count: number) => void,
) {
  const [items, setItems] = useState<WatchlistItem[]>([]);
  const [aipPlans, setAipPlans] = useState<AipPlan[]>([]);
  const [recentTrades, setRecentTrades] = useState<TradeRecord[]>([]);
  const [realizedProfit, setRealizedProfit] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [legacyLocalItems, setLegacyLocalItems] = useState<WatchlistItem[] | null>(null);

  const aipMap = useMemo(() => new Map(aipPlans.map((p) => [p.code, p])), [aipPlans]);

  const applyServerState = useCallback(
    (state: PortfolioStateResponse) => {
      setItems(state.holdings.map(dtoToItem));
      setAipPlans(state.aip_plans);
      setRecentTrades(state.recent_trades);
      setRealizedProfit(
        typeof state.realized_profit === 'number' && Number.isFinite(state.realized_profit)
          ? state.realized_profit
          : null,
      );
      if (state.newly_settled_aip_count > 0 && onAipSettled) {
        onAipSettled(state.newly_settled_aip_count);
      }
      if (state.holdings.length === 0 && username) {
        setLegacyLocalItems(readLegacyLocalWatchlist(username));
      } else {
        setLegacyLocalItems(null);
      }
    },
    [username, onAipSettled],
  );

  const refreshPortfolio = useCallback(async () => {
    if (!username) {
      setItems([]);
      setAipPlans([]);
      setRecentTrades([]);
      setRealizedProfit(null);
      return;
    }
    setLoading(true);
    try {
      const resp = await authFetch('/api/portfolio');
      if (!resp.ok) {
        throw new Error(await readApiError(resp, '加载云端持仓失败'));
      }
      const data = (await resp.json()) as PortfolioStateResponse;
      applyServerState(data);
    } finally {
      setLoading(false);
    }
  }, [username, applyServerState]);

  useEffect(() => {
    void refreshPortfolio();
  }, [refreshPortfolio]);

  const addFund = useCallback(
    async (code: string, nameHint?: string, shares = 0, costPrice: number | null = null) => {
      const resp = await authFetch('/api/portfolio/holdings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          name_hint: nameHint ?? '',
          shares,
          cost_price: costPrice,
        }),
      });
      if (!resp.ok) throw new Error(await readApiError(resp, '添加基金失败'));
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [applyServerState],
  );

  const updateHolding = useCallback(
    async (code: string, shares: number, costPrice: number | null) => {
      const existing = items.find((x) => x.code === code);
      const resp = await authFetch('/api/portfolio/holdings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          name_hint: existing?.nameHint ?? '',
          shares,
          cost_price: costPrice,
          pinned: existing?.pinned,
        }),
      });
      if (!resp.ok) throw new Error(await readApiError(resp, '保存持仓失败'));
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [items, applyServerState],
  );

  const togglePin = useCallback(
    async (code: string) => {
      const existing = items.find((x) => x.code === code);
      if (!existing) return;
      const resp = await authFetch(`/api/portfolio/holdings/${code}/pin`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned: !existing.pinned }),
      });
      if (!resp.ok) throw new Error(await readApiError(resp, '更新置顶状态失败'));
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [items, applyServerState],
  );

  const removeFund = useCallback(
    async (code: string) => {
      const resp = await authFetch(`/api/portfolio/holdings/${code}`, { method: 'DELETE' });
      if (!resp.ok) throw new Error(await readApiError(resp, '移除基金失败'));
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [applyServerState],
  );

  const importFunds = useCallback(
    async (incoming: WatchlistItem[], mode: 'merge' | 'replace' | 'replace_holdings') => {
      const resp = await authFetch('/api/portfolio/holdings/batch-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: incoming.map(itemToDto),
          mode,
        }),
      });
      if (!resp.ok) throw new Error(await readApiError(resp, '批量导入持仓失败'));
      if (username) {
        safeSetStorage(`${STORAGE_KEYS.LEGACY_MIGRATED_PREFIX}${username}`, '1');
      }
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [username, applyServerState],
  );

  const dismissLegacyMigration = useCallback(() => {
    if (username) {
      safeSetStorage(`${STORAGE_KEYS.LEGACY_MIGRATED_PREFIX}${username}`, '1');
    }
    setLegacyLocalItems(null);
  }, [username]);

  const buyFund = useCallback(
    async (input: ManualBuyInput) => {
      const resp = await authFetch('/api/portfolio/trades/buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!resp.ok) throw new Error(await readApiError(resp, '加仓买入失败'));
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [applyServerState],
  );

  const sellFund = useCallback(
    async (input: ManualSellInput) => {
      const resp = await authFetch('/api/portfolio/trades/sell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!resp.ok) throw new Error(await readApiError(resp, '卖出减仓失败'));
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [applyServerState],
  );

  const saveAipPlan = useCallback(
    async (input: AipPlanUpsertInput) => {
      const resp = await authFetch('/api/portfolio/aip', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!resp.ok) throw new Error(await readApiError(resp, '保存定投计划失败'));
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [applyServerState],
  );

  const deleteAipPlan = useCallback(
    async (code: string) => {
      const resp = await authFetch(`/api/portfolio/aip/${code}`, { method: 'DELETE' });
      if (!resp.ok) throw new Error(await readApiError(resp, '取消定投计划失败'));
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [applyServerState],
  );

  const updateRealizedProfit = useCallback(
    async (value: number | null) => {
      const resp = await authFetch('/api/portfolio/realized-profit', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ realized_profit: value }),
      });
      if (!resp.ok) throw new Error(await readApiError(resp, '保存累计收益校准失败'));
      applyServerState((await resp.json()) as PortfolioStateResponse);
    },
    [applyServerState],
  );

  return {
    items,
    aipPlans,
    aipMap,
    recentTrades,
    realizedProfit,
    portfolioLoading: loading,
    legacyLocalItems,
    dismissLegacyMigration,
    refreshPortfolio,
    addFund,
    updateHolding,
    togglePin,
    removeFund,
    importFunds,
    buyFund,
    sellFund,
    saveAipPlan,
    deleteAipPlan,
    updateRealizedProfit,
  };
}
