from datetime import datetime
from unittest.mock import patch

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.schemas import FundSearchItem
from backend.app.services.cache import AsyncTTLCache
from backend.app.services.fund_provider import (
    FundProvider,
    calculate_holdings_estimate,
    parse_jjcc_holdings,
    parse_pingzhongdata,
    sanitize_codes,
)
from backend.app.services.market_clock import SHANGHAI_TZ, get_market_status
from backend.app.services.screenshot_importer import (
    ExtractedFundItem,
    ScreenshotExtractionResult,
    resolve_gemini_api_key,
    score_candidate,
)
from backend.app.services.stock_quotes import (
    normalize_secid,
    parse_eastmoney_flow_series,
    parse_eastmoney_flow_snapshot,
    parse_eastmoney_klines,
    parse_eastmoney_trends,
    parse_tencent_klines,
    parse_tencent_minute,
    parse_tencent_quotes,
    secid_to_tencent_code,
    secid_to_tencent_kline_code,
)

SAMPLE_JJCC_HTML = """
var apidata={ content:"<div class='box'><h4>截止至：<font class='px12'>2026-09-30</font></h4>
<table><tbody>
<tr><td>1</td><td><a href='//quote.eastmoney.com/unify/r/1.600519'>600519</a></td>
<td><a>贵州茅台</a></td><td>-</td><td>-</td><td>-</td><td>15.00%</td></tr>
<tr><td>2</td><td><a href='//quote.eastmoney.com/unify/r/116.00700'>00700</a></td>
<td><a>腾讯控股</a></td><td>-</td><td>-</td><td>-</td><td>12.00%</td></tr>
<tr><td>3</td><td><a href='//quote.eastmoney.com/unify/r/105.NVDA'>NVDA</a></td>
<td><a>英伟达</a></td><td>-</td><td>-</td><td>-</td><td>13.00%</td></tr>
</tbody></table></div>"};
"""

SAMPLE_PINGZHONG_JS = """
var fS_name = "测试精选混合A";
var fS_code = "110022";
var stockCodesNew = ["1.600519", "116.00700"];
var Data_netWorthTrend = [
  {"x": 1764086400000, "y": 2.90, "equityReturn": -0.50},
  {"x": 1764172800000, "y": 2.95, "equityReturn": 1.72}
];
"""

SAMPLE_TENCENT_RESPONSE = (
    'v_sh600519="1~贵州茅台~600519~1500.00~1470.00~1475.00~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~20261127~30.00~2.04~0";\n'
    'v_hk00700="100~腾讯控股~00700~360.00~350.00~352.00~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~20261127~10.00~2.86~0";\n'
    'v_usNVDA="200~英伟达~NVDA.OQ~152.00~150.00~151.00~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~20261127~2.00~1.33~0";\n'
)


def test_sanitize_codes():
    assert sanitize_codes("161725, 110022, invalid, 161725, 12345") == ["161725", "110022"]


def test_market_clock_boundaries():
    # 周五上午交易中
    assert get_market_status(datetime(2026, 11, 27, 10, 0, tzinfo=SHANGHAI_TZ)) == "trading"
    # 周五午间休市
    assert get_market_status(datetime(2026, 11, 27, 12, 0, tzinfo=SHANGHAI_TZ)) == "lunch_break"
    # 周五下午尾盘
    assert get_market_status(datetime(2026, 11, 27, 14, 59, tzinfo=SHANGHAI_TZ)) == "trading"
    # 周五晚间净值公布窗口
    assert (
        get_market_status(datetime(2026, 11, 27, 20, 30, tzinfo=SHANGHAI_TZ))
        == "after_hours_settlement"
    )
    # 周六全天休市
    assert get_market_status(datetime(2026, 11, 28, 10, 0, tzinfo=SHANGHAI_TZ)) == "closed"


def test_three_market_secid_mapping():
    assert secid_to_tencent_code("1.600519") == ("sh600519", "A", "600519")
    assert secid_to_tencent_code("0.000333") == ("sz000333", "A", "000333")
    assert secid_to_tencent_code("116.00700") == ("hk00700", "HK", "00700")
    assert secid_to_tencent_code("105.NVDA") == ("usNVDA", "US", "NVDA")


def test_parse_jjcc_and_weighted_estimate():
    report_date, holdings = parse_jjcc_holdings(SAMPLE_JJCC_HTML)
    assert report_date == "2026-09-30"
    assert len(holdings) == 3
    assert holdings[0].secid == "1.600519"
    assert holdings[1].weight_pct == 12.0

    stock_map = parse_tencent_quotes(SAMPLE_TENCENT_RESPONSE)
    assert stock_map["sh600519"].change_pct == 2.04
    assert stock_map["hk00700"].market == "HK"
    assert stock_map["usNVDA"].market == "US"

    # 偏股基金（合计 40% >= 30%）：归一化加权
    # (15*2.04 + 12*2.86 + 13*1.33) / 40.0 = 82.21 / 40 = 2.05525 -> 2.06
    est_pct, est_nav, coverage = calculate_holdings_estimate(holdings, stock_map, base_nav=2.0)
    assert coverage == 40.0
    assert est_pct == 2.06
    assert est_nav == round(2.0 * 1.0206, 4)

    # 低仓位固收+债基（合计 15% < 30%）：按真实净值权重贡献，不放大到 100%
    bond_est_pct, _, bond_cov = calculate_holdings_estimate(holdings[:1], stock_map, base_nav=1.5)
    assert bond_cov == 15.0
    assert bond_est_pct == round(15.0 * 2.04 / 100.0, 2)


def test_parse_pingzhongdata():
    name, history, stock_codes = parse_pingzhongdata("110022", SAMPLE_PINGZHONG_JS)
    assert name == "测试精选混合A"
    assert len(history) == 2
    assert history[-1].nav == 2.95
    assert history[-1].change_pct == 1.72
    assert stock_codes == ["1.600519", "116.00700"]


@pytest.mark.asyncio
async def test_provider_four_quote_sources_and_failover():
    """验证主域名失败切换备域名，以及四态（confirmed/official/holdings_estimate/nav_only）识别"""
    fixed_now = datetime(2026, 11, 27, 14, 0, tzinfo=SHANGHAI_TZ)
    with respx.mock(assert_all_called=False) as mock:
        # 主估值域名 500，验证自动切备用域名
        mock.get("https://fundcomapi.tiantianfunds.com/mm/newCore/FundValuationLast").mock(
            return_value=httpx.Response(500)
        )
        mock.get("https://fundcomapi.eastmoney.com/mm/newCore/FundValuationLast").mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": [
                        # 今日净值已更新 -> confirmed
                        {
                            "FCODE": "000001",
                            "SHORTNAME": "已更新净值基",
                            "NAV": 1.25,
                            "PDATE": "2026-11-27",
                            "GSZ": 1.24,
                            "GSZZL": 0.5,
                            "GZTIME": "2026-11-27 15:00",
                        },
                        # 官方实时估值 -> official
                        {
                            "FCODE": "161725",
                            "SHORTNAME": "招商白酒",
                            "NAV": 0.57,
                            "PDATE": "2026-11-26",
                            "GSZ": 0.5814,
                            "GSZZL": 2.0,
                            "GZTIME": "2026-11-27 14:00",
                        },
                        # 无官方估值但有重仓股 -> holdings_estimate
                        {
                            "FCODE": "110022",
                            "SHORTNAME": "易方达消费",
                            "NAV": 2.95,
                            "PDATE": "2026-11-26",
                            "GSZ": None,
                            "GSZZL": None,
                            "GZTIME": None,
                        },
                        # 无估值无重仓股（纯债/QDII联接） -> nav_only
                        {
                            "FCODE": "000171",
                            "SHORTNAME": "易方达裕丰债券",
                            "NAV": 1.60,
                            "PDATE": "2026-11-26",
                            "GSZ": None,
                            "GSZZL": None,
                            "GZTIME": None,
                        },
                    ]
                },
            )
        )

        for code in ("000001", "161725", "110022", "000171"):
            pz_text = SAMPLE_PINGZHONG_JS if code != "000171" else ""
            mock.get(f"https://fund.eastmoney.com/pingzhongdata/{code}.js").mock(
                return_value=httpx.Response(200, text=pz_text)
            )

        mock.get(
            "http://fundf10.eastmoney.com/FundArchivesDatas.aspx",
            params={"type": "jjcc", "code": "110022", "topline": "10"},
        ).mock(return_value=httpx.Response(200, text=SAMPLE_JJCC_HTML))
        mock.get("http://fundf10.eastmoney.com/FundArchivesDatas.aspx").mock(
            return_value=httpx.Response(200, text="")
        )
        mock.get(url__startswith="https://qt.gtimg.cn/q=").mock(
            return_value=httpx.Response(200, content=SAMPLE_TENCENT_RESPONSE.encode("gbk"))
        )

        async with httpx.AsyncClient() as client:
            provider = FundProvider(client=client, cache=AsyncTTLCache())
            with patch("backend.app.services.fund_provider.now_shanghai", return_value=fixed_now):
                batch = await provider.fetch_batch_quotes(["000001", "161725", "110022", "000171"])

    assert batch.confirmed_count == 1
    assert batch.total_count == 4
    by_code = {q.code: q for q in batch.quotes}
    assert by_code["000001"].source == "confirmed"
    assert by_code["161725"].source == "official"
    assert by_code["161725"].estimated_change_pct == 2.0
    assert by_code["110022"].source == "holdings_estimate"
    assert by_code["110022"].estimated_change_pct == 2.06
    assert by_code["110022"].holdings_coverage_pct == 40.0
    assert by_code["000171"].source == "nav_only"


@pytest.mark.asyncio
async def test_weekend_uses_confirmed_nav_without_double_counting():
    """验证周末休市时不重复叠加昨日旧估值或重仓股涨幅，直接展示周五正式净值"""
    saturday_time = datetime(2026, 11, 28, 18, 0, tzinfo=SHANGHAI_TZ)
    with respx.mock(assert_all_called=False) as mock:
        mock.get("https://fundcomapi.tiantianfunds.com/mm/newCore/FundValuationLast").mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "FCODE": "161725",
                            "SHORTNAME": "招商中证白酒",
                            "NAV": 0.5707,
                            "PDATE": "2026-11-27",
                            "GSZ": 0.5721,
                            "GSZZL": 1.15,
                            "GZTIME": "2026-11-27 15:00",
                        },
                        {
                            "FCODE": "270042",
                            "SHORTNAME": "广发纳指QDII",
                            "NAV": 7.1072,
                            "PDATE": "2026-11-26",
                            "GSZ": None,
                            "GSZZL": None,
                            "GZTIME": None,
                        },
                    ]
                },
            )
        )
        for code in ("161725", "270042"):
            mock.get(f"https://fund.eastmoney.com/pingzhongdata/{code}.js").mock(
                return_value=httpx.Response(200, text=SAMPLE_PINGZHONG_JS)
            )
        mock.get("http://fundf10.eastmoney.com/FundArchivesDatas.aspx").mock(
            return_value=httpx.Response(200, text=SAMPLE_JJCC_HTML)
        )

        async with httpx.AsyncClient() as client:
            provider = FundProvider(client=client, cache=AsyncTTLCache())
            with patch(
                "backend.app.services.fund_provider.now_shanghai",
                return_value=saturday_time,
            ):
                batch = await provider.fetch_batch_quotes(["161725", "270042"])

    assert batch.today_date == "2026-11-27"
    assert batch.confirmed_count == 1
    by_code = {q.code: q for q in batch.quotes}
    # 161725 周五净值已出，直接 confirmed，不使用旧 GSZ=0.5721
    assert by_code["161725"].source == "confirmed"
    assert by_code["161725"].estimated_nav == 0.5707
    assert by_code["161725"].estimated_change_pct == 1.72
    assert by_code["161725"].sparkline == [2.9, 2.95]
    # 270042 净值停留在周四，休市日不乱做重仓估算
    assert by_code["270042"].source == "nav_only"
    assert by_code["270042"].estimated_nav is None


def test_api_health_and_sse_stream_sleep_on_closed():
    """测试健康检查与非交易时段 SSE 推送首帧后自动发送休眠事件并结束连接"""
    closed_time = datetime(2026, 11, 28, 17, 0, tzinfo=SHANGHAI_TZ)
    with respx.mock(assert_all_called=False) as mock:
        mock.get("https://fundcomapi.tiantianfunds.com/mm/newCore/FundValuationLast").mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "FCODE": "161725",
                            "SHORTNAME": "招商中证白酒",
                            "NAV": 0.5707,
                            "PDATE": "2026-11-27",
                            "GSZ": 0.5721,
                            "GSZZL": 1.15,
                            "GZTIME": "2026-11-27 15:00",
                        }
                    ]
                },
            )
        )
        mock.get("https://fund.eastmoney.com/pingzhongdata/161725.js").mock(
            return_value=httpx.Response(200, text=SAMPLE_PINGZHONG_JS)
        )
        mock.get("https://fundmobapi.eastmoney.com/FundMNewApi/FundMNFInfo").mock(
            return_value=httpx.Response(200, json={"Datas": []})
        )
        mock.get("http://fundf10.eastmoney.com/FundArchivesDatas.aspx").mock(
            return_value=httpx.Response(200, text="")
        )

        with (
            patch("backend.app.services.fund_provider.now_shanghai", return_value=closed_time),
            patch("backend.app.routers.funds.get_market_status", return_value="closed"),
            TestClient(app) as client,
        ):
            health = client.get("/api/health")
            assert health.status_code == 200
            assert health.json()["status"] == "ok"

            with client.stream("GET", "/api/funds/stream?codes=161725") as stream_resp:
                assert stream_resp.status_code == 200
                body = "".join(stream_resp.iter_text())
                assert "event: quotes" in body
                assert "161725" in body
                assert "event: sleep" in body


def test_screenshot_candidate_scoring_and_auth():
    """验证 A/C 份额类别精准打分、人民币/美元隔离与口令鉴权逻辑"""
    cand_a = FundSearchItem(code="016185", name="广发电力ETF联接A", nav=1.088)
    cand_c = FundSearchItem(code="016186", name="广发电力ETF联接C", nav=1.0739)
    assert score_candidate("广发电力公用事业ETF联接C", None, cand_c) > score_candidate(
        "广发电力公用事业ETF联接C", None, cand_a
    )

    cand_usd = FundSearchItem(
        code="000055", name="广发纳斯达克100ETF联接美元(QDII)A", nav=1.0593
    )
    cand_cny = FundSearchItem(
        code="270042", name="广发纳斯达克100ETF联接人民币(QDII)A", nav=7.1072
    )
    assert score_candidate("广发纳斯达克100ETF联接(QDII)A", None, cand_cny) > score_candidate(
        "广发纳斯达克100ETF联接(QDII)A", None, cand_usd
    )

    with (
        patch("backend.app.services.screenshot_importer.settings.gemini_api_key", "server-key"),
        patch("backend.app.services.screenshot_importer.settings.import_passcode", "secret123"),
    ):
        key, err = resolve_gemini_api_key(user_api_key=None, passcode="wrong")
        assert key is None and err is not None and "口令" in err

        key, err = resolve_gemini_api_key(user_api_key=None, passcode="secret123")
        assert key == "server-key" and err is None

        # 用户自带个人 Key 时跳过后端口令校验
        key, err = resolve_gemini_api_key(user_api_key="my-personal-key", passcode=None)
        assert key == "my-personal-key" and err is None


def test_screenshot_import_endpoint_mocked():
    """验证截图识别接口全流程：鉴权 -> Gemini 结构化解析 -> 搜索匹配 -> 折算份额与成本价"""
    fake_extraction = ScreenshotExtractionResult(
        items=[
            ExtractedFundItem(
                name="招商中证白酒指数(LOF)A",
                holding_amount=34937.03,
                holding_profit=-12030.74,
            )
        ],
        total_amount_hint=34937.03,
        total_profit_hint=-12030.74,
    )
    with respx.mock(assert_all_called=False) as mock:
        mock.get("https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx").mock(
            return_value=httpx.Response(
                200,
                json={
                    "Datas": [
                        {
                            "CATEGORY": 700,
                            "CODE": "161725",
                            "NAME": "招商中证白酒指数(LOF)A",
                            "JP": "ZSZZBJZSLOFA",
                            "FundBaseInfo": {
                                "FTYPE": "指数型-股票",
                                "DWJZ": 0.5707,
                                "FSRQ": "2026-11-27",
                            },
                        }
                    ]
                },
            )
        )
        mock.get("https://fundcomapi.tiantianfunds.com/mm/newCore/FundValuationLast").mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "FCODE": "161725",
                            "SHORTNAME": "招商中证白酒指数(LOF)A",
                            "NAV": 0.5707,
                            "PDATE": "2026-11-27",
                            "GSZ": None,
                            "GSZZL": None,
                        }
                    ]
                },
            )
        )
        mock.get("https://fund.eastmoney.com/pingzhongdata/161725.js").mock(
            return_value=httpx.Response(200, text=SAMPLE_PINGZHONG_JS)
        )
        mock.get("https://fundmobapi.eastmoney.com/FundMNewApi/FundMNFInfo").mock(
            return_value=httpx.Response(200, json={"Datas": []})
        )

        with (
            patch(
                "backend.app.services.screenshot_importer._call_gemini_sync",
                return_value=fake_extraction,
            ),
            TestClient(app) as client,
        ):
            cfg = client.get("/api/funds/import-config")
            assert cfg.status_code == 200
            assert "server_key_configured" in cfg.json()

            with (
                patch("backend.app.services.screenshot_importer.settings.gemini_api_key", "k"),
                patch("backend.app.services.screenshot_importer.settings.import_passcode", "p123"),
            ):
                bad = client.post("/api/funds/verify-import-passcode", json={"passcode": "wrong"})
                assert bad.status_code == 401
                ok = client.post("/api/funds/verify-import-passcode", json={"passcode": "p123"})
                assert ok.status_code == 200
                assert ok.json()["verified"] is True

            resp = client.post(
                "/api/funds/import-screenshot",
                headers={"X-Gemini-Api-Key": "test-key"},
                files=[("files", ("demo.png", b"\x89PNG\r\n\x1a\nfake", "image/png"))],
            )
            assert resp.status_code == 200
            payload = resp.json()
            assert payload["matched_count"] == 1
            row = payload["items"][0]
            assert row["matched_code"] == "161725"
            assert row["shares"] == round(34937.03 / 0.5707, 2)
            assert row["cost_price"] == round((34937.03 + 12030.74) / row["shares"], 4)


def test_stock_kline_parsers_and_api_failover():
    """验证 A/HK/US 代码规范化、K 线解析以及主通道异常自动切换腾讯备通道"""
    assert normalize_secid("1.600519") == ("1.600519", "A", "600519")
    assert normalize_secid("116.00700") == ("116.00700", "HK", "00700")
    assert normalize_secid("105.NVDA") == ("105.NVDA", "US", "NVDA")
    assert secid_to_tencent_kline_code("105.NVDA") == "usNVDA.OQ"
    assert secid_to_tencent_kline_code("106.BABA") == "usBABA.N"

    em_name, em_bars = parse_eastmoney_klines(
        {
            "data": {
                "name": "贵州茅台",
                "klines": [
                    "2026-11-26,1450.00,1470.00,1480.00,1445.00,45000,1.38",
                    "2026-11-27,1472.00,1500.00,1505.00,1468.00,52000,2.04",
                ],
            }
        }
    )
    assert em_name == "贵州茅台"
    assert len(em_bars) == 2
    assert em_bars[-1].close == 1500.0
    assert em_bars[-1].change_pct == 2.04

    qq_name, qq_bars = parse_tencent_klines(
        {
            "data": {
                "usNVDA.OQ": {
                    "day": [
                        ["2026-11-26", "140.00", "145.00", "146.00", "139.00", "100000"],
                        ["2026-11-27", "146.00", "152.25", "153.00", "145.50", "120000"],
                    ],
                    "qt": {"usNVDA.OQ": ["200", "英伟达", "NVDA.OQ"]},
                }
            }
        },
        t_code="usNVDA.OQ",
        period="day",
    )
    assert qq_name == "英伟达"
    assert len(qq_bars) == 2
    assert qq_bars[1].change_pct == 5.0

    with respx.mock(assert_all_called=False) as mock:
        # 东方财富主通道成功（A 股）
        mock.get(
            "https://push2his.eastmoney.com/api/qt/stock/kline/get",
            params__contains={"secid": "1.600519"},
        ).mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": {
                        "name": "贵州茅台",
                        "klines": ["2026-11-27,1472.00,1500.00,1505.00,1468.00,52000,2.04"],
                    }
                },
            )
        )
        # 东方财富主通道 500 -> 自动切换腾讯备通道（美股）
        mock.get(
            "https://push2his.eastmoney.com/api/qt/stock/kline/get",
            params__contains={"secid": "105.NVDA"},
        ).mock(return_value=httpx.Response(500))
        mock.get("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get").mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": {
                        "usNVDA.OQ": {
                            "day": [
                                ["2026-11-26", "140.00", "145.00", "146.00", "139.00", "100000"],
                                ["2026-11-27", "146.00", "152.25", "153.00", "145.50", "120000"],
                            ],
                            "qt": {"usNVDA.OQ": ["200", "英伟达", "NVDA.OQ"]},
                        }
                    }
                },
            )
        )

        with TestClient(app) as client:
            ok_em = client.get("/api/funds/stock/kline?secid=1.600519&period=day&limit=60")
            assert ok_em.status_code == 200
            em_data = ok_em.json()
            assert em_data["source"] == "eastmoney"
            assert em_data["market"] == "A"
            assert em_data["bars"][0]["close"] == 1500.0

            ok_qq = client.get("/api/funds/stock/kline?secid=105.NVDA&period=day&limit=60")
            assert ok_qq.status_code == 200
            qq_data = ok_qq.json()
            assert qq_data["source"] == "tencent"
            assert qq_data["market"] == "US"
            assert qq_data["name"] == "英伟达"
            assert len(qq_data["bars"]) == 2

            bad = client.get("/api/funds/stock/kline?secid=***")
            assert bad.status_code == 422


def test_stock_intraday_and_money_flow_endpoint():
    """验证分时走势解析（含过滤集合竞价）、腾讯备通道降级及实时资金流入流出接口"""
    em_name, pre_close, pts = parse_eastmoney_trends(
        {
            "data": {
                "name": "贵州茅台",
                "preClose": 1469.0,
                "trends": [
                    "2026-11-27 09:15,1469.0,1469.0,1469.0,1469.0,0,0.0,1469.0",
                    "2026-11-27 09:30,1470.0,1475.0,1476.0,1469.0,300,44250000.0,1472.5",
                ],
            }
        },
        market="A",
    )
    assert em_name == "贵州茅台"
    assert pre_close == 1469.0
    assert len(pts) == 1
    assert pts[0].time == "09:30"
    assert pts[0].change_pct == round((1475.0 - 1469.0) / 1469.0 * 100.0, 2)

    qq_name, qq_pre, qq_pts = parse_tencent_minute(
        {
            "data": {
                "sh600519": {
                    "qt": {"sh600519": ["1", "贵州茅台", "600519", "1475.0", "1469.0"]},
                    "data": {
                        "data": [
                            "0930 1470.00 100 14700000.00",
                            "0931 1475.00 250 36825000.00",
                        ]
                    },
                }
            }
        },
        t_code="sh600519",
    )
    assert qq_name == "贵州茅台"
    assert qq_pre == 1469.0
    assert len(qq_pts) == 2
    assert qq_pts[1].volume == 150.0

    snap = parse_eastmoney_flow_snapshot(
        {
            "data": {
                "f135": 300000000.0,
                "f136": 200000000.0,
                "f137": 100000000.0,
                "f138": 180000000.0,
                "f139": 100000000.0,
                "f140": 80000000.0,
                "f141": 120000000.0,
                "f142": 100000000.0,
                "f143": 20000000.0,
                "f144": 90000000.0,
                "f145": 110000000.0,
                "f146": -20000000.0,
                "f147": 60000000.0,
                "f148": 140000000.0,
                "f149": -80000000.0,
            }
        },
        market="A",
    )
    assert snap.available is True
    assert snap.main_net == 100000000.0
    assert snap.total_inflow == 450000000.0

    series = parse_eastmoney_flow_series(
        {
            "data": {
                "klines": [
                    "2026-11-27 09:31,15000000.0,-5000000.0,-10000000.0,5000000.0,10000000.0",
                    "2026-11-27 09:32,25000000.0,-8000000.0,-17000000.0,9000000.0,16000000.0",
                ]
            }
        }
    )
    assert len(series) == 2
    assert series[-1].main_net == 25000000.0

    with respx.mock(assert_all_called=False) as mock:
        mock.get("https://push2his.eastmoney.com/api/qt/stock/trends2/get").mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": {
                        "name": "贵州茅台",
                        "preClose": 1469.0,
                        "trends": [
                            "2026-11-27 09:30,1470.0,1475.0,1476.0,1469.0,300,44250000.0,1472.5"
                        ],
                    }
                },
            )
        )
        mock.get("https://push2.eastmoney.com/api/qt/stock/get").mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": {
                        "f135": 300000000.0,
                        "f136": 200000000.0,
                        "f137": 100000000.0,
                        "f138": 180000000.0,
                        "f139": 100000000.0,
                        "f140": 80000000.0,
                        "f141": 120000000.0,
                        "f142": 100000000.0,
                        "f143": 20000000.0,
                        "f144": 90000000.0,
                        "f145": 110000000.0,
                        "f146": -20000000.0,
                        "f147": 60000000.0,
                        "f148": 140000000.0,
                        "f149": -80000000.0,
                    }
                },
            )
        )
        mock.get("https://push2.eastmoney.com/api/qt/stock/fflow/kline/get").mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": {
                        "klines": [
                            (
                                "2026-11-27 09:31,15000000.0,-5000000.0,"
                                "-10000000.0,5000000.0,10000000.0"
                            )
                        ]
                    }
                },
            )
        )

        with TestClient(app) as client:
            resp = client.get("/api/funds/stock/intraday?secid=1.600519")
            assert resp.status_code == 200
            body = resp.json()
            assert body["pre_close"] == 1469.0
            assert len(body["points"]) == 1
            assert body["money_flow_summary"]["available"] is True
            assert body["money_flow_summary"]["main_net"] == 100000000.0
            assert len(body["money_flow_series"]) == 1

            us_resp = client.get("/api/funds/stock/intraday?secid=105.NVDA&name=英伟达")
            assert us_resp.status_code == 200
            us_body = us_resp.json()
            assert us_body["money_flow_summary"]["available"] is False
            assert "美股" in us_body["money_flow_summary"]["note"]


@pytest.mark.asyncio
async def test_evening_settlement_dual_channel_and_accurate_nav_change():
    """验证晚间双通道竞速拉取实际净值、绝不串用旧日期涨跌幅，及缺失 NAVCHGRT 时的精确反算"""
    # 18:30 已进入晚间净值公布窗口
    evening_now = datetime(2026, 11, 30, 18, 30, tzinfo=SHANGHAI_TZ)
    assert get_market_status(evening_now) == "after_hours_settlement"

    # pingzhongdata 仍停留在上一交易日 2026-11-27（2.95, 涨跌幅 +1.72%）
    stale_pz_js = """
    var fS_name = "测试晚间净值基";
    var Data_netWorthTrend = [
      {"x": 1795622400000, "y": 2.90, "equityReturn": -0.50},
      {"x": 1795708800000, "y": 2.95, "equityReturn": 1.72}
    ];
    """

    with respx.mock(assert_all_called=False) as mock:
        mock.get("https://fundcomapi.tiantianfunds.com/mm/newCore/FundValuationLast").mock(
            return_value=httpx.Response(
                200,
                json={
                    "data": [
                        # 161725 在 ValuationLast 尚未出今日净值（停留在 11-27）
                        {
                            "FCODE": "161725",
                            "SHORTNAME": "招商白酒",
                            "NAV": 0.5707,
                            "PDATE": "2026-11-27",
                            "NAVCHGRT": 0.90,
                            "GSZ": 0.5718,
                            "GSZZL": 0.20,
                            "GZTIME": "2026-11-30 15:00",
                        },
                        # 110022 在 ValuationLast 已出今日净值 3.0090，但故意缺失 NAVCHGRT
                        {
                            "FCODE": "110022",
                            "SHORTNAME": "易方达消费",
                            "NAV": 3.0090,
                            "PDATE": "2026-11-30",
                            "NAVCHGRT": None,
                            "GSZ": 2.98,
                            "GSZZL": 1.02,
                            "GZTIME": "2026-11-30 15:00",
                        },
                    ]
                },
            )
        )
        # FundMNFInfo 率先公布了 161725 今日 2026-11-30 的正式净值与真实日涨跌幅 1.63%
        mock.get("https://fundmobapi.eastmoney.com/FundMNewApi/FundMNFInfo").mock(
            return_value=httpx.Response(
                200,
                json={
                    "Datas": [
                        {
                            "FCODE": "161725",
                            "SHORTNAME": "招商白酒",
                            "PDATE": "2026-11-30",
                            "NAV": "0.5800",
                            "NAVCHGRT": "1.63",
                        },
                        {
                            "FCODE": "110022",
                            "SHORTNAME": "易方达消费",
                            "PDATE": "2026-11-27",
                            "NAV": "2.9500",
                            "NAVCHGRT": "1.72",
                        },
                    ]
                },
            )
        )
        for code in ("161725", "110022"):
            mock.get(f"https://fund.eastmoney.com/pingzhongdata/{code}.js").mock(
                return_value=httpx.Response(200, text=stale_pz_js)
            )

        async with httpx.AsyncClient() as client:
            provider = FundProvider(client=client, cache=AsyncTTLCache())
            with patch("backend.app.services.fund_provider.now_shanghai", return_value=evening_now):
                batch = await provider.fetch_batch_quotes(["161725", "110022"])
                # 验证 force_refresh=True 穿透缓存正常工作
                batch_refreshed = await provider.fetch_batch_quotes(
                    ["161725", "110022"], force_refresh=True
                )
                assert batch_refreshed.confirmed_count == 2

    assert batch.market_status == "after_hours_settlement"
    assert batch.confirmed_count == 2
    by_code = {q.code: q for q in batch.quotes}

    # 161725 命中 FundMNFInfo 更新后的今日净值与真实涨跌幅 1.63%，绝非旧的 1.72%
    assert by_code["161725"].source == "confirmed"
    assert by_code["161725"].nav == 0.58
    assert by_code["161725"].nav_date == "2026-11-30"
    assert by_code["161725"].nav_change_pct == 1.63
    assert by_code["161725"].estimated_change_pct == 1.63

    # 110022 缺失 NAVCHGRT 时由 (3.0090 / 2.95 - 1) * 100 = 2.00% 精确反算
    assert by_code["110022"].source == "confirmed"
    assert by_code["110022"].nav == 3.009
    assert by_code["110022"].nav_change_pct == 2.0
    assert by_code["110022"].sparkline[-1] == 3.009
