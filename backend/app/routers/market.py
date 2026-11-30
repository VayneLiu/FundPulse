from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, Query, Request

from backend.app.schemas_market import MarketOverviewResponse
from backend.app.services.cache import AsyncTTLCache
from backend.app.services.market_overview import fetch_market_overview

router = APIRouter(prefix="/api/market", tags=["market"])


def get_http_client(request: Request) -> httpx.AsyncClient:
    """获取应用共享 HTTPX 客户端"""
    return request.app.state.http_client


def get_cache(request: Request) -> AsyncTTLCache:
    """获取应用共享内存缓存"""
    return request.app.state.cache


HttpClientDep = Annotated[httpx.AsyncClient, Depends(get_http_client)]
CacheDep = Annotated[AsyncTTLCache, Depends(get_cache)]


@router.get("/overview", response_model=MarketOverviewResponse)
async def get_market_overview(
    client: HttpClientDep,
    cache: CacheDep,
    refresh: Annotated[
        bool, Query(description="是否跳过短期缓存强制刷新大盘指数与板块资金流")
    ] = False,
) -> MarketOverviewResponse:
    """获取 A 股 / 港股 / 美股主要指数实时行情、成交量额与主力资金流及板块排行"""
    return await fetch_market_overview(client, cache, force_refresh=refresh)
