import asyncio
import json
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol

from backend.app.config import settings
from backend.app.schemas_portfolio import (
    AipPlan,
    PortfolioHolding,
    TradeRecord,
    UserProfile,
)

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class StoredUser:
    """持久化的用户记录（含密码哈希）"""

    username: str
    display_name: str
    password_hash: str
    created_at: str

    def to_profile(self) -> UserProfile:
        return UserProfile(
            username=self.username,
            display_name=self.display_name,
            created_at=self.created_at,
        )


class PortfolioStore(Protocol):
    """用户账户、持仓、定投计划与交易流水统一异步存储协议"""

    @property
    def mode(self) -> Literal["firestore", "local"]: ...

    async def close(self) -> None: ...

    async def get_user(self, username_key: str) -> StoredUser | None: ...

    async def create_user(self, user: StoredUser) -> bool:
        """原子创建新用户；若用户名已存在返回 False"""
        ...

    async def list_holdings(self, username_key: str) -> list[PortfolioHolding]: ...

    async def get_holding(self, username_key: str, code: str) -> PortfolioHolding | None: ...

    async def upsert_holding(self, username_key: str, holding: PortfolioHolding) -> None: ...

    async def replace_holdings(
        self, username_key: str, holdings: list[PortfolioHolding]
    ) -> None: ...

    async def delete_holding(self, username_key: str, code: str) -> None: ...

    async def list_aip_plans(self, username_key: str) -> list[AipPlan]: ...

    async def get_aip_plan(self, username_key: str, code: str) -> AipPlan | None: ...

    async def upsert_aip_plan(self, username_key: str, plan: AipPlan) -> None: ...

    async def delete_aip_plan(self, username_key: str, code: str) -> None: ...

    async def list_trades(
        self, username_key: str, code: str | None = None, limit: int = 50
    ) -> list[TradeRecord]: ...

    async def add_trade_if_absent(self, username_key: str, trade: TradeRecord) -> bool:
        """幂等写入一条交易或定投成交记录（按 trade.id 防重）"""
        ...

    async def get_realized_profit(self, username_key: str) -> float | None:
        """读取用户已设置的历史已实现盈亏（元）；未设置返回 None"""
        ...

    async def set_realized_profit(self, username_key: str, value: float | None) -> None:
        """写入或清空用户的历史已实现盈亏（元）"""
        ...


class LocalJsonPortfolioStore:
    """基于本地 JSON 文件的线程/协程安全存储实现（用于本地开发与单元测试）"""

    def __init__(self, file_path: str | Path) -> None:
        self._path = Path(file_path)
        self._lock = asyncio.Lock()

    @property
    def mode(self) -> Literal["firestore", "local"]:
        return "local"

    async def close(self) -> None:
        return None

    def _read_root_sync(self) -> dict[str, object]:
        if not self._path.exists():
            return {"users": {}}
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("users"), dict):
                return raw
        except (OSError, ValueError):
            pass
        return {"users": {}}

    def _write_root_sync(self, root: dict[str, object]) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self._path.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(root, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp_path, self._path)

    async def get_user(self, username_key: str) -> StoredUser | None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            users = root.get("users")
            if not isinstance(users, dict):
                return None
            entry = users.get(username_key)
            if not isinstance(entry, dict):
                return None
            profile = entry.get("profile")
            if not isinstance(profile, dict):
                return None
            return StoredUser(
                username=str(profile.get("username") or username_key),
                display_name=str(profile.get("display_name") or username_key),
                password_hash=str(profile.get("password_hash") or ""),
                created_at=str(profile.get("created_at") or ""),
            )

    async def create_user(self, user: StoredUser) -> bool:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            users = root.setdefault("users", {})
            if not isinstance(users, dict) or user.username in users:
                return False
            users[user.username] = {
                "profile": {
                    "username": user.username,
                    "display_name": user.display_name,
                    "password_hash": user.password_hash,
                    "created_at": user.created_at,
                },
                "holdings": {},
                "aip_plans": {},
                "trades": {},
            }
            await asyncio.to_thread(self._write_root_sync, root)
            return True

    def _ensure_bucket(self, root: dict[str, object], username_key: str) -> dict[str, object]:
        users = root.setdefault("users", {})
        assert isinstance(users, dict)
        bucket = users.setdefault(
            username_key,
            {"profile": {}, "holdings": {}, "aip_plans": {}, "trades": {}},
        )
        assert isinstance(bucket, dict)
        return bucket

    async def list_holdings(self, username_key: str) -> list[PortfolioHolding]:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.get("holdings") or {}
            if not isinstance(raw_map, dict):
                return []
            items = [
                PortfolioHolding.model_validate(v)
                for v in raw_map.values()
                if isinstance(v, dict)
            ]
            items.sort(key=lambda x: (not x.pinned, x.added_at))
            return items

    async def get_holding(self, username_key: str, code: str) -> PortfolioHolding | None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.get("holdings") or {}
            if isinstance(raw_map, dict) and isinstance(raw_map.get(code), dict):
                return PortfolioHolding.model_validate(raw_map[code])
            return None

    async def upsert_holding(self, username_key: str, holding: PortfolioHolding) -> None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.setdefault("holdings", {})
            assert isinstance(raw_map, dict)
            raw_map[holding.code] = holding.model_dump(mode="json")
            await asyncio.to_thread(self._write_root_sync, root)

    async def replace_holdings(
        self, username_key: str, holdings: list[PortfolioHolding]
    ) -> None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            bucket["holdings"] = {h.code: h.model_dump(mode="json") for h in holdings}
            await asyncio.to_thread(self._write_root_sync, root)

    async def delete_holding(self, username_key: str, code: str) -> None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.get("holdings")
            if isinstance(raw_map, dict) and code in raw_map:
                raw_map.pop(code, None)
                await asyncio.to_thread(self._write_root_sync, root)

    async def list_aip_plans(self, username_key: str) -> list[AipPlan]:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.get("aip_plans") or {}
            if not isinstance(raw_map, dict):
                return []
            plans = [
                AipPlan.model_validate(v) for v in raw_map.values() if isinstance(v, dict)
            ]
            plans.sort(key=lambda p: p.created_at, reverse=True)
            return plans

    async def get_aip_plan(self, username_key: str, code: str) -> AipPlan | None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.get("aip_plans") or {}
            if isinstance(raw_map, dict) and isinstance(raw_map.get(code), dict):
                return AipPlan.model_validate(raw_map[code])
            return None

    async def upsert_aip_plan(self, username_key: str, plan: AipPlan) -> None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.setdefault("aip_plans", {})
            assert isinstance(raw_map, dict)
            raw_map[plan.code] = plan.model_dump(mode="json")
            await asyncio.to_thread(self._write_root_sync, root)

    async def delete_aip_plan(self, username_key: str, code: str) -> None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.get("aip_plans")
            if isinstance(raw_map, dict) and code in raw_map:
                raw_map.pop(code, None)
                await asyncio.to_thread(self._write_root_sync, root)

    async def list_trades(
        self, username_key: str, code: str | None = None, limit: int = 50
    ) -> list[TradeRecord]:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.get("trades") or {}
            if not isinstance(raw_map, dict):
                return []
            trades = [
                TradeRecord.model_validate(v)
                for v in raw_map.values()
                if isinstance(v, dict) and (code is None or v.get("code") == code)
            ]
            trades.sort(key=lambda t: (t.trade_date, t.created_at), reverse=True)
            return trades[:limit]

    async def add_trade_if_absent(self, username_key: str, trade: TradeRecord) -> bool:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            raw_map = bucket.setdefault("trades", {})
            assert isinstance(raw_map, dict)
            if trade.id in raw_map:
                return False
            raw_map[trade.id] = trade.model_dump(mode="json")
            await asyncio.to_thread(self._write_root_sync, root)
            return True

    async def get_realized_profit(self, username_key: str) -> float | None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            meta = bucket.get("settings")
            if not isinstance(meta, dict):
                return None
            val = meta.get("realized_profit")
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                return round(float(val), 2)
            return None

    async def set_realized_profit(self, username_key: str, value: float | None) -> None:
        async with self._lock:
            root = await asyncio.to_thread(self._read_root_sync)
            bucket = self._ensure_bucket(root, username_key)
            meta = bucket.setdefault("settings", {})
            assert isinstance(meta, dict)
            if value is None:
                meta.pop("realized_profit", None)
            else:
                meta["realized_profit"] = round(float(value), 2)
            await asyncio.to_thread(self._write_root_sync, root)


class FirestorePortfolioStore:
    """基于 Google Cloud Firestore 原生数据库的持久化实现"""

    USERS_COLLECTION = "fp_users"

    def __init__(self, project_id: str, database: str = "(default)") -> None:
        from google.cloud import firestore

        self._client = firestore.AsyncClient(
            project=project_id or None,
            database=database,
        )

    @property
    def mode(self) -> Literal["firestore", "local"]:
        return "firestore"

    async def close(self) -> None:
        close_fn = getattr(self._client, "close", None)
        if callable(close_fn):
            res = close_fn()
            if asyncio.iscoroutine(res):
                await res

    def _user_ref(self, username_key: str):  # type: ignore[no-untyped-def]
        return self._client.collection(self.USERS_COLLECTION).document(username_key)

    async def get_user(self, username_key: str) -> StoredUser | None:
        snap = await self._user_ref(username_key).get()
        if not snap.exists:
            return None
        data = snap.to_dict() or {}
        return StoredUser(
            username=str(data.get("username") or username_key),
            display_name=str(data.get("display_name") or username_key),
            password_hash=str(data.get("password_hash") or ""),
            created_at=str(data.get("created_at") or ""),
        )

    async def create_user(self, user: StoredUser) -> bool:
        from google.api_core.exceptions import AlreadyExists

        try:
            await self._user_ref(user.username).create(
                {
                    "username": user.username,
                    "display_name": user.display_name,
                    "password_hash": user.password_hash,
                    "created_at": user.created_at,
                }
            )
            return True
        except AlreadyExists:
            return False

    async def list_holdings(self, username_key: str) -> list[PortfolioHolding]:
        col = self._user_ref(username_key).collection("holdings")
        items = [
            PortfolioHolding.model_validate(doc.to_dict())
            async for doc in col.stream()
            if doc.exists
        ]
        items.sort(key=lambda x: (not x.pinned, x.added_at))
        return items

    async def get_holding(self, username_key: str, code: str) -> PortfolioHolding | None:
        snap = await self._user_ref(username_key).collection("holdings").document(code).get()
        if not snap.exists:
            return None
        return PortfolioHolding.model_validate(snap.to_dict())

    async def upsert_holding(self, username_key: str, holding: PortfolioHolding) -> None:
        doc = self._user_ref(username_key).collection("holdings").document(holding.code)
        await doc.set(holding.model_dump(mode="json"))

    async def replace_holdings(
        self, username_key: str, holdings: list[PortfolioHolding]
    ) -> None:
        col = self._user_ref(username_key).collection("holdings")
        existing_docs = [doc async for doc in col.stream()]
        batch = self._client.batch()
        new_codes = {h.code for h in holdings}
        for old_doc in existing_docs:
            if old_doc.id not in new_codes:
                batch.delete(old_doc.reference)
        for h in holdings:
            batch.set(col.document(h.code), h.model_dump(mode="json"))
        await batch.commit()

    async def delete_holding(self, username_key: str, code: str) -> None:
        await self._user_ref(username_key).collection("holdings").document(code).delete()

    async def list_aip_plans(self, username_key: str) -> list[AipPlan]:
        col = self._user_ref(username_key).collection("aip_plans")
        plans = [
            AipPlan.model_validate(doc.to_dict())
            async for doc in col.stream()
            if doc.exists
        ]
        plans.sort(key=lambda p: p.created_at, reverse=True)
        return plans

    async def get_aip_plan(self, username_key: str, code: str) -> AipPlan | None:
        snap = await self._user_ref(username_key).collection("aip_plans").document(code).get()
        if not snap.exists:
            return None
        return AipPlan.model_validate(snap.to_dict())

    async def upsert_aip_plan(self, username_key: str, plan: AipPlan) -> None:
        doc = self._user_ref(username_key).collection("aip_plans").document(plan.code)
        await doc.set(plan.model_dump(mode="json"))

    async def delete_aip_plan(self, username_key: str, code: str) -> None:
        await self._user_ref(username_key).collection("aip_plans").document(code).delete()

    async def list_trades(
        self, username_key: str, code: str | None = None, limit: int = 50
    ) -> list[TradeRecord]:
        col = self._user_ref(username_key).collection("trades")
        trades = [
            TradeRecord.model_validate(doc.to_dict())
            async for doc in col.stream()
            if doc.exists
        ]
        if code is not None:
            trades = [t for t in trades if t.code == code]
        trades.sort(key=lambda t: (t.trade_date, t.created_at), reverse=True)
        return trades[:limit]

    async def add_trade_if_absent(self, username_key: str, trade: TradeRecord) -> bool:
        from google.api_core.exceptions import AlreadyExists

        doc = self._user_ref(username_key).collection("trades").document(trade.id)
        try:
            await doc.create(trade.model_dump(mode="json"))
            return True
        except AlreadyExists:
            return False

    async def get_realized_profit(self, username_key: str) -> float | None:
        snap = await self._user_ref(username_key).get()
        if not snap.exists:
            return None
        data = snap.to_dict() or {}
        val = data.get("realized_profit")
        if isinstance(val, (int, float)) and not isinstance(val, bool):
            return round(float(val), 2)
        return None

    async def set_realized_profit(self, username_key: str, value: float | None) -> None:
        cleaned = round(float(value), 2) if value is not None else None
        await self._user_ref(username_key).set({"realized_profit": cleaned}, merge=True)


def create_portfolio_store() -> PortfolioStore:
    """根据运行环境智能初始化 Firestore 云数据库或本地 JSON 持久化存储"""
    backend_pref = settings.storage_backend.strip().lower()
    if backend_pref == "local":
        logger.info("使用本地 JSON 存储: %s", settings.local_data_file)
        return LocalJsonPortfolioStore(settings.local_data_file)

    if backend_pref == "firestore" or os.getenv("K_SERVICE"):
        logger.info(
            "启用 Google Cloud Firestore 存储 (project=%s, db=%s)",
            settings.gcp_project_id,
            settings.firestore_database,
        )
        return FirestorePortfolioStore(
            project_id=settings.gcp_project_id,
            database=settings.firestore_database,
        )

    # auto 模式：仅当显式配置了 ADC 凭据文件时在本地直连 Firestore，避免探测 GCE 元数据服务器阻塞
    adc_env = os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    default_adc = Path.home() / ".config" / "gcloud" / "application_default_credentials.json"
    if (adc_env and Path(adc_env).is_file()) or default_adc.is_file():
        logger.info("检测到本机 GCP ADC 凭据文件，连接 Firestore (%s)", settings.gcp_project_id)
        return FirestorePortfolioStore(
            project_id=settings.gcp_project_id,
            database=settings.firestore_database,
        )

    logger.info("本机未配置 GCP ADC 凭据，自动使用本地持久化存储: %s", settings.local_data_file)
    return LocalJsonPortfolioStore(settings.local_data_file)
