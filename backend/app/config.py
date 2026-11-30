from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """应用运行配置项"""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "FundPulse"
    frontend_dist_dir: str = str(PROJECT_ROOT / "frontend" / "dist")

    # 上游请求超时与连接池配置
    upstream_timeout_seconds: float = 8.0
    upstream_trust_env: bool = False
    max_connections: int = 40
    max_keepalive_connections: int = 20

    # 分层缓存 TTL（秒）
    quote_cache_ttl_trading: float = 15.0
    quote_cache_ttl_settlement: float = 45.0
    quote_cache_ttl_closed: float = 120.0
    search_cache_ttl: float = 600.0
    detail_cache_ttl: float = 3600.0
    stock_cache_ttl: float = 15.0

    # SSE 实时推送与 Cloud Run 控费护栏配置
    sse_interval_trading: float = 15.0
    sse_interval_settlement: float = 60.0
    sse_max_duration_seconds: float = 280.0
    max_codes_per_request: int = 50

    # Gemini 多模态截图识别持仓配置
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    import_passcode: str = ""
    import_max_files: int = 5
    import_rate_limit_per_min: int = 8

    # 多用户登录认证与 Firestore 云数据库持久化配置
    invite_passcode: str = ""
    auth_secret_key: str = ""
    auth_token_days: int = 30
    storage_backend: str = "auto"  # auto | firestore | local
    gcp_project_id: str = "gen-lang-client-0821793056"
    firestore_database: str = "(default)"
    local_data_file: str = str(PROJECT_ROOT / ".local_data" / "portfolio_db.json")


settings = Settings()
