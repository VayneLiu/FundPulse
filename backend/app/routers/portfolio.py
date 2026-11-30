from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request

from backend.app.routers.auth import CurrentUserDep, PortfolioStoreDep
from backend.app.schemas_portfolio import (
    AipPlan,
    AipPlanUpsertRequest,
    BatchImportHoldingsRequest,
    HoldingPinRequest,
    HoldingUpsertRequest,
    ManualBuyRequest,
    ManualSellRequest,
    PortfolioHolding,
    PortfolioStateResponse,
    RealizedProfitUpdateRequest,
    TradeRecord,
    UserProfile,
)
from backend.app.services.fund_provider import FundProvider
from backend.app.services.market_clock import now_shanghai
from backend.app.services.portfolio_manager import (
    execute_manual_buy,
    execute_manual_sell,
    settle_due_aip_plans,
)
from backend.app.services.portfolio_store import PortfolioStore


def get_fund_provider(request: Request) -> FundProvider:
    return request.app.state.fund_provider


FundProviderDep = Annotated[FundProvider, Depends(get_fund_provider)]

router = APIRouter(prefix="/api/portfolio", tags=["portfolio"])


async def _build_state_response(
    store: PortfolioStore,
    user: UserProfile,
    newly_settled: int = 0,
) -> PortfolioStateResponse:
    holdings = await store.list_holdings(user.username)
    plans = await store.list_aip_plans(user.username)
    trades = await store.list_trades(user.username, limit=40)
    realized_profit = await store.get_realized_profit(user.username)
    return PortfolioStateResponse(
        user=user,
        storage_mode=store.mode,
        holdings=holdings,
        aip_plans=plans,
        recent_trades=trades,
        newly_settled_aip_count=newly_settled,
        realized_profit=realized_profit,
    )


@router.put("/realized-profit")
async def update_realized_profit(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    body: RealizedProfitUpdateRequest,
) -> PortfolioStateResponse:
    """设置或清空用户的历史已实现盈亏（用于校准账户累计总收益）"""
    await store.set_realized_profit(user.username, body.realized_profit)
    return await _build_state_response(store, user)


@router.get("")
async def get_portfolio_state(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    provider: FundProviderDep,
) -> PortfolioStateResponse:
    """读取当前登录用户的持仓、定投计划与近期流水，并自动结算到期定投"""
    settled = await settle_due_aip_plans(store, provider, user.username)
    return await _build_state_response(store, user, newly_settled=settled)


@router.put("/holdings")
async def upsert_holding_item(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    body: HoldingUpsertRequest,
) -> PortfolioStateResponse:
    """添加自选基金或直接校准持仓份额与成本单价"""
    existing = await store.get_holding(user.username, body.code)
    now_ms = int(now_shanghai().timestamp() * 1000)

    holding = PortfolioHolding(
        code=body.code,
        name_hint=body.name_hint.strip() or (existing.name_hint if existing else ""),
        shares=round(body.shares, 2),
        cost_price=(
            round(body.cost_price, 4)
            if body.cost_price is not None and body.cost_price > 0
            else None
        ),
        pinned=body.pinned if body.pinned is not None else (existing.pinned if existing else False),
        added_at=existing.added_at if existing else now_ms,
    )
    await store.upsert_holding(user.username, holding)
    return await _build_state_response(store, user)


@router.patch("/holdings/{code}/pin")
async def update_holding_pin(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    code: Annotated[str, Path(pattern=r"^\d{6}$", description="6 位基金代码")],
    body: HoldingPinRequest,
) -> PortfolioStateResponse:
    """切换单只基金置顶状态"""
    existing = await store.get_holding(user.username, code)
    if existing is None:
        raise HTTPException(status_code=404, detail="未在持仓或自选列表中找到该基金")
    existing.pinned = body.pinned
    await store.upsert_holding(user.username, existing)
    return await _build_state_response(store, user)


@router.delete("/holdings/{code}")
async def remove_holding_item(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    code: Annotated[str, Path(pattern=r"^\d{6}$", description="6 位基金代码")],
) -> PortfolioStateResponse:
    """删除持仓或自选基金（同时移除该基金关联的定投计划）"""
    await store.delete_holding(user.username, code)
    await store.delete_aip_plan(user.username, code)
    return await _build_state_response(store, user)


@router.post("/holdings/batch-import")
async def batch_import_holdings(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    body: BatchImportHoldingsRequest,
) -> PortfolioStateResponse:
    """批量合并或覆盖导入持仓（用于截图导入、JSON 备份恢复或本地历史迁移）"""
    existing = await store.list_holdings(user.username)
    dedup_incoming: dict[str, PortfolioHolding] = {}
    for item in body.items:
        dedup_incoming[item.code] = PortfolioHolding(
            code=item.code,
            name_hint=item.name_hint.strip(),
            shares=round(item.shares, 2),
            cost_price=(
                round(item.cost_price, 4)
                if item.cost_price is not None and item.cost_price > 0
                else None
            ),
            pinned=item.pinned,
            added_at=item.added_at,
        )

    if body.mode == "replace":
        final_list = list(dedup_incoming.values())
    elif body.mode == "replace_holdings":
        preserved_watching = [
            x for x in existing if x.shares <= 0 and x.code not in dedup_incoming
        ]
        final_list = [*dedup_incoming.values(), *preserved_watching]
    else:
        merged = {x.code: x for x in existing}
        for code, incoming_item in dedup_incoming.items():
            old = merged.get(code)
            if old is not None:
                incoming_item.pinned = old.pinned or incoming_item.pinned
                incoming_item.added_at = old.added_at
                if not incoming_item.name_hint:
                    incoming_item.name_hint = old.name_hint
            merged[code] = incoming_item
        final_list = list(merged.values())

    await store.replace_holdings(user.username, final_list)
    return await _build_state_response(store, user)


@router.post("/trades/buy")
async def manual_buy_fund(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    provider: FundProviderDep,
    body: ManualBuyRequest,
) -> PortfolioStateResponse:
    """手动加仓买入：自动匹配交易日净值折算份额并加权更新成本单价"""
    try:
        await execute_manual_buy(store, provider, user.username, body)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return await _build_state_response(store, user)


@router.post("/trades/sell")
async def manual_sell_fund(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    provider: FundProviderDep,
    body: ManualSellRequest,
) -> PortfolioStateResponse:
    """手动卖出减仓：扣减持有份额并写入赎回记录"""
    try:
        await execute_manual_sell(store, provider, user.username, body)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return await _build_state_response(store, user)


@router.get("/trades")
async def list_trade_records(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    code: Annotated[
        str | None, Query(pattern=r"^\d{6}$", description="按 6 位基金代码过滤流水")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=200, description="返回记录条数上限")] = 50,
) -> list[TradeRecord]:
    """查询当前登录用户的加仓、卖出与自动定投成交记录"""
    return await store.list_trades(user.username, code=code, limit=limit)


@router.put("/aip")
async def upsert_aip_plan(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    provider: FundProviderDep,
    body: AipPlanUpsertRequest,
) -> PortfolioStateResponse:
    """创建或更新单只基金的自动定投计划，并立即检查是否有到期交易日需结算"""
    now = now_shanghai()
    today_str = now.strftime("%Y-%m-%d")
    existing_plan = await store.get_aip_plan(user.username, body.code)
    existing_holding = await store.get_holding(user.username, body.code)

    start_date = (body.start_date or "").strip()[:10] or (
        existing_plan.start_date if existing_plan else today_str
    )
    name_hint = (
        body.name_hint.strip()
        or (existing_plan.name_hint if existing_plan else "")
        or (existing_holding.name_hint if existing_holding else "")
    )

    # 确保定投基金已存在于用户的观察/持仓列表中
    if existing_holding is None:
        await store.upsert_holding(
            user.username,
            PortfolioHolding(
                code=body.code,
                name_hint=name_hint,
                shares=0.0,
                cost_price=None,
                pinned=False,
                added_at=int(now.timestamp() * 1000),
            ),
        )

    # 若用户将新的开始日期调整到了上次执行日之后，重置游标按新起点计算
    last_exec = existing_plan.last_executed_date if existing_plan else None
    if last_exec and start_date > last_exec:
        last_exec = None

    plan = AipPlan(
        code=body.code,
        name_hint=name_hint,
        amount=round(body.amount, 2),
        frequency=body.frequency,
        day_of_week=body.day_of_week,
        day_of_month=body.day_of_month,
        fee_rate_pct=round(body.fee_rate_pct, 3),
        enabled=body.enabled,
        start_date=start_date,
        last_executed_date=last_exec,
        total_invested=existing_plan.total_invested if existing_plan else 0.0,
        executed_count=existing_plan.executed_count if existing_plan else 0,
        created_at=(
            existing_plan.created_at if existing_plan else now.strftime("%Y-%m-%d %H:%M:%S")
        ),
    )
    await store.upsert_aip_plan(user.username, plan)

    settled = await settle_due_aip_plans(store, provider, user.username) if plan.enabled else 0
    return await _build_state_response(store, user, newly_settled=settled)


@router.delete("/aip/{code}")
async def delete_aip_plan(
    user: CurrentUserDep,
    store: PortfolioStoreDep,
    code: Annotated[str, Path(pattern=r"^\d{6}$", description="6 位基金代码")],
) -> PortfolioStateResponse:
    """终止并删除单只基金的定投计划（已入账的持仓份额与历史流水完整保留）"""
    await store.delete_aip_plan(user.username, code)
    return await _build_state_response(store, user)
