export type QuoteSource = 'confirmed' | 'official' | 'holdings_estimate' | 'nav_only';

export type MarketStatus = 'trading' | 'lunch_break' | 'after_hours_settlement' | 'closed';

export type StockMarket = 'A' | 'HK' | 'US';

export type StockKlinePeriod = 'day' | 'week' | 'month';

export type StockChartTab = 'intraday' | StockKlinePeriod;

export interface StockKlineBar {
  date: string;
  open: number;
  close: number;
  high: number;
  low: number;
  volume: number;
  change_pct: number | null;
}

export interface StockKlineResponse {
  secid: string;
  code: string;
  market: StockMarket;
  name: string;
  period: StockKlinePeriod;
  source: 'eastmoney' | 'tencent';
  bars: StockKlineBar[];
}

export interface StockIntradayPoint {
  time: string;
  price: number;
  avg_price: number;
  volume: number;
  amount: number;
  change_pct: number;
}

export interface StockMoneyFlowPoint {
  time: string;
  main_net: number;
  super_large_net: number;
  large_net: number;
  medium_net: number;
  small_net: number;
}

export interface StockMoneyFlowSummary {
  available: boolean;
  currency: 'CNY' | 'HKD' | 'USD';
  note: string;
  main_inflow: number;
  main_outflow: number;
  main_net: number;
  super_large_inflow: number;
  super_large_outflow: number;
  super_large_net: number;
  large_inflow: number;
  large_outflow: number;
  large_net: number;
  medium_inflow: number;
  medium_outflow: number;
  medium_net: number;
  small_inflow: number;
  small_outflow: number;
  small_net: number;
  total_inflow: number;
  total_outflow: number;
}

export interface StockIntradayResponse {
  secid: string;
  code: string;
  market: StockMarket;
  name: string;
  pre_close: number;
  source: 'eastmoney' | 'tencent';
  points: StockIntradayPoint[];
  money_flow_summary: StockMoneyFlowSummary;
  money_flow_series: StockMoneyFlowPoint[];
}

export interface FundSearchItem {
  code: string;
  name: string;
  fund_type: string;
  pinyin: string;
  nav: number | null;
  nav_date: string | null;
}

export interface FundQuote {
  code: string;
  name: string;
  fund_type: string;
  nav: number | null;
  nav_date: string | null;
  nav_change_pct: number | null;
  estimated_nav: number | null;
  estimated_change_pct: number | null;
  estimate_time: string | null;
  source: QuoteSource;
  holdings_coverage_pct: number | null;
  holdings_report_date: string | null;
  sparkline?: number[];
}

export interface QuotesBatchResponse {
  market_status: MarketStatus;
  market_label: string;
  server_time: string;
  today_date: string;
  confirmed_count: number;
  total_count: number;
  quotes: FundQuote[];
}

export interface NetWorthPoint {
  date: string;
  nav: number;
  change_pct: number | null;
}

export interface HoldingStock {
  code: string;
  secid: string;
  market: StockMarket;
  name: string;
  weight_pct: number;
  price: number | null;
  change_pct: number | null;
}

export interface FundDetail {
  code: string;
  name: string;
  fund_type: string;
  nav: number | null;
  nav_date: string | null;
  nav_change_pct: number | null;
  holdings_report_date: string | null;
  holdings_coverage_pct: number | null;
  holdings: HoldingStock[];
  history: NetWorthPoint[];
}

export interface WatchlistItem {
  code: string;
  nameHint?: string;
  shares: number;
  costPrice: number | null;
  pinned: boolean;
  addedAt: number;
}

export type SortField = 'default' | 'change_pct' | 'today_profit' | 'holding_value' | 'total_profit';
export type SortOrder = 'desc' | 'asc';
export type FilterMode = 'all' | 'holding' | 'watching' | 'confirmed';

export type StreamState = 'connecting' | 'live' | 'sleeping' | 'paused_background' | 'error';

export interface ImportConfigResponse {
  server_key_configured: boolean;
  passcode_required: boolean;
  model: string;
  max_files: number;
}

export interface MatchedFundCandidate {
  code: string;
  name: string;
  fund_type: string;
  nav: number | null;
  nav_date: string | null;
}

export interface ImportedFundPreview {
  raw_name: string;
  matched_code: string | null;
  matched_name: string | null;
  match_status: 'matched' | 'ambiguous' | 'unmatched';
  nav: number | null;
  nav_date: string | null;
  holding_amount: number | null;
  holding_profit: number | null;
  shares: number;
  cost_price: number | null;
  candidates: MatchedFundCandidate[];
}

export interface ScreenshotImportResponse {
  items: ImportedFundPreview[];
  extracted_total_amount: number | null;
  extracted_total_profit: number | null;
  computed_total_amount: number;
  matched_count: number;
  total_count: number;
}
