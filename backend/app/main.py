"""App factory: API under {BASE_PATH}/api, the React build under {BASE_PATH}/."""

from __future__ import annotations

import logging
import mimetypes
import os
import secrets
from urllib.parse import urlsplit

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from .config import Settings, load_settings
from .models import Base, User, upgrade_schema
from .routers import auth, data, files, users
from .security import LoginThrottle, hash_password

# Slim images ship without /etc/mime.types; bundled fonts must not go out as octet-stream.
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/woff", ".woff")

log = logging.getLogger("shipment-report")
audit = logging.getLogger("yusen.audit")

CSP = (
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
    "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
)
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
JSON_BODY_LIMIT = 2 * 1024 * 1024  # every API body except uploads


def _setup_audit_log() -> None:
    """Security events go to stdout (docker logs) as 'AUDIT ...' lines."""
    if not audit.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(asctime)s AUDIT %(message)s"))
        audit.addHandler(handler)
        audit.setLevel(logging.INFO)
        audit.propagate = False


def _lock_data_dir(settings: Settings) -> None:
    """Database and uploads readable by the app's own user only (dirs 700, files 600)."""
    for directory in (settings.data_dir, settings.upload_dir):
        directory.chmod(0o700)
    db = settings.data_dir / "app.db"
    candidates = [db.with_name(db.name + suffix) for suffix in ("", "-journal", "-wal", "-shm")]
    candidates += list(settings.upload_dir.iterdir())
    for path in candidates:
        if path.is_file() and not path.is_symlink():
            path.chmod(0o600)


def _ensure_admin(session_factory, settings: Settings) -> None:
    """Create the first admin account when the user table is empty."""
    with session_factory() as db:
        if db.scalar(select(User.id).limit(1)) is not None:
            return
        password = settings.admin_password
        if not password:
            password = secrets.token_urlsafe(12)
            note = settings.data_dir / "initial-admin-password.txt"
            note.write_text(f"{settings.admin_username}\n{password}\n")
            note.chmod(0o600)
            log.warning("Created admin '%s'; password written to %s", settings.admin_username, note)
        db.add(User(username=settings.admin_username, display_name="Administrator",
                    password_hash=hash_password(password), role="admin"))
        db.commit()


class _BodyTooLarge(Exception):
    pass


class BodyLimit:
    """Caps request bodies under the API before anything parses them.

    FastAPI reads the body before it checks the session, so without this an
    anonymous request could make the server buffer an upload of any size.
    """

    def __init__(self, app, api_prefix: str, upload_limit: int) -> None:
        self.app = app
        self.prefix = api_prefix
        self.upload_limit = upload_limit

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith(self.prefix):
            await self.app(scope, receive, send)
            return
        is_upload = scope["method"] == "POST" and scope["path"].rstrip("/") == f"{self.prefix}/files"
        limit = self.upload_limit if is_upload else JSON_BODY_LIMIT
        declared = dict(scope["headers"]).get(b"content-length")
        if declared is not None and (not declared.isdigit() or int(declared) > limit):
            await JSONResponse({"detail": "Request body is too large"}, 413)(scope, receive, send)
            return

        received = 0

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise _BodyTooLarge
            return message

        started = False

        async def tracking_send(message):
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, limited_receive, tracking_send)
        except _BodyTooLarge:
            if not started:
                await JSONResponse({"detail": "Request body is too large"}, 413)(scope, receive, send)


def _cross_site(request: Request) -> bool:
    """True for a browser request sent from another site or another subdomain.

    SameSite=Strict does not stop requests from sibling subdomains (they are the
    same "site"), so state-changing API calls must come from this exact origin.
    """
    fetch_site = request.headers.get("sec-fetch-site")
    if fetch_site is not None:
        return fetch_site not in ("same-origin", "none")
    origin = request.headers.get("origin")
    return bool(origin) and urlsplit(origin).netloc != request.headers.get("host")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    _setup_audit_log()
    os.umask(0o077)  # new database/journal/upload files: owner-only
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    engine = create_engine(settings.database_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    upgrade_schema(engine)
    session_factory = sessionmaker(engine, expire_on_commit=False)
    _ensure_admin(session_factory, settings)
    _lock_data_dir(settings)

    base = settings.base_path
    api_prefix = f"{base}/api"
    app = FastAPI(
        title="Data Report API",
        docs_url=f"{api_prefix}/docs" if settings.api_docs else None,
        openapi_url=f"{api_prefix}/openapi.json" if settings.api_docs else None,
        redoc_url=None,
    )
    app.state.settings = settings
    app.state.SessionLocal = session_factory
    app.state.throttle = LoginThrottle(max_failures=5)      # per username + client IP
    app.state.ip_throttle = LoginThrottle(max_failures=20)  # per client IP, any username

    api = APIRouter(prefix=api_prefix)
    for module in (auth, users, files, data):
        api.include_router(module.router)

    @api.get("/health", include_in_schema=False)
    def health():
        return {"ok": True}

    app.include_router(api)

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        path = request.url.path
        if request.method in UNSAFE_METHODS and path.startswith(api_prefix) and _cross_site(request):
            audit.info("blocked cross-site %s %s origin=%s ip=%s", request.method, path,
                       request.headers.get("origin"), request.client.host if request.client else "-")
            response = JSONResponse({"detail": "Cross-site request blocked"}, 403)
        else:
            response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
        if not path.startswith(f"{api_prefix}/docs"):
            response.headers.setdefault("Content-Security-Policy", CSP)
        if path.startswith(api_prefix):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    # Outermost, so the size cap applies before any other code touches the body.
    app.add_middleware(BodyLimit, api_prefix=api_prefix, upload_limit=(settings.max_upload_mb + 1) * 1024 * 1024)

    _mount_frontend(app, settings)
    return app


def _mount_frontend(app: FastAPI, settings: Settings) -> None:
    base = settings.base_path
    static_dir = settings.static_dir.resolve()
    index = static_dir / "index.html"

    if base:
        @app.get("/", include_in_schema=False)
        def root_redirect():
            return RedirectResponse(f"{base}/")

        @app.get(base, include_in_schema=False)
        def base_redirect():
            return RedirectResponse(f"{base}/")

    @app.get(base + "/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/") or path == "api":
            raise HTTPException(404)
        if not index.is_file():
            raise HTTPException(404, "Frontend not built")
        candidate = (static_dir / path).resolve()
        if path and candidate.is_file() and static_dir in candidate.parents:
            headers = {"Cache-Control": "public, max-age=31536000, immutable"} if path.startswith("assets/") else None
            return FileResponse(candidate, headers=headers)
        return FileResponse(index, headers={"Cache-Control": "no-cache"})


app = create_app()
