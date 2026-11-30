export type AipFrequency = 'daily' | 'weekly' | 'monthly';
export type TradeType = 'buy' | 'sell' | 'aip';

export interface UserProfile {
  username: string;
  display_name: string;
  created_at: string;
}

export interface AuthResponse {
  token: string;
  expires_at: string;
  user: UserProfile;
}

export interface AuthConfigResponse {
  invite_code_required: boolean;
  storage_mode: 'firestore' | 'local';
}

export interface PortfolioHoldingDto {
  code: string;
  name_hint: string;
  shares: number;
  cost_price: number | null;
  pinned: boolean;
  added_at: number;
}

export interface AipPlan {
  code: string;
  name_hint: string;
  amount: number;
  frequency: AipFrequency;
  day_of_week: number;
  day_of_month: number;
  fee_rate_pct: number;
  enabled: boolean;
  start_date: string;
  last_executed_date: string | null;
  total_invested: number;
  executed_count: number;
  created_at: string;
}

export interface AipPlanUpsertInput {
  code: string;
  name_hint?: string;
  amount: number;
  frequency: AipFrequency;
  day_of_week: number;
  day_of_month: number;
  fee_rate_pct: number;
  enabled: boolean;
  start_date?: string;
}

export interface ManualBuyInput {
  code: string;
  name_hint?: string;
  amount: number;
  trade_date?: string;
  fee_rate_pct?: number;
  nav_override?: number;
}

export interface ManualSellInput {
  code: string;
  shares: number;
  trade_date?: string;
  nav_override?: number;
  keep_watching?: boolean;
}

export interface TradeRecord {
  id: string;
  code: string;
  name_hint: string;
  trade_type: TradeType;
  trade_date: string;
  amount: number;
  shares: number;
  nav: number;
  fee_amount: number;
  note: string;
  created_at: string;
}

export interface PortfolioStateResponse {
  user: UserProfile;
  storage_mode: 'firestore' | 'local';
  holdings: PortfolioHoldingDto[];
  aip_plans: AipPlan[];
  recent_trades: TradeRecord[];
  newly_settled_aip_count: number;
  realized_profit: number | null;
}
