import type { MarketStatus } from './fund';

export type MarketRegion = 'A' | 'HK' | 'US';
export type SectorCategory = 'industry' | 'concept';

export interface MarketIndexQuote {
  secid: string;
  code: string;
  name: string;
  region: MarketRegion;
  price: number | null;
  prev_close: number | null;
  change: number | null;
  change_pct: number | null;
  volume: number | null;
  volume_unit: string;
  turnover: number | null;
  currency: string;
  main_net_inflow: number | null;
  main_net_ratio: number | null;
  up_count: number | null;
  down_count: number | null;
  flat_count: number | null;
}

export interface MarketSectorQuote {
  code: string;
  name: string;
  category: SectorCategory;
  change_pct: number | null;
  turnover: number | null;
  main_net_inflow: number | null;
  main_net_ratio: number | null;
  up_count: number | null;
  down_count: number | null;
  lead_stock_name: string;
  lead_stock_change_pct: number | null;
}

export interface MarketBreadthSummary {
  a_total_turnover: number | null;
  a_main_net_inflow: number | null;
  up_count: number | null;
  down_count: number | null;
  flat_count: number | null;
  sector_source: string;
}

export interface MarketOverviewResponse {
  market_status: MarketStatus;
  market_label: string;
  updated_at: string;
  summary: MarketBreadthSummary;
  indices: MarketIndexQuote[];
  industry_sectors: MarketSectorQuote[];
  concept_sectors: MarketSectorQuote[];
}
