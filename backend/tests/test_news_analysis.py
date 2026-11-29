import json
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from backend.app.config import settings
from backend.app.main import app
from backend.app.schemas import (
    AiAnalysisSummary,
    FundDetail,
    FundQuote,
    HoldingStock,
    QuotesBatchResponse,
)
from backend.app.services.cache import AsyncTTLCache
from backend.app.services.news_analysis import (
    compute_stock_attributions,
    extract_fund_themes,
    fetch_eastmoney_keyword_news,
    fetch_market_flash_news,
)


def test_extract_fund_themes_and_attributions() -> None:
    """验证基金主题提取与重仓股贡献度量化拆解"""
    tags, kws = extract_fund_themes("招商中证白酒指数(LOF)A", "指数型-股票")
    assert "白酒" in tags
    assert "白酒" in kws

    bond_tags, bond_kws = extract_fund_themes("易方达裕丰回报债券A", "债券型-混合二级")
    assert "债市固收" in bond_tags
    assert "债市" in bond_kws

    holdings = [
        HoldingStock(
            code="600519",
            secid="1.600519",
            market="A",
            name="贵州茅台",
            weight_pct=15.0,
            price=1500.0,
            change_pct=3.0,
        ),
        HoldingStock(
            code="000858",
            secid="0.000858",
            market="A",
            name="五粮液",
            weight_pct=10.0,
            price=140.0,
            change_pct=-2.0,
        ),
        HoldingStock(
            code="000568",
            secid="0.000568",
            market="A",
            name="泸州老窖",
            weight_pct=8.0,
            price=130.0,
            change_pct=0.0,
        ),
    ]
    drivers, drags = compute_stock_attributions(holdings)
    assert len(drivers) == 1
    assert drivers[0].name == "贵州茅台"
    assert drivers[0].contribution_pct == pytest.approx(0.45, abs=1e-3)
    assert len(drags) == 1
    assert drags[0].name == "五粮液"
    assert drags[0].contribution_pct == pytest.approx(-0.20, abs=1e-3)


@pytest.mark.asyncio
async def test_news_relevance_filter_and_724_fallback() -> None:
    """验证关键词新闻相关性严格过滤以及 7x24 快讯新浪备通道容灾"""

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "search-api-web.eastmoney.com" in url:
            payload = {
                "result": {
                    "cmsArticleWebOld": [
                        {
                            "title": "贵州茅台拟派现320亿元中期分红",
                            "content": "贵州茅台公告分红预案",
                            "date": "2026-11-29 09:05:00",
                            "mediaName": "证券时报",
                            "url": "http://finance.eastmoney.com/a/202611290001.html",
                        },
                        {
                            "title": "与目标完全无关的杂项新闻",
                            "content": "没有任何关键词命中",
                            "date": "2026-11-29 09:10:00",
                            "mediaName": "其他媒体",
                            "url": "http://finance.eastmoney.com/a/202611290002.html",
                        },
                    ]
                }
            }
            return httpx.Response(200, text=f"jQueryFundPulse({json.dumps(payload)})")
        if "np-weblist.eastmoney.com" in url:
            return httpx.Response(503, text="upstream down")
        if "zhibo.sina.com.cn" in url:
            payload = {
                "result": {
                    "data": {
                        "feed": {
                            "list": [
                                {
                                    "id": "999",
                                    "create_time": "2026-11-29 09:20:00",
                                    "rich_text": "【白酒板块早盘走强】白酒股拉升明显。",
                                    "docurl": "http://finance.sina.com.cn/a/1.html",
                                }
                            ]
                        }
                    }
                }
            }
            return httpx.Response(200, json=payload)
        return httpx.Response(404)

    cache = AsyncTTLCache()
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        kw_items = await fetch_eastmoney_keyword_news(client, cache, "贵州茅台", "2026-11-29")
        assert len(kw_items) == 1
        assert kw_items[0].title == "贵州茅台拟派现320亿元中期分红"
        assert kw_items[0].url.startswith("https://")
        assert kw_items[0].is_today is True

        flash_items, _ = await fetch_market_flash_news(client, cache, "2026-11-29")
        assert len(flash_items) == 1
        assert flash_items[0].channel == "sina_724"
        assert flash_items[0].title == "白酒板块早盘走强"


@pytest.mark.asyncio
async def test_fund_analysis_and_daily_brief_endpoints() -> None:
    """验证单基金归因接口、首页今日复盘接口及 AI 口令保护"""
    mock_quotes = QuotesBatchResponse(
        market_status="trading",
        market_label="A 股交易中",
        server_time="2026-11-29 10:30:00",
        today_date="2026-11-29",
        confirmed_count=0,
        total_count=2,
        quotes=[
            FundQuote(
                code="161725",
                name="招商中证白酒指数(LOF)A",
                fund_type="指数型-股票",
                nav=0.92,
                nav_date="2026-11-28",
                estimated_change_pct=2.35,
                source="official",
            ),
            FundQuote(
                code="000171",
                name="易方达裕丰回报债券A",
                fund_type="债券型-混合二级",
                nav=1.65,
                nav_date="2026-11-28",
                estimated_change_pct=-0.42,
                source="holdings_estimate",
            ),
        ],
    )
    mock_detail = FundDetail(
        code="161725",
        name="招商中证白酒指数(LOF)A",
        fund_type="指数型-股票",
        nav=0.92,
        nav_date="2026-11-28",
        holdings_report_date="2026-09-30",
        holdings_coverage_pct=68.5,
        holdings=[
            HoldingStock(
                code="600519",
                secid="1.600519",
                market="A",
                name="贵州茅台",
                weight_pct=15.0,
                price=1520.0,
                change_pct=3.5,
            )
        ],
    )

    def mock_news_handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "search-api-web.eastmoney.com" in url:
            payload = {
                "result": {
                    "cmsArticleWebOld": [
                        {
                            "title": "贵州茅台与白酒板块今日放量拉升",
                            "content": "贵州茅台领涨白酒板块",
                            "date": "2026-11-29 10:15:00",
                            "mediaName": "财联社",
                            "url": "http://finance.eastmoney.com/a/123.html",
                        }
                    ]
                }
            }
            return httpx.Response(200, text=f"jQueryFundPulse({json.dumps(payload)})")
        if "np-weblist.eastmoney.com" in url:
            return httpx.Response(
                200,
                json={
                    "data": {
                        "fastNewsList": [
                            {
                                "code": "202611290099",
                                "title": "白酒消费数据超预期",
                                "summary": "高端白酒动销回暖",
                                "showTime": "2026-11-29 10:20:00",
                                "stockList": ["1.600519"],
                            }
                        ]
                    }
                },
            )
        return httpx.Response(200, json={})

    async with app.router.lifespan_context(app):
        app.state.http_client = httpx.AsyncClient(
            transport=httpx.MockTransport(mock_news_handler)
        )
        app.state.cache = AsyncTTLCache()
        provider = app.state.fund_provider

        with (
            patch.object(
                provider, "fetch_batch_quotes", new=AsyncMock(return_value=mock_quotes)
            ),
            patch.object(
                provider, "fetch_fund_detail", new=AsyncMock(return_value=mock_detail)
            ),
        ):
            async with AsyncClient(
                transport=ASGITransport(app=app), base_url="http://test"
            ) as ac:
                # 1. 单只基金涨跌归因与相关新闻
                r1 = await ac.get("/api/funds/161725/analysis")
                assert r1.status_code == 200
                d1 = r1.json()
                assert d1["code"] == "161725"
                assert "白酒" in d1["theme_tags"]
                assert len(d1["top_drivers"]) == 1
                assert d1["top_drivers"][0]["name"] == "贵州茅台"
                assert len(d1["news"]) >= 1
                assert "贵州茅台" in d1["auto_summary"]

                # 2. 首页今日复盘中心
                r2 = await ac.get("/api/funds/daily-brief?codes=161725,000171")
                assert r2.status_code == 200
                d2 = r2.json()
                assert d2["up_count"] == 1
                assert d2["down_count"] == 1
                assert len(d2["top_gainers"]) == 1
                assert len(d2["top_losers"]) == 1
                assert len(d2["theme_news"]) >= 1
                assert len(d2["market_flash"]) == 1

                # 3. AI 接口口令校验 + Mock 生成
                orig_key = settings.gemini_api_key
                orig_pass = settings.import_passcode
                try:
                    settings.gemini_api_key = "fake-server-key"
                    settings.import_passcode = "secret123"

                    r_unauth = await ac.post(
                        "/api/funds/161725/ai-analysis",
                        json={"passcode": "wrong"},
                    )
                    assert r_unauth.status_code == 401

                    fake_ai = AiAnalysisSummary(
                        headline="贵州茅台大涨带动白酒板块走强",
                        key_drivers=["贵州茅台上涨 3.5%，单股拉动约 +0.53%"],
                        news_impact="今日中期分红及消费回暖消息提振市场情绪",
                        watch_points=["关注后续量能持续性"],
                        model="gemini-2.5-flash",
                        generated_at="10:31:00",
                    )
                    with patch(
                        "backend.app.routers.funds.generate_fund_ai_summary",
                        new=AsyncMock(return_value=fake_ai),
                    ):
                        r_ok = await ac.post(
                            "/api/funds/161725/ai-analysis",
                            json={"passcode": "secret123"},
                        )
                        assert r_ok.status_code == 200
                        assert r_ok.json()["headline"] == "贵州茅台大涨带动白酒板块走强"
                finally:
                    settings.gemini_api_key = orig_key
                    settings.import_passcode = orig_pass

        await app.state.http_client.aclose()


@pytest.mark.asyncio
async def test_normalized_attributions_and_passcode_brute_force_limit() -> None:
    """验证偏股基金重仓估算归一化贡献对齐、低权益偏债识别与口令防穷举限流"""
    # 1. 低权益占比且名称不含“债”字的基金应兜底识别为债市固收
    low_eq_tags, _ = extract_fund_themes("易方达稳健收益A", "", holdings_coverage_pct=0.0)
    assert "债市固收" in low_eq_tags

    # 2. 重仓合计 >= 30% 且启用 normalize_for_estimate 时，个股贡献之和等于归一化估算涨幅
    holdings = [
        HoldingStock(
            code="600519",
            secid="1.600519",
            market="A",
            name="贵州茅台",
            weight_pct=30.0,
            price=1500.0,
            change_pct=4.0,
        ),
        HoldingStock(
            code="000858",
            secid="0.000858",
            market="A",
            name="五粮液",
            weight_pct=20.0,
            price=140.0,
            change_pct=-1.0,
        ),
    ]
    drivers, drags = compute_stock_attributions(holdings, normalize_for_estimate=True)
    # 归一化涨幅 = (30*4 + 20*(-1)) / 50 = 2.0%
    total_norm = (drivers[0].contribution_pct or 0.0) + (drags[0].contribution_pct or 0.0)
    assert total_norm == pytest.approx(2.0, abs=1e-2)

    # 3. 同一客户端 IP 连续输错口令超过 5 次应返回 429
    orig_key = settings.gemini_api_key
    orig_pass = settings.import_passcode
    try:
        settings.gemini_api_key = "fake-server-key"
        settings.import_passcode = "correct-pass"
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as ac:
            headers = {"X-Forwarded-For": "203.0.113.88"}
            for _ in range(5):
                r = await ac.post(
                    "/api/funds/verify-import-passcode",
                    json={"passcode": "wrong"},
                    headers=headers,
                )
                assert r.status_code == 401
            r_blocked = await ac.post(
                "/api/funds/verify-import-passcode",
                json={"passcode": "wrong"},
                headers=headers,
            )
            assert r_blocked.status_code == 429
    finally:
        settings.gemini_api_key = orig_key
        settings.import_passcode = orig_pass
