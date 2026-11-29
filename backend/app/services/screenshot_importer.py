import asyncio
import hmac
import re
import time
from collections import deque

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from backend.app.config import settings
from backend.app.schemas import (
    FundSearchItem,
    ImportedFundPreview,
    MatchedFundCandidate,
    ScreenshotImportResponse,
)
from backend.app.services.fund_provider import FUND_CODE_RE, FundProvider

EXTRACTION_PROMPT = """你是一位精准的中国公募基金持仓截图解析专家。
请识别图片中的持仓基金列表（支付宝、天天基金、理财通、银行或券商 App），提取每只真实持有的基金记录。

严格规则：
1. 只提取真正的公募基金持仓行，完全忽略广告卡片、市场热点、产品周报、基金经理说、按钮等无关元素。
2. 基金名称（name）务必保留末尾份额类别字母（A/C/E/I），例如“招商中证白酒指数(LOF)A”。
   若名称被换行拆成两行，请拼接成完整名称。
3. 准确区分“持有金额”、“昨日收益”与“持有收益（累计盈亏）”：
   - holding_amount：该基金当前的持有金额（元），不含昨日收益。
   - holding_profit：该基金的“持有收益 / 累计盈亏”（元，亏损为负数）；
     绝不要把“昨日收益”错填进 holding_profit！无持有收益列则填 null。
   - shares_hint：如果图片直接展示了持有份额（份），请填入；否则填 null。
   - code_hint：如果图片上直接显示了 6 位基金代码，请填入；否则填 null。
4. 若顶部有账户总金额、总持有收益，请分别填入 total_amount_hint 与 total_profit_hint（无则 null）。
5. 如果上传了多张分屏截图且有重复出现的同一只基金，请自动去重只保留一条。"""

SHARE_CLASS_RE = re.compile(r"([A-Za-z])$")
BRACKET_RE = re.compile(r"[（(][^）)]*[）)]")
NOISE_WORDS = (
    "人民币",
    "发起式",
    "发起",
    "中证全指",
    "中证",
    "全指",
    "公用事业",
    "产业",
    "LOF",
    "QDII",
    "ETF",
    "联接",
    "指数",
    "混合",
    "债券",
    "股票",
)

# 按客户端标识隔离的内存滑动窗口限流器（防止公开服务被高频刷流或穷举口令）
_rate_windows: dict[str, deque[float]] = {}
_passcode_fail_windows: dict[str, deque[float]] = {}
PASSCODE_FAIL_LIMIT_PER_MIN = 5


def _prune_and_check(
    buckets: dict[str, deque[float]],
    key: str,
    limit: int,
    record: bool = True,
) -> bool:
    """滑动窗口清理与配额检查，同时定期回收过期空桶防止内存增长"""
    now = time.monotonic()
    if len(buckets) > 512:
        stale_keys = [k for k, dq in buckets.items() if not dq or now - dq[-1] > 60.0]
        for k in stale_keys:
            buckets.pop(k, None)

    window = buckets.setdefault(key, deque())
    while window and now - window[0] > 60.0:
        window.popleft()
    if len(window) >= limit:
        return False
    if record:
        window.append(now)
    return True


def check_rate_limit(client_id: str = "global") -> bool:
    """检查指定客户端过去 60 秒内的 AI 请求是否超过频率限制"""
    return _prune_and_check(
        _rate_windows,
        key=client_id or "global",
        limit=settings.import_rate_limit_per_min,
        record=True,
    )


def check_passcode_rate_limit(client_id: str) -> bool:
    """检查指定客户端过去 60 秒内口令错误次数是否已触发防穷举锁定"""
    return _prune_and_check(
        _passcode_fail_windows,
        key=client_id or "global",
        limit=PASSCODE_FAIL_LIMIT_PER_MIN,
        record=False,
    )


def record_passcode_failure(client_id: str) -> None:
    """记录一次口令校验失败"""
    _prune_and_check(
        _passcode_fail_windows,
        key=client_id or "global",
        limit=PASSCODE_FAIL_LIMIT_PER_MIN + 100,
        record=True,
    )


class ExtractedFundItem(BaseModel):
    """Gemini 结构化输出的单条基金记录"""

    name: str = Field(description="完整基金名称，包含末尾 A/C/E 等类别")
    code_hint: str | None = Field(default=None, description="截图上可见的 6 位基金代码（如有）")
    holding_amount: float | None = Field(default=None, description="当前持有金额（元）")
    holding_profit: float | None = Field(
        default=None, description="持有收益/累计盈亏（元，亏损为负；非昨日收益）"
    )
    shares_hint: float | None = Field(default=None, description="直接可见的持有份额（如有）")


class ScreenshotExtractionResult(BaseModel):
    """Gemini 结构化输出的完整持仓列表"""

    items: list[ExtractedFundItem] = Field(default_factory=list)
    total_amount_hint: float | None = Field(default=None, description="截图顶部总金额（如有）")
    total_profit_hint: float | None = Field(default=None, description="截图顶部持有总收益（如有）")


def resolve_gemini_api_key(
    user_api_key: str | None,
    passcode: str | None,
) -> tuple[str | None, str | None]:
    """
    解析本次识别使用的 Gemini API Key 并执行防刷口令校验。
    返回: (effective_api_key, error_message)
    """
    cleaned_user_key = (user_api_key or "").strip()
    if cleaned_user_key:
        # 用户自带个人 Key 时无需后端口令，直接透传使用
        return cleaned_user_key, None

    server_key = settings.gemini_api_key.strip()
    if not server_key:
        return (
            None,
            "服务端尚未配置 GEMINI_API_KEY，请在弹窗中填入你的个人 Gemini API Key 或配置环境变量",
        )

    expected_passcode = settings.import_passcode.strip()
    if expected_passcode:
        provided = (passcode or "").strip()
        if not provided or not hmac.compare_digest(provided, expected_passcode):
            return None, "防刷口令不正确，请输入正确的口令或改用你的个人 Gemini API Key"

    return server_key, None


def extract_share_class(name: str) -> str | None:
    """提取基金名称末尾的份额类别（A/C/E/I 等）"""
    cleaned = name.strip().rstrip("）)")
    m = SHARE_CLASS_RE.search(cleaned)
    return m.group(1).upper() if m else None


def normalize_fund_name(name: str) -> str:
    """移除括号与常见修饰词用于核心关键词相似度对比"""
    text = BRACKET_RE.sub("", name.strip()).upper()
    text = SHARE_CLASS_RE.sub("", text)
    for word in NOISE_WORDS:
        text = text.replace(word.upper(), "")
    return re.sub(r"\s+", "", text)


def build_search_queries(raw_name: str, code_hint: str | None) -> list[str]:
    """为同一只基金构造多级递进搜索词，兼容支付宝/天天基金等不同平台简称"""
    queries: list[str] = []

    def _add(q: str) -> None:
        q = q.strip()
        if q and q not in queries:
            queries.append(q)

    if code_hint and FUND_CODE_RE.match(code_hint.strip()):
        _add(code_hint.strip())

    clean = raw_name.strip()
    _add(clean)

    # 去掉括号与末尾字母
    no_bracket = BRACKET_RE.sub("", clean).strip()
    _add(no_bracket)
    no_class = SHARE_CLASS_RE.sub("", no_bracket).strip()
    _add(no_class)

    # 构造“公司前 2 字 + 核心关键词前 2~4 字”兜底词（如 广发电力公用事业ETF联接C -> 广发电力）
    core = normalize_fund_name(clean)
    if len(core) >= 4:
        _add(core[:6])
        _add(core[:4])

    return queries[:4]


def score_candidate(raw_name: str, code_hint: str | None, candidate: FundSearchItem) -> float:
    """给基金候选匹配结果打分，确保 A/C 份额类别与核心主题精准对应"""
    score = 0.0
    if code_hint and candidate.code == code_hint.strip():
        return 1000.0

    raw_clean = raw_name.strip().upper()
    cand_clean = candidate.name.strip().upper()
    if raw_clean == cand_clean:
        score += 200.0

    raw_class = extract_share_class(raw_name)
    cand_class = extract_share_class(candidate.name)
    if raw_class and cand_class:
        if raw_class == cand_class:
            score += 60.0
        else:
            score -= 60.0

    raw_core = normalize_fund_name(raw_name)
    cand_core = normalize_fund_name(candidate.name)

    if raw_core and cand_core:
        if raw_core == cand_core:
            score += 120.0
        elif raw_core in cand_core or cand_core in raw_core:
            score += 80.0

        # 基金公司前缀（前 2 字）匹配加分
        if len(raw_core) >= 2 and cand_core.startswith(raw_core[:2]):
            score += 35.0
        elif len(raw_core) >= 2:
            score -= 20.0

        # 字符重合度（Dice 系数）
        raw_chars = set(raw_core)
        cand_chars = set(cand_core)
        overlap = len(raw_chars & cand_chars)
        dice = (2.0 * overlap) / (len(raw_chars) + len(cand_chars))
        score += dice * 50.0

    # 避免把纯场内 ETF（无“联接”二字）错配给“联接”基金
    if "联接" in raw_clean and "联接" not in cand_clean:
        score -= 35.0
    if "联接" not in raw_clean and "联接" in cand_clean:
        score -= 20.0

    # 避免人民币份额错配成美元份额
    if "美元" not in raw_clean and "美元" in cand_clean:
        score -= 40.0

    return round(score, 2)


async def match_single_fund(
    provider: FundProvider,
    item: ExtractedFundItem,
) -> tuple[FundSearchItem | None, list[FundSearchItem], str]:
    """为单条识别基金匹配最佳 6 位代码与候选列表"""
    queries = build_search_queries(item.name, item.code_hint)
    pool: dict[str, FundSearchItem] = {}

    for query in queries:
        results = await provider.search_funds(query)
        for cand in results:
            pool[cand.code] = cand
        # 已经有高分精准匹配时提前结束后续兜底搜索，提速并省请求
        if pool:
            best_so_far = max(
                pool.values(), key=lambda c: score_candidate(item.name, item.code_hint, c)
            )
            if score_candidate(item.name, item.code_hint, best_so_far) >= 150.0:
                break

    if not pool:
        return None, [], "unmatched"

    ranked = sorted(
        pool.values(),
        key=lambda c: score_candidate(item.name, item.code_hint, c),
        reverse=True,
    )
    top = ranked[0]
    top_score = score_candidate(item.name, item.code_hint, top)
    second_score = (
        score_candidate(item.name, item.code_hint, ranked[1]) if len(ranked) > 1 else -999
    )

    if top_score >= 95.0 and (top_score - second_score >= 15.0 or top_score >= 150.0):
        status = "matched"
    elif top_score >= 55.0:
        status = "ambiguous"
    else:
        return None, ranked[:4], "unmatched"

    return top, ranked[:5], status


def _call_gemini_sync(
    api_key: str,
    model_name: str,
    images: list[tuple[bytes, str]],
) -> ScreenshotExtractionResult:
    """在后台线程同步调用 google-genai 多模态结构化识别"""
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(api_version="v1beta"),
    )
    contents: list[object] = [
        types.Part.from_bytes(data=raw_bytes, mime_type=mime_type)
        for raw_bytes, mime_type in images
    ]
    contents.append(EXTRACTION_PROMPT)

    response = client.models.generate_content(
        model=model_name,
        contents=contents,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=ScreenshotExtractionResult,
            temperature=0.1,
        ),
    )
    parsed = response.parsed
    if isinstance(parsed, ScreenshotExtractionResult):
        return parsed
    if response.text:
        return ScreenshotExtractionResult.model_validate_json(response.text)
    return ScreenshotExtractionResult()


async def import_from_screenshots(
    provider: FundProvider,
    images: list[tuple[bytes, str]],
    api_key: str,
    model_name: str | None = None,
) -> ScreenshotImportResponse:
    """完整截图识别 -> 智能代码匹配 -> 拉取最新净值 -> 折算份额与成本单价流水线"""
    extracted = await asyncio.to_thread(
        _call_gemini_sync,
        api_key,
        model_name or settings.gemini_model,
        images,
    )

    if not extracted.items:
        return ScreenshotImportResponse(
            items=[],
            extracted_total_amount=extracted.total_amount_hint,
            extracted_total_profit=extracted.total_profit_hint,
            computed_total_amount=0.0,
            matched_count=0,
            total_count=0,
        )

    # 1. 并发匹配每条基金的 6 位官方代码
    match_results = await asyncio.gather(
        *(match_single_fund(provider, item) for item in extracted.items)
    )

    # 2. 收集所有匹配成功的代码，一次性批量获取最新官方净值
    matched_codes: list[str] = []
    for best, _cands, _status in match_results:
        if best is not None and best.code not in matched_codes:
            matched_codes.append(best.code)

    quotes_by_code = {}
    if matched_codes:
        batch = await provider.fetch_batch_quotes(matched_codes)
        quotes_by_code = {q.code: q for q in batch.quotes}

    # 3. 组装可编辑的预览列表，自动折算份额并反推持仓成本单价
    previews: list[ImportedFundPreview] = []
    computed_total_amount = 0.0
    matched_count = 0

    for raw_item, (best, candidates, status) in zip(extracted.items, match_results, strict=True):
        quote = quotes_by_code.get(best.code) if best else None
        nav = quote.nav if quote and quote.nav else (best.nav if best else None)
        nav_date = quote.nav_date if quote and quote.nav_date else (best.nav_date if best else None)

        shares = 0.0
        if raw_item.shares_hint is not None and raw_item.shares_hint > 0:
            shares = round(raw_item.shares_hint, 2)
        elif (
            raw_item.holding_amount is not None
            and raw_item.holding_amount > 0
            and nav
            and nav > 0
        ):
            shares = round(raw_item.holding_amount / nav, 2)

        cost_price: float | None = None
        if (
            shares > 0
            and raw_item.holding_amount is not None
            and raw_item.holding_profit is not None
        ):
            total_cost = raw_item.holding_amount - raw_item.holding_profit
            if total_cost > 0:
                cost_price = round(total_cost / shares, 4)

        if best is not None:
            matched_count += 1
            if nav and shares > 0:
                computed_total_amount += shares * nav

        previews.append(
            ImportedFundPreview(
                raw_name=raw_item.name,
                matched_code=best.code if best else None,
                matched_name=quote.name if quote else (best.name if best else None),
                match_status=status,  # type: ignore[arg-type]
                nav=nav,
                nav_date=nav_date,
                holding_amount=raw_item.holding_amount,
                holding_profit=raw_item.holding_profit,
                shares=shares,
                cost_price=cost_price,
                candidates=[
                    MatchedFundCandidate(
                        code=c.code,
                        name=c.name,
                        fund_type=c.fund_type,
                        nav=c.nav,
                        nav_date=c.nav_date,
                    )
                    for c in candidates
                ],
            )
        )

    return ScreenshotImportResponse(
        items=previews,
        extracted_total_amount=extracted.total_amount_hint,
        extracted_total_profit=extracted.total_profit_hint,
        computed_total_amount=round(computed_total_amount, 2),
        matched_count=matched_count,
        total_count=len(previews),
    )
