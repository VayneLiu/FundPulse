from typing import Literal

from pydantic import BaseModel, Field

AipFrequency = Literal["daily", "weekly", "monthly"]
TradeType = Literal["buy", "sell", "aip"]
ImportHoldingsMode = Literal["merge", "replace", "replace_holdings"]


class RegisterRequest(BaseModel):
    """创建新用户请求（需提供管理员设置的邀请密码）"""

    username: str = Field(min_length=2, max_length=24, description="登录用户名")
    password: str = Field(min_length=6, max_length=64, description="登录密码（至少 6 位）")
    invite_code: str = Field(min_length=1, max_length=128, description="创建用户的邀请密码")


class LoginRequest(BaseModel):
    """用户登录请求"""

    username: str = Field(min_length=2, max_length=24, description="登录用户名")
    password: str = Field(min_length=1, max_length=64, description="登录密码")


class UserProfile(BaseModel):
    """当前登录用户公开信息"""

    username: str = Field(description="规范化唯一用户名标识")
    display_name: str = Field(description="界面展示用户名")
    created_at: str = Field(description="创建时间")


class AuthResponse(BaseModel):
    """登录或注册成功后的令牌响应"""

    token: str = Field(description="Bearer 访问令牌")
    expires_at: str = Field(description="令牌过期时间")
    user: UserProfile


class AuthConfigResponse(BaseModel):
    """前端查询认证与云存储运行状态（仅布尔/非敏感元数据）"""

    invite_code_required: bool
    storage_mode: Literal["firestore", "local"]


class PortfolioHolding(BaseModel):
    """用户单只基金持仓或自选观察记录"""

    code: str = Field(pattern=r"^\d{6}$", description="6 位基金代码")
    name_hint: str = Field(default="", max_length=64, description="基金名称缓存提示")
    shares: float = Field(default=0.0, ge=0.0, description="持有份额（0 表示仅自选关注）")
    cost_price: float | None = Field(default=None, description="持仓成本单价")
    pinned: bool = Field(default=False, description="是否置顶")
    added_at: int = Field(description="添加毫秒时间戳")


class HoldingUpsertRequest(BaseModel):
    """新增自选或直接校准持仓份额与成本"""

    code: str = Field(pattern=r"^\d{6}$", description="6 位基金代码")
    name_hint: str = Field(default="", max_length=64)
    shares: float = Field(default=0.0, ge=0.0)
    cost_price: float | None = Field(default=None, ge=0.0)
    pinned: bool | None = None


class HoldingPinRequest(BaseModel):
    """切换置顶状态请求"""

    pinned: bool


class BatchImportHoldingsRequest(BaseModel):
    """批量导入持仓请求（用于截图识别入库、JSON 恢复或旧本地数据迁移）"""

    items: list[PortfolioHolding] = Field(min_length=1, max_length=100)
    mode: ImportHoldingsMode = "merge"


class ManualBuyRequest(BaseModel):
    """手动加仓买入请求（按交易日净值自动折算份额并加权更新成本单价）"""

    code: str = Field(pattern=r"^\d{6}$", description="6 位基金代码")
    name_hint: str = Field(default="", max_length=64)
    amount: float = Field(gt=0.0, le=1e9, description="买入投入总金额（元，含手续费）")
    trade_date: str | None = Field(
        default=None, description="净值确认日期 YYYY-MM-DD，留空取最新可用交易日"
    )
    fee_rate_pct: float = Field(default=0.0, ge=0.0, le=5.0, description="申购费率(%)，默认 0")
    nav_override: float | None = Field(
        default=None, gt=0.0, description="可选手动指定成交单位净值"
    )


class ManualSellRequest(BaseModel):
    """手动卖出减仓请求"""

    code: str = Field(pattern=r"^\d{6}$", description="6 位基金代码")
    shares: float = Field(gt=0.0, le=1e9, description="卖出赎回份额（份）")
    trade_date: str | None = Field(default=None, description="赎回确认日期 YYYY-MM-DD")
    nav_override: float | None = Field(default=None, gt=0.0, description="可选参考赎回净值")
    keep_watching: bool = Field(
        default=True, description="全部清仓后是否保留在自选关注列表中"
    )


class AipPlan(BaseModel):
    """单只基金自动定投计划"""

    code: str = Field(pattern=r"^\d{6}$", description="6 位基金代码")
    name_hint: str = Field(default="", max_length=64)
    amount: float = Field(gt=0.0, le=1e8, description="每期定投金额（元）")
    frequency: AipFrequency = Field(default="daily", description="扣款周期：每交易日/每周/每月")
    day_of_week: int = Field(default=1, ge=1, le=5, description="每周定投日（1=周一 … 5=周五）")
    day_of_month: int = Field(default=1, ge=1, le=28, description="每月定投日（1~28 号）")
    fee_rate_pct: float = Field(default=0.0, ge=0.0, le=5.0, description="定投申购费率(%)")
    enabled: bool = Field(default=True, description="是否启用自动定投")
    start_date: str = Field(description="计划开始日期 YYYY-MM-DD")
    last_executed_date: str | None = Field(
        default=None, description="最近一次已完成扣款折算的交易日 YYYY-MM-DD"
    )
    total_invested: float = Field(default=0.0, ge=0.0, description="该计划累计已定投金额（元）")
    executed_count: int = Field(default=0, ge=0, description="该计划累计已执行期数")
    created_at: str = Field(description="创建时间")


class AipPlanUpsertRequest(BaseModel):
    """创建或更新定投计划请求"""

    code: str = Field(pattern=r"^\d{6}$", description="6 位基金代码")
    name_hint: str = Field(default="", max_length=64)
    amount: float = Field(gt=0.0, le=1e8, description="每期定投金额（元）")
    frequency: AipFrequency = "daily"
    day_of_week: int = Field(default=1, ge=1, le=5)
    day_of_month: int = Field(default=1, ge=1, le=28)
    fee_rate_pct: float = Field(default=0.0, ge=0.0, le=5.0)
    enabled: bool = True
    start_date: str | None = Field(default=None, description="计划开始日期 YYYY-MM-DD，默认今日")


class TradeRecord(BaseModel):
    """加仓、卖出与自动定投成交记录流水"""

    id: str
    code: str
    name_hint: str = ""
    trade_type: TradeType
    trade_date: str
    amount: float
    shares: float
    nav: float
    fee_amount: float = 0.0
    note: str = ""
    created_at: str


class RealizedProfitUpdateRequest(BaseModel):
    """更新或重置历史已实现盈亏（用于校准账户累计总收益）"""

    realized_profit: float | None = Field(
        default=None,
        ge=-1e10,
        le=1e10,
        description="历史已实现盈亏金额（元，含过往卖出落袋盈亏）；传 null 表示清空重置",
    )


class PortfolioStateResponse(BaseModel):
    """当前登录用户的完整云端持仓、定投计划与近期交易流水"""

    user: UserProfile
    storage_mode: Literal["firestore", "local"]
    holdings: list[PortfolioHolding] = Field(default_factory=list)
    aip_plans: list[AipPlan] = Field(default_factory=list)
    recent_trades: list[TradeRecord] = Field(default_factory=list)
    newly_settled_aip_count: int = Field(
        default=0, description="本次请求自动补算入账的定投笔数"
    )
    realized_profit: float | None = Field(
        default=None,
        description="历史已实现盈亏金额（元）；为 null 表示尚未设置累计收益初始值",
    )
