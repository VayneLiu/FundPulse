from typing import Literal

from pydantic import BaseModel, Field

from backend.app.schemas import MarketStatus

MarketRegion = Literal["A", "HK", "US"]
SectorCategory = Literal["industry", "concept"]


class MarketIndexQuote(BaseModel):
    """全球核心市场指数实时行情、成交量/额与主力资金流"""

    secid: str = Field(description="东方财富统一代码，如 1.000001 / 100.HSI / 100.NDX")
    code: str = Field(description="指数代码")
    name: str = Field(description="指数名称")
    region: MarketRegion = Field(description="所属市场：A=A股, HK=港股, US=美股")
    price: float | None = Field(default=None, description="最新点位")
    prev_close: float | None = Field(default=None, description="昨收点位")
    change: float | None = Field(default=None, description="涨跌点数")
    change_pct: float | None = Field(default=None, description="涨跌幅（%）")
    volume: float | None = Field(default=None, description="成交量（A股为手，美股为股）")
    volume_unit: str = Field(default="手", description="成交量单位")
    turnover: float | None = Field(default=None, description="成交额（元或港元）")
    currency: str = Field(default="CNY", description="计价币种：CNY / HKD / USD")
    main_net_inflow: float | None = Field(default=None, description="主力资金净流入（元）")
    main_net_ratio: float | None = Field(default=None, description="主力净流入占比（%）")
    up_count: int | None = Field(default=None, description="成分上涨家数")
    down_count: int | None = Field(default=None, description="成分下跌家数")
    flat_count: int | None = Field(default=None, description="成分平盘家数")


class MarketSectorQuote(BaseModel):
    """A 股行业或概念板块实时涨跌幅与主力资金流向"""

    code: str = Field(description="板块代码")
    name: str = Field(description="板块名称")
    category: SectorCategory = Field(description="板块分类：industry=行业, concept=概念")
    change_pct: float | None = Field(default=None, description="板块涨跌幅（%）")
    turnover: float | None = Field(default=None, description="板块成交额（元）")
    main_net_inflow: float | None = Field(default=None, description="主力资金净流入（元）")
    main_net_ratio: float | None = Field(default=None, description="主力净流入占比（%）")
    up_count: int | None = Field(default=None, description="板块内上涨家数")
    down_count: int | None = Field(default=None, description="板块内下跌家数")
    lead_stock_name: str = Field(default="", description="领涨股名称")
    lead_stock_change_pct: float | None = Field(default=None, description="领涨股涨跌幅（%）")


class MarketBreadthSummary(BaseModel):
    """A 股全市场量能与资金总览"""

    a_total_turnover: float | None = Field(default=None, description="A股两市合计成交额（元）")
    a_main_net_inflow: float | None = Field(default=None, description="A股两市主力净流入（元）")
    up_count: int | None = Field(default=None, description="两市上涨家数")
    down_count: int | None = Field(default=None, description="两市下跌家数")
    flat_count: int | None = Field(default=None, description="两市平盘家数")
    sector_source: str = Field(default="", description="板块资金流数据来源说明")


class MarketOverviewResponse(BaseModel):
    """全球核心指数与 A 股板块资金流全景响应"""

    market_status: MarketStatus
    market_label: str
    updated_at: str
    summary: MarketBreadthSummary
    indices: list[MarketIndexQuote] = Field(default_factory=list)
    industry_sectors: list[MarketSectorQuote] = Field(default_factory=list)
    concept_sectors: list[MarketSectorQuote] = Field(default_factory=list)
