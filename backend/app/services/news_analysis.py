import asyncio
import hashlib
import re

import httpx
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from backend.app.config import settings
from backend.app.schemas import (
    AiAnalysisSummary,
    DailyBriefFundItem,
    DailyBriefResponse,
    FundAttributionResponse,
    FundDetail,
    FundQuote,
    HoldingStock,
    RelatedNewsItem,
    StockAttributionItem,
)
from backend.app.services.cache import AsyncTTLCache
from backend.app.services.fund_provider import FundProvider
from backend.app.services.market_clock import (
    get_market_label,
    get_market_status,
    is_intraday_session_active,
    latest_expected_nav_date,
    now_shanghai,
)
from backend.app.services.news_fetcher import (
    fetch_eastmoney_keyword_news,
    fetch_market_flash_news,
    match_flash_for_fund,
    merge_and_dedupe_news,
)

# 保留向后兼容导出，方便已有测试直接引用
__all__ = [
    "analyze_fund",
    "build_daily_brief",
    "compute_stock_attributions",
    "extract_fund_themes",
    "fetch_eastmoney_keyword_news",
    "fetch_market_flash_news",
    "generate_daily_brief_ai_summary",
    "generate_fund_ai_summary",
]

# 基金主题词识别规则：(匹配关键词列表, 标准化主题标签, 新闻搜索关键词)
THEME_RULES: list[tuple[tuple[str, ...], str, str]] = [
    (("白酒", "中证酒", "酿酒"), "白酒", "白酒"),
    (("半导体", "芯片", "集成电路", "科创芯片"), "半导体", "半导体"),
    (("人工智能", "AI", "算力", "光模块", "CPO", "通信", "云计算"), "AI算力", "人工智能"),
    (("机器人", "人形机器人", "智能制造"), "机器人", "机器人"),
    (("纳斯达克", "纳指"), "纳斯达克", "纳斯达克"),
    (("标普500", "标普", "美股"), "美股", "美股"),
    (("恒生科技", "港股通科技", "港股科技"), "恒生科技", "恒生科技"),
    (("中概互联", "中国互联", "恒生互联"), "中概互联", "中概股"),
    (("恒生", "港股"), "港股", "港股"),
    (("新能源", "光伏", "锂电", "电池", "储能", "风电"), "新能源", "新能源"),
    (("电力", "公用事业", "电网", "绿色电力"), "电力", "电力"),
    (("黄金", "贵金属", "金矿"), "黄金", "黄金"),
    (("有色金属", "有色", "稀土", "铜", "铝"), "有色金属", "有色金属"),
    (("煤炭", "石油", "油气", "能源", "资源"), "能源资源", "煤炭"),
    (("医药", "医疗", "创新药", "生物医药", "中药"), "医药医疗", "医药"),
    (("军工", "国防", "航天"), "国防军工", "军工"),
    (("红利", "高股息", "低波"), "红利高股息", "红利"),
    (("证券", "券商", "非银"), "券商", "券商"),
    (("银行", "金融"), "银行金融", "银行"),
    (("消费", "食品饮料", "家电"), "大消费", "消费"),
    (("汽车", "智能车", "新能源车"), "汽车", "汽车"),
    (("传媒", "游戏", "动漫", "影视"), "传媒游戏", "传媒"),
    (("科创50", "科创100", "科创板"), "科创板", "科创板"),
    (("创业板", "创成长"), "创业板", "创业板"),
    (("沪深300", "A500", "中证500", "中证1000", "宽基"), "A股宽基", "A股"),
    (("可转债", "转债"), "可转债", "可转债"),
    (("纯债", "利率债", "信用债", "短债", "中短债", "债券", "债基", "固收"), "债市固收", "债市"),
    (("货币",), "货币现金", "资金面"),
]

# 海外高频重仓股英文/简称到中文新闻搜索词映射
STOCK_NEWS_ALIAS: dict[str, str] = {
    "NVDA": "英伟达",
    "AAPL": "苹果",
    "MSFT": "微软",
    "AMZN": "亚马逊",
    "GOOGL": "谷歌",
    "GOOG": "谷歌",
    "META": "Meta",
    "TSLA": "特斯拉",
    "AVGO": "博通",
    "TSM": "台积电",
    "AMD": "AMD",
    "NFLX": "奈飞",
    "00700": "腾讯",
    "09988": "阿里巴巴",
    "03690": "美团",
    "01810": "小米",
    "09618": "京东",
    "09999": "网易",
    "00981": "中芯国际",
}


class _GeminiAiPayload(BaseModel):
    """Gemini 结构化输出的涨跌归因点评模型"""

    headline: str = Field(description="一句话核心涨跌原因，不超过 42 个中文字")
    key_drivers: list[str] = Field(
        default_factory=list,
        description="2~4 条核心驱动或拖累因素，每条简明扼要包含具体数据或标的",
    )
    news_impact: str = Field(
        description="结合所提供的真实新闻，说明当天消息面对该基金或板块的催化/压制作用"
    )
    watch_points: list[str] = Field(
        default_factory=list,
        description="1~2 条后续值得关注的风险或催化观察点（不构成投资建议）",
    )


def extract_fund_themes(
    fund_name: str,
    fund_type: str = "",
    holdings_coverage_pct: float | None = None,
) -> tuple[list[str], list[str]]:
    """
    从基金名称、类型与重仓股票占比中提取标准化主题标签与对应新闻搜索关键词。
    返回: (展示用 theme_tags, 搜索用 search_keywords)
    """
    combined = f"{fund_name} {fund_type}".upper()
    tags: list[str] = []
    keywords: list[str] = []

    for patterns, tag, search_kw in THEME_RULES:
        if any(p.upper() in combined for p in patterns):
            if tag not in tags:
                tags.append(tag)
            if search_kw not in keywords:
                keywords.append(search_kw)
        if len(tags) >= 3:
            break

    # 若名称未命中预设行业词，结合基金类型与持仓占比兜底判定
    if not tags:
        is_low_equity = (
            holdings_coverage_pct is not None
            and holdings_coverage_pct < 5.0
            and not any(k in combined for k in ("QDII", "ETF", "联接", "指数", "股票"))
        )
        if "债" in fund_type or "固收" in fund_name or is_low_equity:
            tags.append("债市固收")
            keywords.append("债市")
        elif "QDII" in combined:
            tags.append("海外市场")
            keywords.append("美股")
        elif "混合" in fund_type or "股票" in fund_type or "指数" in fund_type:
            tags.append("A股权益")
            keywords.append("A股")
        else:
            tags.append("基金市场")
            keywords.append("公募基金")

    return tags[:3], keywords[:3]


def _resolve_stock_search_keyword(stock: HoldingStock) -> str:
    """将重仓股转换为适合中文财经新闻搜索的关键词"""
    alias = STOCK_NEWS_ALIAS.get(stock.code.upper())
    if alias:
        return alias
    name = re.sub(r"\s+", "", stock.name.strip())
    name = re.sub(r"[-－](?:W|SW|S|B)$", "", name, flags=re.IGNORECASE)
    name = re.sub(r"(?:股份|控股|集团|有限)$", "", name)
    return name or stock.code


def _extract_quote_change(
    quote: FundQuote | None,
    detail: FundDetail | None,
    today_str: str = "",
) -> tuple[float | None, str]:
    """根据四态数据源确定展示涨跌幅与来源标签"""
    if quote is not None:
        if quote.source == "confirmed" and quote.nav_change_pct is not None:
            if quote.nav_date and today_str and quote.nav_date != today_str:
                return quote.nav_change_pct, f"{quote.nav_date[5:]} 正式净值"
            return quote.nav_change_pct, "今日正式净值"
        if quote.source == "official" and quote.estimated_change_pct is not None:
            return quote.estimated_change_pct, "盘中实时估值"
        if quote.source == "holdings_estimate" and quote.estimated_change_pct is not None:
            return quote.estimated_change_pct, "重仓股加权估算"
        if quote.nav_change_pct is not None:
            if quote.nav_date:
                return quote.nav_change_pct, f"{quote.nav_date[5:]} 正式净值"
            return quote.nav_change_pct, "最近交易日净值"
    if detail is not None and detail.nav_change_pct is not None:
        if detail.nav_date:
            return detail.nav_change_pct, f"{detail.nav_date[5:]} 正式净值"
        return detail.nav_change_pct, "最近交易日净值"
    return None, "暂无涨跌数据"


def compute_stock_attributions(
    holdings: list[HoldingStock],
    *,
    normalize_for_estimate: bool = False,
) -> tuple[list[StockAttributionItem], list[StockAttributionItem]]:
    """
    基于前十大重仓股权重与当日涨跌幅计算净值贡献点数（与 calculate_holdings_estimate 口径对齐）：
    - 默认（或合计仓位 < 30% 的固收+基金）：按真实账面权重计算 `weight_pct * change_pct / 100`
    - 当 `normalize_for_estimate=True` 且重仓合计占比 >= 30%（重仓加权估算态）：
      按有效匹配权重 `matched_weight` 归一化计算，确保个股贡献之和等于重仓估算涨跌幅。
    """
    total_coverage = sum(h.weight_pct for h in holdings)
    matched_weight = sum(h.weight_pct for h in holdings if h.change_pct is not None)
    denom = (
        matched_weight
        if (normalize_for_estimate and total_coverage >= 30.0 and matched_weight > 0)
        else 100.0
    )

    drivers: list[StockAttributionItem] = []
    drags: list[StockAttributionItem] = []

    for h in holdings:
        contrib: float | None = None
        role: str = "flat"
        if h.change_pct is not None:
            contrib = round((h.weight_pct * h.change_pct) / denom, 3)
            if contrib > 0.0005 or (contrib == 0 and h.change_pct > 0):
                role = "driver"
            elif contrib < -0.0005 or (contrib == 0 and h.change_pct < 0):
                role = "drag"

        item = StockAttributionItem(
            code=h.code,
            secid=h.secid,
            market=h.market,
            name=h.name,
            weight_pct=h.weight_pct,
            price=h.price,
            change_pct=h.change_pct,
            contribution_pct=contrib,
            role=role,  # type: ignore[arg-type]
        )
        if role == "driver":
            drivers.append(item)
        elif role == "drag":
            drags.append(item)

    drivers.sort(
        key=lambda x: (x.contribution_pct if x.contribution_pct is not None else -999.0),
        reverse=True,
    )
    drags.sort(
        key=lambda x: (x.contribution_pct if x.contribution_pct is not None else 999.0),
    )
    return drivers[:5], drags[:5]


def _should_bind_holdings_to_quote(
    quote: FundQuote | None,
    intraday_active: bool,
    expected_nav_date_str: str,
) -> bool:
    """
    校验当前重仓股实时涨跌是否与基金展示的涨跌幅处于同一交易日基准：
    - 工作日开盘后（intraday_active=True）：重仓股涨跌即今日实时表现，可绑定归因。
    - 周末或工作日 09:30 盘前：仅当基金净值日期已更新至最近一个交易日（expected_nav_date_str）时，
      股票收盘涨跌才与该净值同日对应；若为滞后 T-2 的 QDII 净值，则不强行套用昨日个股涨跌。
    """
    if intraday_active:
        return True
    if quote is not None and quote.nav_date:
        return quote.nav_date >= expected_nav_date_str
    return True


def _build_fund_auto_summary(
    change_pct: float | None,
    change_label: str,
    theme_tags: list[str],
    drivers: list[StockAttributionItem],
    drags: list[StockAttributionItem],
    news_count: int,
    normalized: bool = False,
) -> str:
    """生成无需 AI 的精准一句话量化归因简评"""
    theme_str = " / ".join(theme_tags[:2]) if theme_tags else "综合"

    if change_pct is None:
        return f"所属方向【{theme_str}】，当前暂无有效涨跌数据，已为你汇总相关最新资讯。"

    sign_word = "上涨" if change_pct > 0 else ("下跌" if change_pct < 0 else "平盘")
    pct_str = f"{change_pct:+.2f}%"
    contrib_prefix = "归一化拉动约" if normalized else "按持仓权重贡献约"
    drag_prefix = "归一化拖累约" if normalized else "按持仓权重拖累约"

    if change_pct >= 0 and drivers:
        top_names = "、".join(
            f"{re.sub(r'\\s+', '', s.name)}({s.change_pct:+.2f}%)"
            for s in drivers[:2]
            if s.change_pct is not None
        )
        total_contrib = sum(s.contribution_pct or 0.0 for s in drivers[:3])
        extra = (
            f"，前三领涨股合计{contrib_prefix} {total_contrib:+.2f}%"
            if total_contrib > 0.01
            else ""
        )
        return f"{change_label}{sign_word} {pct_str}，主要由重仓股 {top_names} 强势拉动{extra}。"

    if change_pct < 0 and drags:
        top_names = "、".join(
            f"{re.sub(r'\\s+', '', s.name)}({s.change_pct:+.2f}%)"
            for s in drags[:2]
            if s.change_pct is not None
        )
        total_contrib = sum(s.contribution_pct or 0.0 for s in drags[:3])
        extra = (
            f"，前三领跌股合计{drag_prefix} {total_contrib:+.2f}%"
            if total_contrib < -0.01
            else ""
        )
        return f"{change_label}{sign_word} {pct_str}，主要受重仓股 {top_names} 回调拖累{extra}。"

    if "债市固收" in theme_tags or "货币现金" in theme_tags:
        return (
            f"{change_label}{sign_word} {pct_str}，属偏债/固收方向，"
            "净值波动主要受债市利率走势与票息收益影响。"
        )

    news_hint = f"已匹配 {news_count} 条相关资讯供参考。" if news_count > 0 else ""
    return f"{change_label}{sign_word} {pct_str}，波动跟随【{theme_str}】板块整体情绪。{news_hint}"


async def analyze_fund(
    provider: FundProvider,
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    code: str,
) -> FundAttributionResponse:
    """生成单只基金的当日涨跌归因与相关实时新闻推送"""
    now_dt = now_shanghai()
    today_str = now_dt.strftime("%Y-%m-%d")
    intraday_active = is_intraday_session_active(now_dt)
    expected_nav_str = latest_expected_nav_date(now_dt).strftime("%Y-%m-%d")

    batch, detail, (flash_items, secid_map) = await asyncio.gather(
        provider.fetch_batch_quotes([code]),
        provider.fetch_fund_detail(code),
        fetch_market_flash_news(client, cache, today_str, limit=30),
    )
    quote = batch.quotes[0] if batch.quotes else None

    fund_name = (quote.name if quote and quote.name else detail.name) or code
    fund_type = (quote.fund_type if quote and quote.fund_type else detail.fund_type) or ""
    change_pct, change_label = _extract_quote_change(quote, detail, today_str)
    coverage_pct = (
        detail.holdings_coverage_pct
        if detail.holdings_coverage_pct is not None
        else (0.0 if not detail.holdings else None)
    )

    theme_tags, search_keywords = extract_fund_themes(fund_name, fund_type, coverage_pct)

    is_norm_est = bool(
        quote
        and quote.source == "holdings_estimate"
        and (detail.holdings_coverage_pct or 0.0) >= 30.0
    )
    if _should_bind_holdings_to_quote(quote, intraday_active, expected_nav_str):
        top_drivers, top_drags = compute_stock_attributions(
            detail.holdings,
            normalize_for_estimate=is_norm_est,
        )
    else:
        top_drivers, top_drags = [], []

    focus_stocks: list[HoldingStock] = []
    if change_pct is not None and change_pct < 0 and top_drags:
        drag_codes = {d.code for d in top_drags[:2]}
        focus_stocks = [h for h in detail.holdings if h.code in drag_codes]
    elif top_drivers:
        driver_codes = {d.code for d in top_drivers[:2]}
        focus_stocks = [h for h in detail.holdings if h.code in driver_codes]
    elif detail.holdings:
        focus_stocks = detail.holdings[:2]

    stock_keywords: list[str] = []
    for st in focus_stocks:
        kw = _resolve_stock_search_keyword(st)
        if kw and kw not in stock_keywords and kw not in search_keywords:
            stock_keywords.append(kw)

    query_keywords = (stock_keywords[:2] + search_keywords[:2])[:4]
    kw_results_lists = await asyncio.gather(
        *(
            fetch_eastmoney_keyword_news(client, cache, kw, today_str, limit=5)
            for kw in query_keywords
        )
    )

    all_candidates: list[RelatedNewsItem] = []
    for lst in kw_results_lists:
        all_candidates.extend(lst)

    holding_secids = {h.secid for h in detail.holdings if h.secid}
    flash_hits = match_flash_for_fund(
        flash_items,
        secid_map,
        holding_secids,
        query_keywords + theme_tags,
    )
    all_candidates.extend(flash_hits)

    merged_news = merge_and_dedupe_news(all_candidates, limit=10)
    auto_summary = _build_fund_auto_summary(
        change_pct=change_pct,
        change_label=change_label,
        theme_tags=theme_tags,
        drivers=top_drivers,
        drags=top_drags,
        news_count=len(merged_news),
        normalized=is_norm_est,
    )

    return FundAttributionResponse(
        code=code,
        name=fund_name,
        fund_type=fund_type,
        today_date=today_str,
        change_pct=change_pct,
        change_label=change_label,
        theme_tags=theme_tags,
        auto_summary=auto_summary,
        holdings_coverage_pct=detail.holdings_coverage_pct,
        holdings_report_date=detail.holdings_report_date,
        top_drivers=top_drivers,
        top_drags=top_drags,
        news=merged_news,
    )


async def build_daily_brief(
    provider: FundProvider,
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    codes: list[str],
) -> DailyBriefResponse:
    """构建首页「今日涨跌复盘中心」：全自选基金涨跌归因榜 + 相关当日新闻推送"""
    now_dt = now_shanghai()
    today_str = now_dt.strftime("%Y-%m-%d")
    intraday_active = is_intraday_session_active(now_dt)
    expected_nav_str = latest_expected_nav_date(now_dt).strftime("%Y-%m-%d")
    market_status = get_market_status(now_dt)
    market_label = get_market_label(market_status)

    batch, (flash_items, secid_map) = await asyncio.gather(
        provider.fetch_batch_quotes(codes),
        fetch_market_flash_news(client, cache, today_str, limit=30),
    )

    quotes = batch.quotes
    quote_entries: list[tuple[FundQuote, float | None, str]] = []
    up_count = 0
    down_count = 0
    flat_count = 0
    valid_changes: list[float] = []

    for q in quotes:
        chg, chg_label = _extract_quote_change(q, None, today_str)
        quote_entries.append((q, chg, chg_label))
        if chg is None or abs(chg) < 0.005:
            flat_count += 1
        elif chg > 0:
            up_count += 1
            valid_changes.append(chg)
        else:
            down_count += 1
            valid_changes.append(chg)

    avg_change = round(sum(valid_changes) / len(valid_changes), 2) if valid_changes else None

    ranked_for_detail = sorted(
        quote_entries,
        key=lambda e: abs(e[1]) if e[1] is not None else -1.0,
        reverse=True,
    )
    detail_target_codes = [e[0].code for e in ranked_for_detail[:10]]
    detail_map: dict[str, FundDetail] = {}
    if detail_target_codes:
        details = await asyncio.gather(
            *(provider.fetch_fund_detail(c) for c in detail_target_codes),
            return_exceptions=True,
        )
        for c, d in zip(detail_target_codes, details, strict=True):
            if isinstance(d, FundDetail):
                detail_map[c] = d

    keyword_to_fund_names: dict[str, list[str]] = {}
    all_holding_secids: set[str] = set()

    def _register_kw(kw: str, short_fund: str) -> None:
        if not kw:
            return
        lst = keyword_to_fund_names.setdefault(kw, [])
        if short_fund not in lst:
            lst.append(short_fund)

    brief_items: list[DailyBriefFundItem] = []

    for q, chg, chg_label in quote_entries:
        detail = detail_map.get(q.code)
        cov = (
            detail.holdings_coverage_pct
            if detail and detail.holdings_coverage_pct is not None
            else q.holdings_coverage_pct
        )
        tags, search_kws = extract_fund_themes(q.name, q.fund_type, cov)
        short_fund = q.name[:10] + ("…" if len(q.name) > 10 else "")
        drivers: list[StockAttributionItem] = []
        drags: list[StockAttributionItem] = []
        is_norm_est = bool(q.source == "holdings_estimate" and (cov or 0.0) >= 30.0)

        if detail and detail.holdings:
            if _should_bind_holdings_to_quote(q, intraday_active, expected_nav_str):
                drivers, drags = compute_stock_attributions(
                    detail.holdings,
                    normalize_for_estimate=is_norm_est,
                )
            for h in detail.holdings[:5]:
                if h.secid:
                    all_holding_secids.add(h.secid)

        lead_stock: StockAttributionItem | None = None
        if chg is not None and chg < 0 and drags:
            lead_stock = drags[0]
        elif drivers:
            lead_stock = drivers[0]
        elif drags:
            lead_stock = drags[0]

        for kw in search_kws[:1]:
            _register_kw(kw, short_fund)
        if lead_stock and abs(chg or 0.0) >= 0.5:
            lead_holding = next(
                (h for h in (detail.holdings if detail else []) if h.code == lead_stock.code),
                None,
            )
            if lead_holding:
                _register_kw(_resolve_stock_search_keyword(lead_holding), short_fund)

        auto_reason = _build_fund_auto_summary(
            change_pct=chg,
            change_label=chg_label,
            theme_tags=tags,
            drivers=drivers,
            drags=drags,
            news_count=0,
            normalized=is_norm_est,
        )

        brief_items.append(
            DailyBriefFundItem(
                code=q.code,
                name=q.name,
                fund_type=q.fund_type,
                change_pct=chg,
                change_label=chg_label,
                theme_tags=tags,
                auto_reason=auto_reason,
                lead_stock_name=lead_stock.name if lead_stock else None,
                lead_stock_change_pct=lead_stock.change_pct if lead_stock else None,
                related_news_count=0,
            )
        )

    top_keywords = sorted(
        keyword_to_fund_names.keys(),
        key=lambda k: len(keyword_to_fund_names[k]),
        reverse=True,
    )[:6]

    kw_news_lists = await asyncio.gather(
        *(
            fetch_eastmoney_keyword_news(client, cache, kw, today_str, limit=4)
            for kw in top_keywords
        )
    )

    theme_candidates: list[RelatedNewsItem] = []
    for kw, news_list in zip(top_keywords, kw_news_lists, strict=True):
        related_funds = keyword_to_fund_names.get(kw, [])
        for item in news_list:
            copied = item.model_copy(deep=True)
            tags_merged = [kw]
            if related_funds:
                tags_merged.append(f"关联:{related_funds[0]}")
            copied.matched_tags = tags_merged
            theme_candidates.append(copied)

    flash_hits = match_flash_for_fund(
        flash_items,
        secid_map,
        all_holding_secids,
        list(keyword_to_fund_names.keys()),
        tag_prefix="持仓重仓快讯",
    )
    theme_candidates.extend(flash_hits)
    theme_news = merge_and_dedupe_news(theme_candidates, limit=18)

    for item in brief_items:
        kws = set(item.theme_tags)
        if item.lead_stock_name:
            kws.add(item.lead_stock_name)
        item.related_news_count = sum(
            1
            for n in theme_news
            if any(k and k in f"{n.title} {' '.join(n.matched_tags)}" for k in kws)
        )

    gainers = sorted(
        [x for x in brief_items if x.change_pct is not None and x.change_pct > 0],
        key=lambda x: x.change_pct or 0.0,
        reverse=True,
    )
    losers = sorted(
        [x for x in brief_items if x.change_pct is not None and x.change_pct < 0],
        key=lambda x: x.change_pct or 0.0,
    )
    all_sorted = sorted(
        brief_items,
        key=lambda x: abs(x.change_pct) if x.change_pct is not None else -1.0,
        reverse=True,
    )

    return DailyBriefResponse(
        today_date=today_str,
        market_status=market_status,
        market_label=market_label,
        server_time=now_dt.strftime("%Y-%m-%d %H:%M:%S"),
        up_count=up_count,
        down_count=down_count,
        flat_count=flat_count,
        avg_change_pct=avg_change,
        top_gainers=gainers[:6],
        top_losers=losers[:6],
        all_funds=all_sorted,
        theme_news=theme_news,
        market_flash=flash_items[:12],
    )


def _call_gemini_analysis_sync(
    api_key: str,
    model_name: str,
    prompt: str,
) -> _GeminiAiPayload:
    """在后台线程同步调用 Gemini 结构化生成中文涨跌归因总结"""
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(api_version="v1beta"),
    )
    response = client.models.generate_content(
        model=model_name,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=_GeminiAiPayload,
            temperature=0.2,
        ),
    )
    parsed = response.parsed
    if isinstance(parsed, _GeminiAiPayload):
        return parsed
    if response.text:
        return _GeminiAiPayload.model_validate_json(response.text)
    return _GeminiAiPayload(
        headline="暂无法生成有效归因结论",
        key_drivers=[],
        news_impact="",
        watch_points=[],
    )


async def generate_fund_ai_summary(
    analysis: FundAttributionResponse,
    cache: AsyncTTLCache,
    api_key: str,
    model_name: str | None = None,
) -> AiAnalysisSummary:
    """基于单只基金的量化重仓贡献和当天实时新闻，调用 Gemini 生成深度归因点评"""
    model = model_name or settings.gemini_model
    cache_key = f"ai:fund:{analysis.code}:{analysis.today_date}:{analysis.change_pct}"

    async def _load() -> AiAnalysisSummary:
        drivers_text = "\n".join(
            f"- {s.name}({s.code}) 占净值 {s.weight_pct:.2f}%，今日 {s.change_pct:+.2f}%，"
            f"贡献约 {s.contribution_pct:+.3f}%"
            for s in analysis.top_drivers
            if s.change_pct is not None and s.contribution_pct is not None
        ) or "无明显领涨重仓股数据"

        drags_text = "\n".join(
            f"- {s.name}({s.code}) 占净值 {s.weight_pct:.2f}%，今日 {s.change_pct:+.2f}%，"
            f"贡献约 {s.contribution_pct:+.3f}%"
            for s in analysis.top_drags
            if s.change_pct is not None and s.contribution_pct is not None
        ) or "无明显领跌重仓股数据"

        news_text = "\n".join(
            f"- [{n.published_at}]（{n.source}）{n.title}：{n.summary[:100]}"
            for n in analysis.news[:8]
        ) or "今日暂无直接匹配新闻"

        chg_text = f"{analysis.change_pct:+.2f}%" if analysis.change_pct is not None else "未知"
        prompt = (
            "你是专业、客观的中国公募基金投研分析师。"
            "请严格依据以下真实实时行情与新闻，用简体中文解释这只基金今日涨跌原因。\n\n"
            f"基金信息：\n"
            f"- 名称：{analysis.name}（{analysis.code}），"
            f"类型：{analysis.fund_type or '公募基金'}\n"
            f"- 主题方向：{', '.join(analysis.theme_tags)}\n"
            f"- 涨跌幅：{chg_text}（{analysis.change_label}）\n\n"
            f"领涨拉动重仓股：\n{drivers_text}\n\n"
            f"领跌拖累重仓股：\n{drags_text}\n\n"
            f"相关实时新闻：\n{news_text}\n\n"
            "严格要求：\n"
            "1. 只依据上面提供的重仓表现和新闻进行分析，绝不编造不存在的新闻、数字或业绩。\n"
            "2. 语言精炼、直奔重点，让普通基民一眼看懂今天为什么涨或为什么跌。\n"
            "3. 不构成任何买卖建议，仅做客观归因与观察提示。"
        )

        payload = await asyncio.to_thread(_call_gemini_analysis_sync, api_key, model, prompt)
        return AiAnalysisSummary(
            headline=payload.headline,
            key_drivers=payload.key_drivers[:4],
            news_impact=payload.news_impact,
            watch_points=payload.watch_points[:2],
            model=model,
            generated_at=now_shanghai().strftime("%H:%M:%S"),
        )

    return await cache.get_or_load(
        cache_key,
        ttl=600.0,
        loader=_load,
        should_cache=lambda res: bool(res.headline),
    )


async def generate_daily_brief_ai_summary(
    brief: DailyBriefResponse,
    cache: AsyncTTLCache,
    api_key: str,
    model_name: str | None = None,
) -> AiAnalysisSummary:
    """基于全组合今日复盘数据与当日财经新闻，调用 Gemini 生成每日组合复盘点评"""
    model = model_name or settings.gemini_model
    codes_sig = hashlib.md5(
        ",".join(sorted(f.code for f in brief.all_funds)).encode("utf-8")
    ).hexdigest()[:10]
    cache_key = f"ai:brief:{codes_sig}:{brief.today_date}:{brief.avg_change_pct}"

    async def _load() -> AiAnalysisSummary:
        gainers_text = "\n".join(
            f"- {f.name}({f.code}) {f.change_pct:+.2f}% | {f.auto_reason}"
            for f in brief.top_gainers[:5]
            if f.change_pct is not None
        ) or "暂无明显上涨基金"

        losers_text = "\n".join(
            f"- {f.name}({f.code}) {f.change_pct:+.2f}% | {f.auto_reason}"
            for f in brief.top_losers[:5]
            if f.change_pct is not None
        ) or "暂无明显下跌基金"

        news_text = "\n".join(
            f"- [{n.published_at}]（{'/'.join(n.matched_tags[:2]) or n.source}）{n.title}"
            for n in brief.theme_news[:10]
        ) or "暂无匹配到主题新闻"

        avg_text = (
            f"{brief.avg_change_pct:+.2f}%" if brief.avg_change_pct is not None else "未知"
        )
        prompt = (
            "你是专业、客观的中国公募基金投研助手。"
            "请严格依据用户自选基金组合的今日真实表现与当日财经新闻，"
            "输出一份精炼的中文「今日组合涨跌复盘」。\n\n"
            f"组合今日概览（{brief.today_date}，{brief.market_label}）：\n"
            f"- 上涨 {brief.up_count} 只，下跌 {brief.down_count} 只，"
            f"持平/未知 {brief.flat_count} 只\n"
            f"- 平均涨跌幅：{avg_text}\n\n"
            f"领涨基金及定量归因：\n{gainers_text}\n\n"
            f"领跌基金及定量归因：\n{losers_text}\n\n"
            f"与组合相关的当日重点新闻：\n{news_text}\n\n"
            "严格要求：\n"
            "1. 仅基于上述真实基金涨跌与新闻做归纳，严禁虚构消息或数字。\n"
            "2. 指出今天拖累或拉动组合的核心主线板块，并说明相关新闻的影响。\n"
            "3. 客观中性，不做买卖推荐。"
        )

        payload = await asyncio.to_thread(_call_gemini_analysis_sync, api_key, model, prompt)
        return AiAnalysisSummary(
            headline=payload.headline,
            key_drivers=payload.key_drivers[:4],
            news_impact=payload.news_impact,
            watch_points=payload.watch_points[:2],
            model=model,
            generated_at=now_shanghai().strftime("%H:%M:%S"),
        )

    return await cache.get_or_load(
        cache_key,
        ttl=600.0,
        loader=_load,
        should_cache=lambda res: bool(res.headline),
    )
