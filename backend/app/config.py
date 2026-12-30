"""Application configuration."""
import json
import os
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import ConfigDict, field_validator, model_validator
from pydantic_settings import BaseSettings


BASE_DIR = Path(__file__).resolve().parents[1]
DEFAULT_DEV_DB_PATH = (BASE_DIR / "seating_planner.db").resolve()
UNSAFE_JWT_SECRETS = {
    "",
    "change-me",
    "replace-me",
    "your-secret-key-change-in-production",
    "secret",
    "supersecret",
}
UNSAFE_DATABASE_URLS = {
    "",
    "postgresql://postgres:password@localhost:5432/seating_planner",
    "postgresql://postgres:password@postgres:5432/seating_planner",
}


def _coerce_env_bool(value):
    """Accept common env-style boolean strings such as 'release'/'dev'."""
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"1", "true", "yes", "on", "dev", "debug"}:
            return True
        if normalized in {"0", "false", "no", "off", "prod", "production", "release"}:
            return False
    return value


class Settings(BaseSettings):
    """Application settings."""
    # API
    api_title: str = "Dr. GIRISH APP"
    api_version: str = "1.0.0"
    api_prefix: str = "/api"

    # Environment
    environment: str = "development"

    # Server
    host: str = "0.0.0.0"
    port: int = 8000
    debug: bool = True
    reload: bool = True

    # Database
    database_url: str | None = None

    # Redis
    redis_url: str = "redis://localhost:6379/0"

    # Supabase
    supabase_url: str | None = None
    supabase_anon_key: str | None = None
    supabase_jwt_secret: str | None = None
    supabase_service_role_key: str | None = None
    use_supabase_native_services: bool | None = None
    live_classes_enabled: bool = True
    enable_retrofit_tests: bool = False
    enable_retrofit_lms: bool = False
    enable_retrofit_storage: bool = False
    enable_retrofit_analytics: bool = False


    # Security
    jwt_secret: str | None = None
    # Encrypts the keys of connected apps (Question Bank, Exam Test). When empty, a key
    # derived from JWT_SECRET is used; changing either one means the keys must be saved again.
    integration_secret_key: str | None = None
    jwt_algorithm: str = "HS256"
    jwt_expiration_hours: int = 1
    access_token_expiration_minutes: int = 15
    refresh_token_expiration_days: int = 14
    otp_expiration_minutes: int = 10
    login_max_attempts: int = 5
    # Staff and admins enter a code from an authenticator app after the password (TOTP).
    staff_two_step_required: bool = True
    login_ip_max_attempts: int = 12
    otp_send_max_attempts: int = 5
    otp_verify_max_attempts: int = 5
    auth_lockout_minutes: int = 15
    auth_rate_limit_window_minutes: int = 15
    response_compression_enabled: bool = True
    gzip_minimum_size_bytes: int = 1024
    security_headers_enabled: bool = True
    hsts_max_age_seconds: int = 31536000
    tenant_context_enabled: bool = True

    # Bootstrap
    initial_admin_enabled: bool = False
    initial_admin_email: str | None = None
    initial_admin_username: str | None = None
    initial_admin_password: str | None = None
    initial_admin_full_name: str = "System Administrator"

    # Email
    smtp_email: str = "noreply@school.edu"
    smtp_password: str = ""
    smtp_server: str = "smtp.gmail.com"
    smtp_port: int = 587

    # File Upload
    max_upload_size_mb: int = 50
    upload_directory: str = "uploads"

    # CORS - Strict origins for production
    # Set as JSON list or comma-separated string in Render env vars.
    cors_origins: str = ""
    cors_allow_methods: list = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]
    cors_allow_headers: list = [
        "Authorization",
        "Content-Type",
        "Accept",
        "Origin",
        "X-Requested-With",
        "X-Active-Session",
        "X-Device-Id",
        "Idempotency-Key",
    ]
    cors_expose_headers: list = [
        "Content-Disposition",
        "Content-Length",
    ]

    @field_validator(
        "debug",
        "reload",
        "use_supabase_native_services",
        "live_classes_enabled",
        "enable_retrofit_tests",
        "enable_retrofit_lms",
        "enable_retrofit_storage",
        "enable_retrofit_analytics",
        "response_compression_enabled",
        "security_headers_enabled",
        "tenant_context_enabled",
        mode="before",
    )
    @classmethod
    def parse_bool_flags(cls, value):
        return _coerce_env_bool(value)

    @field_validator("environment", mode="before")
    @classmethod
    def normalize_environment(cls, value):
        if not isinstance(value, str):
            return "development"
        normalized = value.strip().lower()
        if normalized in {"prod", "production", "release"}:
            return "production"
        if normalized in {"test", "testing"}:
            return "test"
        return normalized or "development"

    @field_validator("database_url", mode="before")
    @classmethod
    def normalize_database_url(cls, value):
        if value is None:
            return value
        if not isinstance(value, str):
            return value

        raw_value = value.strip()
        if not raw_value:
            return None
        if not raw_value.startswith("sqlite:///"):
            return raw_value

        parsed = urlsplit(raw_value)
        sqlite_path = parsed.path.lstrip("/")

        if not sqlite_path:
            return raw_value

        db_path = Path(sqlite_path)
        if not db_path.is_absolute():
            db_path = (BASE_DIR / db_path).resolve()

        normalized_url = f"sqlite:///{db_path.as_posix()}"
        if parsed.query:
            normalized_url = f"{normalized_url}?{parsed.query}"
        if parsed.fragment:
            normalized_url = f"{normalized_url}#{parsed.fragment}"
        return normalized_url

    @field_validator("upload_directory", mode="before")
    @classmethod
    def normalize_upload_directory(cls, value):
        if not isinstance(value, str):
            return value

        upload_path = Path(value.strip())
        if upload_path.is_absolute():
            return str(upload_path)

        return str((BASE_DIR / upload_path).resolve())

    @property
    def cors_origins_list(self) -> list[str]:
        """Parse CORS_ORIGINS env var (JSON list or comma-separated string) into a list."""
        value = self.cors_origins
        if isinstance(value, list):
            return [str(item).strip().rstrip("/") for item in value if str(item).strip()]
        if isinstance(value, str):
            stripped = value.strip()
            if not stripped:
                return [
                    "http://localhost:3000",
                    "http://localhost:5173",
                    "http://127.0.0.1:3000",
                    "http://127.0.0.1:5173",
                    "https://sitting-plan-frontend.onrender.com",
                    "https://sitting-plan.onrender.com",
                ]
            if stripped.startswith("["):
                try:
                    parsed = json.loads(stripped)
                    if isinstance(parsed, list):
                        return [str(item).strip().rstrip("/") for item in parsed if str(item).strip()]
                except json.JSONDecodeError:
                    pass
            return [item.strip().rstrip("/") for item in stripped.split(",") if item.strip()]
        return [
            "http://localhost:3000",
            "http://localhost:5173",
            "http://127.0.0.1:3000",
            "http://127.0.0.1:5173",
            "https://sitting-plan-frontend.onrender.com",
            "https://sitting-plan.onrender.com",
        ]

    @model_validator(mode="after")
    def enforce_security_defaults(self):
        if not self.database_url:
            if self.environment == "production":
                raise ValueError("DATABASE_URL must be set in production.")
            self.database_url = f"sqlite:///{DEFAULT_DEV_DB_PATH.as_posix()}"

        # On Render the server is always the live one: never with development defaults
        # (a guessable JWT secret, debug on, API docs open).
        if os.environ.get("RENDER") and self.environment != "production":
            raise ValueError("ENVIRONMENT must be 'production' on Render.")

        if not self.jwt_secret:
            if self.environment == "production":
                raise ValueError("JWT_SECRET must be set in production.")
            self.jwt_secret = f"dev-only-{BASE_DIR.name.lower().replace(' ', '-')}-jwt-secret"

        if self.environment == "production":
            if self.use_supabase_native_services is None:
                self.use_supabase_native_services = True
            if self.debug:
                raise ValueError("DEBUG must be false in production.")
            if self.reload:
                raise ValueError("RELOAD must be false in production.")
            if self.database_url in UNSAFE_DATABASE_URLS:
                raise ValueError("DATABASE_URL is using an unsafe placeholder value.")
            if self.database_url.startswith("sqlite:///"):
                raise ValueError("SQLite is not allowed for production deployments.")
            if self.jwt_secret.strip().lower() in UNSAFE_JWT_SECRETS or len(self.jwt_secret.strip()) < 32:
                raise ValueError("JWT_SECRET must be explicitly configured and at least 32 characters in production.")
        elif self.use_supabase_native_services is None:
            self.use_supabase_native_services = bool(
                self.supabase_url and self.supabase_service_role_key
            )

        return self

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    # extra="ignore": old keys left in a .env (e.g. AI_PROVIDER, GEMINI_API_KEY) do not stop the server.
    model_config = ConfigDict(env_file=(str(BASE_DIR / ".env.local"), str(BASE_DIR / ".env")), case_sensitive=False, extra="ignore")


@lru_cache()
def get_settings() -> Settings:
    """Get cached settings instance"""
    return Settings()


settings = get_settings()
