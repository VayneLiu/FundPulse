from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI

from backend.app.config import settings
from backend.app.routers import auth, funds, market, portfolio
from backend.app.schemas import HealthResponse
from backend.app.services.cache import AsyncTTLCache
from backend.app.services.fund_provider import FundProvider
from backend.app.services.market_clock import get_market_status, now_shanghai
from backend.app.services.portfolio_store import create_portfolio_store


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """应用生命周期管理：共享 HTTPX 连接池、内存缓存与持久化数据库客户端"""
    limits = httpx.Limits(
        max_connections=settings.max_connections,
        max_keepalive_connections=settings.max_keepalive_connections,
    )
    timeout = httpx.Timeout(settings.upstream_timeout_seconds)
    store = create_portfolio_store()
    try:
        async with httpx.AsyncClient(
            limits=limits,
            timeout=timeout,
            follow_redirects=True,
            trust_env=settings.upstream_trust_env,
        ) as client:
            cache = AsyncTTLCache(max_size=1024)
            app.state.http_client = client
            app.state.cache = cache
            app.state.fund_provider = FundProvider(client=client, cache=cache)
            app.state.portfolio_store = store
            yield
    finally:
        await store.close()


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    lifespan=lifespan,
)


@app.get("/api/health", tags=["system"])
async def health_check() -> HealthResponse:
    now = now_shanghai()
    return HealthResponse(
        app=settings.app_name,
        market_status=get_market_status(now),
        server_time=now.strftime("%Y-%m-%d %H:%M:%S"),
    )


app.include_router(auth.router)
app.include_router(portfolio.router)
app.include_router(market.router)
app.include_router(funds.router)

# 生产与本地联调时，自动托管已构建的 React 前端静态产物
_dist_path = Path(settings.frontend_dist_dir)
if _dist_path.is_dir():
    app.frontend("/", directory=_dist_path, fallback="index.html")
