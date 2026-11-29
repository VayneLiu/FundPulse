import base64
import hashlib
import hmac
import json
import os
import re
from datetime import timedelta

from backend.app.config import settings
from backend.app.services.market_clock import now_shanghai

# 允许 2~24 位中英文、数字、下划线或短横线作为用户名
USERNAME_RE = re.compile(r"^[\u4e00-\u9fa5A-Za-z0-9_-]{2,24}$")


def normalize_username(raw: str) -> tuple[str, str] | None:
    """
    校验并规范化用户名：
    返回 (唯一小写存储键 username_key, 原始展示名 display_name)，不合法返回 None。
    """
    display = raw.strip()
    if not USERNAME_RE.match(display):
        return None
    return display.lower(), display


def get_expected_invite_code() -> str:
    """获取创建新用户所需的管理员邀请密码（优先 INVITE_PASSCODE，回退 IMPORT_PASSCODE）"""
    return settings.invite_passcode.strip() or settings.import_passcode.strip()


def verify_invite_code(provided: str) -> tuple[bool, str | None]:
    """校验注册邀请密码"""
    expected = get_expected_invite_code()
    if not expected:
        return (
            False,
            "服务端尚未配置注册邀请密码（IMPORT_PASSCODE 或 INVITE_PASSCODE），暂无法创建用户",
        )
    clean = provided.strip()
    if not clean or not hmac.compare_digest(clean, expected):
        return False, "创建用户的邀请密码不正确，请联系管理员确认密码"
    return True, None


def _derive_signing_secret() -> bytes:
    """派生稳定的 HMAC 令牌签名密钥（支持多实例无状态验签）"""
    explicit = settings.auth_secret_key.strip()
    if explicit:
        seed = explicit
    else:
        fallback = (
            f"fundpulse-jwt:{settings.invite_passcode}:{settings.import_passcode}:"
            f"{settings.gemini_api_key}:{settings.gcp_project_id}"
        )
        seed = fallback
    return hashlib.sha256(seed.encode("utf-8")).digest()


def hash_password(password: str) -> str:
    """使用标准库 scrypt 生成带随机盐的安全密码哈希"""
    salt = os.urandom(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=16384,
        r=8,
        p=1,
        dklen=32,
    )
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """恒定时间比对用户登录密码与存储哈希"""
    try:
        algo, salt_hex, digest_hex = stored_hash.split("$", 2)
        if algo != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=16384,
            r=8,
            p=1,
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    pad = "=" * ((4 - len(encoded) % 4) % 4)
    return base64.urlsafe_b64decode((encoded + pad).encode("ascii"))


def create_access_token(username_key: str, display_name: str) -> tuple[str, str]:
    """
    签发无状态 HMAC-SHA256 访问令牌。
    返回: (token, expires_at_str)
    """
    now = now_shanghai()
    exp_dt = now + timedelta(days=max(1, settings.auth_token_days))
    payload = {
        "sub": username_key,
        "name": display_name,
        "iat": int(now.timestamp()),
        "exp": int(exp_dt.timestamp()),
    }
    body = _b64url_encode(json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode())
    raw_digest = hmac.new(_derive_signing_secret(), body.encode("ascii"), "sha256").digest()
    sig = _b64url_encode(raw_digest)
    return f"{body}.{sig}", exp_dt.strftime("%Y-%m-%d %H:%M:%S")


def verify_access_token(token: str) -> tuple[str, str] | None:
    """
    校验访问令牌签名与有效期。
    成功返回 (username_key, display_name)，无效或过期返回 None。
    """
    raw = token.strip()
    if "." not in raw:
        return None
    body, sig = raw.split(".", 1)
    expected_sig = _b64url_encode(
        hmac.new(_derive_signing_secret(), body.encode("ascii"), "sha256").digest()
    )
    if not hmac.compare_digest(sig, expected_sig):
        return None

    try:
        payload = json.loads(_b64url_decode(body).decode("utf-8"))
        exp = int(payload.get("exp") or 0)
        sub = str(payload.get("sub") or "").strip()
        name = str(payload.get("name") or sub).strip()
        if not sub or exp <= int(now_shanghai().timestamp()):
            return None
        return sub, name
    except (ValueError, TypeError, KeyError):
        return None
