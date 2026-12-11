from __future__ import annotations

import logging
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..config import Settings
from ..deps import current_session, current_user, get_db, get_settings
from ..models import AuthSession, User, utcnow
from ..schemas import ChangePasswordIn, LoginIn, UserOut
from ..security import burn_password_check, hash_password, new_token, password_problem, token_hash, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])
audit = logging.getLogger("yusen.audit")


def client_ip(request: Request) -> str:
    # Caddy replaces X-Forwarded-For with the real client address and uvicorn
    # (--proxy-headers) puts it here, so a client cannot spoof it.
    return request.client.host if request.client else "-"


def _set_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        settings.cookie_name,
        token,
        max_age=settings.session_ttl_hours * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
        path=settings.cookie_path,
    )


@router.post("/login", response_model=UserOut)
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db),
          settings: Settings = Depends(get_settings)):
    # Failures count per username *and* client IP, so an outsider cannot lock the
    # real user out, plus per IP across usernames to stop password spraying.
    ip = client_ip(request)
    name = body.username.strip().lower()
    user_key, ip_key = f"{name}|{ip}", ip
    throttle, ip_throttle = request.app.state.throttle, request.app.state.ip_throttle
    if throttle.blocked(user_key) or ip_throttle.blocked(ip_key):
        audit.info("login blocked user=%s ip=%s", name, ip)
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS,
                            "Too many failed sign-ins. Wait 10 minutes and try again.")
    user = db.scalar(select(User).where(func.lower(User.username) == name))
    if user is None:
        burn_password_check(body.password)  # same response time as a wrong password
    if not user or not user.is_active or not verify_password(body.password, user.password_hash):
        throttle.fail(user_key)
        ip_throttle.fail(ip_key)
        audit.info("login failed user=%s ip=%s", name, ip)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong username or password")
    throttle.reset(user_key)
    audit.info("login ok user=%s ip=%s", user.username, ip)

    token = new_token()
    now = utcnow()
    db.execute(delete(AuthSession).where(AuthSession.expires_at < now))
    db.add(AuthSession(token_hash=token_hash(token), user_id=user.id,
                       expires_at=now + timedelta(hours=settings.session_ttl_hours)))
    user.last_login_at = now
    db.commit()
    _set_cookie(response, token, settings)
    return UserOut.of(user)


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = Depends(get_db),
           settings: Settings = Depends(get_settings)):
    token = request.cookies.get(settings.cookie_name)
    if token:
        db.execute(delete(AuthSession).where(AuthSession.token_hash == token_hash(token)))
        db.commit()
    response.delete_cookie(settings.cookie_name, path=settings.cookie_path, secure=settings.cookie_secure,
                           httponly=True, samesite="strict")


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return UserOut.of(user)


@router.post("/change-password", status_code=204)
def change_password(body: ChangePasswordIn, db: Session = Depends(get_db),
                    sess: AuthSession = Depends(current_session)):
    user = db.get(User, sess.user_id)
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is wrong")
    problem = password_problem(body.new_password)
    if problem:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, problem)
    user.password_hash = hash_password(body.new_password)
    audit.info("password changed user=%s", user.username)
    # Sign out every other device; keep this session.
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.id != sess.id))
    db.commit()
