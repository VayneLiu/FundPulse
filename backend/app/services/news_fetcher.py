import asyncio
import hashlib
import json
import re
import urllib.parse
from datetime import datetime, timedelta

import httpx

from backend.app.schemas import RelatedNewsItem
from backend.app.services.cache import AsyncTTLCache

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

TAG_CLEAN_RE = re.compile(r"<[^>]+>")
SPACE_RE = re.compile(r"\s+")
PUNCT_RE = re.compile(r"[^\u4e00-\u9fa5a-zA-Z0-9]")

# 控制并发拉取，防止全组合复盘瞬间打爆上游财经接口
_NEWS_SEMAPHORE = asyncio.Semaphore(5)


def clean_news_text(raw: str | None) -> str:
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
            title = clean_news_text(art.get("title"))
            summary = clean_news_text(art.get("content"))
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
            media = clean_news_text(art.get("mediaName")) or "东方财富"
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
                title = clean_news_text(row.get("title"))
                summary = clean_news_text(row.get("summary"))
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
                rich = clean_news_text(row.get("rich_text"))
                if not rich:
                    continue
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


def merge_and_dedupe_news(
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


def match_flash_for_fund(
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
