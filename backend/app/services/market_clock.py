from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from backend.app.schemas import MarketStatus

SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")

MORNING_OPEN = time(9, 30)
MORNING_CLOSE = time(11, 30)
AFTERNOON_OPEN = time(13, 0)
AFTERNOON_CLOSE = time(15, 5)  # 延迟 5 分钟收尾，覆盖尾盘最后一帧估值
SETTLEMENT_START = time(18, 0)  # 18:00 起部分债基/黄金/指数基金即陆续公布正式净值
SETTLEMENT_END = time(23, 30)

MARKET_LABELS: dict[MarketStatus, str] = {
    "trading": "A 股交易中",
    "lunch_break": "午间休市",
    "after_hours_settlement": "净值公布窗口",
    "closed": "休市中",
}


def now_shanghai(now: datetime | None = None) -> datetime:
    """获取当前北京时间"""
    if now is None:
        return datetime.now(SHANGHAI_TZ)
    if now.tzinfo is None:
        return now.replace(tzinfo=SHANGHAI_TZ)
    return now.astimezone(SHANGHAI_TZ)


def is_intraday_session_active(now: datetime | None = None) -> bool:
    """
    判断当前日期是否已开过盘（工作日 >= 09:30）：
    - True：允许展示当日盘中实时估值或重仓股加权估算（直到当日正式净值公布）。
    - False（周末、或工作日 09:30 盘前）：市场尚未开盘，绝不叠加旧估值或昨日重仓股涨幅，
      统一以最近一个交易日的正式单位净值展示。
    """
    current = now_shanghai(now)
    if current.weekday() >= 5:
        return False
    return current.time() >= MORNING_OPEN


def latest_expected_nav_date(now: datetime | None = None) -> date:
    """
    返回当前应核对的最新正式净值日期：
    - 工作日 >= 09:30：返回今天（等待今晚公布今日净值）
    - 周六/周日、或工作日 09:30 盘前：返回上一个工作日（已收盘确认的最新交易日）
    """
    current = now_shanghai(now)
    d = current.date()
    if current.weekday() < 5 and current.time() >= MORNING_OPEN:
        return d

    d -= timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d


def get_market_status(now: datetime | None = None) -> MarketStatus:
    """根据北京时间判断 A 股交易与晚间净值公布状态"""
    current = now_shanghai(now)
    # 周六、周日直接休市
    if current.weekday() >= 5:
        return "closed"

    t = current.time()
    if MORNING_OPEN <= t <= MORNING_CLOSE or AFTERNOON_OPEN <= t <= AFTERNOON_CLOSE:
        return "trading"
    if MORNING_CLOSE < t < AFTERNOON_OPEN:
        return "lunch_break"
    if SETTLEMENT_START <= t <= SETTLEMENT_END:
        return "after_hours_settlement"
    return "closed"


def get_market_label(status: MarketStatus) -> str:
    """返回可读的中文市场状态标签"""
    return MARKET_LABELS[status]
