import re
from dataclasses import dataclass

import httpx

from backend.app.schemas import StockMarket
from backend.app.services.cache import AsyncTTLCache

TENCENT_QUOTE_URL = "https://qt.gtimg.cn/q={codes}"
QUOTE_LINE_RE = re.compile(r'v_([a-zA-Z0-9._-]+)="([^"]*)"')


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
