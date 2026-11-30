import asyncio
import re
from dataclasses import dataclass
from typing import Any, Literal

import httpx

from backend.app.schemas import (
    StockIntradayPoint,
    StockIntradayResponse,
    StockKlineBar,
    StockKlinePeriod,
    StockKlineResponse,
    StockMarket,
    StockMoneyFlowPoint,
    StockMoneyFlowSummary,
)
from backend.app.services.cache import AsyncTTLCache
from backend.app.services.market_clock import get_market_status

TENCENT_QUOTE_URL = "https://qt.gtimg.cn/q={codes}"
TENCENT_KLINE_URL = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
TENCENT_MINUTE_URL = "https://web.ifzq.gtimg.cn/appstock/app/minute/query"
EASTMONEY_KLINE_URL = "https://push2his.eastmoney.com/api/qt/stock/kline/get"
EASTMONEY_TRENDS_URL = "https://push2his.eastmoney.com/api/qt/stock/trends2/get"
EASTMONEY_FFLOW_KLINE_URL = "https://push2.eastmoney.com/api/qt/stock/fflow/kline/get"
EASTMONEY_STOCK_SNAPSHOT_URL = "https://push2.eastmoney.com/api/qt/stock/get"
EASTMONEY_KLINE_KLT: dict[StockKlinePeriod, str] = {
    "day": "101",
    "week": "102",
    "month": "103",
}
QUOTE_LINE_RE = re.compile(r'v_([a-zA-Z0-9._-]+)="([^"]*)"')
KLINE_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Referer": "https://quote.eastmoney.com/",
}

# 统一限制股票行情/分时/K线对上游的并发连接数
_STOCK_SEMAPHORE = asyncio.Semaphore(6)


@dataclass(slots=True)
class StockQuote:
    """单只股票实时行情快照"""

    tencent_code: str
    code: str
    market: StockMarket
    name: str
    price: float
    prev_close: float
    change_pct: float


# 全球主要港美股指数的东方财富 secid -> (腾讯代码, 市场, 纯代码) 映射
GLOBAL_INDEX_META: dict[str, tuple[str, StockMarket, str]] = {
    "100.HSI": ("hkHSI", "HK", "HSI"),
    "124.HSTECH": ("hkHSTECH", "HK", "HSTECH"),
    "100.HSCEI": ("hkHSCEI", "HK", "HSCEI"),
    "100.NDX100": ("usNDX", "US", "NDX100"),
    "100.NDX": ("usIXIC", "US", "IXIC"),
    "100.SPX": ("usINX", "US", "SPX"),
    "100.DJIA": ("usDJI", "US", "DJIA"),
}


def secid_to_tencent_code(secid: str) -> tuple[str, StockMarket, str] | None:
    """
    将东方财富统一代码（如 1.600519 / 0.000333 / 116.00700 / 105.NVDA / 100.NDX100）
    或纯股票代码转换为腾讯行情代码及市场标识。
    """
    raw = secid.strip()
    if not raw:
        return None

    upper_raw = raw.upper()
    if upper_raw in GLOBAL_INDEX_META:
        return GLOBAL_INDEX_META[upper_raw]

    if "." in raw:
        prefix, code = raw.split(".", 1)
        code = code.strip()
        if prefix == "1":
            return f"sh{code}", "A", code
        if prefix == "0":
            # 北交所 4/8/92 开头在腾讯接口用 bj，其余深市用 sz
            if code.startswith(("4", "8", "92")):
                return f"bj{code}", "A", code
            return f"sz{code}", "A", code
        if prefix in {"116", "128"}:
            return f"hk{code.zfill(5)}", "HK", code.zfill(5)
        if prefix in {"105", "106", "107"}:
            clean_us = code.split(".")[0].upper()
            return f"us{clean_us}", "US", clean_us

    # 无前缀纯代码兜底映射
    if raw.isdigit():
        if len(raw) == 6:
            if raw.startswith(("6", "9")):
                return f"sh{raw}", "A", raw
            if raw.startswith(("4", "8")):
                return f"bj{raw}", "A", raw
            return f"sz{raw}", "A", raw
        if len(raw) == 5:
            return f"hk{raw}", "HK", raw

    if raw.isalpha():
        clean_us = raw.upper()
        return f"us{clean_us}", "US", clean_us

    return None


def normalize_secid(secid: str) -> tuple[str, StockMarket, str] | None:
    """规范化东方财富统一股票或全球指数代码（secid），返回 (secid, market, pure_code)"""
    raw = secid.strip()
    if not raw:
        return None

    upper_raw = raw.upper()
    if upper_raw in GLOBAL_INDEX_META:
        _, market, pure_code = GLOBAL_INDEX_META[upper_raw]
        return upper_raw, market, pure_code

    if "." in raw:
        prefix, code = raw.split(".", 1)
        code = code.strip()
        if not code:
            return None
        if prefix in {"0", "1"} and code.isdigit():
            return f"{prefix}.{code}", "A", code
        if prefix in {"116", "128"} and code.isdigit():
            padded = code.zfill(5)
            return f"{prefix}.{padded}", "HK", padded
        if prefix in {"105", "106", "107"}:
            clean_us = code.split(".")[0].upper()
            if clean_us:
                return f"{prefix}.{clean_us}", "US", clean_us

    if raw.isdigit():
        if len(raw) == 6:
            prefix = "1" if raw.startswith(("6", "9")) else "0"
            return f"{prefix}.{raw}", "A", raw
        if len(raw) == 5:
            return f"116.{raw}", "HK", raw

    if raw.isalpha():
        clean_us = raw.upper()
        return f"105.{clean_us}", "US", clean_us

    return None


def secid_to_tencent_kline_code(secid: str) -> str | None:
    """将统一代码转为腾讯前复权 K 线代码（美股个股自动补齐 .OQ / .N / .AM 后缀，指数直通）"""
    upper_raw = secid.strip().upper()
    if upper_raw in GLOBAL_INDEX_META:
        return GLOBAL_INDEX_META[upper_raw][0]
    conv = secid_to_tencent_code(secid)
    if conv is None:
        return None
    t_code, market, pure_code = conv
    if market != "US":
        return t_code
    prefix = secid.strip().split(".", 1)[0] if "." in secid else "105"
    suffix_map = {"105": ".OQ", "106": ".N", "107": ".AM"}
    return f"us{pure_code}{suffix_map.get(prefix, '.OQ')}"


def parse_eastmoney_klines(payload: dict[str, Any]) -> tuple[str, list[StockKlineBar]]:
    """解析东方财富历史前复权 K 线响应"""
    data = payload.get("data")
    if not isinstance(data, dict):
        return "", []
    name = str(data.get("name") or "").strip()
    raw_lines = data.get("klines")
    if not isinstance(raw_lines, list):
        return name, []

    bars: list[StockKlineBar] = []
    for line in raw_lines:
        if not isinstance(line, str):
            continue
        parts = line.split(",")
        if len(parts) < 6:
            continue
        try:
            date = parts[0].strip()
            open_p = float(parts[1])
            close_p = float(parts[2])
            high_p = float(parts[3])
            low_p = float(parts[4])
            volume = float(parts[5])
            change_pct = float(parts[6]) if len(parts) >= 7 and parts[6] else None
        except ValueError:
            continue
        bars.append(
            StockKlineBar(
                date=date,
                open=open_p,
                close=close_p,
                high=high_p,
                low=low_p,
                volume=volume,
                change_pct=round(change_pct, 2) if change_pct is not None else None,
            )
        )
    return name, bars


def parse_tencent_klines(
    payload: dict[str, Any],
    t_code: str,
    period: StockKlinePeriod,
) -> tuple[str, list[StockKlineBar]]:
    """解析腾讯前复权 K 线响应，并根据前一根收盘价补算涨跌幅"""
    root = payload.get("data")
    if not isinstance(root, dict):
        return "", []
    stock_obj = root.get(t_code)
    if not isinstance(stock_obj, dict):
        return "", []

    name = ""
    qt = stock_obj.get("qt")
    if isinstance(qt, dict):
        qt_row = qt.get(t_code) or next(iter(qt.values()), None)
        if isinstance(qt_row, list) and len(qt_row) > 1:
            name = str(qt_row[1]).strip()

    rows = stock_obj.get(f"qfq{period}") or stock_obj.get(period)
    if not isinstance(rows, list):
        return name, []

    bars: list[StockKlineBar] = []
    prev_close: float | None = None
    for row in rows:
        if not isinstance(row, list) or len(row) < 6:
            continue
        try:
            date = str(row[0]).strip()
            open_p = float(row[1])
            close_p = float(row[2])
            high_p = float(row[3])
            low_p = float(row[4])
            volume = float(row[5])
        except (ValueError, TypeError):
            continue
        change_pct: float | None = None
        if prev_close and prev_close > 0:
            change_pct = round((close_p - prev_close) / prev_close * 100.0, 2)
        prev_close = close_p
        bars.append(
            StockKlineBar(
                date=date,
                open=open_p,
                close=close_p,
                high=high_p,
                low=low_p,
                volume=volume,
                change_pct=change_pct,
            )
        )
    return name, bars


async def fetch_stock_kline(
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    secid: str,
    period: StockKlinePeriod = "day",
    limit: int = 90,
    name_hint: str = "",
) -> StockKlineResponse | None:
    """
    拉取单只股票的前复权 K 线（A 股 / 港股 / 美股三市场全覆盖）：
    主通道：东方财富 push2his；备用通道：腾讯前复权 K 线接口。
    """
    norm = normalize_secid(secid)
    if norm is None:
        return None
    norm_secid, market, pure_code = norm
    safe_limit = max(30, min(180, limit))
    ttl = 120.0 if period == "day" else 600.0
    cache_key = f"kline:{norm_secid}:{period}:{safe_limit}"

    async def _load() -> StockKlineResponse:
        # 1. 主通道：东方财富 K 线（原生统一支持 A/HK/US）
        try:
            async with _STOCK_SEMAPHORE:
                resp = await client.get(
                    EASTMONEY_KLINE_URL,
                    params={
                        "secid": norm_secid,
                        "fields1": "f1,f2,f3,f4",
                        "fields2": "f51,f52,f53,f54,f55,f56,f59",
                        "klt": EASTMONEY_KLINE_KLT[period],
                        "fqt": "1",
                        "end": "20500101",
                        "lmt": str(safe_limit),
                    },
                    headers=KLINE_HEADERS,
                )
            resp.raise_for_status()
            em_name, bars = parse_eastmoney_klines(resp.json())
            if bars:
                return StockKlineResponse(
                    secid=norm_secid,
                    code=pure_code,
                    market=market,
                    name=em_name or name_hint or pure_code,
                    period=period,
                    source="eastmoney",
                    bars=bars,
                )
        except (httpx.HTTPError, OSError, ValueError):
            pass

        # 2. 备用通道：腾讯前复权 K 线
        t_code = secid_to_tencent_kline_code(norm_secid)
        if t_code:
            try:
                async with _STOCK_SEMAPHORE:
                    resp = await client.get(
                        TENCENT_KLINE_URL,
                        params={"param": f"{t_code},{period},,,{safe_limit},qfq"},
                        headers={"Referer": "https://gu.qq.com/"},
                    )
                resp.raise_for_status()
                qq_name, bars = parse_tencent_klines(resp.json(), t_code, period)
                if bars:
                    return StockKlineResponse(
                        secid=norm_secid,
                        code=pure_code,
                        market=market,
                        name=qq_name or name_hint or pure_code,
                        period=period,
                        source="tencent",
                        bars=bars,
                    )
            except (httpx.HTTPError, OSError, ValueError):
                pass

        return StockKlineResponse(
            secid=norm_secid,
            code=pure_code,
            market=market,
            name=name_hint or pure_code,
            period=period,
            source="eastmoney",
            bars=[],
        )

    result = await cache.get_or_load(
        cache_key,
        ttl=ttl,
        loader=_load,
        should_cache=lambda item: isinstance(item, StockKlineResponse) and len(item.bars) > 0,
    )
    if isinstance(result, StockKlineResponse):
        # 命中缓存时若外部传入更友好的中文名且缓存名称为纯代码，顺手补全展示名
        if name_hint and result.name == result.code:
            return result.model_copy(update={"name": name_hint})
        return result
    return None


def _safe_float(val: Any) -> float | None:
    if val is None or val == "-" or val == "":
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def _market_currency(market: StockMarket) -> Literal["CNY", "HKD", "USD"]:
    if market == "HK":
        return "HKD"
    if market == "US":
        return "USD"
    return "CNY"


def parse_eastmoney_trends(
    payload: dict[str, Any],
    market: StockMarket,
) -> tuple[str, float, list[StockIntradayPoint]]:
    """解析东方财富分时走势 trends2 响应"""
    data = payload.get("data")
    if not isinstance(data, dict):
        return "", 0.0, []
    name = str(data.get("name") or "").strip()
    pre_close = _safe_float(data.get("preClose")) or 0.0
    raw_trends = data.get("trends")
    if not isinstance(raw_trends, list):
        return name, pre_close, []

    points: list[StockIntradayPoint] = []
    for line in raw_trends:
        if not isinstance(line, str):
            continue
        parts = line.split(",")
        if len(parts) < 8:
            continue
        ts_full = parts[0].strip()
        time_str = ts_full.split(" ")[-1] if " " in ts_full else ts_full
        # 过滤 A 股与港股开盘前集合竞价空点，保证分时曲线聚焦连续竞价
        if market in {"A", "HK"} and time_str < "09:30":
            continue
        price = _safe_float(parts[2])
        if price is None or price <= 0:
            continue
        volume = _safe_float(parts[5]) or 0.0
        amount = _safe_float(parts[6]) or 0.0
        avg_price = _safe_float(parts[7])
        if avg_price is None or avg_price <= 0:
            avg_price = price

        change_pct = (
            round((price - pre_close) / pre_close * 100.0, 2) if pre_close > 0 else 0.0
        )
        points.append(
            StockIntradayPoint(
                time=time_str,
                price=price,
                avg_price=round(avg_price, 4),
                volume=volume,
                amount=amount,
                change_pct=change_pct,
            )
        )

    return name, pre_close, points


def parse_tencent_minute(
    payload: dict[str, Any],
    t_code: str,
) -> tuple[str, float, list[StockIntradayPoint]]:
    """解析腾讯分时备通道 minute/query 响应"""
    root = payload.get("data")
    if not isinstance(root, dict):
        return "", 0.0, []
    stock_obj = root.get(t_code)
    if not isinstance(stock_obj, dict):
        return "", 0.0, []

    name = ""
    pre_close = 0.0
    qt = stock_obj.get("qt")
    if isinstance(qt, dict):
        qt_row = qt.get(t_code) or next(iter(qt.values()), None)
        if isinstance(qt_row, list) and len(qt_row) > 4:
            name = str(qt_row[1]).strip()
            pre_close = _safe_float(qt_row[4]) or 0.0

    data_wrap = stock_obj.get("data")
    rows = data_wrap.get("data") if isinstance(data_wrap, dict) else None
    if not isinstance(rows, list):
        return name, pre_close, []

    points: list[StockIntradayPoint] = []
    prev_cum_vol = 0.0
    prev_cum_amt = 0.0
    for row in rows:
        if not isinstance(row, str):
            continue
        parts = row.split()
        if len(parts) < 3:
            continue
        hhmm = parts[0].strip()
        time_str = f"{hhmm[:2]}:{hhmm[2:]}" if len(hhmm) == 4 else hhmm
        price = _safe_float(parts[1])
        if price is None or price <= 0:
            continue
        cum_vol = _safe_float(parts[2]) or 0.0
        cum_amt = _safe_float(parts[3]) if len(parts) >= 4 else None
        bar_vol = max(0.0, cum_vol - prev_cum_vol)
        bar_amt = max(0.0, (cum_amt or 0.0) - prev_cum_amt) if cum_amt is not None else 0.0
        prev_cum_vol = cum_vol
        if cum_amt is not None:
            prev_cum_amt = cum_amt

        # A 股腾讯分时成交量单位为手（100 股），估算累计均价
        avg_price = price
        if cum_amt is not None and cum_vol > 0:
            unit = 100.0 if t_code.startswith(("sh", "sz", "bj")) else 1.0
            est_avg = cum_amt / (cum_vol * unit)
            if 0.5 * price <= est_avg <= 1.5 * price:
                avg_price = round(est_avg, 4)

        change_pct = (
            round((price - pre_close) / pre_close * 100.0, 2) if pre_close > 0 else 0.0
        )
        points.append(
            StockIntradayPoint(
                time=time_str,
                price=price,
                avg_price=avg_price,
                volume=bar_vol,
                amount=bar_amt,
                change_pct=change_pct,
            )
        )
    return name, pre_close, points


def parse_eastmoney_flow_snapshot(
    payload: dict[str, Any],
    market: StockMarket,
) -> StockMoneyFlowSummary:
    """解析东方财富实时主力/超大单/大单/中单/小单资金流入流出汇总（单位：元）"""
    currency = _market_currency(market)
    data = payload.get("data")
    if not isinstance(data, dict):
        return StockMoneyFlowSummary(available=False, currency=currency)

    main_in = _safe_float(data.get("f135"))
    main_out = _safe_float(data.get("f136"))
    main_net = _safe_float(data.get("f137"))
    super_in = _safe_float(data.get("f138"))
    super_out = _safe_float(data.get("f139"))
    super_net = _safe_float(data.get("f140"))
    large_in = _safe_float(data.get("f141"))
    large_out = _safe_float(data.get("f142"))
    large_net = _safe_float(data.get("f143"))
    med_in = _safe_float(data.get("f144"))
    med_out = _safe_float(data.get("f145"))
    med_net = _safe_float(data.get("f146"))
    small_in = _safe_float(data.get("f147"))
    small_out = _safe_float(data.get("f148"))
    small_net = _safe_float(data.get("f149"))

    # 全部关键字段缺失则认为该市场/标的未提供拆单资金流向
    if main_in is None and main_out is None and main_net is None:
        return StockMoneyFlowSummary(available=False, currency=currency)

    m_in = main_in or 0.0
    m_out = main_out or 0.0
    m_net = main_net if main_net is not None else (m_in - m_out)
    s_in = super_in or 0.0
    s_out = super_out or 0.0
    s_net = super_net if super_net is not None else (s_in - s_out)
    l_in = large_in or 0.0
    l_out = large_out or 0.0
    l_net = large_net if large_net is not None else (l_in - l_out)
    md_in = med_in or 0.0
    md_out = med_out or 0.0
    md_net = med_net if med_net is not None else (md_in - md_out)
    sm_in = small_in or 0.0
    sm_out = small_out or 0.0
    sm_net = small_net if small_net is not None else (sm_in - sm_out)

    total_in = m_in + md_in + sm_in
    total_out = m_out + md_out + sm_out
    if total_in == 0.0 and total_out == 0.0 and m_net == 0.0:
        return StockMoneyFlowSummary(available=False, currency=currency)

    return StockMoneyFlowSummary(
        available=True,
        currency=currency,
        main_inflow=m_in,
        main_outflow=m_out,
        main_net=m_net,
        super_large_inflow=s_in,
        super_large_outflow=s_out,
        super_large_net=s_net,
        large_inflow=l_in,
        large_outflow=l_out,
        large_net=l_net,
        medium_inflow=md_in,
        medium_outflow=md_out,
        medium_net=md_net,
        small_inflow=sm_in,
        small_outflow=sm_out,
        small_net=sm_net,
        total_inflow=total_in,
        total_outflow=total_out,
    )


def parse_eastmoney_flow_series(payload: dict[str, Any]) -> list[StockMoneyFlowPoint]:
    """解析东方财富盘中分时主力资金净流入序列（单位：元）"""
    data = payload.get("data")
    if not isinstance(data, dict):
        return []
    raw_lines = data.get("klines")
    if not isinstance(raw_lines, list):
        return []

    series: list[StockMoneyFlowPoint] = []
    for line in raw_lines:
        if not isinstance(line, str):
            continue
        parts = line.split(",")
        if len(parts) < 6:
            continue
        ts_full = parts[0].strip()
        time_str = ts_full.split(" ")[-1] if " " in ts_full else ts_full
        main_net = _safe_float(parts[1])
        small_net = _safe_float(parts[2])
        med_net = _safe_float(parts[3])
        large_net = _safe_float(parts[4])
        super_net = _safe_float(parts[5])
        if main_net is None:
            continue
        series.append(
            StockMoneyFlowPoint(
                time=time_str,
                main_net=main_net,
                small_net=small_net or 0.0,
                medium_net=med_net or 0.0,
                large_net=large_net or 0.0,
                super_large_net=super_net or 0.0,
            )
        )
    return series


async def fetch_stock_intraday(
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    secid: str,
    name_hint: str = "",
) -> StockIntradayResponse | None:
    """
    并发拉取单只股票的当日分时走势与实时资金流入流出（支持 A 股 / 港股 / 美股）：
    - 分时主通道东方财富 trends2，失败自动降级腾讯 minute 接口
    - 资金流向支持 A 股全量拆单明细与盘中净流入曲线，非披露市场优雅降级提示
    """
    norm = normalize_secid(secid)
    if norm is None:
        return None
    norm_secid, market, pure_code = norm
    currency = _market_currency(market)
    ttl = 20.0 if get_market_status() == "trading" else 120.0
    cache_key = f"intraday:{norm_secid}"

    async def _fetch_trends() -> tuple[
        str, float, Literal["eastmoney", "tencent"], list[StockIntradayPoint]
    ]:
        try:
            async with _STOCK_SEMAPHORE:
                resp = await client.get(
                    EASTMONEY_TRENDS_URL,
                    params={
                        "secid": norm_secid,
                        "fields1": "f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13",
                        "fields2": "f51,f52,f53,f54,f55,f56,f57,f58",
                        "ndays": "1",
                    },
                    headers=KLINE_HEADERS,
                )
            resp.raise_for_status()
            em_name, pre_close, pts = parse_eastmoney_trends(resp.json(), market)
            if pts:
                return em_name, pre_close, "eastmoney", pts
        except (httpx.HTTPError, OSError, ValueError):
            pass

        t_code = secid_to_tencent_kline_code(norm_secid)
        if t_code:
            try:
                async with _STOCK_SEMAPHORE:
                    resp = await client.get(
                        TENCENT_MINUTE_URL,
                        params={"code": t_code},
                        headers={"Referer": "https://gu.qq.com/"},
                    )
                resp.raise_for_status()
                qq_name, pre_close, pts = parse_tencent_minute(resp.json(), t_code)
                if pts:
                    return qq_name, pre_close, "tencent", pts
            except (httpx.HTTPError, OSError, ValueError):
                pass

        return "", 0.0, "eastmoney", []

    async def _fetch_flow_snapshot() -> StockMoneyFlowSummary:
        if market == "US":
            return StockMoneyFlowSummary(
                available=False,
                currency=currency,
                note="美股交易所未公开盘中主力/散户拆单资金流向数据",
            )
        try:
            async with _STOCK_SEMAPHORE:
                resp = await client.get(
                    EASTMONEY_STOCK_SNAPSHOT_URL,
                    params={
                        "secid": norm_secid,
                        "fields": (
                            "f57,f58,f60,f135,f136,f137,f138,f139,f140,"
                            "f141,f142,f143,f144,f145,f146,f147,f148,f149"
                        ),
                    },
                    headers=KLINE_HEADERS,
                )
            resp.raise_for_status()
            summary = parse_eastmoney_flow_snapshot(resp.json(), market)
            if not summary.available and not summary.note:
                summary.note = (
                    "该港股暂未提供实时拆单资金流向明细"
                    if market == "HK"
                    else "暂无最新主力资金流向数据"
                )
            return summary
        except (httpx.HTTPError, OSError, ValueError):
            return StockMoneyFlowSummary(
                available=False,
                currency=currency,
                note="资金流向数据暂时不可用，请稍后重试",
            )

    async def _fetch_flow_series() -> list[StockMoneyFlowPoint]:
        # 仅 A 股分时资金流向口径稳定为人民币元；美股无此接口、港股口径单位存在差异
        if market != "A":
            return []
        try:
            async with _STOCK_SEMAPHORE:
                resp = await client.get(
                    EASTMONEY_FFLOW_KLINE_URL,
                    params={
                        "secid": norm_secid,
                        "lmt": "0",
                        "klt": "1",
                        "fields1": "f1,f2,f3,f7",
                        "fields2": "f51,f52,f53,f54,f55,f56",
                    },
                    headers=KLINE_HEADERS,
                )
            resp.raise_for_status()
            return parse_eastmoney_flow_series(resp.json())
        except (httpx.HTTPError, OSError, ValueError):
            return []

    async def _load() -> StockIntradayResponse:
        (name, pre_close, src, pts), summary, flow_series = await asyncio.gather(
            _fetch_trends(),
            _fetch_flow_snapshot(),
            _fetch_flow_series(),
        )
        # 若快照暂无但盘中资金流序列有数据，用最后一根净流入兜底展示
        if not summary.available and flow_series:
            last = flow_series[-1]
            summary = StockMoneyFlowSummary(
                available=True,
                currency=currency,
                main_net=last.main_net,
                super_large_net=last.super_large_net,
                large_net=last.large_net,
                medium_net=last.medium_net,
                small_net=last.small_net,
            )

        return StockIntradayResponse(
            secid=norm_secid,
            code=pure_code,
            market=market,
            name=name or name_hint or pure_code,
            pre_close=pre_close,
            source=src,
            points=pts,
            money_flow_summary=summary,
            money_flow_series=flow_series,
        )

    result = await cache.get_or_load(
        cache_key,
        ttl=ttl,
        loader=_load,
        should_cache=lambda item: (
            isinstance(item, StockIntradayResponse)
            and (len(item.points) > 0 or item.money_flow_summary.available)
        ),
    )
    if isinstance(result, StockIntradayResponse):
        if name_hint and result.name == result.code:
            return result.model_copy(update={"name": name_hint})
        return result
    return None


def parse_tencent_quotes(text: str) -> dict[str, StockQuote]:
    """解析腾讯行情接口返回的批量字符串"""
    results: dict[str, StockQuote] = {}
    for match in QUOTE_LINE_RE.finditer(text):
        tencent_code, payload = match.group(1), match.group(2)
        if not payload:
            continue
        parts = payload.split("~")
        if len(parts) < 33:
            continue

        market: StockMarket
        if tencent_code.startswith("hk"):
            market = "HK"
        elif tencent_code.startswith("us"):
            market = "US"
        else:
            market = "A"

        try:
            price = float(parts[3]) if parts[3] else 0.0
            prev_close = float(parts[4]) if parts[4] else 0.0
            change_pct = float(parts[32]) if parts[32] else 0.0
        except ValueError:
            continue

        # 某些休市或停牌标的 price 为 0 时用昨收兜底
        if price == 0.0 and prev_close > 0:
            price = prev_close
            change_pct = 0.0

        code = parts[2].split(".")[0] if parts[2] else tencent_code[2:]
        results[tencent_code] = StockQuote(
            tencent_code=tencent_code,
            code=code,
            market=market,
            name=parts[1],
            price=price,
            prev_close=prev_close,
            change_pct=round(change_pct, 2),
        )
    return results


async def fetch_stock_quotes(
    client: httpx.AsyncClient,
    cache: AsyncTTLCache,
    secids: list[str],
    ttl: float,
) -> dict[str, StockQuote]:
    """批量拉取 A 股 / 港股 / 美股实时行情（按标的分片缓存）"""
    mapped: dict[str, tuple[str, StockMarket, str]] = {}
    for secid in secids:
        conv = secid_to_tencent_code(secid)
        if conv is not None:
            mapped[secid] = conv

    output: dict[str, StockQuote] = {}
    missing_tencent_codes: list[str] = []

    for _secid, (t_code, _, _) in mapped.items():
        cached = cache.get(f"stock:{t_code}")
        if isinstance(cached, StockQuote):
            output[t_code] = cached
        elif t_code not in missing_tencent_codes:
            missing_tencent_codes.append(t_code)

    if missing_tencent_codes:
        # 腾讯行情单次最多查询约 60 只，做分批保护
        for idx in range(0, len(missing_tencent_codes), 50):
            chunk = missing_tencent_codes[idx : idx + 50]
            url = TENCENT_QUOTE_URL.format(codes=",".join(chunk))
            try:
                async with _STOCK_SEMAPHORE:
                    resp = await client.get(url, headers={"Referer": "https://gu.qq.com/"})
                resp.raise_for_status()
                decoded = resp.content.decode("gbk", errors="replace")
                parsed = parse_tencent_quotes(decoded)
                for t_code, quote in parsed.items():
                    cache.set(f"stock:{t_code}", quote, ttl)
                    output[t_code] = quote
            except (httpx.HTTPError, OSError):
                continue

    return output
