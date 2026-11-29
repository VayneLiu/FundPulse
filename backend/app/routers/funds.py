import asyncio
import time
from collections.abc import AsyncIterable
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Path,
    Query,
    Request,
    UploadFile,
)
from fastapi.sse import EventSourceResponse, ServerSentEvent

from backend.app.config import settings
from backend.app.schemas import (
    AiAnalysisSummary,
    DailyBriefAiRequest,
    DailyBriefResponse,
    FundAiAnalysisRequest,
    FundAttributionResponse,
    FundDetail,
    FundSearchResponse,
    ImportConfigResponse,
    QuotesBatchResponse,
    ScreenshotImportResponse,
    StockIntradayResponse,
    StockKlinePeriod,
    StockKlineResponse,
    VerifyPasscodeRequest,
    VerifyPasscodeResponse,
)
from backend.app.services.fund_provider import (
    FUND_CODE_RE,
    FundProvider,
    sanitize_codes,
)
from backend.app.services.market_clock import get_market_status
from backend.app.services.news_analysis import (
    analyze_fund,
    build_daily_brief,
    generate_daily_brief_ai_summary,
    generate_fund_ai_summary,
)
from backend.app.services.screenshot_importer import (
    check_rate_limit,
    import_from_screenshots,
    resolve_gemini_api_key,
)
from backend.app.services.stock_quotes import fetch_stock_intraday, fetch_stock_kline


def get_fund_provider(request: Request) -> FundProvider:
    """从应用全局状态获取共享 FundProvider 实例"""
    return request.app.state.fund_provider


FundProviderDep = Annotated[FundProvider, Depends(get_fund_provider)]

router = APIRouter(prefix="/api/funds", tags=["funds"])


@router.get("/search")
async def search_funds(
    provider: FundProviderDep,
    q: Annotated[str, Query(min_length=1, max_length=40, description="基金代码、名称或拼音")],
) -> FundSearchResponse:
    items = await provider.search_funds(q)
    return FundSearchResponse(query=q.strip(), items=items)


@router.get("/quotes")
async def get_fund_quotes(
    provider: FundProviderDep,
    codes: Annotated[str, Query(min_length=6, description="英文逗号分隔的 6 位基金代码")],
) -> QuotesBatchResponse:
    code_list = sanitize_codes(codes)
    if not code_list:
        raise HTTPException(status_code=422, detail="请至少提供一个有效的 6 位基金代码")
    return await provider.fetch_batch_quotes(code_list)


@router.get("/import-config")
async def get_import_config() -> ImportConfigResponse:
    """返回服务端截图识别配置状态（仅布尔值，不暴露任何密钥）"""
    return ImportConfigResponse(
        server_key_configured=bool(settings.gemini_api_key.strip()),
        passcode_required=bool(settings.import_passcode.strip()),
        model=settings.gemini_model,
        max_files=settings.import_max_files,
    )


@router.post("/verify-import-passcode")
async def verify_import_passcode(body: VerifyPasscodeRequest) -> VerifyPasscodeResponse:
    """校验截图导入解锁密码，通过后前端才开放上传界面"""
    _key, err = resolve_gemini_api_key(user_api_key=None, passcode=body.passcode)
    if err:
        raise HTTPException(status_code=401, detail=err)
    return VerifyPasscodeResponse(verified=True)


ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"}


@router.post("/import-screenshot", max_body_size=15 * 1024 * 1024)
async def import_fund_screenshot(
    provider: FundProviderDep,
    files: Annotated[list[UploadFile], File(description="1~5 张基金持仓截图")],
    passcode: Annotated[str | None, Form()] = None,
    x_gemini_api_key: Annotated[str | None, Header(alias="X-Gemini-Api-Key")] = None,
    x_import_passcode: Annotated[str | None, Header(alias="X-Import-Passcode")] = None,
) -> ScreenshotImportResponse:
    """上传持仓截图，调用 Gemini 多模态结构化识别并自动匹配代码、折算份额与成本价"""
    if not files:
        raise HTTPException(status_code=422, detail="请至少上传 1 张持仓截图")
    if len(files) > settings.import_max_files:
        raise HTTPException(
            status_code=422, detail=f"单次最多上传 {settings.import_max_files} 张截图"
        )

    effective_key, auth_err = resolve_gemini_api_key(
        user_api_key=x_gemini_api_key,
        passcode=passcode or x_import_passcode,
    )
    if auth_err or not effective_key:
        status_code = 401 if "口令" in (auth_err or "") else 400
        raise HTTPException(status_code=status_code, detail=auth_err)

    if not check_rate_limit():
        raise HTTPException(status_code=429, detail="识别请求过于频繁，请 1 分钟后再试")

    images: list[tuple[bytes, str]] = []
    for f in files:
        mime = (f.content_type or "image/jpeg").lower()
        if mime not in ALLOWED_IMAGE_TYPES:
            raise HTTPException(
                status_code=415,
                detail=f"不支持的图片格式 {mime}，请上传 PNG / JPG / WebP 截图",
            )
        raw = await f.read()
        if not raw:
            continue
        images.append((raw, mime))

    if not images:
        raise HTTPException(status_code=422, detail="上传的图片内容为空")

    try:
        return await import_from_screenshots(
            provider=provider,
            images=images,
            api_key=effective_key,
        )
    except Exception as exc:
        msg = str(exc)
        if "API_KEY_INVALID" in msg or "403" in msg or "401" in msg:
            raise HTTPException(
                status_code=401, detail="Gemini API Key 无效或无权限，请检查密钥设置"
            ) from exc
        raise HTTPException(status_code=502, detail=f"AI 截图识别失败：{msg[:160]}") from exc


@router.get("/stock/intraday")
async def get_stock_intraday(
    request: Request,
    secid: Annotated[str, Query(min_length=1, max_length=32, description="东方财富统一股票代码")],
    name: Annotated[str, Query(max_length=40, description="股票简称兜底")] = "",
) -> StockIntradayResponse:
    """查询重仓股票当日分时走势与实时主力资金流入流出"""
    result = await fetch_stock_intraday(
        client=request.app.state.http_client,
        cache=request.app.state.cache,
        secid=secid,
        name_hint=name.strip(),
    )
    if result is None:
        raise HTTPException(status_code=422, detail="无效的股票代码格式")
    return result


@router.get("/stock/kline")
async def get_stock_kline(
    request: Request,
    secid: Annotated[str, Query(min_length=1, max_length=32, description="东方财富统一股票代码")],
    period: Annotated[StockKlinePeriod, Query(description="K 线周期：day / week / month")] = "day",
    limit: Annotated[int, Query(ge=30, le=180, description="返回 K 线根数")] = 90,
    name: Annotated[str, Query(max_length=40, description="股票简称兜底")] = "",
) -> StockKlineResponse:
    """查询重仓股票前复权 K 线数据（支持 A 股 / 港股 / 美股，主备双通道自动切换）"""
    result = await fetch_stock_kline(
        client=request.app.state.http_client,
        cache=request.app.state.cache,
        secid=secid,
        period=period,
        limit=limit,
        name_hint=name.strip(),
    )
    if result is None:
        raise HTTPException(status_code=422, detail="无效的股票代码格式")
    return result


@router.get("/daily-brief")
async def get_daily_brief(
    request: Request,
    provider: FundProviderDep,
    codes: Annotated[str, Query(min_length=6, description="英文逗号分隔的 6 位基金代码")],
) -> DailyBriefResponse:
    """获取今日全自选基金涨跌复盘归因榜与相关财经新闻推送"""
    code_list = sanitize_codes(codes)
    if not code_list:
        raise HTTPException(status_code=422, detail="请至少提供一个有效的 6 位基金代码")
    return await build_daily_brief(
        provider=provider,
        client=request.app.state.http_client,
        cache=request.app.state.cache,
        codes=code_list,
    )


@router.post("/daily-brief/ai-summary")
async def post_daily_brief_ai_summary(
    request: Request,
    provider: FundProviderDep,
    body: DailyBriefAiRequest,
    x_gemini_api_key: Annotated[str | None, Header(alias="X-Gemini-Api-Key")] = None,
    x_import_passcode: Annotated[str | None, Header(alias="X-Import-Passcode")] = None,
) -> AiAnalysisSummary:
    """结合今日全组合涨跌与当日相关新闻，生成 AI 组合复盘深度点评"""
    code_list = sanitize_codes(",".join(body.codes))
    if not code_list:
        raise HTTPException(status_code=422, detail="请至少提供一个有效的 6 位基金代码")

    effective_key, auth_err = resolve_gemini_api_key(
        user_api_key=x_gemini_api_key,
        passcode=body.passcode or x_import_passcode,
    )
    if auth_err or not effective_key:
        status_code = 401 if "口令" in (auth_err or "") else 400
        raise HTTPException(status_code=status_code, detail=auth_err)

    if not check_rate_limit():
        raise HTTPException(status_code=429, detail="AI 分析请求过于频繁，请 1 分钟后再试")

    brief = await build_daily_brief(
        provider=provider,
        client=request.app.state.http_client,
        cache=request.app.state.cache,
        codes=code_list,
    )
    try:
        return await generate_daily_brief_ai_summary(
            brief=brief,
            cache=request.app.state.cache,
            api_key=effective_key,
        )
    except Exception as exc:
        msg = str(exc)
        if "API_KEY_INVALID" in msg or "403" in msg or "401" in msg:
            raise HTTPException(
                status_code=401, detail="Gemini API Key 无效或无权限，请检查密钥设置"
            ) from exc
        raise HTTPException(status_code=502, detail=f"AI 组合复盘生成失败：{msg[:160]}") from exc


@router.get("/{code}/analysis")
async def get_fund_analysis(
    request: Request,
    provider: FundProviderDep,
    code: Annotated[str, Path(pattern=r"^\d{6}$", description="6 位基金代码")],
) -> FundAttributionResponse:
    """获取单只基金的当日涨跌归因拆解与相关实时新闻"""
    if not FUND_CODE_RE.match(code):
        raise HTTPException(status_code=422, detail="基金代码必须为 6 位数字")
    return await analyze_fund(
        provider=provider,
        client=request.app.state.http_client,
        cache=request.app.state.cache,
        code=code,
    )


@router.post("/{code}/ai-analysis")
async def post_fund_ai_analysis(
    request: Request,
    provider: FundProviderDep,
    code: Annotated[str, Path(pattern=r"^\d{6}$", description="6 位基金代码")],
    body: FundAiAnalysisRequest | None = None,
    x_gemini_api_key: Annotated[str | None, Header(alias="X-Gemini-Api-Key")] = None,
    x_import_passcode: Annotated[str | None, Header(alias="X-Import-Passcode")] = None,
) -> AiAnalysisSummary:
    """结合单只基金重仓归因与当日相关新闻，调用 Gemini 生成深度涨跌点评"""
    if not FUND_CODE_RE.match(code):
        raise HTTPException(status_code=422, detail="基金代码必须为 6 位数字")

    effective_key, auth_err = resolve_gemini_api_key(
        user_api_key=x_gemini_api_key,
        passcode=(body.passcode if body else None) or x_import_passcode,
    )
    if auth_err or not effective_key:
        status_code = 401 if "口令" in (auth_err or "") else 400
        raise HTTPException(status_code=status_code, detail=auth_err)

    if not check_rate_limit():
        raise HTTPException(status_code=429, detail="AI 分析请求过于频繁，请 1 分钟后再试")

    analysis = await analyze_fund(
        provider=provider,
        client=request.app.state.http_client,
        cache=request.app.state.cache,
        code=code,
    )
    try:
        return await generate_fund_ai_summary(
            analysis=analysis,
            cache=request.app.state.cache,
            api_key=effective_key,
        )
    except Exception as exc:
        msg = str(exc)
        if "API_KEY_INVALID" in msg or "403" in msg or "401" in msg:
            raise HTTPException(
                status_code=401, detail="Gemini API Key 无效或无权限，请检查密钥设置"
            ) from exc
        raise HTTPException(status_code=502, detail=f"AI 涨跌解读生成失败：{msg[:160]}") from exc


@router.get("/{code}/detail")
async def get_fund_detail(
    provider: FundProviderDep,
    code: Annotated[str, Path(pattern=r"^\d{6}$", description="6 位基金代码")],
) -> FundDetail:
    if not FUND_CODE_RE.match(code):
        raise HTTPException(status_code=422, detail="基金代码必须为 6 位数字")
    return await provider.fetch_fund_detail(code)


@router.get("/stream", response_class=EventSourceResponse)
async def stream_fund_quotes(
    request: Request,
    provider: FundProviderDep,
    codes: Annotated[str, Query(min_length=6, description="英文逗号分隔的 6 位基金代码")],
) -> AsyncIterable[ServerSentEvent]:
    """
    原生 SSE 实时推送接口（含 Cloud Run 控费与超时平滑重连护栏）：
    - 连接建立立即推送首帧估值数据
    - 交易时段每 15 秒推流，晚间净值公布窗口每 60 秒推流
    - 休市时段推送首帧后发送休眠通知并主动关闭流，防止长连接空烧实例时长
    - 单次连接最长保持 280 秒（低于 Cloud Run 默认 300s 超时）并通知客户端平滑重连
    """
    code_list = sanitize_codes(codes)
    if not code_list:
        raise HTTPException(status_code=422, detail="请至少提供一个有效的 6 位基金代码")

    started_at = time.monotonic()
    event_seq = 0

    while True:
        if await request.is_disconnected():
            break

        batch = await provider.fetch_batch_quotes(code_list)
        event_seq += 1
        yield ServerSentEvent(
            data=batch.model_dump(mode="json"),
            event="quotes",
            id=str(event_seq),
            retry=5000,
        )

        status = get_market_status()
        # 非交易及非开奖窗口直接结束长连接，由前端展示休市快照
        if status in ("closed", "lunch_break"):
            yield ServerSentEvent(
                data={"reason": status, "message": "当前非交易时段，实时流已休眠"},
                event="sleep",
                id=f"sleep-{event_seq}",
            )
            break

        elapsed = time.monotonic() - started_at
        if elapsed >= settings.sse_max_duration_seconds:
            yield ServerSentEvent(
                data={"reason": "rotate", "message": "连接达到周期上限，准备平滑重连"},
                event="reconnect",
                id=f"reconnect-{event_seq}",
            )
            break

        wait_seconds = (
            settings.sse_interval_trading
            if status == "trading"
            else settings.sse_interval_settlement
        )

        # 分段等待以快速响应客户端断开连接
        slept = 0.0
        while slept < wait_seconds:
            if await request.is_disconnected():
                return
            step = min(1.0, wait_seconds - slept)
            await asyncio.sleep(step)
            slept += step
