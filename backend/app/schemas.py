from typing import Literal

from pydantic import BaseModel, Field

QuoteSource = Literal["confirmed", "official", "holdings_estimate", "nav_only"]
MarketStatus = Literal["trading", "lunch_break", "after_hours_settlement", "closed"]
StockMarket = Literal["A", "HK", "US"]
StockKlinePeriod = Literal["day", "week", "month"]
NewsChannel = Literal["eastmoney_news", "eastmoney_724", "sina_724"]


class HealthResponse(BaseModel):
    """健康检查响应"""

    status: Literal["ok"] = "ok"
    app: str
    market_status: MarketStatus
    server_time: str


class FundSearchItem(BaseModel):
    """基金搜索候选项"""

    code: str = Field(description="6 位基金代码")
    name: str = Field(description="基金简称")
    fund_type: str = Field(default="", description="基金类型")
    pinyin: str = Field(default="", description="拼音简拼")
    nav: float | None = Field(default=None, description="最新官方净值")
    nav_date: str | None = Field(default=None, description="净值日期")


class FundSearchResponse(BaseModel):
    """基金模糊搜索结果"""

    query: str
    items: list[FundSearchItem]


class FundQuote(BaseModel):
    """单只基金实时行情与估值快照"""

    code: str = Field(description="6 位基金代码")
    name: str = Field(description="基金简称")
    fund_type: str = Field(default="", description="基金类型")
    nav: float | None = Field(default=None, description="最新官方单位净值")
    nav_date: str | None = Field(default=None, description="官方净值日期 YYYY-MM-DD")
    nav_change_pct: float | None = Field(default=None, description="最新官方日涨跌幅(%)")
    estimated_nav: float | None = Field(default=None, description="盘中估算净值")
    estimated_change_pct: float | None = Field(default=None, description="盘中估算涨跌幅(%)")
    estimate_time: str | None = Field(default=None, description="估值更新时间")
    source: QuoteSource = Field(description="数据来源四态标识")
    holdings_coverage_pct: float | None = Field(
        default=None,
        description="重仓股加权估算时前十大重仓合计占净值比(%)",
    )
    holdings_report_date: str | None = Field(
        default=None,
        description="重仓股季报截止日期",
    )
    sparkline: list[float] = Field(
        default_factory=list,
        description="近 20 个交易日单位净值迷你走势点（盘中含最新估算点）",
    )


class QuotesBatchResponse(BaseModel):
    """批量基金估值响应"""

    market_status: MarketStatus
    market_label: str
    server_time: str
    today_date: str
    confirmed_count: int
    total_count: int
    quotes: list[FundQuote]


class NetWorthPoint(BaseModel):
    """历史净值走势单点"""

    date: str
    nav: float
    change_pct: float | None = None


class HoldingStock(BaseModel):
    """基金前十大重仓股明细"""

    code: str
    secid: str
    market: StockMarket
    name: str
    weight_pct: float
    price: float | None = None
    change_pct: float | None = None


class StockKlineBar(BaseModel):
    """股票单根 K 线数据（前复权）"""

    date: str
    open: float
    close: float
    high: float
    low: float
    volume: float = 0.0
    change_pct: float | None = None


class StockKlineResponse(BaseModel):
    """股票 K 线响应（支持 A 股 / 港股 / 美股日周月 K）"""

    secid: str
    code: str
    market: StockMarket
    name: str
    period: StockKlinePeriod
    source: Literal["eastmoney", "tencent"]
    bars: list[StockKlineBar] = Field(default_factory=list)


class StockIntradayPoint(BaseModel):
    """股票分时单点数据"""

    time: str
    price: float
    avg_price: float
    volume: float = 0.0
    amount: float = 0.0
    change_pct: float = 0.0


class StockMoneyFlowPoint(BaseModel):
    """盘中分时资金累计净流入单点（单位：元）"""

    time: str
    main_net: float
    super_large_net: float
    large_net: float
    medium_net: float
    small_net: float


class StockMoneyFlowSummary(BaseModel):
    """当日实时资金流入流出汇总（单位：元）"""

    available: bool = False
    currency: Literal["CNY", "HKD", "USD"] = "CNY"
    note: str = ""
    main_inflow: float = 0.0
    main_outflow: float = 0.0
    main_net: float = 0.0
    super_large_inflow: float = 0.0
    super_large_outflow: float = 0.0
    super_large_net: float = 0.0
    large_inflow: float = 0.0
    large_outflow: float = 0.0
    large_net: float = 0.0
    medium_inflow: float = 0.0
    medium_outflow: float = 0.0
    medium_net: float = 0.0
    small_inflow: float = 0.0
    small_outflow: float = 0.0
    small_net: float = 0.0
    total_inflow: float = 0.0
    total_outflow: float = 0.0


class StockIntradayResponse(BaseModel):
    """股票分时走势与实时资金流向响应"""

    secid: str
    code: str
    market: StockMarket
    name: str
    pre_close: float = 0.0
    source: Literal["eastmoney", "tencent"] = "eastmoney"
    points: list[StockIntradayPoint] = Field(default_factory=list)
    money_flow_summary: StockMoneyFlowSummary = Field(default_factory=StockMoneyFlowSummary)
    money_flow_series: list[StockMoneyFlowPoint] = Field(default_factory=list)


class FundDetail(BaseModel):
    """单只基金详情（走势 + 重仓）"""

    code: str
    name: str
    fund_type: str = ""
    nav: float | None = None
    nav_date: str | None = None
    nav_change_pct: float | None = None
    holdings_report_date: str | None = None
    holdings_coverage_pct: float | None = None
    holdings: list[HoldingStock] = Field(default_factory=list)
    history: list[NetWorthPoint] = Field(default_factory=list)


class ImportConfigResponse(BaseModel):
    """前端查询截图识别鉴权配置（绝不暴露真实密钥）"""

    server_key_configured: bool
    passcode_required: bool
    model: str
    max_files: int


class VerifyPasscodeRequest(BaseModel):
    """解锁口令校验请求"""

    passcode: str = Field(min_length=1, max_length=128)


class VerifyPasscodeResponse(BaseModel):
    """解锁口令校验响应"""

    verified: bool


class MatchedFundCandidate(BaseModel):
    """截图识别基金的代码候选项"""

    code: str
    name: str
    fund_type: str = ""
    nav: float | None = None
    nav_date: str | None = None


class ImportedFundPreview(BaseModel):
    """单只识别基金的匹配与折算预览结果"""

    raw_name: str
    matched_code: str | None = None
    matched_name: str | None = None
    match_status: Literal["matched", "ambiguous", "unmatched"]
    nav: float | None = None
    nav_date: str | None = None
    holding_amount: float | None = None
    holding_profit: float | None = None
    shares: float = 0.0
    cost_price: float | None = None
    candidates: list[MatchedFundCandidate] = Field(default_factory=list)


class ScreenshotImportResponse(BaseModel):
    """截图批量识别持仓完整响应"""

    items: list[ImportedFundPreview]
    extracted_total_amount: float | None = None
    extracted_total_profit: float | None = None
    computed_total_amount: float
    matched_count: int
    total_count: int


class StockAttributionItem(BaseModel):
    """单只重仓股对基金当日涨跌的量化贡献"""

    code: str
    secid: str
    market: StockMarket
    name: str
    weight_pct: float
    price: float | None = None
    change_pct: float | None = None
    contribution_pct: float | None = Field(
        default=None, description="估算对基金净值涨跌的贡献百分点(%)"
    )
    role: Literal["driver", "drag", "flat"] = "flat"


class RelatedNewsItem(BaseModel):
    """与基金、重仓股或当日市场相关的实时财经新闻"""

    id: str
    title: str
    summary: str = ""
    source: str = ""
    published_at: str = ""
    url: str = ""
    is_today: bool = False
    matched_tags: list[str] = Field(default_factory=list)
    channel: NewsChannel = "eastmoney_news"


class AiAnalysisSummary(BaseModel):
    """基于实时量化归因与当日新闻的 AI 深度点评"""

    headline: str = Field(description="一句话核心涨跌原因结论")
    key_drivers: list[str] = Field(default_factory=list, description="核心驱动因素拆解（2~4 条）")
    news_impact: str = Field(default="", description="结合当天新闻的催化或利空解读")
    watch_points: list[str] = Field(default_factory=list, description="后续关注要点（1~2 条）")
    model: str = ""
    generated_at: str = ""


class FundAttributionResponse(BaseModel):
    """单只基金涨跌归因分析与相关新闻响应"""

    code: str
    name: str
    fund_type: str = ""
    today_date: str
    change_pct: float | None = None
    change_label: str = ""
    theme_tags: list[str] = Field(default_factory=list)
    auto_summary: str = ""
    holdings_coverage_pct: float | None = None
    holdings_report_date: str | None = None
    top_drivers: list[StockAttributionItem] = Field(default_factory=list)
    top_drags: list[StockAttributionItem] = Field(default_factory=list)
    news: list[RelatedNewsItem] = Field(default_factory=list)
    ai_summary: AiAnalysisSummary | None = None


class DailyBriefFundItem(BaseModel):
    """今日复盘中心中的单只基金涨跌速览"""

    code: str
    name: str
    fund_type: str = ""
    change_pct: float | None = None
    change_label: str = ""
    theme_tags: list[str] = Field(default_factory=list)
    auto_reason: str = ""
    lead_stock_name: str | None = None
    lead_stock_change_pct: float | None = None
    related_news_count: int = 0


class DailyBriefResponse(BaseModel):
    """首页今日涨跌复盘中心与相关新闻推送响应"""

    today_date: str
    market_status: MarketStatus
    market_label: str
    server_time: str
    up_count: int = 0
    down_count: int = 0
    flat_count: int = 0
    avg_change_pct: float | None = None
    top_gainers: list[DailyBriefFundItem] = Field(default_factory=list)
    top_losers: list[DailyBriefFundItem] = Field(default_factory=list)
    all_funds: list[DailyBriefFundItem] = Field(default_factory=list)
    theme_news: list[RelatedNewsItem] = Field(default_factory=list)
    market_flash: list[RelatedNewsItem] = Field(default_factory=list)
    ai_summary: AiAnalysisSummary | None = None


class FundAiAnalysisRequest(BaseModel):
    """单只基金 AI 涨跌深度归因请求"""

    passcode: str | None = None


class DailyBriefAiRequest(BaseModel):
    """全组合今日复盘 AI 总结请求"""

    codes: list[str] = Field(min_length=1, max_length=50)
    passcode: str | None = None
