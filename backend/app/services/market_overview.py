import asyncio
from dataclasses import dataclass
from typing import Any

import httpx

from backend.app.schemas_market import (
    MarketBreadthSummary,
    MarketIndexQuote,
    MarketOverviewResponse,
    MarketRegion,
    MarketSectorQuote,
    SectorCategory,
)
from backend.app.services.cache import AsyncTTLCache
from backend.app.services.market_clock import get_market_label, get_market_status, now_shanghai
from backend.app.services.stock_quotes import KLINE_HEADERS, QUOTE_LINE_RE, TENCENT_QUOTE_URL

EASTMONEY_ULIST_URL = "https://push2.eastmoney.com/api/qt/ulist.np/get"
EASTMONEY_CLIST_URL = "https://push2.eastmoney.com/api/qt/clist/get"
EASTMONEY_DAY_FFLOW_URL = "https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get"
SINA_SECTOR_FLOW_URL = (
    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_bk"
)
EASTMONEY_UT = "bd1d9ddb04089700cf9c27f6f7426281"
EASTMONEY_FFLOW_UT = "b2884a393a59ad64002292a3e90d46a5"


@dataclass(frozen=True, slots=True)
class IndexSpec:
    """核心市场指数静态定义"""

    secid: str
    tencent_code: str
    code: str
    name: str
    region: MarketRegion
    currency: str
    volume_unit: str


INDEX_SPECS: tuple[IndexSpec, ...] = (
    # A 股核心指数
    IndexSpec("1.000001", "sh000001", "000001", "上证指数", "A", "CNY", "手"),
    IndexSpec("0.399001", "sz399001", "399001", "深证成指", "A", "CNY", "手"),
    IndexSpec("0.399006", "sz399006", "399006", "创业板指", "A", "CNY", "手"),
    IndexSpec("1.000300", "sh000300", "000300", "沪深300", "A", "CNY", "手"),
    IndexSpec("1.000688", "sh000688", "000688", "科创50", "A", "CNY", "手"),
    IndexSpec("0.899050", "bj899050", "899050", "北证50", "A", "CNY", "手"),
    # 港股核心指数
    IndexSpec("100.HSI", "hkHSI", "HSI", "恒生指数", "HK", "HKD", "股"),
    IndexSpec("124.HSTECH", "hkHSTECH", "HSTECH", "恒生科技", "HK", "HKD", "股"),
    IndexSpec("100.HSCEI", "hkHSCEI", "HSCEI", "国企指数", "HK", "HKD", "股"),
    # 美股核心指数（注：东方财富 100.NDX100=纳斯达克100，100.NDX=纳斯达克综合）
    IndexSpec("100.NDX100", "usNDX", "NDX100", "纳斯达克100", "US", "USD", "股"),
    IndexSpec("100.NDX", "usIXIC", "IXIC", "纳斯达克", "US", "USD", "股"),
    IndexSpec("100.SPX", "usINX", "SPX", "标普500", "US", "USD", "股"),
    IndexSpec("100.DJIA", "usDJI", "DJIA", "道琼斯", "US", "USD", "股"),
)


def _to_float(val: Any) -> float | None:
    if val is None or val == "" or val == "-":
        return None
    try:
        num = float(val)
        return num if num == num else None  # 过滤 NaN
    except (TypeError, ValueError):
        return None


def _to_int(val: Any) -> int | None:
    num = _to_float(val)
    if num is None:
        return None
    return int(round(num))


def parse_tencent_indices(raw_text: str) -> dict[str, dict[str, float | None]]:
    """解析腾讯批量行情中的全球指数点位、涨跌幅、成交量与成交额"""
    result: dict[str, dict[str, float | None]] = {}
    spec_by_tcode = {s.tencent_code: s for s in INDEX_SPECS}

    for match in QUOTE_LINE_RE.finditer(raw_text):
        t_code, body = match.group(1), match.group(2)
        spec = spec_by_tcode.get(t_code)
        if spec is None or not body:
            continue
        parts = body.split("~")
        if len(parts) <= 37:
            continue

        price = _to_float(parts[3])
        prev_close = _to_float(parts[4])
        change = _to_float(parts[31])
        change_pct = _to_float(parts[32])
        raw_vol = _to_float(parts[6])
        raw_amt = _to_float(parts[37])

        # 单位规范化：A股成交额万元->元，港股万港元->港元，美股保留成交量（股）
        volume: float | None = None
        turnover: float | None = None
        if spec.region == "A":
            volume = raw_vol if raw_vol is not None and raw_vol > 0 else None
            turnover = raw_amt * 10_000.0 if raw_amt is not None and raw_amt > 0 else None
        elif spec.region == "HK":
            turnover = raw_amt * 10_000.0 if raw_amt is not None and raw_amt > 0 else None
        else:
            volume = raw_vol if raw_vol is not None and raw_vol > 0 else None

        result[spec.secid] = {
            "price": price,
            "prev_close": prev_close,
            "change": change,
            "change_pct": change_pct,
            "volume": volume,
            "turnover": turnover,
        }
    return result


def parse_eastmoney_indices(payload: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """解析东方财富批量指数快照（含主力资金净流入与成分涨跌家数）"""
    diff = (payload.get("data") or {}).get("diff")
    if not isinstance(diff, list):
        return {}

    parsed: dict[str, dict[str, Any]] = {}
    for row in diff:
        if not isinstance(row, dict):
            continue
        code = str(row.get("f12") or "").strip()
        market_id = row.get("f13")
        if not code or market_id is None:
            continue
        secid = f"{market_id}.{code}"
        parsed[secid] = {
            "price": _to_float(row.get("f2")),
            "change_pct": _to_float(row.get("f3")),
            "change": _to_float(row.get("f4")),
            "volume": _to_float(row.get("f5")),
            "turnover": _to_float(row.get("f6")),
            "prev_close": _to_float(row.get("f18")),
            "main_net_inflow": _to_float(row.get("f62")),
            "main_net_ratio": _to_float(row.get("f184")),
            "up_count": _to_int(row.get("f104")),
            "down_count": _to_int(row.get("f105")),
            "flat_count": _to_int(row.get("f106")),
        }
    return parsed


def merge_index_quotes(
    em_map: dict[str, dict[str, Any]],
    tx_map: dict[str, dict[str, float | None]],
    fallback_fflow: dict[str, tuple[float | None, float | None]] | None = None,
) -> list[MarketIndexQuote]:
    """融合东方财富实时快照与腾讯行情，避免盘前清空导致页面出现空值"""
    quotes: list[MarketIndexQuote] = []
    fflow_map = fallback_fflow or {}

    for spec in INDEX_SPECS:
        em = em_map.get(spec.secid) or {}
        tx = tx_map.get(spec.secid) or {}

        em_price = em.get("price")
        em_turnover = em.get("turnover")
        em_vol = em.get("volume")

        # 东方财富盘前（约 09:00-09:25）会将 A/HK 指数成交额清零并置涨跌幅为 0；
        # 此时自动回退腾讯的完整点位与成交数据，保证盘前依然可参考最近交易日完整表现
        em_is_cleared_pre_open = (
            spec.region in {"A", "HK"}
            and em_turnover is None
            and em_vol is None
            and tx.get("price") is not None
        )

        if em_price is not None and not em_is_cleared_pre_open:
            price = em_price
            prev_close = em.get("prev_close") or tx.get("prev_close")
            change = em.get("change") if em.get("change") is not None else tx.get("change")
            change_pct = (
                em.get("change_pct") if em.get("change_pct") is not None else tx.get("change_pct")
            )
            volume = em_vol if em_vol is not None else tx.get("volume")
            turnover = em_turnover if em_turnover is not None else tx.get("turnover")
        else:
            price = tx.get("price") if tx.get("price") is not None else em_price
            prev_close = tx.get("prev_close") or em.get("prev_close")
            change = tx.get("change") if tx.get("change") is not None else em.get("change")
            change_pct = (
                tx.get("change_pct") if tx.get("change_pct") is not None else em.get("change_pct")
            )
            volume = tx.get("volume") if tx.get("volume") is not None else em_vol
            turnover = tx.get("turnover") if tx.get("turnover") is not None else em_turnover

        main_net_inflow = em.get("main_net_inflow")
        main_net_ratio = em.get("main_net_ratio")
        if main_net_inflow is None and spec.secid in fflow_map:
            fb_inflow, fb_ratio = fflow_map[spec.secid]
            main_net_inflow = fb_inflow
            if main_net_ratio is None:
                main_net_ratio = fb_ratio

        up_count = em.get("up_count")
        down_count = em.get("down_count")
        flat_count = em.get("flat_count")
        if up_count == 0 and down_count == 0 and flat_count == 0:
            up_count = down_count = flat_count = None

        quotes.append(
            MarketIndexQuote(
                secid=spec.secid,
                code=spec.code,
                name=spec.name,
                region=spec.region,
                price=round(price, 2) if price is not None else None,
                prev_close=round(prev_close, 2) if prev_close is not None else None,
                change=round(change, 2) if change is not None else None,
                change_pct=round(change_pct, 2) if change_pct is not None else None,
                volume=volume,
                volume_unit=spec.volume_unit,
                turnover=turnover,
                currency=spec.currency,
                main_net_inflow=main_net_inflow,
                main_net_ratio=round(main_net_ratio, 2) if main_net_ratio is not None else None,
                up_count=up_count,
                down_count=down_count,
                flat_count=flat_count,
            )
        )
    return quotes


# 高辨识度细分子行业清洗映射（东方财富 m:90+t:2 中申万二/三级行业常带 Ⅱ/Ⅲ 后缀）
INDUSTRY_ALIAS_MAP: dict[str, str] = {
    "白酒Ⅲ": "白酒",
    "保险Ⅱ": "保险",
    "证券Ⅱ": "证券",
    "光伏设备": "光伏设备",
}


def _normalize_sector_name(raw_name: str, category: SectorCategory) -> str | None:
    """规范化板块名称：行业板块去除冗余的 Ⅱ/Ⅲ 重复细分子项，保留核心行业与白酒等热门细分"""
    name = raw_name.strip()
    if not name:
        return None
    if category != "industry":
        return name
    if name in INDUSTRY_ALIAS_MAP:
        return INDUSTRY_ALIAS_MAP[name]
    if name.endswith(("Ⅱ", "Ⅲ", "II", "III")):
        return None
    return name


def parse_eastmoney_sectors(
    payload: dict[str, Any], category: SectorCategory
) -> list[MarketSectorQuote]:
    """解析东方财富行业/概念板块涨跌幅与主力资金流向"""
    diff = (payload.get("data") or {}).get("diff")
    if not isinstance(diff, list):
        return []

    sectors: list[MarketSectorQuote] = []
    seen_names: set[str] = set()
    valid_flow_count = 0
    for row in diff:
        if not isinstance(row, dict):
            continue
        code = str(row.get("f12") or "").strip()
        raw_name = str(row.get("f14") or "").strip()
        name = _normalize_sector_name(raw_name, category)
        if not code or not name or name in seen_names:
            continue

        change_pct = _to_float(row.get("f3"))
        turnover = _to_float(row.get("f6"))
        main_net_inflow = _to_float(row.get("f62"))
        main_net_ratio = _to_float(row.get("f184"))
        if main_net_inflow is not None:
            valid_flow_count += 1

        lead_name = str(row.get("f128") or "").strip()
        if lead_name == "-":
            lead_name = ""

        up_cnt = _to_int(row.get("f104"))
        down_cnt = _to_int(row.get("f105"))
        if up_cnt == 0 and down_cnt == 0:
            up_cnt = down_cnt = None

        seen_names.add(name)
        sectors.append(
            MarketSectorQuote(
                code=code,
                name=name,
                category=category,
                change_pct=round(change_pct, 2) if change_pct is not None else None,
                turnover=turnover,
                main_net_inflow=main_net_inflow,
                main_net_ratio=round(main_net_ratio, 2) if main_net_ratio is not None else None,
                up_count=up_cnt,
                down_count=down_cnt,
                lead_stock_name=lead_name,
                lead_stock_change_pct=_to_float(row.get("f136")),
            )
        )

    # 盘前东方财富清空资金流时（全部 '-'），返回空列表以自动触发新浪财经兜底通道
    if valid_flow_count < 3:
        return []
    return sectors


def parse_sina_sectors(payload: Any, category: SectorCategory) -> list[MarketSectorQuote]:
    """解析新浪财经行业/概念板块资金流兜底数据"""
    if not isinstance(payload, list):
        return []

    sectors: list[MarketSectorQuote] = []
    for row in payload:
        if not isinstance(row, dict):
            continue
        code = str(row.get("category") or "").strip()
        name = str(row.get("name") or "").strip()
        if not code or not name:
            continue

        raw_pct = _to_float(row.get("avg_changeratio"))
        change_pct = round(raw_pct * 100.0, 2) if raw_pct is not None else None
        net_amount = _to_float(row.get("netamount"))
        in_amount = _to_float(row.get("inamount")) or 0.0
        out_amount = _to_float(row.get("outamount")) or 0.0
        turnover = (in_amount + out_amount) if (in_amount > 0 or out_amount > 0) else None
        raw_ratio = _to_float(row.get("ratioamount"))
        net_ratio = round(raw_ratio * 100.0, 2) if raw_ratio is not None else None

        lead_name = str(row.get("ts_name") or "").strip()
        raw_lead_pct = _to_float(row.get("ts_changeratio"))
        lead_pct = round(raw_lead_pct * 100.0, 2) if raw_lead_pct is not None else None

        sectors.append(
            MarketSectorQuote(
                code=code,
                name=name,
                category=category,
                change_pct=change_pct,
                turnover=turnover,
                main_net_inflow=net_amount,
                main_net_ratio=net_ratio,
                lead_stock_name=lead_name,
                lead_stock_change_pct=lead_pct,
            )
        )
    return sectors


async def _fetch_eastmoney_indices(client: httpx.AsyncClient) -> dict[str, dict[str, Any]]:
    secids = ",".join(s.secid for s in INDEX_SPECS)
    try:
        resp = await client.get(
            EASTMONEY_ULIST_URL,
            params={
                "fltt": "2",
                "invt": "2",
                "ut": EASTMONEY_UT,
                "fields": "f12,f13,f14,f2,f3,f4,f5,f6,f18,f62,f184,f104,f105,f106",
                "secids": secids,
            },
            headers=KLINE_HEADERS,
            timeout=6.0,
        )
        resp.raise_for_status()
        return parse_eastmoney_indices(resp.json())
    except (httpx.HTTPError, OSError, ValueError):
        return {}


async def _fetch_tencent_indices(client: httpx.AsyncClient) -> dict[str, dict[str, float | None]]:
    codes = ",".join(s.tencent_code for s in INDEX_SPECS)
    try:
        resp = await client.get(
            TENCENT_QUOTE_URL.format(codes=codes),
            headers={"Referer": "https://gu.qq.com/"},
            timeout=6.0,
        )
        resp.raise_for_status()
        return parse_tencent_indices(resp.text)
    except (httpx.HTTPError, OSError, ValueError):
        return {}


async def _fetch_latest_day_fflow(
    client: httpx.AsyncClient, secid: str
) -> tuple[float | None, float | None]:
    """当盘前实时主力资金流为空时，读取最近一个交易日的收盘主力资金流兜底"""
    try:
        resp = await client.get(
            EASTMONEY_DAY_FFLOW_URL,
            params={
                "lmt": "1",
                "klt": "101",
                "fields1": "f1,f2,f3,f7",
                "fields2": "f51,f52,f53,f54,f55,f56,f57",
                "ut": EASTMONEY_FFLOW_UT,
                "secid": secid,
            },
            headers=KLINE_HEADERS,
            timeout=5.0,
        )
        resp.raise_for_status()
        klines = (resp.json().get("data") or {}).get("klines")
        if not isinstance(klines, list) or not klines:
            return None, None
        parts = str(klines[-1]).split(",")
        if len(parts) < 2:
            return None, None
        net_inflow = _to_float(parts[1])
        net_ratio = _to_float(parts[6]) if len(parts) >= 7 else None
        return net_inflow, net_ratio
    except (httpx.HTTPError, OSError, ValueError):
        return None, None


async def _fetch_sectors_with_fallback(
    client: httpx.AsyncClient, category: SectorCategory
) -> tuple[list[MarketSectorQuote], str]:
    """拉取行业或概念板块数据（东方财富优先，盘前清空或异常时自动切新浪财经）"""
    fs = "m:90+t:2+f:!50" if category == "industry" else "m:90+t:3+f:!50"
    # 行业板块按成交额(f6)拉取前 180 个最活跃行业，完整覆盖白酒/医药/消费/银行等全部主流板块；
    # 概念板块按成交额(f6)拉取前 80 个核心热门概念，不因单日资金流向截断大板块
    fid = "f6"
    pz = "180" if category == "industry" else "80"
    try:
        resp = await client.get(
            EASTMONEY_CLIST_URL,
            params={
                "pn": "1",
                "pz": pz,
                "po": "1",
                "np": "1",
                "ut": EASTMONEY_UT,
                "fltt": "2",
                "invt": "2",
                "fid": fid,
                "fs": fs,
                "fields": "f12,f14,f2,f3,f6,f62,f184,f104,f105,f128,f136",
            },
            headers=KLINE_HEADERS,
            timeout=6.0,
        )
        resp.raise_for_status()
        em_sectors = parse_eastmoney_sectors(resp.json(), category)
        if em_sectors:
            return em_sectors, "东方财富实时资金流"
    except (httpx.HTTPError, OSError, ValueError):
        pass

    # 兜底通道：新浪财经板块资金流（拉取净流入靠前与净流出靠前合并去重，覆盖涨跌幅与资金流排行）
    fenlei = "0" if category == "industry" else "1"
    try:
        in_resp, out_resp = await asyncio.gather(
            client.get(
                SINA_SECTOR_FLOW_URL,
                params={
                    "page": "1",
                    "num": "35",
                    "sort": "netamount",
                    "asc": "0",
                    "fenlei": fenlei,
                },
                headers={"Referer": "https://vip.stock.finance.sina.com.cn/"},
                timeout=6.0,
            ),
            client.get(
                SINA_SECTOR_FLOW_URL,
                params={
                    "page": "1",
                    "num": "25",
                    "sort": "netamount",
                    "asc": "1",
                    "fenlei": fenlei,
                },
                headers={"Referer": "https://vip.stock.finance.sina.com.cn/"},
                timeout=6.0,
            ),
        )
        in_resp.raise_for_status()
        out_resp.raise_for_status()
        merged_by_code: dict[str, MarketSectorQuote] = {}
        for item in parse_sina_sectors(in_resp.json(), category) + parse_sina_sectors(
            out_resp.json(), category
        ):
            merged_by_code.setdefault(item.code, item)
        if merged_by_code:
            return list(merged_by_code.values()), "新浪财经板块资金流"
    except (httpx.HTTPError, OSError, ValueError):
        pass

    return [], ""


US_INDEX_TRACKER_RULES: tuple[tuple[str, str, str], ...] = (
    ("纳斯达克100", "usNDX", "纳指100"),
    ("纳指100", "usNDX", "纳指100"),
    ("纳斯达克", "usIXIC", "纳斯达克"),
    ("标普500", "usINX", "标普500"),
    ("道琼斯", "usDJI", "道琼斯"),
)


def match_us_index_tracker(fund_name: str) -> tuple[str, str] | None:
    """识别跟踪美股核心指数的 QDII 基金，返回 (腾讯指数代码, 展示简称)"""
    clean = fund_name.replace(" ", "").upper()
    for keyword, t_code, label in US_INDEX_TRACKER_RULES:
        if keyword.upper() in clean:
            return t_code, label
    return None


def _extract_tencent_trade_date(raw_ts: str) -> str | None:
    """从腾讯行情时间字段（如 2026-11-27 13:00:01 或 20261127160000）提取 YYYY-MM-DD"""
    text = raw_ts.strip()
    if len(text) >= 10 and text[4] == "-" and text[7] == "-":
        return text[:10]
    digits = "".join(ch for ch in text if ch.isdigit())
    if len(digits) >= 8:
        return f"{digits[:4]}-{digits[4:6]}-{digits[6:8]}"
    return None


def parse_tencent_us_index_changes(raw_text: str) -> dict[str, tuple[str, float]]:
    """解析腾讯美股指数最新已收盘交易日及涨跌幅（%），返回 {t_code: (trade_date, change_pct)}"""
    result: dict[str, tuple[str, float]] = {}
    for match in QUOTE_LINE_RE.finditer(raw_text):
        t_code, body = match.group(1), match.group(2)
        if not body:
            continue
        parts = body.split("~")
        if len(parts) <= 32:
            continue
        trade_date = _extract_tencent_trade_date(parts[30])
        change_pct = _to_float(parts[32])
        if trade_date and change_pct is not None:
            result[t_code] = (trade_date, round(change_pct, 2))
    return result


async def fetch_us_index_latest_changes(
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    t_codes: list[str],
) -> dict[str, tuple[str, float]]:
    """批量拉取美股核心指数上一交易日的收盘日期与涨跌幅（用于 QDII 指数联接精准估算）"""
    unique_codes = sorted(set(t_codes))
    if not unique_codes:
        return {}
    cache_key = f"us_idx_changes:{','.join(unique_codes)}"

    async def _load() -> dict[str, tuple[str, float]]:
        try:
            resp = await client.get(
                TENCENT_QUOTE_URL.format(codes=",".join(unique_codes)),
                headers={"Referer": "https://gu.qq.com/"},
                timeout=6.0,
            )
            resp.raise_for_status()
            return parse_tencent_us_index_changes(resp.text)
        except (httpx.HTTPError, OSError, ValueError):
            return {}

    return await cache.get_or_load(
        cache_key,
        ttl=120.0,
        loader=_load,
        should_cache=lambda m: len(m) > 0,
    )


async def fetch_market_overview(
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    *,
    force_refresh: bool = False,
) -> MarketOverviewResponse:
    """获取全球主要指数实时行情与 A 股行业/概念板块资金流全景"""
    now = now_shanghai()
    market_status = get_market_status(now)
    ttl = 20.0 if market_status == "trading" else 180.0
    cache_key = "market:overview:v1"

    if force_refresh:
        cache.delete(cache_key)

    async def _loader() -> MarketOverviewResponse:
        em_map, tx_map, (industries, ind_src), (concepts, con_src) = await asyncio.gather(
            _fetch_eastmoney_indices(client),
            _fetch_tencent_indices(client),
            _fetch_sectors_with_fallback(client, "industry"),
            _fetch_sectors_with_fallback(client, "concept"),
        )

        # 盘前东方财富 A 股三大指数主力净流入为空时，补拉最近交易日收盘主力资金流
        fallback_fflow: dict[str, tuple[float | None, float | None]] = {}
        need_fflow_secids = [
            secid
            for secid in ("1.000001", "0.399001", "0.399006")
            if (em_map.get(secid) or {}).get("main_net_inflow") is None
        ]
        if need_fflow_secids:
            ff_results = await asyncio.gather(
                *(_fetch_latest_day_fflow(client, s) for s in need_fflow_secids)
            )
            for secid, pair in zip(need_fflow_secids, ff_results, strict=False):
                if pair[0] is not None:
                    fallback_fflow[secid] = pair

        indices = merge_index_quotes(em_map, tx_map, fallback_fflow)
        idx_by_secid = {q.secid: q for q in indices}
        sh_idx = idx_by_secid.get("1.000001")
        sz_idx = idx_by_secid.get("0.399001")

        # 计算 A 股两市（沪+深）合计成交额、主力资金净流入及涨跌家数
        a_total_turnover: float | None = None
        if sh_idx and sz_idx and sh_idx.turnover is not None and sz_idx.turnover is not None:
            a_total_turnover = round(sh_idx.turnover + sz_idx.turnover, 2)

        a_main_net_inflow: float | None = None
        if (
            sh_idx
            and sz_idx
            and sh_idx.main_net_inflow is not None
            and sz_idx.main_net_inflow is not None
        ):
            a_main_net_inflow = round(sh_idx.main_net_inflow + sz_idx.main_net_inflow, 2)

        up_total: int | None = None
        down_total: int | None = None
        flat_total: int | None = None
        if (
            sh_idx
            and sz_idx
            and sh_idx.up_count is not None
            and sz_idx.up_count is not None
            and sh_idx.down_count is not None
            and sz_idx.down_count is not None
        ):
            up_total = sh_idx.up_count + sz_idx.up_count
            down_total = sh_idx.down_count + sz_idx.down_count
            flat_total = (sh_idx.flat_count or 0) + (sz_idx.flat_count or 0)

        source_label = ind_src or con_src or "公开行情接口"
        return MarketOverviewResponse(
            market_status=market_status,
            market_label=get_market_label(market_status),
            updated_at=now_shanghai().strftime("%Y-%m-%d %H:%M:%S"),
            summary=MarketBreadthSummary(
                a_total_turnover=a_total_turnover,
                a_main_net_inflow=a_main_net_inflow,
                up_count=up_total,
                down_count=down_total,
                flat_count=flat_total,
                sector_source=source_label,
            ),
            indices=indices,
            industry_sectors=industries,
            concept_sectors=concepts,
        )

    return await cache.get_or_load(
        cache_key,
        ttl=ttl,
        loader=_loader,
        should_cache=lambda resp: any(q.price is not None for q in resp.indices)
        or len(resp.industry_sectors) > 0,
    )
