"""User management (admin only)."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..deps import current_user, get_db, require_admin
from ..models import AuthSession, User
from ..schemas import UserCreateIn, UserDirectoryOut, UserOut, UserUpdateIn
from ..security import hash_password, password_problem

router = APIRouter(prefix="/users", tags=["users"])
audit = logging.getLogger("yusen.audit")


def _check_password(password: str) -> None:
    problem = password_problem(password)
    if problem:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, problem)


@router.get("", response_model=list[UserOut])
def list_users(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    return [UserOut.of(u) for u in db.scalars(select(User).order_by(User.username))]


@router.get("/directory", response_model=list[UserDirectoryOut])
def user_directory(db: Session = Depends(get_db), _: User = Depends(current_user)):
    """Active users (names only), for choosing who to share a file with."""
    users = db.scalars(select(User).where(User.is_active.is_(True)).order_by(func.lower(User.username)))
    return [UserDirectoryOut(id=u.id, username=u.username, display_name=u.display_name or u.username) for u in users]


@router.post("", response_model=UserOut, status_code=201)
def create_user(body: UserCreateIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    if db.scalar(select(User).where(func.lower(User.username) == body.username.lower())):
        raise HTTPException(status.HTTP_409_CONFLICT, "That username is already taken")
    _check_password(body.password)
    user = User(username=body.username, display_name=body.display_name or body.username,
                password_hash=hash_password(body.password), role=body.role)
    db.add(user)
    db.commit()
    audit.info("user created by=%s user=%s role=%s", admin.username, body.username, body.role)
    return UserOut.of(user)


@router.patch("/{user_id}", response_model=UserOut)
def update_user(user_id: int, body: UserUpdateIn, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if user.id == admin.id and (body.role == "user" or body.is_active is False):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You cannot demote or disable your own account")
    revoke_sessions = False
    if body.display_name is not None:
        user.display_name = body.display_name
    if body.role is not None:
        user.role = body.role
    if body.is_active is not None:
        user.is_active = body.is_active
        revoke_sessions |= not body.is_active
    if body.password:
        _check_password(body.password)
        user.password_hash = hash_password(body.password)
        revoke_sessions = True
    if revoke_sessions:
        db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
    db.commit()
    changed = [k for k, v in body.model_dump().items() if v is not None and k != "password"] + (["password"] if body.password else [])
    audit.info("user updated by=%s user=%s fields=%s", admin.username, user.username, ",".join(changed))
    return UserOut.of(user)


@router.delete("/{user_id}", status_code=204)
def delete_user(user_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if user.id == admin.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You cannot delete your own account")
    db.delete(user)
    db.commit()
    audit.info("user deleted by=%s user=%s", admin.username, user.username)
