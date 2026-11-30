import asyncio
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import TypeVar

T = TypeVar("T")


@dataclass(slots=True)
class _CacheEntry[T]:
    value: T
    expires_at: float


class AsyncTTLCache:
    """带并发请求合并（Singleflight）的异步内存 TTL 缓存"""

    def __init__(self, max_size: int = 1024) -> None:
        self._store: dict[str, _CacheEntry[object]] = {}
        self._inflight: dict[str, asyncio.Future[object]] = {}
        self._max_size = max_size

    def get(self, key: str) -> object | None:
        entry = self._store.get(key)
        if entry is None:
            return None
        if time.monotonic() >= entry.expires_at:
            self._store.pop(key, None)
            return None
        return entry.value

    def set(self, key: str, value: object, ttl: float) -> None:
        if ttl <= 0:
            return
        if len(self._store) >= self._max_size:
            self._evict_expired()
            if len(self._store) >= self._max_size:
                oldest_key = next(iter(self._store))
                self._store.pop(oldest_key, None)
        self._store[key] = _CacheEntry(value=value, expires_at=time.monotonic() + ttl)

    def _evict_expired(self) -> None:
        now = time.monotonic()
        expired = [k for k, v in self._store.items() if now >= v.expires_at]
        for key in expired:
            self._store.pop(key, None)

    async def get_or_load(
        self,
        key: str,
        ttl: float,
        loader: Callable[[], Awaitable[T]],
        should_cache: Callable[[T], bool] | None = None,
    ) -> T:
        cached = self.get(key)
        if cached is not None:
            return cached  # type: ignore[return-value]

        existing = self._inflight.get(key)
        if existing is not None:
            return await asyncio.shield(existing)  # type: ignore[return-value]

        loop = asyncio.get_running_loop()
        future: asyncio.Future[object] = loop.create_future()
        self._inflight[key] = future
        try:
            result = await loader()
            if should_cache is None or should_cache(result):
                self.set(key, result, ttl)
            if not future.done():
                future.set_result(result)
            return result
        except Exception as exc:
            if not future.done():
                future.set_exception(exc)
            raise
        finally:
            self._inflight.pop(key, None)

    def delete(self, key: str) -> None:
        self._store.pop(key, None)

    def clear(self) -> None:
        self._store.clear()
