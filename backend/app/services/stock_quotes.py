import re
from dataclasses import dataclass
from typing import Any

import httpx

from backend.app.schemas import (
    StockKlineBar,
    StockKlinePeriod,
    StockKlineResponse,
    StockMarket,
)
from backend.app.services.cache import AsyncTTLCache

TENCENT_QUOTE_URL = "https://qt.gtimg.cn/q={codes}"
TENCENT_KLINE_URL = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
EASTMONEY_KLINE_URL = "https://push2his.eastmoney.com/api/qt/stock/kline/get"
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


def secid_to_tencent_code(secid: str) -> tuple[str, StockMarket, str] | None:
    """
    将东方财富统一代码（如 1.600519 / 0.000333 / 116.00700 / 105.NVDA）
    或纯股票代码转换为腾讯行情代码及市场标识。
    """
    raw = secid.strip()
    if not raw:
        return None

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
    """规范化东方财富统一股票代码（secid），返回 (secid, market, pure_code)"""
    raw = secid.strip()
    if not raw:
        return None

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
    """将统一代码转为腾讯前复权 K 线代码（美股自动补齐 .OQ / .N / .AM 后缀）"""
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
