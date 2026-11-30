import asyncio
import html
import json
import re
from dataclasses import dataclass
from datetime import datetime

import httpx

from backend.app.config import settings
from backend.app.schemas import (
    FundDetail,
    FundQuote,
    FundSearchItem,
    HoldingStock,
    NetWorthPoint,
    QuotesBatchResponse,
)
from backend.app.services.cache import AsyncTTLCache
from backend.app.services.market_clock import (
    SHANGHAI_TZ,
    get_market_label,
    get_market_status,
    is_intraday_session_active,
    latest_expected_nav_date,
    now_shanghai,
)
from backend.app.services.market_overview import (
    fetch_us_index_latest_changes,
    match_us_index_tracker,
)
from backend.app.services.stock_quotes import (
    StockQuote,
    fetch_stock_quotes,
    secid_to_tencent_code,
)

VALUATION_URLS = (
    "https://fundcomapi.tiantianfunds.com/mm/newCore/FundValuationLast",
    "https://fundcomapi.eastmoney.com/mm/newCore/FundValuationLast",
)
MNF_OFFICIAL_NAV_URL = "https://fundmobapi.eastmoney.com/FundMNewApi/FundMNFInfo"
SEARCH_URL = "https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx"
PINGZHONG_URL = "https://fund.eastmoney.com/pingzhongdata/{code}.js"
HOLDINGS_URL = "http://fundf10.eastmoney.com/FundArchivesDatas.aspx"

COMMON_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Referer": "https://fund.eastmoney.com/",
}

FUND_CODE_RE = re.compile(r"^\d{6}$")
TBODY_RE = re.compile(r"<tbody>(.*?)</tbody>", re.DOTALL | re.IGNORECASE)
TR_RE = re.compile(r"<tr[^>]*>(.*?)</tr>", re.DOTALL | re.IGNORECASE)
TD_RE = re.compile(r"<td[^>]*>(.*?)</td>", re.DOTALL | re.IGNORECASE)
UNIFY_SECID_RE = re.compile(r"unify/r/([0-9]+\.[A-Za-z0-9._-]+)")
REPORT_DATE_RE = re.compile(r"截止至：<font[^>]*>(\d{4}-\d{2}-\d{2})</font>")
PERCENT_RE = re.compile(r"(\d+(?:\.\d+)?)%")
TAG_RE = re.compile(r"<[^>]+>")


@dataclass(slots=True)
class RawHolding:
    """解析后的单条基金重仓股基础记录"""

    code: str
    secid: str
    name: str
    weight_pct: float


@dataclass(slots=True)
class RawFundMeta:
    """从 pingzhongdata 与 jjcc 解析并缓存的基金静态/低频元数据"""

    code: str
    name: str
    nav_history: list[NetWorthPoint]
    latest_nav: float | None
    latest_nav_date: str | None
    latest_nav_change_pct: float | None
    holdings_report_date: str | None
    holdings: list[RawHolding]


def sanitize_codes(raw_codes: str) -> list[str]:
    """清洗并去重基金代码列表，过滤非法输入"""
    seen: set[str] = set()
    cleaned: list[str] = []
    for part in raw_codes.split(","):
        code = part.strip()
        if FUND_CODE_RE.match(code) and code not in seen:
            seen.add(code)
            cleaned.append(code)
    return cleaned[: settings.max_codes_per_request]


def _extract_js_var(text: str, var_name: str) -> str | None:
    pattern = re.compile(rf"var\s+{re.escape(var_name)}\s*=\s*(.*?);", re.DOTALL)
    match = pattern.search(text)
    return match.group(1).strip() if match else None


def parse_pingzhongdata(code: str, text: str) -> tuple[str, list[NetWorthPoint], list[str]]:
    """解析 pingzhongdata/{code}.js 提取基金名称、历史净值走势与重仓股代码"""
    name = code
    raw_name = _extract_js_var(text, "fS_name")
    if raw_name:
        try:
            name = str(json.loads(raw_name))
        except json.JSONDecodeError:
            name = raw_name.strip('"\' ')

    history: list[NetWorthPoint] = []
    raw_trend = _extract_js_var(text, "Data_netWorthTrend")
    if raw_trend:
        try:
            trend_list = json.loads(raw_trend)
            # 仅保留最近 380 个交易日（超过 1 年），减少内存与传输体积
            for item in trend_list[-380:]:
                ts = item.get("x")
                nav = item.get("y")
                if ts is None or nav is None:
                    continue
                dt = datetime.fromtimestamp(ts / 1000, tz=SHANGHAI_TZ)
                eq = item.get("equityReturn")
                change_pct = round(float(eq), 2) if eq not in (None, "") else None
                history.append(
                    NetWorthPoint(
                        date=dt.strftime("%Y-%m-%d"),
                        nav=round(float(nav), 4),
                        change_pct=change_pct,
                    )
                )
        except (json.JSONDecodeError, TypeError, ValueError):
            pass

    stock_codes: list[str] = []
    raw_stocks = _extract_js_var(text, "stockCodesNew")
    if raw_stocks:
        try:
            parsed_stocks = json.loads(raw_stocks)
            if isinstance(parsed_stocks, list):
                stock_codes = [str(x).strip() for x in parsed_stocks if str(x).strip()]
        except json.JSONDecodeError:
            pass

    return name, history, stock_codes


def parse_jjcc_holdings(text: str) -> tuple[str | None, list[RawHolding]]:
    """解析东方财富 FundArchivesDatas(type=jjcc) HTML 表格，提取最新一期前十大重仓股与权重"""
    date_match = REPORT_DATE_RE.search(text)
    report_date = date_match.group(1) if date_match else None

    tbody_match = TBODY_RE.search(text)
    if not tbody_match:
        return report_date, []

    holdings: list[RawHolding] = []
    for tr_match in TR_RE.finditer(tbody_match.group(1)):
        tds = TD_RE.findall(tr_match.group(1))
        if len(tds) < 7:
            continue

        code_cell = tds[1]
        name_cell = tds[2]

        secid_match = UNIFY_SECID_RE.search(code_cell) or UNIFY_SECID_RE.search(name_cell)
        plain_code = html.unescape(TAG_RE.sub("", code_cell)).strip()
        stock_name = html.unescape(TAG_RE.sub("", name_cell)).strip()
        secid = secid_match.group(1) if secid_match else plain_code

        # 在剩余单元格中查找第一个百分比作为“占净值比例”
        weight_pct: float | None = None
        for cell in tds[3:]:
            clean_cell = html.unescape(TAG_RE.sub("", cell)).strip()
            pct_match = PERCENT_RE.search(clean_cell)
            if pct_match:
                weight_pct = float(pct_match.group(1))
                break

        if plain_code and weight_pct is not None and weight_pct > 0:
            holdings.append(
                RawHolding(
                    code=plain_code,
                    secid=secid,
                    name=stock_name or plain_code,
                    weight_pct=round(weight_pct, 2),
                )
            )

    return report_date, holdings[:10]


def _safe_float(raw: object) -> float | None:
    if raw in (None, "", "--"):
        return None
    try:
        val = float(raw)  # type: ignore[arg-type]
        return val if val == val else None
    except (TypeError, ValueError):
        return None


def _date_diff_days(newer_ymd: str, older_ymd: str) -> int | None:
    try:
        d1 = datetime.strptime(newer_ymd[:10], "%Y-%m-%d").date()
        d2 = datetime.strptime(older_ymd[:10], "%Y-%m-%d").date()
        return (d1 - d2).days
    except ValueError:
        return None


def _resolve_nav_change_pct(
    nav: float | None,
    nav_date: str | None,
    raw_nav_change_pct: float | None,
    meta: RawFundMeta | None,
) -> float | None:
    """
    严格按 nav_date 对齐官方真实日涨跌幅，防止晚间刚出新净值时串用上一交易日的涨跌幅：
    1. 优先采用双通道实时接口返回的 NAVCHGRT；
    2. 仅当 pingzhongdata 最新日期与 nav_date 一致时，直接采用其 latest_nav_change_pct；
    3. 若历史序列存在相邻上一交易日（<= 15 天内）正式净值，由 (nav / prev_nav - 1) * 100 精确反算；
    4. 其他情况安全回退至已知官方涨跌幅。
    """
    if raw_nav_change_pct is not None:
        return round(raw_nav_change_pct, 2)

    if (
        meta
        and nav_date
        and meta.latest_nav_date == nav_date
        and meta.latest_nav_change_pct is not None
    ):
        return round(meta.latest_nav_change_pct, 2)

    if nav is not None and nav > 0 and nav_date and meta and meta.nav_history:
        for pt in reversed(meta.nav_history):
            if pt.date < nav_date and pt.nav > 0:
                gap = _date_diff_days(nav_date, pt.date)
                if gap is not None and 1 <= gap <= 15:
                    return round((nav / pt.nav - 1.0) * 100.0, 2)
                break

    if meta and meta.latest_nav_change_pct is not None:
        return round(meta.latest_nav_change_pct, 2)

    return None


def _is_holdings_report_stale(report_date: str | None, current_dt: datetime) -> bool:
    """判断重仓季报是否已过期超过 18 个月（如联接基金残留多年以前的零星旧股票持仓）"""
    if not report_date:
        return False
    try:
        rpt = datetime.strptime(report_date.strip()[:10], "%Y-%m-%d").date()
        return (current_dt.date() - rpt).days > 540
    except ValueError:
        return False


def calculate_holdings_estimate(
    holdings: list[RawHolding],
    stock_quotes: dict[str, StockQuote],
    base_nav: float | None,
) -> tuple[float | None, float | None, float]:
    """
    基于前十大重仓股权重与实时涨跌幅计算估值涨跌幅：
    - 股票占比合计 < 5%：不足以代表基金波动，返回 None 降级为 nav_only。
    - 5% <= 合计 < 30%（固收+/二级债基/低仓位混合）：按真实净值权重贡献计算（weighted_sum / 100），
      避免把少量股票仓位放大为 100% 导致债基涨跌幅失真。
    - 合计 >= 30%（主流股票/偏股混合基金）：按匹配权重归一化加权估算。
    返回: (estimated_change_pct, estimated_nav, total_coverage_pct)
    """
    weighted_sum = 0.0
    matched_weight = 0.0
    total_coverage = sum(h.weight_pct for h in holdings)

    if total_coverage < 5.0:
        return None, None, round(total_coverage, 2)

    for holding in holdings:
        conv = secid_to_tencent_code(holding.secid) or secid_to_tencent_code(holding.code)
        if conv is None:
            continue
        t_code = conv[0]
        quote = stock_quotes.get(t_code)
        if quote is None:
            continue
        weighted_sum += holding.weight_pct * quote.change_pct
        matched_weight += holding.weight_pct

    if matched_weight <= 0:
        return None, None, round(total_coverage, 2)

    if total_coverage < 30.0:
        est_pct = round(weighted_sum / 100.0, 2)
    else:
        est_pct = round(weighted_sum / matched_weight, 2)

    est_nav = round(base_nav * (1 + est_pct / 100), 4) if base_nav is not None else None
    return est_pct, est_nav, round(total_coverage, 2)


class FundProvider:
    """公募基金多源数据聚合与缓存服务"""

    def __init__(self, client: httpx.AsyncClient, cache: AsyncTTLCache) -> None:
        self._client = client
        self._cache = cache
        # 限制对东方财富/天天基金的并发连接数，避免 15+ 只自选同时请求触发风控或超时
        self._sem = asyncio.Semaphore(6)
        # 记录搜索接口已知的基金类型映射，补齐详情与行情快照的 fund_type
        self._known_types: dict[str, str] = {}

    async def search_funds(self, query: str) -> list[FundSearchItem]:
        """模糊搜索公募基金（代码 / 名称 / 拼音）"""
        keyword = query.strip()
        if not keyword:
            return []

        cache_key = f"search:{keyword.lower()}"

        async def _load() -> list[FundSearchItem]:
            try:
                resp = await self._client.get(
                    SEARCH_URL,
                    params={"m": "1", "key": keyword},
                    headers=COMMON_HEADERS,
                )
                resp.raise_for_status()
                payload = resp.json()
            except (httpx.HTTPError, OSError, ValueError):
                return []
            items: list[FundSearchItem] = []
            for row in payload.get("Datas") or []:
                # 只保留公募基金分类（CATEGORY == 700）
                if row.get("CATEGORY") != 700:
                    continue
                code = str(row.get("CODE") or "").strip()
                if not FUND_CODE_RE.match(code):
                    continue
                base_info = row.get("FundBaseInfo") or {}
                raw_nav = base_info.get("DWJZ")
                nav: float | None = None
                if raw_nav not in (None, ""):
                    try:
                        nav = round(float(raw_nav), 4)
                    except (TypeError, ValueError):
                        nav = None
                ftype = str(base_info.get("FTYPE") or "")
                if ftype:
                    self._known_types[code] = ftype
                items.append(
                    FundSearchItem(
                        code=code,
                        name=str(row.get("NAME") or code),
                        fund_type=ftype,
                        pinyin=str(row.get("JP") or ""),
                        nav=nav,
                        nav_date=base_info.get("FSRQ") or None,
                    )
                )
            return items[:20]

        return await self._cache.get_or_load(
            cache_key,
            settings.search_cache_ttl,
            _load,
            should_cache=lambda items: len(items) > 0,
        )

    async def _fetch_valuation_last(self, codes: list[str]) -> dict[str, dict[str, object]]:
        """主备域名自动切换请求新版批量估值接口（自动分片，每片最多 10 只）"""
        if not codes:
            return {}

        async def _fetch_chunk(chunk: list[str]) -> dict[str, dict[str, object]]:
            params = {
                "FCODES": ",".join(chunk),
                "FIELDS": "FCODE,SHORTNAME,GSZZL,GZTIME,GSZ,NAV,PDATE,NAVCHGRT",
            }
            for url in VALUATION_URLS:
                try:
                    async with self._sem:
                        resp = await self._client.get(url, params=params, headers=COMMON_HEADERS)
                    resp.raise_for_status()
                    body = resp.json()
                    rows = body.get("data") or []
                    if rows:
                        return {str(row["FCODE"]): row for row in rows if row.get("FCODE")}
                except (httpx.HTTPError, OSError, ValueError, KeyError):
                    continue
            return {}

        chunks = [codes[i : i + 10] for i in range(0, len(codes), 10)]
        chunk_results = await asyncio.gather(*(_fetch_chunk(c) for c in chunks))
        merged: dict[str, dict[str, object]] = {}
        for part in chunk_results:
            merged.update(part)
        return merged

    async def _fetch_mnf_official_navs(self, codes: list[str]) -> dict[str, dict[str, object]]:
        """
        天天基金移动端批量官方净值接口（晚间公布正式净值通常最快）：
        用于晚间净值公布窗口与 FundValuationLast 双通道竞速，按 PDATE 择新合并。
        """
        if not codes:
            return {}

        async def _fetch_chunk(chunk: list[str]) -> dict[str, dict[str, object]]:
            params = {
                "pageIndex": "1",
                "pageSize": str(len(chunk)),
                "plat": "Android",
                "appType": "ttjj",
                "product": "EFund",
                "Version": "1",
                "deviceid": "fundpulse",
                "Fcodes": ",".join(chunk),
            }
            try:
                async with self._sem:
                    resp = await self._client.get(
                        MNF_OFFICIAL_NAV_URL, params=params, headers=COMMON_HEADERS
                    )
                resp.raise_for_status()
                body = resp.json()
                rows = body.get("Datas") or []
                return {str(row["FCODE"]): row for row in rows if row.get("FCODE")}
            except (httpx.HTTPError, OSError, ValueError, KeyError):
                return {}

        chunks = [codes[i : i + 25] for i in range(0, len(codes), 25)]
        chunk_results = await asyncio.gather(*(_fetch_chunk(c) for c in chunks))
        merged: dict[str, dict[str, object]] = {}
        for part in chunk_results:
            merged.update(part)
        return merged

    async def _get_pingzhong_meta(self, code: str) -> tuple[str, list[NetWorthPoint], list[str]]:
        """拉取并缓存单只基金的 pingzhongdata（历史净值、最新官方日涨跌幅、重仓代码）"""
        cache_key = f"pz:{code}"

        async def _load() -> tuple[str, list[NetWorthPoint], list[str]]:
            try:
                async with self._sem:
                    resp = await self._client.get(
                        PINGZHONG_URL.format(code=code), headers=COMMON_HEADERS
                    )
                if resp.is_success:
                    return parse_pingzhongdata(
                        code, resp.content.decode("utf-8-sig", errors="replace")
                    )
            except (httpx.HTTPError, OSError):
                pass
            return code, [], []

        return await self._cache.get_or_load(
            cache_key,
            settings.detail_cache_ttl,
            _load,
            should_cache=lambda res: bool(res[1]),
        )

    async def _get_jjcc_holdings(
        self,
        code: str,
        fallback_stock_codes: list[str],
    ) -> tuple[str | None, list[RawHolding]]:
        """按需拉取并缓存单只基金前十大重仓股与权重（区分纯债空持仓与网络失败）"""
        cache_key = f"jjcc:{code}"

        async def _load() -> tuple[str | None, list[RawHolding], bool]:
            report_date: str | None = None
            holdings: list[RawHolding] = []
            upstream_ok = False
            try:
                async with self._sem:
                    resp = await self._client.get(
                        HOLDINGS_URL,
                        params={"type": "jjcc", "code": code, "topline": "10"},
                        headers=COMMON_HEADERS,
                    )
                if resp.is_success:
                    upstream_ok = True
                    report_date, holdings = parse_jjcc_holdings(
                        resp.content.decode("utf-8-sig", errors="replace")
                    )
            except (httpx.HTTPError, OSError):
                pass

            if not holdings and fallback_stock_codes:
                equal_w = round(100.0 / len(fallback_stock_codes), 2)
                holdings = [
                    RawHolding(
                        code=sc.split(".")[-1],
                        secid=sc,
                        name=sc.split(".")[-1],
                        weight_pct=equal_w,
                    )
                    for sc in fallback_stock_codes[:10]
                ]
            return report_date, holdings, upstream_ok

        r_date, h_list, _ok = await self._cache.get_or_load(
            cache_key,
            settings.detail_cache_ttl,
            _load,
            should_cache=lambda res: res[2] or len(res[1]) > 0,
        )
        return r_date, h_list

    async def _get_fund_meta(self, code: str, *, include_holdings: bool = True) -> RawFundMeta:
        """组合 pingzhongdata 与按需重仓股元数据"""
        name, history, fallback_stock_codes = await self._get_pingzhong_meta(code)
        report_date: str | None = None
        holdings: list[RawHolding] = []
        if include_holdings:
            report_date, holdings = await self._get_jjcc_holdings(code, fallback_stock_codes)

        latest_point = history[-1] if history else None
        return RawFundMeta(
            code=code,
            name=name,
            nav_history=history,
            latest_nav=latest_point.nav if latest_point else None,
            latest_nav_date=latest_point.date if latest_point else None,
            latest_nav_change_pct=latest_point.change_pct if latest_point else None,
            holdings_report_date=report_date,
            holdings=holdings,
        )

    async def fetch_batch_quotes(
        self,
        codes: list[str],
        *,
        force_refresh: bool = False,
    ) -> QuotesBatchResponse:
        """批量获取基金四态估值快照（带缓存、晚间双通道实际净值竞速与重仓股兜底估算）"""
        current_dt = now_shanghai()
        today_str = current_dt.strftime("%Y-%m-%d")
        intraday_active = is_intraday_session_active(current_dt)
        expected_nav_date_str = latest_expected_nav_date(current_dt).strftime("%Y-%m-%d")
        market_status = get_market_status(current_dt)
        market_label = get_market_label(market_status)
        if market_status == "trading":
            cache_ttl = settings.quote_cache_ttl_trading
        elif market_status == "after_hours_settlement":
            cache_ttl = settings.quote_cache_ttl_settlement
        else:
            cache_ttl = settings.quote_cache_ttl_closed

        if not codes:
            return QuotesBatchResponse(
                market_status=market_status,
                market_label=market_label,
                server_time=current_dt.strftime("%Y-%m-%d %H:%M:%S"),
                today_date=expected_nav_date_str,
                confirmed_count=0,
                total_count=0,
                quotes=[],
            )

        batch_key = f"batch:{','.join(sorted(codes))}:{market_status}:{expected_nav_date_str}"
        if force_refresh:
            self._cache.delete(batch_key)

        async def _load_quotes() -> list[FundQuote]:
            # 先轻量并发拉取批量估值与 pingzhongdata；晚间公布窗口或手动刷新额外并发拉取 FundMNFInfo
            fetch_mnf = market_status == "after_hours_settlement" or force_refresh
            if fetch_mnf:
                val_map, mnf_map, meta_list = await asyncio.gather(
                    self._fetch_valuation_last(codes),
                    self._fetch_mnf_official_navs(codes),
                    asyncio.gather(
                        *(self._get_fund_meta(c, include_holdings=False) for c in codes),
                        return_exceptions=True,
                    ),
                )
            else:
                val_map, meta_list = await asyncio.gather(
                    self._fetch_valuation_last(codes),
                    asyncio.gather(
                        *(self._get_fund_meta(c, include_holdings=False) for c in codes),
                        return_exceptions=True,
                    ),
                )
                mnf_map = {}

            # 合并双通道官方净值：若 FundMNFInfo 返回了更新日期的净值或补齐了 NAVCHGRT 则择新覆盖
            if mnf_map:
                for code, mnf_row in mnf_map.items():
                    mnf_pdate = str(mnf_row.get("PDATE") or "").strip()[:10]
                    mnf_nav = _safe_float(mnf_row.get("NAV"))
                    mnf_chg = _safe_float(mnf_row.get("NAVCHGRT"))
                    if not mnf_pdate or mnf_nav is None:
                        continue
                    cur = val_map.get(code)
                    if cur is None:
                        val_map[code] = {
                            "FCODE": code,
                            "SHORTNAME": mnf_row.get("SHORTNAME"),
                            "NAV": mnf_nav,
                            "PDATE": mnf_pdate,
                            "NAVCHGRT": mnf_chg,
                        }
                        continue
                    cur_pdate = str(cur.get("PDATE") or "").strip()[:10]
                    if not cur_pdate or mnf_pdate > cur_pdate:
                        merged_row = dict(cur)
                        merged_row["NAV"] = mnf_nav
                        merged_row["PDATE"] = mnf_pdate
                        if mnf_chg is not None:
                            merged_row["NAVCHGRT"] = mnf_chg
                        val_map[code] = merged_row
                    elif (
                        mnf_pdate == cur_pdate
                        and _safe_float(cur.get("NAVCHGRT")) is None
                        and mnf_chg is not None
                    ):
                        merged_row = dict(cur)
                        merged_row["NAVCHGRT"] = mnf_chg
                        val_map[code] = merged_row

            meta_map: dict[str, RawFundMeta] = {}
            for code, meta in zip(codes, meta_list, strict=True):
                if isinstance(meta, RawFundMeta):
                    meta_map[code] = meta

            # 识别需按美股核心指数上一交易日涨跌幅估算的 QDII 指数基金（如 270042 纳指 100）
            us_tracker_map: dict[str, tuple[str, str]] = {}
            for code in codes:
                val = val_map.get(code, {})
                meta = meta_map.get(code)
                fname = str(val.get("SHORTNAME") or (meta.name if meta else ""))
                matched = match_us_index_tracker(fname)
                if matched is not None:
                    us_tracker_map[code] = matched

            us_index_changes: dict[str, tuple[str, float]] = {}
            if us_tracker_map:
                us_index_changes = await fetch_us_index_latest_changes(
                    self._client,
                    self._cache,
                    [pair[0] for pair in us_tracker_map.values()],
                )

            # 仅工作日开盘且缺失官方估值（非美股指数跟踪基金）时，按需拉重仓股与实时股价
            need_holdings_codes: list[str] = []
            all_secids: list[str] = []
            if intraday_active:
                candidates: list[str] = []
                for code in codes:
                    if code in us_tracker_map:
                        continue
                    val = val_map.get(code, {})
                    meta = meta_map.get(code)
                    pdate = str(val.get("PDATE") or (meta.latest_nav_date if meta else "") or "")
                    gztime = str(val.get("GZTIME") or "")
                    has_today_official_est = (
                        gztime.startswith(today_str)
                        and val.get("GSZ") not in (None, "")
                        and val.get("GSZZL") not in (None, "")
                    )
                    if pdate != today_str and not has_today_official_est:
                        candidates.append(code)

                if candidates:
                    full_metas = await asyncio.gather(
                        *(self._get_fund_meta(c, include_holdings=True) for c in candidates),
                        return_exceptions=True,
                    )
                    for code, full_meta in zip(candidates, full_metas, strict=True):
                        if isinstance(full_meta, RawFundMeta) and full_meta.holdings:
                            meta_map[code] = full_meta
                            need_holdings_codes.append(code)
                            for h in full_meta.holdings:
                                all_secids.append(h.secid or h.code)

            stock_quotes: dict[str, StockQuote] = {}
            if all_secids:
                stock_quotes = await fetch_stock_quotes(
                    self._client, self._cache, all_secids, settings.stock_cache_ttl
                )

            quotes: list[FundQuote] = []
            for code in codes:
                val = val_map.get(code, {})
                meta = meta_map.get(code)

                name = str(val.get("SHORTNAME") or (meta.name if meta else code))
                fund_type = self._known_types.get(code, "")
                raw_nav = _safe_float(val.get("NAV"))
                nav = (
                    round(raw_nav, 4)
                    if raw_nav is not None
                    else (meta.latest_nav if meta else None)
                )
                nav_date = (
                    str(val.get("PDATE")).strip()[:10]
                    if val.get("PDATE")
                    else (meta.latest_nav_date if meta else None)
                )
                raw_nav_chg = _safe_float(val.get("NAVCHGRT"))
                nav_change_pct = _resolve_nav_change_pct(nav, nav_date, raw_nav_chg, meta)
                base_sparkline = (
                    [pt.nav for pt in meta.nav_history[-20:]] if meta and meta.nav_history else []
                )

                # 优先级 1：非交易日或当日正式净值已更新 -> 严格以正式净值展示，绝不重复计息
                if nav is not None and nav_date and nav_date >= expected_nav_date_str:
                    confirmed_spark = base_sparkline
                    if base_sparkline and meta and meta.latest_nav_date:
                        gap = _date_diff_days(nav_date, meta.latest_nav_date)
                        if gap is not None and 1 <= gap <= 15:
                            confirmed_spark = [*base_sparkline[-19:], nav]
                    quotes.append(
                        FundQuote(
                            code=code,
                            name=name,
                            fund_type=fund_type,
                            nav=nav,
                            nav_date=nav_date,
                            nav_change_pct=nav_change_pct,
                            estimated_nav=nav,
                            estimated_change_pct=nav_change_pct,
                            estimate_time=f"{nav_date} 已获取实际收益",
                            source="confirmed",
                            holdings_report_date=meta.holdings_report_date if meta else None,
                            sparkline=confirmed_spark,
                        )
                    )
                    continue

                # 优先级 1.5（美股 QDII 指数基金专用）：
                # - 若官方净值早于美股最新收盘日，直接使用上一交易日对应美股指数涨跌幅估算；
                # - 若官方净值已追平最新美股收盘日（nav_date >= idx_trade_date），
                #   说明该 QDII 最新一期实际收益已公布，直接按 confirmed 展示真实涨跌幅与实际收益。
                if code in us_tracker_map and nav is not None:
                    t_code, idx_label = us_tracker_map[code]
                    idx_pair = us_index_changes.get(t_code)
                    if idx_pair is not None:
                        idx_trade_date, idx_pct = idx_pair
                        if not nav_date or idx_trade_date > nav_date:
                            est_nav_val = round(nav * (1.0 + idx_pct / 100.0), 4)
                            live_spark = (
                                [*base_sparkline[-19:], est_nav_val] if base_sparkline else []
                            )
                            quotes.append(
                                FundQuote(
                                    code=code,
                                    name=name,
                                    fund_type=fund_type,
                                    nav=nav,
                                    nav_date=nav_date,
                                    nav_change_pct=nav_change_pct,
                                    estimated_nav=est_nav_val,
                                    estimated_change_pct=idx_pct,
                                    estimate_time=f"{idx_trade_date} {idx_label}",
                                    source="holdings_estimate",
                                    holdings_coverage_pct=100.0,
                                    holdings_report_date=idx_trade_date,
                                    sparkline=live_spark,
                                )
                            )
                            continue

                        confirmed_spark = base_sparkline
                        if base_sparkline and meta and meta.latest_nav_date:
                            gap = _date_diff_days(nav_date, meta.latest_nav_date)
                            if gap is not None and 1 <= gap <= 15:
                                confirmed_spark = [*base_sparkline[-19:], nav]
                        quotes.append(
                            FundQuote(
                                code=code,
                                name=name,
                                fund_type=fund_type,
                                nav=nav,
                                nav_date=nav_date,
                                nav_change_pct=nav_change_pct,
                                estimated_nav=nav,
                                estimated_change_pct=nav_change_pct,
                                estimate_time=f"{nav_date} 已获取实际收益",
                                source="confirmed",
                                holdings_report_date=meta.holdings_report_date if meta else None,
                                sparkline=confirmed_spark,
                            )
                        )
                        continue

                # 若今天未开盘（周末/盘前）且该基金净值仍早于上一交易日（如 QDII T-2），
                # 直接展示最新一期官方净值，绝不叠加旧估算
                if not intraday_active:
                    quotes.append(
                        FundQuote(
                            code=code,
                            name=name,
                            fund_type=fund_type,
                            nav=nav,
                            nav_date=nav_date,
                            nav_change_pct=nav_change_pct,
                            estimated_nav=None,
                            estimated_change_pct=None,
                            estimate_time=None,
                            source="nav_only",
                            holdings_report_date=meta.holdings_report_date if meta else None,
                            sparkline=base_sparkline,
                        )
                    )
                    continue

                # 优先级 2（仅限开盘日）：存在当日官方盘中实时估值（严格校验 GZTIME 为今天）
                raw_gsz = val.get("GSZ")
                raw_gszzl = val.get("GSZZL")
                gztime = str(val.get("GZTIME") or "")
                if (
                    gztime.startswith(today_str)
                    and raw_gsz not in (None, "")
                    and raw_gszzl not in (None, "")
                ):
                    est_nav_val = round(float(raw_gsz), 4)
                    live_spark = [*base_sparkline[-19:], est_nav_val] if base_sparkline else []
                    quotes.append(
                        FundQuote(
                            code=code,
                            name=name,
                            fund_type=fund_type,
                            nav=nav,
                            nav_date=nav_date,
                            nav_change_pct=nav_change_pct,
                            estimated_nav=est_nav_val,
                            estimated_change_pct=round(float(raw_gszzl), 2),
                            estimate_time=gztime,
                            source="official",
                            holdings_report_date=meta.holdings_report_date if meta else None,
                            sparkline=live_spark,
                        )
                    )
                    continue

                # 优先级 3（仅限开盘日）：无官方估值但有有效且未过期的重仓股，三市场实时股价加权兜底
                if (
                    code in need_holdings_codes
                    and meta
                    and meta.holdings
                    and not _is_holdings_report_stale(meta.holdings_report_date, current_dt)
                ):
                    est_pct, est_nav, coverage = calculate_holdings_estimate(
                        meta.holdings, stock_quotes, nav
                    )
                    if est_pct is not None and coverage >= 10.0:
                        live_spark = (
                            [*base_sparkline[-19:], est_nav]
                            if base_sparkline and est_nav is not None
                            else base_sparkline
                        )
                        quotes.append(
                            FundQuote(
                                code=code,
                                name=name,
                                fund_type=fund_type,
                                nav=nav,
                                nav_date=nav_date,
                                nav_change_pct=nav_change_pct,
                                estimated_nav=est_nav,
                                estimated_change_pct=est_pct,
                                estimate_time=current_dt.strftime("%Y-%m-%d %H:%M"),
                                source="holdings_estimate",
                                holdings_coverage_pct=coverage,
                                holdings_report_date=meta.holdings_report_date,
                                sparkline=live_spark,
                            )
                        )
                        continue

                # 优先级 4：纯债基 / ETF联接 QDII / 无实时估值，展示最近一期官方净值
                quotes.append(
                    FundQuote(
                        code=code,
                        name=name,
                        fund_type=fund_type,
                        nav=nav,
                        nav_date=nav_date,
                        nav_change_pct=nav_change_pct,
                        estimated_nav=None,
                        estimated_change_pct=None,
                        estimate_time=None,
                        source="nav_only",
                        holdings_report_date=meta.holdings_report_date if meta else None,
                        sparkline=base_sparkline,
                    )
                )

            return quotes

        quotes = await self._cache.get_or_load(
            batch_key,
            cache_ttl,
            _load_quotes,
            should_cache=lambda qs: any(q.nav is not None for q in qs),
        )
        confirmed_count = sum(1 for q in quotes if q.source == "confirmed")
        return QuotesBatchResponse(
            market_status=market_status,
            market_label=market_label,
            server_time=current_dt.strftime("%Y-%m-%d %H:%M:%S"),
            today_date=expected_nav_date_str,
            confirmed_count=confirmed_count,
            total_count=len(quotes),
            quotes=quotes,
        )

    async def fetch_fund_detail(self, code: str) -> FundDetail:
        """获取单只基金的历史净值走势与前十大重仓股实时表现"""
        meta = await self._get_fund_meta(code)
        secids = [h.secid or h.code for h in meta.holdings]
        stock_quotes = (
            await fetch_stock_quotes(
                self._client, self._cache, secids, settings.stock_cache_ttl
            )
            if secids
            else {}
        )

        holding_items: list[HoldingStock] = []
        total_coverage = 0.0
        for h in meta.holdings:
            total_coverage += h.weight_pct
            conv = secid_to_tencent_code(h.secid) or secid_to_tencent_code(h.code)
            t_code = conv[0] if conv else ""
            market = conv[1] if conv else "A"
            sq = stock_quotes.get(t_code)
            holding_items.append(
                HoldingStock(
                    code=h.code,
                    secid=h.secid,
                    market=market,
                    name=sq.name if sq and sq.name else h.name,
                    weight_pct=h.weight_pct,
                    price=sq.price if sq else None,
                    change_pct=sq.change_pct if sq else None,
                )
            )

        return FundDetail(
            code=meta.code,
            name=meta.name,
            fund_type=self._known_types.get(code, ""),
            nav=meta.latest_nav,
            nav_date=meta.latest_nav_date,
            nav_change_pct=meta.latest_nav_change_pct,
            holdings_report_date=meta.holdings_report_date,
            holdings_coverage_pct=round(total_coverage, 2) if holding_items else None,
            holdings=holding_items,
            history=meta.nav_history,
        )
