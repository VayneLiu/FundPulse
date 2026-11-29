import asyncio
import hashlib
import json
import re
import urllib.parse
from datetime import datetime, timedelta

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
    now_shanghai,
)

EASTMONEY_SEARCH_URL = "https://search-api-web.eastmoney.com/search/jsonp"
EASTMONEY_724_URL = "https://np-weblist.eastmoney.com/comm/web/getFastNewsList"
SINA_724_URL = "https://zhibo.sina.com.cn/api/zhibo/feed"

NEWS_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Referer": "https://so.eastmoney.com/",
}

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

TAG_CLEAN_RE = re.compile(r"<[^>]+>")
SPACE_RE = re.compile(r"\s+")
PUNCT_RE = re.compile(r"[^\u4e00-\u9fa5a-zA-Z0-9]")

# 控制并发拉取，防止全组合复盘瞬间打爆上游财经接口
_NEWS_SEMAPHORE = asyncio.Semaphore(5)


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


def _clean_text(raw: str | None) -> str:
    """清理 HTML 标签与多余空白"""
    if not raw:
        return ""
    text = TAG_CLEAN_RE.sub("", raw)
    return SPACE_RE.sub(" ", text).strip()


def _normalize_url(url: str | None) -> str:
    """统一升级为 https 链接"""
    if not url:
        return ""
    u = url.strip()
    if u.startswith("http://"):
        return "https://" + u[len("http://") :]
    return u


def _title_fingerprint(title: str) -> str:
    """生成标题去重指纹（去标点取前 22 字符）"""
    return PUNCT_RE.sub("", title.lower())[:22]


def _make_news_id(seed: str) -> str:
    return hashlib.md5(seed.encode("utf-8")).hexdigest()[:12]


def _parse_news_datetime(dt_str: str) -> datetime | None:
    """解析上游常见时间字符串"""
    raw = dt_str.strip()
    if not raw:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(raw[:19], fmt)
        except ValueError:
            continue
    return None


def _is_recent_news(published_at: str, today_str: str, max_days: int = 5) -> bool:
    """过滤过于陈旧的新闻，仅保留近几日有效催化资讯"""
    dt = _parse_news_datetime(published_at)
    if dt is None:
        return True
    today_dt = _parse_news_datetime(today_str)
    if today_dt is None:
        return True
    return dt.date() >= (today_dt.date() - timedelta(days=max_days))


def extract_fund_themes(fund_name: str, fund_type: str = "") -> tuple[list[str], list[str]]:
    """
    从基金名称与类型中提取标准化主题标签与对应新闻搜索关键词。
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

    # 若未命中预设行业词，按基金类型兜底
    if not tags:
        if "债" in fund_type or "固收" in fund_name:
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
    # 去掉中文股票名内部空格及常见港股/美股冗余后缀（如“五 粮 液”“阿里巴巴-W”）
    name = re.sub(r"\s+", "", stock.name.strip())
    name = re.sub(r"[-－](?:W|SW|S|B)$", "", name, flags=re.IGNORECASE)
    name = re.sub(r"(?:股份|控股|集团|有限)$", "", name)
    return name or stock.code


def _extract_quote_change(
    quote: FundQuote | None, detail: FundDetail | None, today_str: str = ""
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
) -> tuple[list[StockAttributionItem], list[StockAttributionItem]]:
    """
    基于前十大重仓股权重与当日涨跌幅计算净值贡献点数：
    contribution_pct = weight_pct * change_pct / 100
    返回: (领涨拉动 Top 5, 领跌拖累 Top 5)
    """
    drivers: list[StockAttributionItem] = []
    drags: list[StockAttributionItem] = []

    for h in holdings:
        contrib: float | None = None
        role: str = "flat"
        if h.change_pct is not None:
            contrib = round((h.weight_pct * h.change_pct) / 100.0, 3)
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


async def fetch_eastmoney_keyword_news(
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    keyword: str,
    today_str: str,
    limit: int = 6,
) -> list[RelatedNewsItem]:
    """按关键词从东方财富新闻搜索接口获取高相关实时财经资讯"""
    kw = keyword.strip()
    if not kw:
        return []

    cache_key = f"news:em_kw:{kw}:{today_str}"

    async def _load() -> list[RelatedNewsItem]:
        param_obj = {
            "uid": "",
            "keyword": kw,
            "type": ["cmsArticleWebOld"],
            "client": "web",
            "clientType": "web",
            "clientVersion": "curr",
            "param": {
                "cmsArticleWebOld": {
                    "searchScope": "title",
                    "sort": "default",
                    "pageIndex": 1,
                    "pageSize": max(limit + 2, 8),
                    "preTag": "",
                    "postTag": "",
                }
            },
        }
        url = (
            f"{EASTMONEY_SEARCH_URL}?cb=jQueryFundPulse"
            f"&param={urllib.parse.quote(json.dumps(param_obj, ensure_ascii=False))}"
        )
        try:
            async with _NEWS_SEMAPHORE:
                resp = await client.get(url, headers=NEWS_HEADERS)
                resp.raise_for_status()
            text = resp.text.strip()
            l_idx = text.find("(")
            r_idx = text.rfind(")")
            if l_idx < 0 or r_idx <= l_idx:
                return []
            payload = json.loads(text[l_idx + 1 : r_idx])
        except (httpx.HTTPError, OSError, ValueError):
            return []

        articles = payload.get("result", {}).get("cmsArticleWebOld") or []
        results: list[RelatedNewsItem] = []
        kw_lower = kw.lower()

        for art in articles:
            if not isinstance(art, dict):
                continue
            title = _clean_text(art.get("title"))
            summary = _clean_text(art.get("content"))
            if not title:
                continue
            # 严格校验相关性，避免搜索接口返回无关时政或杂项
            if kw_lower not in title.lower() and kw_lower not in summary.lower():
                continue

            pub_raw = str(art.get("date") or "").strip()
            if not _is_recent_news(pub_raw, today_str, max_days=6):
                continue

            pub_short = pub_raw[:16] if len(pub_raw) >= 16 else pub_raw
            item_url = _normalize_url(art.get("url"))
            media = _clean_text(art.get("mediaName")) or "东方财富"
            results.append(
                RelatedNewsItem(
                    id=_make_news_id(item_url or title),
                    title=title,
                    summary=summary[:160],
                    source=media,
                    published_at=pub_short,
                    url=item_url,
                    is_today=pub_short.startswith(today_str),
                    matched_tags=[kw],
                    channel="eastmoney_news",
                )
            )

        # 按时间倒序排列，确保最新资讯靠前
        results.sort(key=lambda x: x.published_at, reverse=True)
        return results[:limit]

    return await cache.get_or_load(
        cache_key,
        ttl=300.0,
        loader=_load,
        should_cache=lambda items: len(items) > 0,
    )


async def fetch_market_flash_news(
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    today_str: str,
    limit: int = 30,
) -> tuple[list[RelatedNewsItem], dict[str, list[str]]]:
    """
    获取全市场 7x24 实时快讯（主通道东方财富 7x24，备通道新浪财经 7x24）。
    同时返回 news_id -> 关联股票 secid 列表，便于精准匹配重仓股。
    """
    cache_key = f"news:flash:{today_str}"

    async def _load() -> tuple[list[RelatedNewsItem], dict[str, list[str]]]:
        items: list[RelatedNewsItem] = []
        secid_map: dict[str, list[str]] = {}

        # 主通道：东方财富 7x24 快讯
        try:
            async with _NEWS_SEMAPHORE:
                resp = await client.get(
                    EASTMONEY_724_URL,
                    params={
                        "client": "web",
                        "biz": "web_724",
                        "fastColumn": "102",
                        "sortEnd": "",
                        "pageSize": str(limit),
                        "req_trace": "fundpulse",
                    },
                    headers=NEWS_HEADERS,
                )
                resp.raise_for_status()
            data = resp.json()
            raw_list = data.get("data", {}).get("fastNewsList") or []
            for row in raw_list:
                if not isinstance(row, dict):
                    continue
                title = _clean_text(row.get("title"))
                summary = _clean_text(row.get("summary"))
                if not title and summary:
                    title = summary[:48]
                if not title:
                    continue
                code = str(row.get("code") or "").strip()
                pub = str(row.get("showTime") or "").strip()[:16]
                url = f"https://finance.eastmoney.com/a/{code}.html" if code else ""
                nid = _make_news_id(code or title)
                items.append(
                    RelatedNewsItem(
                        id=nid,
                        title=title,
                        summary=summary[:180],
                        source="东方财富快讯",
                        published_at=pub,
                        url=url,
                        is_today=pub.startswith(today_str),
                        matched_tags=[],
                        channel="eastmoney_724",
                    )
                )
                stock_list = row.get("stockList") or []
                if isinstance(stock_list, list) and stock_list:
                    secid_map[nid] = [str(s) for s in stock_list if isinstance(s, str)]
        except (httpx.HTTPError, OSError, ValueError):
            pass

        if items:
            return items, secid_map

        # 备通道：新浪财经 7x24 电报
        try:
            async with _NEWS_SEMAPHORE:
                resp = await client.get(
                    SINA_724_URL,
                    params={"page": "1", "page_size": str(limit), "zhibo_id": "152"},
                    headers=NEWS_HEADERS,
                )
                resp.raise_for_status()
            data = resp.json()
            raw_list = data.get("result", {}).get("data", {}).get("feed", {}).get("list") or []
            for row in raw_list:
                if not isinstance(row, dict):
                    continue
                rich = _clean_text(row.get("rich_text"))
                if not rich:
                    continue
                # 提取【标题】作为标题
                m = re.match(r"^【([^】]{4,60})】(.*)$", rich)
                if m:
                    title = m.group(1).strip()
                    summary = m.group(2).strip() or rich
                else:
                    title = rich[:46]
                    summary = rich
                pub = str(row.get("create_time") or "").strip()[:16]
                url = _normalize_url(row.get("docurl"))
                nid = _make_news_id(str(row.get("id") or title))
                items.append(
                    RelatedNewsItem(
                        id=nid,
                        title=title,
                        summary=summary[:180],
                        source="新浪财经电报",
                        published_at=pub,
                        url=url,
                        is_today=pub.startswith(today_str),
                        matched_tags=[],
                        channel="sina_724",
                    )
                )
        except (httpx.HTTPError, OSError, ValueError):
            pass

        return items, secid_map

    return await cache.get_or_load(
        cache_key,
        ttl=120.0,
        loader=_load,
        should_cache=lambda res: len(res[0]) > 0,
    )


def _merge_and_dedupe_news(
    candidates: list[RelatedNewsItem],
    limit: int,
) -> list[RelatedNewsItem]:
    """合并去重多通道新闻，合并关联标签，优先展示今日且最新发布的资讯"""
    merged: dict[str, RelatedNewsItem] = {}

    for item in candidates:
        fp = _title_fingerprint(item.title)
        if not fp:
            continue
        existing = merged.get(fp)
        if existing is None:
            merged[fp] = item.model_copy(deep=True)
        else:
            # 合并标签，保留更完整的摘要与链接
            for tag in item.matched_tags:
                if tag not in existing.matched_tags:
                    existing.matched_tags.append(tag)
            if not existing.url and item.url:
                existing.url = item.url
            if len(item.summary) > len(existing.summary):
                existing.summary = item.summary

    ordered = sorted(
        merged.values(),
        key=lambda x: (
            1 if x.is_today else 0,
            min(len(x.matched_tags), 3),
            x.published_at,
        ),
        reverse=True,
    )
    return ordered[:limit]


def _build_fund_auto_summary(
    change_pct: float | None,
    change_label: str,
    theme_tags: list[str],
    drivers: list[StockAttributionItem],
    drags: list[StockAttributionItem],
    news_count: int,
) -> str:
    """生成无需 AI 的精准一句话量化归因简评"""
    theme_str = " / ".join(theme_tags[:2]) if theme_tags else "综合"

    if change_pct is None:
        return f"所属方向【{theme_str}】，当前暂无有效涨跌数据，已为你汇总相关最新资讯。"

    sign_word = "上涨" if change_pct > 0 else ("下跌" if change_pct < 0 else "平盘")
    pct_str = f"{change_pct:+.2f}%"

    if change_pct >= 0 and drivers:
        top_names = "、".join(
            f"{re.sub(r'\\s+', '', s.name)}({s.change_pct:+.2f}%)"
            for s in drivers[:2]
            if s.change_pct is not None
        )
        total_contrib = sum(s.contribution_pct or 0.0 for s in drivers[:3])
        extra = f"，前三领涨股合计拉动约 {total_contrib:+.2f}%" if total_contrib > 0.01 else ""
        return f"{change_label}{sign_word} {pct_str}，主要由重仓股 {top_names} 强势拉动{extra}。"

    if change_pct < 0 and drags:
        top_names = "、".join(
            f"{re.sub(r'\\s+', '', s.name)}({s.change_pct:+.2f}%)"
            for s in drags[:2]
            if s.change_pct is not None
        )
        total_contrib = sum(s.contribution_pct or 0.0 for s in drags[:3])
        extra = f"，前三领跌股合计拖累约 {total_contrib:+.2f}%" if total_contrib < -0.01 else ""
        return f"{change_label}{sign_word} {pct_str}，主要受重仓股 {top_names} 回调拖累{extra}。"

    if "债市固收" in theme_tags or "货币现金" in theme_tags:
        return (
            f"{change_label}{sign_word} {pct_str}，属偏债/固收方向，"
            "净值波动主要受债市利率走势与票息收益影响。"
        )

    news_hint = f"已匹配 {news_count} 条相关资讯供参考。" if news_count > 0 else ""
    return f"{change_label}{sign_word} {pct_str}，波动跟随【{theme_str}】板块整体情绪。{news_hint}"


def _match_flash_for_fund(
    flash_items: list[RelatedNewsItem],
    secid_map: dict[str, list[str]],
    secids: set[str],
    keywords: list[str],
    tag_prefix: str | None = None,
) -> list[RelatedNewsItem]:
    """从 7x24 实时快讯中筛选命中该基金重仓 secid 或主题关键词的当日快讯"""
    matched: list[RelatedNewsItem] = []
    kw_lower = [k.lower() for k in keywords if len(k) >= 2]

    for item in flash_items:
        hit_tags: list[str] = []
        item_secids = set(secid_map.get(item.id, []))
        if secids and (secids & item_secids):
            hit_tags.append(tag_prefix or "重仓股快讯")

        haystack = f"{item.title} {item.summary}".lower()
        for kw, kw_l in zip(keywords, kw_lower, strict=False):
            if kw_l in haystack and kw not in hit_tags:
                hit_tags.append(kw)

        if hit_tags:
            copied = item.model_copy(deep=True)
            copied.matched_tags = hit_tags[:3]
            matched.append(copied)

    return matched


async def analyze_fund(
    provider: FundProvider,
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    code: str,
) -> FundAttributionResponse:
    """生成单只基金的当日涨跌归因与相关实时新闻推送"""
    today_str = now_shanghai().strftime("%Y-%m-%d")

    batch_task = provider.fetch_batch_quotes([code])
    detail_task = provider.fetch_fund_detail(code)
    flash_task = fetch_market_flash_news(client, cache, today_str, limit=30)

    batch, detail, (flash_items, secid_map) = await asyncio.gather(
        batch_task, detail_task, flash_task
    )
    quote = batch.quotes[0] if batch.quotes else None

    fund_name = (quote.name if quote and quote.name else detail.name) or code
    fund_type = (quote.fund_type if quote and quote.fund_type else detail.fund_type) or ""
    change_pct, change_label = _extract_quote_change(quote, detail, today_str)

    theme_tags, search_keywords = extract_fund_themes(fund_name, fund_type)
    top_drivers, top_drags = compute_stock_attributions(detail.holdings)

    # 选择与当前涨跌方向最相关的前 2 只重仓股作为精准新闻搜索词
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

    # 最多并发查 4 个高价值关键词（主题词 + 核心重仓股）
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

    # 补充 7x24 快讯中命中的当日热点
    holding_secids = {h.secid for h in detail.holdings if h.secid}
    flash_hits = _match_flash_for_fund(
        flash_items,
        secid_map,
        holding_secids,
        query_keywords + theme_tags,
    )
    all_candidates.extend(flash_hits)

    merged_news = _merge_and_dedupe_news(all_candidates, limit=10)
    auto_summary = _build_fund_auto_summary(
        change_pct=change_pct,
        change_label=change_label,
        theme_tags=theme_tags,
        drivers=top_drivers,
        drags=top_drags,
        news_count=len(merged_news),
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
    market_status = get_market_status(now_dt)
    market_label = get_market_label(market_status)

    batch, (flash_items, secid_map) = await asyncio.gather(
        provider.fetch_batch_quotes(codes),
        fetch_market_flash_news(client, cache, today_str, limit=30),
    )

    quotes = batch.quotes
    # 为每只基金计算涨跌幅与主题标签
    quote_entries: list[tuple[FundQuote, float | None, str, list[str], list[str]]] = []
    up_count = 0
    down_count = 0
    flat_count = 0
    valid_changes: list[float] = []

    for q in quotes:
        chg, chg_label = _extract_quote_change(q, None, today_str)
        tags, search_kws = extract_fund_themes(q.name, q.fund_type)
        quote_entries.append((q, chg, chg_label, tags, search_kws))
        if chg is None or abs(chg) < 0.005:
            flat_count += 1
        elif chg > 0:
            up_count += 1
            valid_changes.append(chg)
        else:
            down_count += 1
            valid_changes.append(chg)

    avg_change = round(sum(valid_changes) / len(valid_changes), 2) if valid_changes else None

    # 选出今日涨跌幅最显著的最多 10 只基金并发拉取重仓归因，兼顾深度与秒开速度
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

    # 收集全组合高频新闻搜索词（优先异动基金的主题词和领涨/领跌重仓股）
    keyword_to_fund_names: dict[str, list[str]] = {}
    all_holding_secids: set[str] = set()
    secid_to_fund_name: dict[str, str] = {}

    def _register_kw(kw: str, short_fund: str) -> None:
        if not kw:
            return
        lst = keyword_to_fund_names.setdefault(kw, [])
        if short_fund not in lst:
            lst.append(short_fund)

    brief_items: list[DailyBriefFundItem] = []

    for q, chg, chg_label, tags, search_kws in quote_entries:
        detail = detail_map.get(q.code)
        short_fund = q.name[:10] + ("…" if len(q.name) > 10 else "")
        drivers: list[StockAttributionItem] = []
        drags: list[StockAttributionItem] = []

        if detail and detail.holdings:
            drivers, drags = compute_stock_attributions(detail.holdings)
            for h in detail.holdings[:5]:
                if h.secid:
                    all_holding_secids.add(h.secid)
                    secid_to_fund_name.setdefault(h.secid, short_fund)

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

    # 选取 Top 6 最具代表性的关键词并发拉取相关新闻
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

    # 同步检查 7x24 当日快讯是否直接命中组合主题或重仓股
    all_kw_list = list(keyword_to_fund_names.keys())
    flash_hits = _match_flash_for_fund(
        flash_items,
        secid_map,
        all_holding_secids,
        all_kw_list,
        tag_prefix="持仓重仓快讯",
    )
    theme_candidates.extend(flash_hits)

    theme_news = _merge_and_dedupe_news(theme_candidates, limit=18)

    # 统计每只基金关联到的新闻条数
    for item in brief_items:
        kws = set(item.theme_tags)
        if item.lead_stock_name:
            kws.add(item.lead_stock_name)
        count = 0
        for n in theme_news:
            hay = f"{n.title} {' '.join(n.matched_tags)}"
            if any(k and k in hay for k in kws):
                count += 1
        item.related_news_count = count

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
