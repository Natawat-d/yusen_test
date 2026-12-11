"""Settings, read once from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

_BACKEND_DIR = Path(__file__).resolve().parent.parent


def _base_path(raw: str) -> str:
    """'/yusen/' -> '/yusen', '/' or '' -> ''."""
    path = "/" + raw.strip().strip("/")
    return "" if path == "/" else path


@dataclass(frozen=True)
class Settings:
    base_path: str
    data_dir: Path
    static_dir: Path
    session_ttl_hours: int
    cookie_secure: bool
    admin_username: str
    admin_password: str | None
    max_upload_mb: int
    api_docs: bool = False  # interactive /api/docs; off in production

    @property
    def upload_dir(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def database_url(self) -> str:
        return f"sqlite:///{self.data_dir / 'app.db'}"

    @property
    def cookie_path(self) -> str:
        return self.base_path or "/"

    @property
    def cookie_name(self) -> str:
        # On its own host over HTTPS the "__Host-" prefix makes browsers refuse a
        # cookie of this name set by any other subdomain (no cookie tossing).
        if self.cookie_secure and self.cookie_path == "/":
            return "__Host-yusen_session"
        return "yusen_session"


def load_settings() -> Settings:
    env = os.environ
    return Settings(
        base_path=_base_path(env.get("BASE_PATH", "/yusen")),
        data_dir=Path(env.get("DATA_DIR", _BACKEND_DIR / "data")),
        static_dir=Path(env.get("STATIC_DIR", _BACKEND_DIR / "static")),
        session_ttl_hours=int(env.get("SESSION_TTL_HOURS", "12")),
        cookie_secure=env.get("COOKIE_SECURE", "false").lower() == "true",
        admin_username=env.get("ADMIN_USERNAME", "admin"),
        admin_password=env.get("ADMIN_PASSWORD") or None,
        max_upload_mb=int(env.get("MAX_UPLOAD_MB", "15")),
        api_docs=env.get("API_DOCS", "false").lower() == "true",
    )
