from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request

from backend.app.schemas_portfolio import (
    AuthConfigResponse,
    AuthResponse,
    LoginRequest,
    RegisterRequest,
    UserProfile,
)
from backend.app.services.auth_service import (
    create_access_token,
    get_expected_invite_code,
    hash_password,
    normalize_username,
    verify_access_token,
    verify_invite_code,
    verify_password,
)
from backend.app.services.market_clock import now_shanghai
from backend.app.services.portfolio_store import PortfolioStore, StoredUser
from backend.app.services.screenshot_importer import (
    check_passcode_rate_limit,
    record_passcode_failure,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def get_portfolio_store(request: Request) -> PortfolioStore:
    """从应用全局状态获取持久化存储实例"""
    return request.app.state.portfolio_store


PortfolioStoreDep = Annotated[PortfolioStore, Depends(get_portfolio_store)]


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        first_ip = forwarded.split(",")[0].strip()
        if first_ip:
            return first_ip
    return request.client.host if request.client else "unknown"


def extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
        return parts[1].strip()
    return None


async def get_current_user(
    store: PortfolioStoreDep,
    authorization: Annotated[str | None, Header()] = None,
) -> UserProfile:
    """解析并校验当前请求携带的 Bearer 访问令牌"""
    token = extract_bearer_token(authorization)
    if not token:
        raise HTTPException(status_code=401, detail="尚未登录或登录已过期，请重新登录")

    verified = verify_access_token(token)
    if verified is None:
        raise HTTPException(status_code=401, detail="登录凭证无效或已过期，请重新登录")

    username_key, _display = verified
    stored = await store.get_user(username_key)
    if stored is None:
        raise HTTPException(status_code=401, detail="该用户不存在，请重新登录")
    return stored.to_profile()


CurrentUserDep = Annotated[UserProfile, Depends(get_current_user)]


@router.get("/config")
async def get_auth_config(store: PortfolioStoreDep) -> AuthConfigResponse:
    """返回认证系统与数据库后端模式状态"""
    return AuthConfigResponse(
        invite_code_required=bool(get_expected_invite_code()),
        storage_mode=store.mode,
    )


@router.post("/register")
async def register_user(
    request: Request,
    store: PortfolioStoreDep,
    body: RegisterRequest,
) -> AuthResponse:
    """验证管理员邀请密码并创建新用户"""
    ip = _client_ip(request)
    if not check_passcode_rate_limit(ip):
        raise HTTPException(status_code=429, detail="密码尝试过于频繁，请 1 分钟后再试")

    invite_ok, invite_err = verify_invite_code(body.invite_code)
    if not invite_ok:
        record_passcode_failure(ip)
        status_code = 401 if "不正确" in (invite_err or "") else 400
        raise HTTPException(status_code=status_code, detail=invite_err)

    norm = normalize_username(body.username)
    if norm is None:
        raise HTTPException(
            status_code=422,
            detail="用户名须为 2~24 位中英文、数字、下划线或短横线",
        )
    username_key, display_name = norm

    created_at = now_shanghai().strftime("%Y-%m-%d %H:%M:%S")
    new_user = StoredUser(
        username=username_key,
        display_name=display_name,
        password_hash=hash_password(body.password),
        created_at=created_at,
    )
    created = await store.create_user(new_user)
    if not created:
        raise HTTPException(status_code=409, detail="该用户名已被注册，请换一个名称")

    token, expires_at = create_access_token(username_key, display_name)
    return AuthResponse(
        token=token,
        expires_at=expires_at,
        user=new_user.to_profile(),
    )


@router.post("/login")
async def login_user(
    request: Request,
    store: PortfolioStoreDep,
    body: LoginRequest,
) -> AuthResponse:
    """校验用户名与密码并签发登录令牌"""
    ip = _client_ip(request)
    if not check_passcode_rate_limit(ip):
        raise HTTPException(status_code=429, detail="登录尝试过于频繁，请 1 分钟后再试")

    norm = normalize_username(body.username)
    if norm is None:
        record_passcode_failure(ip)
        raise HTTPException(status_code=401, detail="用户名或密码不正确")

    username_key, _ = norm
    stored = await store.get_user(username_key)
    if stored is None or not verify_password(body.password, stored.password_hash):
        record_passcode_failure(ip)
        raise HTTPException(status_code=401, detail="用户名或密码不正确")

    token, expires_at = create_access_token(stored.username, stored.display_name)
    return AuthResponse(
        token=token,
        expires_at=expires_at,
        user=stored.to_profile(),
    )


@router.get("/me")
async def get_me(user: CurrentUserDep) -> UserProfile:
    """获取当前登录用户信息"""
    return user
