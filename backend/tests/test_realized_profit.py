from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from backend.app.schemas import FundDetail, NetWorthPoint
from backend.app.schemas_portfolio import ManualSellRequest, PortfolioHolding
from backend.app.services.portfolio_manager import execute_manual_sell
from backend.app.services.portfolio_store import LocalJsonPortfolioStore, StoredUser


def _make_mock_provider(nav: float = 1.5) -> AsyncMock:
    provider = AsyncMock()
    provider.fetch_fund_detail.return_value = FundDetail(
        code="161725",
        name="招商中证白酒指数(LOF)A",
        fund_type="指数型-股票",
        nav=nav,
        nav_date="2026-11-27",
        nav_change_pct=1.2,
        holdings_report_date=None,
        holdings_coverage_pct=None,
        holdings=[],
        history=[NetWorthPoint(date="2026-11-27", nav=nav, change_pct=1.2)],
    )
    return provider


@pytest.mark.asyncio
async def test_local_store_realized_profit_roundtrip(tmp_path: Path) -> None:
    """验证历史已实现盈亏的默认空值、写入正负数与清空重置逻辑"""
    store = LocalJsonPortfolioStore(tmp_path / "portfolio.json")
    await store.create_user(
        StoredUser(
            username="alice",
            display_name="Alice",
            password_hash="hash",
            created_at="2026-11-30 10:00:00",
        )
    )

    assert await store.get_realized_profit("alice") is None

    await store.set_realized_profit("alice", 12476.294)
    assert await store.get_realized_profit("alice") == 12476.29

    await store.set_realized_profit("alice", -5320.5)
    assert await store.get_realized_profit("alice") == -5320.5

    await store.set_realized_profit("alice", None)
    assert await store.get_realized_profit("alice") is None


@pytest.mark.asyncio
async def test_manual_sell_conserves_cumulative_profit_when_enabled(tmp_path: Path) -> None:
    """
    验证已启用累计收益校准后，手动卖出减仓会自动将本次落袋盈亏累加到 realized_profit，
    使得卖出前后「当前持仓收益 + 已实现盈亏 = 累计总收益」严格守恒。
    """
    store = LocalJsonPortfolioStore(tmp_path / "portfolio.json")
    await store.create_user(
        StoredUser(
            username="bob",
            display_name="Bob",
            password_hash="hash",
            created_at="2026-11-30 10:00:00",
        )
    )
    # 持有 1000 份，成本 1.0000，当前净值 1.5000 -> 持仓收益 +500
    await store.upsert_holding(
        "bob",
        PortfolioHolding(
            code="161725",
            name_hint="招商中证白酒指数(LOF)A",
            shares=1000.0,
            cost_price=1.0,
            pinned=False,
            added_at=1,
        ),
    )
    # 用户设置历史已实现盈亏 +1000 -> 卖出前累计总收益 = 500 + 1000 = 1500
    await store.set_realized_profit("bob", 1000.0)

    provider = _make_mock_provider(nav=1.5)
    updated, trade = await execute_manual_sell(
        store,
        provider,
        "bob",
        ManualSellRequest(code="161725", shares=400.0, nav_override=1.5),
    )

    assert updated is not None
    assert updated.shares == 600.0
    assert trade.shares == 400.0

    # 卖出 400 份落袋盈亏 = 400 * (1.5 - 1.0) = +200 -> 新已实现盈亏 = 1200
    new_realized = await store.get_realized_profit("bob")
    assert new_realized == 1200.0

    # 剩余 600 份持仓收益 = 600 * (1.5 - 1.0) = +300 -> 卖出后累计总收益仍为 300 + 1200 = 1500
    remaining_holding_profit = updated.shares * (1.5 - (updated.cost_price or 0.0))
    assert round(remaining_holding_profit + new_realized, 2) == 1500.0


@pytest.mark.asyncio
async def test_manual_sell_keeps_none_when_realized_profit_unset(tmp_path: Path) -> None:
    """当用户尚未设置累计收益初始值时，卖出操作保持 realized_profit 为 None 不破坏空状态引导"""
    store = LocalJsonPortfolioStore(tmp_path / "portfolio.json")
    await store.create_user(
        StoredUser(
            username="carol",
            display_name="Carol",
            password_hash="hash",
            created_at="2026-11-30 10:00:00",
        )
    )
    await store.upsert_holding(
        "carol",
        PortfolioHolding(
            code="161725",
            name_hint="招商中证白酒指数(LOF)A",
            shares=500.0,
            cost_price=1.2,
            pinned=False,
            added_at=1,
        ),
    )

    provider = _make_mock_provider(nav=1.5)
    await execute_manual_sell(
        store,
        provider,
        "carol",
        ManualSellRequest(code="161725", shares=200.0, nav_override=1.5),
    )

    assert await store.get_realized_profit("carol") is None
