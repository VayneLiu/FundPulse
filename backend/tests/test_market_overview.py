import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.services.cache import AsyncTTLCache
from backend.app.services.market_overview import (
    fetch_market_overview,
    merge_index_quotes,
    parse_eastmoney_indices,
    parse_eastmoney_sectors,
    parse_sina_sectors,
    parse_tencent_indices,
)
from backend.app.services.stock_quotes import (
    normalize_secid,
    secid_to_tencent_code,
    secid_to_tencent_kline_code,
)

SAMPLE_TENCENT_TEXT = (
    'v_sh000001="1~上证指数~000001~3606.49~3476.88~3482.38~634626966~0~0~0.00'
    '~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~~'
    '20261127161427~129.61~3.73~3610.72~3467.41~3606.49/634626966/929777242144'
    '~634626966~92977724~1.30~16.51";\n'
    'v_sz399001="51~深证成指~399001~10814.02~10084.04~10090.00~761605757~0~0~0.00'
    '~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~~'
    '20261127161427~729.98~7.24~10820.00~10080.00~10814.02/761605757/1070017210000'
    '~761605757~107001721~1.80~24.51";\n'
    'v_hkHSI="100~恒生指数~HSI~22694.77~22226.88~22300.00~25714049.4~0~0~0.00'
    '~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~~'
    '20261127161000~467.89~2.11~22750.00~22210.00~22694.77/0/0'
    '~25714049.4~25714049.4~0~0";\n'
    'v_usNDX="200~纳斯达克100~NDX~26726.39~26046.90~26100.00~1016785547~0~0~0.00'
    '~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~0.00~0~~'
    '20261127160000~679.49~2.61~26750.00~26000.00~26726.39/0/0'
    '~1016785547~27175005245271~0~0";\n'
)


def test_parse_and_merge_indices_pre_open_fallback() -> None:
    """盘前东方财富清空成交额与主力资金流时，应自动回退腾讯点位成交额与日线资金流"""
    em_payload = {
        "data": {
            "diff": [
                {
                    "f12": "000001",
                    "f13": 1,
                    "f2": 3606.49,
                    "f3": 0.0,
                    "f4": 0.0,
                    "f5": "-",
                    "f6": "-",
                    "f18": 3606.49,
                    "f62": "-",
                    "f184": "-",
                    "f104": 0,
                    "f105": 0,
                    "f106": 0,
                },
                {
                    "f12": "NDX100",
                    "f13": 100,
                    "f2": 26726.39,
                    "f3": 2.61,
                    "f4": 679.49,
                    "f5": 1016785547,
                    "f6": "-",
                    "f18": 26046.90,
                    "f62": "-",
                    "f184": "-",
                },
            ]
        }
    }
    em_map = parse_eastmoney_indices(em_payload)
    tx_map = parse_tencent_indices(SAMPLE_TENCENT_TEXT)
    merged = merge_index_quotes(
        em_map,
        tx_map,
        fallback_fflow={"1.000001": (12_500_000_000.0, 1.35)},
    )
    by_secid = {q.secid: q for q in merged}

    sh = by_secid["1.000001"]
    assert sh.price == 3606.49
    assert sh.change_pct == 3.73
    assert sh.turnover == pytest.approx(929_777_240_000.0)
    assert sh.main_net_inflow == pytest.approx(12_500_000_000.0)
    assert sh.main_net_ratio == 1.35

    hsi = by_secid["100.HSI"]
    assert hsi.price == 22694.77
    assert hsi.turnover == pytest.approx(257_140_494_000.0)
    assert hsi.currency == "HKD"

    ndx = by_secid["100.NDX100"]
    assert ndx.price == 26726.39
    assert ndx.volume == pytest.approx(1016785547.0)
    assert ndx.turnover is None


def test_parse_sectors_eastmoney_and_sina_fallback() -> None:
    """东方财富盘前清空板块资金流应返回空以触发回退，新浪数据应正确换算百分比"""
    cleared_em = {
        "data": {
            "diff": [
                {"f12": "BK01", "f14": "半导体", "f3": 0.0, "f6": "-", "f62": "-"},
                {"f12": "BK02", "f14": "白酒", "f3": 0.0, "f6": "-", "f62": "-"},
            ]
        }
    }
    assert parse_eastmoney_sectors(cleared_em, "industry") == []

    sina_rows = [
        {
            "category": "new_dzxx",
            "name": "电子信息",
            "avg_changeratio": "0.0523",
            "inamount": "60000000000",
            "outamount": "40000000000",
            "netamount": "20000000000",
            "ratioamount": "0.20",
            "ts_name": "中芯国际",
            "ts_changeratio": "0.1002",
        }
    ]
    parsed = parse_sina_sectors(sina_rows, "industry")
    assert len(parsed) == 1
    assert parsed[0].name == "电子信息"
    assert parsed[0].change_pct == 5.23
    assert parsed[0].main_net_inflow == pytest.approx(20_000_000_000.0)
    assert parsed[0].main_net_ratio == 20.0
    assert parsed[0].turnover == pytest.approx(100_000_000_000.0)
    assert parsed[0].lead_stock_name == "中芯国际"
    assert parsed[0].lead_stock_change_pct == 10.02


@pytest.mark.asyncio
async def test_fetch_market_overview_end_to_end_and_router() -> None:
    """端到端测试多源并发聚合、两市总成交额/资金流汇总及路由接口响应"""

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "ulist.np/get" in url:
            return httpx.Response(
                200,
                json={
                    "data": {
                        "diff": [
                            {
                                "f12": "000001",
                                "f13": 1,
                                "f2": 3610.0,
                                "f3": 1.25,
                                "f4": 44.5,
                                "f5": 500_000_000,
                                "f6": 900_000_000_000.0,
                                "f18": 3565.5,
                                "f62": 18_000_000_000.0,
                                "f184": 2.0,
                                "f104": 1800,
                                "f105": 400,
                                "f106": 80,
                            },
                            {
                                "f12": "399001",
                                "f13": 0,
                                "f2": 10900.0,
                                "f3": 2.1,
                                "f4": 224.0,
                                "f5": 650_000_000,
                                "f6": 1_100_000_000_000.0,
                                "f18": 10676.0,
                                "f62": 22_000_000_000.0,
                                "f184": 2.0,
                                "f104": 2200,
                                "f105": 600,
                                "f106": 90,
                            },
                        ]
                    }
                },
            )
        if "qt.gtimg.cn" in url:
            return httpx.Response(200, text=SAMPLE_TENCENT_TEXT)
        if "clist/get" in url:
            # 模拟东方财富板块接口失败，触发新浪兜底
            return httpx.Response(503, text="upstream busy")
        if "MoneyFlow.ssl_bkzj_bk" in url:
            is_concept = "fenlei=1" in url
            name = "人形机器人" if is_concept else "半导体"
            code = "gn_jqr" if is_concept else "new_bdt"
            return httpx.Response(
                200,
                json=[
                    {
                        "category": code,
                        "name": name,
                        "avg_changeratio": "0.0415",
                        "inamount": "30000000000",
                        "outamount": "20000000000",
                        "netamount": "10000000000",
                        "ratioamount": "0.20",
                        "ts_name": "寒武纪",
                        "ts_changeratio": "0.088",
                    }
                ],
            )
        if "fflow/daykline/get" in url:
            return httpx.Response(
                200,
                json={"data": {"klines": ["2026-11-27,5000000000,0,0,0,0,1.2"]}},
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    cache = AsyncTTLCache(max_size=64)
    async with httpx.AsyncClient(transport=transport) as client:
        overview = await fetch_market_overview(client, cache)

    assert overview.summary.a_total_turnover == pytest.approx(2_000_000_000_000.0)
    assert overview.summary.a_main_net_inflow == pytest.approx(40_000_000_000.0)
    assert overview.summary.up_count == 4000
    assert overview.summary.down_count == 1000
    assert overview.summary.sector_source == "新浪财经板块资金流"
    assert len(overview.indices) == 13
    assert overview.industry_sectors[0].name == "半导体"
    assert overview.concept_sectors[0].name == "人形机器人"

    # 验证 FastAPI 路由注册与序列化正常
    with TestClient(app) as tc:
        app.state.http_client = httpx.AsyncClient(transport=transport)
        app.state.cache = AsyncTTLCache(max_size=64)
        resp = tc.get("/api/market/overview?refresh=true")
        assert resp.status_code == 200
        body = resp.json()
        assert body["summary"]["a_total_turnover"] == pytest.approx(2_000_000_000_000.0)
        assert len(body["indices"]) == 13


def test_global_index_secid_mapping_for_kline_and_intraday() -> None:
    """验证 A 股/港股/美股全部指数代码均可正常进入分时与 K 线接口"""
    assert normalize_secid("1.000001") == ("1.000001", "A", "000001")
    assert normalize_secid("100.hsi") == ("100.HSI", "HK", "HSI")
    assert normalize_secid("124.HSTECH") == ("124.HSTECH", "HK", "HSTECH")
    assert normalize_secid("100.NDX100") == ("100.NDX100", "US", "NDX100")
    assert normalize_secid("100.SPX") == ("100.SPX", "US", "SPX")

    assert secid_to_tencent_code("100.NDX100") == ("usNDX", "US", "NDX100")
    assert secid_to_tencent_kline_code("100.NDX100") == "usNDX"
    assert secid_to_tencent_kline_code("100.HSI") == "hkHSI"
    assert secid_to_tencent_kline_code("100.SPX") == "usINX"

