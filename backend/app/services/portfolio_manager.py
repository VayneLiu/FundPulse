import asyncio
import uuid
from bisect import bisect_left
from datetime import date, datetime, timedelta

from backend.app.schemas import NetWorthPoint
from backend.app.schemas_portfolio import (
    AipPlan,
    ManualBuyRequest,
    ManualSellRequest,
    PortfolioHolding,
    TradeRecord,
)
from backend.app.services.fund_provider import FundProvider
from backend.app.services.market_clock import now_shanghai
from backend.app.services.portfolio_store import PortfolioStore


def _parse_ymd(val: str) -> date | None:
    try:
        return datetime.strptime(val.strip()[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def compute_weighted_buy(
    old_shares: float,
    old_cost_price: float | None,
    invest_amount: float,
    nav: float,
    fee_rate_pct: float = 0.0,
) -> tuple[float, float, float, float]:
    """
    计算单笔买入/定投的折算份额与移动加权平均成本：
    返回: (added_shares, fee_amount, new_total_shares, new_cost_price)
    """
    safe_fee = max(0.0, min(5.0, fee_rate_pct))
    net_amount = invest_amount / (1.0 + safe_fee / 100.0)
    fee_amount = round(max(0.0, invest_amount - net_amount), 2)
    added_shares = round(net_amount / nav, 2)
    if added_shares <= 0:
        raise ValueError("买入金额过小，折算确认份额不足 0.01 份")

    base_old_shares = max(0.0, old_shares)
    new_total_shares = round(base_old_shares + added_shares, 2)

    if base_old_shares > 0:
        # 若历史持仓未填成本价，以当前成交净值作为既有份额成本基数，避免误作零成本
        effective_old_cost = old_cost_price if (old_cost_price and old_cost_price > 0) else nav
        total_cost = base_old_shares * effective_old_cost + invest_amount
    else:
        total_cost = invest_amount

    new_cost_price = round(total_cost / new_total_shares, 4)
    return added_shares, fee_amount, new_total_shares, new_cost_price


async def _resolve_nav_for_date(
    provider: FundProvider,
    code: str,
    target_date: str | None,
    nav_override: float | None,
) -> tuple[str, float, str]:
    """
    为手动加仓或卖出匹配目标日期的真实官方单位净值：
    返回 (resolved_date, resolved_nav, fund_name)
    """
    detail = await provider.fetch_fund_detail(code)
    fund_name = detail.name or code

    if nav_override is not None and nav_override > 0:
        use_date = target_date or detail.nav_date or now_shanghai().strftime("%Y-%m-%d")
        return use_date, round(nav_override, 4), fund_name

    history = detail.history
    if target_date and history:
        # 查找 <= target_date 的最近一个已公布净值日（若选了周末自动对齐至周五净值）
        candidates = [pt for pt in history if pt.date <= target_date and pt.nav > 0]
        if candidates:
            chosen = candidates[-1]
            return chosen.date, chosen.nav, fund_name

    if history:
        last_pt = history[-1]
        if last_pt.nav > 0:
            return last_pt.date, last_pt.nav, fund_name

    if detail.nav and detail.nav > 0:
        use_date = detail.nav_date or target_date or now_shanghai().strftime("%Y-%m-%d")
        return use_date, detail.nav, fund_name

    raise ValueError("暂未获取到该基金的单位净值，请手动填入确认净值后再试")


async def execute_manual_buy(
    store: PortfolioStore,
    provider: FundProvider,
    username_key: str,
    req: ManualBuyRequest,
) -> tuple[PortfolioHolding, TradeRecord]:
    """执行手动加仓买入：匹配净值 -> 折算份额与摊薄成本 -> 持久化持仓与交易流水"""
    resolved_date, nav, fetched_name = await _resolve_nav_for_date(
        provider, req.code, req.trade_date, req.nav_override
    )
    existing = await store.get_holding(username_key, req.code)
    old_shares = existing.shares if existing else 0.0
    old_cost = existing.cost_price if existing else None

    added_shares, fee_amt, new_shares, new_cost = compute_weighted_buy(
        old_shares=old_shares,
        old_cost_price=old_cost,
        invest_amount=req.amount,
        nav=nav,
        fee_rate_pct=req.fee_rate_pct,
    )

    now = now_shanghai()
    name_hint = req.name_hint.strip() or (existing.name_hint if existing else "") or fetched_name
    updated_holding = PortfolioHolding(
        code=req.code,
        name_hint=name_hint,
        shares=new_shares,
        cost_price=new_cost,
        pinned=existing.pinned if existing else False,
        added_at=existing.added_at if existing else int(now.timestamp() * 1000),
    )
    await store.upsert_holding(username_key, updated_holding)

    trade = TradeRecord(
        id=f"buy-{uuid.uuid4().hex[:12]}",
        code=req.code,
        name_hint=name_hint,
        trade_type="buy",
        trade_date=resolved_date,
        amount=round(req.amount, 2),
        shares=added_shares,
        nav=nav,
        fee_amount=fee_amt,
        note="手动加仓",
        created_at=now.strftime("%Y-%m-%d %H:%M:%S"),
    )
    await store.add_trade_if_absent(username_key, trade)
    return updated_holding, trade


async def execute_manual_sell(
    store: PortfolioStore,
    provider: FundProvider,
    username_key: str,
    req: ManualSellRequest,
) -> tuple[PortfolioHolding | None, TradeRecord]:
    """执行手动卖出减仓：扣减份额（支持清仓转自选或移除）并记录赎回流水"""
    existing = await store.get_holding(username_key, req.code)
    if existing is None or existing.shares <= 0:
        raise ValueError("当前未持有该基金份额，无法执行卖出")

    resolved_date, nav, fetched_name = await _resolve_nav_for_date(
        provider, req.code, req.trade_date, req.nav_override
    )
    sell_shares = round(min(req.shares, existing.shares), 2)
    if sell_shares <= 0:
        raise ValueError("卖出份额必须大于 0")

    remain_shares = round(max(0.0, existing.shares - sell_shares), 2)
    is_cleared = remain_shares < 0.01
    est_amount = round(sell_shares * nav, 2)
    now = now_shanghai()
    name_hint = existing.name_hint or fetched_name

    updated_holding: PortfolioHolding | None = None
    if is_cleared:
        if req.keep_watching:
            updated_holding = PortfolioHolding(
                code=existing.code,
                name_hint=name_hint,
                shares=0.0,
                cost_price=None,
                pinned=existing.pinned,
                added_at=existing.added_at,
            )
            await store.upsert_holding(username_key, updated_holding)
        else:
            await store.delete_holding(username_key, existing.code)
    else:
        updated_holding = PortfolioHolding(
            code=existing.code,
            name_hint=name_hint,
            shares=remain_shares,
            cost_price=existing.cost_price,
            pinned=existing.pinned,
            added_at=existing.added_at,
        )
        await store.upsert_holding(username_key, updated_holding)

    trade = TradeRecord(
        id=f"sell-{uuid.uuid4().hex[:12]}",
        code=req.code,
        name_hint=name_hint,
        trade_type="sell",
        trade_date=resolved_date,
        amount=est_amount,
        shares=sell_shares,
        nav=nav,
        fee_amount=0.0,
        note="全部清仓" if is_cleared else "手动减仓",
        created_at=now.strftime("%Y-%m-%d %H:%M:%S"),
    )
    await store.add_trade_if_absent(username_key, trade)

    # 若已启用累计收益追踪且录入了成本单价，自动把本次卖出落袋盈亏累加到
    # realized_profit 中，确保卖出前后累计总收益守恒
    if existing.cost_price is not None and existing.cost_price > 0:
        current_realized = await store.get_realized_profit(username_key)
        if current_realized is not None:
            sell_realized = round(sell_shares * (nav - existing.cost_price), 2)
            await store.set_realized_profit(
                username_key,
                round(current_realized + sell_realized, 2),
            )

    return updated_holding, trade


def find_due_aip_points(
    plan: AipPlan,
    history: list[NetWorthPoint],
    today: date,
    max_catchup_periods: int = 90,
) -> list[NetWorthPoint]:
    """
    根据定投计划规则与基金真实历史净值序列，计算应执行扣款折算的交易日净值点列表：
    - 仅以已公布真实净值的日期（history）为准，天然精准跳过周末与所有法定节假日！
    - daily（每交易日）：窗口内每个真实交易日扣款 1 期，休市日不扣款。
    - weekly（每周定投）：每周指定周几，若遇节假日休市则顺延至随后第一个真实交易日。
    - monthly（每月定投）：每月指定日期（1~28），若遇周末/节假日休市则顺延至随后第一个真实交易日。
    """
    if not plan.enabled or not history:
        return []

    start_d = _parse_ymd(plan.start_date)
    if start_d is None or start_d > today:
        return []

    last_d = _parse_ymd(plan.last_executed_date) if plan.last_executed_date else None
    valid_pts = [pt for pt in history if pt.nav > 0 and pt.date <= today.strftime("%Y-%m-%d")]
    if not valid_pts:
        return []

    if plan.frequency == "daily":
        lower_str = (
            (last_d + timedelta(days=1)).strftime("%Y-%m-%d")
            if last_d and last_d >= start_d
            else start_d.strftime("%Y-%m-%d")
        )
        due = [pt for pt in valid_pts if pt.date >= lower_str]
        return due[-max_catchup_periods:]

    pt_dates = [pt.date for pt in valid_pts]
    scheduled_targets: list[date] = []

    if plan.frequency == "weekly":
        # 从 start_d 所在周开始枚举每周目标日（isoweekday: 1=周一 .. 5=周五）
        target_wd = max(1, min(5, plan.day_of_week))
        cursor = start_d - timedelta(days=start_d.isoweekday() - 1) + timedelta(days=target_wd - 1)
        while cursor <= today:
            if cursor >= start_d:
                scheduled_targets.append(cursor)
            cursor += timedelta(days=7)
    else:
        # monthly：从 start_d 所在年月枚举每月 day_of_month（1~28）
        target_dom = max(1, min(28, plan.day_of_month))
        year, month = start_d.year, start_d.month
        while (year, month) <= (today.year, today.month):
            cand = date(year, month, target_dom)
            if start_d <= cand <= today:
                scheduled_targets.append(cand)
            if month == 12:
                year += 1
                month = 1
            else:
                month += 1

    # 将每个计划扣款日映射到 >= 该日期的第一个真实开市净值日，并去重
    due_points: list[NetWorthPoint] = []
    used_dates: set[str] = set()
    last_str = last_d.strftime("%Y-%m-%d") if last_d else ""

    for sched_d in scheduled_targets:
        sched_str = sched_d.strftime("%Y-%m-%d")
        idx = bisect_left(pt_dates, sched_str)
        if idx >= len(valid_pts):
            # 该期遇到休市顺延且顺延后的交易日尚未公布净值，留待净值公布后再结算
            continue
        matched_pt = valid_pts[idx]
        if last_str and matched_pt.date <= last_str:
            continue
        if matched_pt.date not in used_dates:
            used_dates.add(matched_pt.date)
            due_points.append(matched_pt)

    return due_points[-max_catchup_periods:]


async def settle_due_aip_plans(
    store: PortfolioStore,
    provider: FundProvider,
    username_key: str,
) -> int:
    """
    扫描并自动结算当前用户所有到期的定投计划（幂等防重）：
    返回本次新入账的定投总笔数。
    """
    plans = await store.list_aip_plans(username_key)
    active_plans = [p for p in plans if p.enabled]
    if not active_plans:
        return 0

    now = now_shanghai()
    today = now.date()

    details = await asyncio.gather(
        *(provider.fetch_fund_detail(p.code) for p in active_plans),
        return_exceptions=True,
    )

    settled_total = 0
    for plan, detail in zip(active_plans, details, strict=True):
        if isinstance(detail, BaseException) or not detail.history:
            continue

        due_pts = find_due_aip_points(plan, detail.history, today)
        if not due_pts:
            continue

        holding = await store.get_holding(username_key, plan.code)
        cur_shares = holding.shares if holding else 0.0
        cur_cost = holding.cost_price if holding else None
        existing_hint = holding.name_hint if holding else ""
        name_hint = plan.name_hint or existing_hint or detail.name or plan.code
        pinned = holding.pinned if holding else False
        added_at = holding.added_at if holding else int(now.timestamp() * 1000)

        plan_changed = False
        for pt in due_pts:
            trade_id = f"aip-{plan.code}-{pt.date}"
            try:
                added_sh, fee_amt, next_sh, next_cost = compute_weighted_buy(
                    old_shares=cur_shares,
                    old_cost_price=cur_cost,
                    invest_amount=plan.amount,
                    nav=pt.nav,
                    fee_rate_pct=plan.fee_rate_pct,
                )
            except ValueError:
                continue

            trade = TradeRecord(
                id=trade_id,
                code=plan.code,
                name_hint=name_hint,
                trade_type="aip",
                trade_date=pt.date,
                amount=round(plan.amount, 2),
                shares=added_sh,
                nav=pt.nav,
                fee_amount=fee_amt,
                note="自动定投扣款",
                created_at=now.strftime("%Y-%m-%d %H:%M:%S"),
            )
            inserted = await store.add_trade_if_absent(username_key, trade)
            if not inserted:
                # 已结算过该日期，仅推进游标防止下次重复扫描
                if not plan.last_executed_date or pt.date > plan.last_executed_date:
                    plan.last_executed_date = pt.date
                    plan_changed = True
                continue

            cur_shares = next_sh
            cur_cost = next_cost
            plan.last_executed_date = pt.date
            plan.total_invested = round(plan.total_invested + plan.amount, 2)
            plan.executed_count += 1
            plan.name_hint = name_hint
            plan_changed = True
            settled_total += 1

        if plan_changed:
            await store.upsert_holding(
                username_key,
                PortfolioHolding(
                    code=plan.code,
                    name_hint=name_hint,
                    shares=cur_shares,
                    cost_price=cur_cost,
                    pinned=pinned,
                    added_at=added_at,
                ),
            )
            await store.upsert_aip_plan(username_key, plan)

    return settled_total
