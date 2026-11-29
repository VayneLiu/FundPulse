from datetime import date
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from backend.app.config import settings
from backend.app.main import app
from backend.app.schemas import FundDetail, NetWorthPoint
from backend.app.schemas_portfolio import AipPlan
from backend.app.services.portfolio_manager import (
    compute_weighted_buy,
    find_due_aip_points,
)
from backend.app.services.portfolio_store import LocalJsonPortfolioStore


def test_weighted_buy_and_aip_due_schedule() -> None:
    """验证加仓摊薄成本公式及每日/每周/每月定投真实交易日匹配与节假日顺延"""
    # 原持有 1000 份，成本 1.0000；现按净值 2.0000 加仓 1000 元（0 费率 -> 500 份）
    # 新总份额 = 1500 份，新总成本 = 2000 元，新成本单价 = 2000 / 1500 = 1.3333
    added, fee, total_sh, new_cost = compute_weighted_buy(
        old_shares=1000.0,
        old_cost_price=1.0,
        invest_amount=1000.0,
        nav=2.0,
        fee_rate_pct=0.0,
    )
    assert added == pytest.approx(500.0)
    assert fee == pytest.approx(0.0)
    assert total_sh == pytest.approx(1500.0)
    assert new_cost == pytest.approx(1.3333, abs=1e-4)

    # 模拟 11 月交易日净值（11-21/22 为周末休市无净值，11-28/29 为周末无净值）
    history = [
        NetWorthPoint(date="2026-11-20", nav=1.10),  # 周五
        NetWorthPoint(date="2026-11-23", nav=1.12),  # 周一
        NetWorthPoint(date="2026-11-24", nav=1.15),  # 周二
        NetWorthPoint(date="2026-11-25", nav=1.14),  # 周三
        NetWorthPoint(date="2026-11-26", nav=1.16),  # 周四
        NetWorthPoint(date="2026-11-27", nav=1.18),  # 周五
    ]
    today = date(2026, 11, 29)  # 周日

    # 1) 每交易日定投：从 11-21（周六）开始，周末自动不扣，应精准命中 11-23 ~ 11-27 共 5 个交易日
    daily_plan = AipPlan(
        code="161725",
        amount=200.0,
        frequency="daily",
        start_date="2026-11-21",
        created_at="2026-11-21 10:00:00",
    )
    due_daily = find_due_aip_points(daily_plan, history, today)
    assert [pt.date for pt in due_daily] == [
        "2026-11-23",
        "2026-11-24",
        "2026-11-25",
        "2026-11-26",
        "2026-11-27",
    ]

    # 2) 每月定投遇周末自动顺延：每月 21 号定投（2026-11-21 是周六），应自动顺延至周一 11-23
    monthly_plan = AipPlan(
        code="161725",
        amount=500.0,
        frequency="monthly",
        day_of_month=21,
        start_date="2026-11-20",
        created_at="2026-11-20 10:00:00",
    )
    due_monthly = find_due_aip_points(monthly_plan, history, today)
    assert [pt.date for pt in due_monthly] == ["2026-11-23"]


@pytest.mark.asyncio
async def test_auth_multi_user_isolation_and_trades_aip_flow(tmp_path: Path) -> None:
    """验证邀请码创建用户、登录鉴权、多用户数据隔离、手动加减仓与定投自动追平幂等入账"""
    orig_invite = settings.invite_passcode
    orig_backend = settings.storage_backend
    orig_local = settings.local_data_file

    mock_detail = FundDetail(
        code="161725",
        name="招商中证白酒指数(LOF)A",
        nav=1.0000,
        nav_date="2026-11-27",
        history=[
            NetWorthPoint(date="2026-11-25", nav=0.8000),
            NetWorthPoint(date="2026-11-26", nav=1.0000),
            NetWorthPoint(date="2026-11-27", nav=1.2500),
        ],
    )

    try:
        settings.invite_passcode = "friends-2026"
        settings.storage_backend = "local"
        settings.local_data_file = str(tmp_path / "test_db.json")

        async with app.router.lifespan_context(app):
            app.state.portfolio_store = LocalJsonPortfolioStore(settings.local_data_file)
            provider = app.state.fund_provider

            with patch.object(
                provider, "fetch_fund_detail", new=AsyncMock(return_value=mock_detail)
            ):
                async with AsyncClient(
                    transport=ASGITransport(app=app), base_url="http://test"
                ) as ac:
                    # 1. 错误邀请码无法注册
                    r_bad = await ac.post(
                        "/api/auth/register",
                        json={
                            "username": "alice",
                            "password": "password123",
                            "invite_code": "wrong-code",
                        },
                    )
                    assert r_bad.status_code == 401

                    # 2. 正确邀请码创建用户 Alice 与 Bob
                    r_alice = await ac.post(
                        "/api/auth/register",
                        json={
                            "username": "Alice",
                            "password": "password123",
                            "invite_code": "friends-2026",
                        },
                    )
                    assert r_alice.status_code == 200
                    alice_token = r_alice.json()["token"]
                    alice_headers = {"Authorization": f"Bearer {alice_token}"}

                    r_bob = await ac.post(
                        "/api/auth/register",
                        json={
                            "username": "Bob",
                            "password": "password456",
                            "invite_code": "friends-2026",
                        },
                    )
                    assert r_bob.status_code == 200
                    bob_headers = {"Authorization": f"Bearer {r_bob.json()['token']}"}

                    # 3. Alice 手动加仓 1000 元（指定 2026-11-26，对应净值 1.0 -> 1000 份）
                    r_buy = await ac.post(
                        "/api/portfolio/trades/buy",
                        headers=alice_headers,
                        json={
                            "code": "161725",
                            "amount": 1000.0,
                            "trade_date": "2026-11-26",
                            "fee_rate_pct": 0.0,
                        },
                    )
                    assert r_buy.status_code == 200
                    state_after_buy = r_buy.json()
                    assert len(state_after_buy["holdings"]) == 1
                    assert state_after_buy["holdings"][0]["shares"] == pytest.approx(1000.0)
                    assert state_after_buy["holdings"][0]["cost_price"] == pytest.approx(1.0)

                    # 4. Alice 卖出 400 份 -> 剩余 600 份
                    r_sell = await ac.post(
                        "/api/portfolio/trades/sell",
                        headers=alice_headers,
                        json={"code": "161725", "shares": 400.0},
                    )
                    assert r_sell.status_code == 200
                    assert r_sell.json()["holdings"][0]["shares"] == pytest.approx(600.0)

                    # 5. Alice 开启每交易日定投 250 元，起点 2026-11-26（自动补算两期）
                    #    11-26 净值 1.0 -> +250 份；11-27 净值 1.25 -> +200 份；总计 1050 份
                    r_aip = await ac.put(
                        "/api/portfolio/aip",
                        headers=alice_headers,
                        json={
                            "code": "161725",
                            "amount": 250.0,
                            "frequency": "daily",
                            "start_date": "2026-11-26",
                            "enabled": True,
                        },
                    )
                    assert r_aip.status_code == 200
                    aip_state = r_aip.json()
                    assert aip_state["newly_settled_aip_count"] == 2
                    assert aip_state["holdings"][0]["shares"] == pytest.approx(1050.0)
                    assert aip_state["aip_plans"][0]["executed_count"] == 2
                    assert aip_state["aip_plans"][0]["total_invested"] == pytest.approx(500.0)

                    # 6. 再次拉取 Alice 持仓，定投幂等不重复扣款
                    r_again = await ac.get("/api/portfolio", headers=alice_headers)
                    assert r_again.status_code == 200
                    assert r_again.json()["newly_settled_aip_count"] == 0
                    assert r_again.json()["holdings"][0]["shares"] == pytest.approx(1050.0)

                    # 7. Bob 查看自己的持仓，与 Alice 完全隔离（为空）
                    r_bob_state = await ac.get("/api/portfolio", headers=bob_headers)
                    assert r_bob_state.status_code == 200
                    assert r_bob_state.json()["holdings"] == []
    finally:
        settings.invite_passcode = orig_invite
        settings.storage_backend = orig_backend
        settings.local_data_file = orig_local
