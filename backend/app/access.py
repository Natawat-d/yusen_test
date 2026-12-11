"""Who may see and change which uploaded file.

Admins see and manage every file. Other users see their own files, files shared
with everyone, and files shared with them; they can change only their own.
"""

from __future__ import annotations

from sqlalchemy import and_, or_, select, true
from sqlalchemy.orm import Session

from .models import FileShare, UploadedFile, User

VISIBILITIES = ("private", "everyone", "users")


def visibility_filter(user: User):
    """WHERE clause selecting the files this user may see."""
    if user.role == "admin":
        return true()
    shared_with_me = select(FileShare.file_id).where(FileShare.user_id == user.id)
    return or_(
        UploadedFile.uploaded_by_id == user.id,
        UploadedFile.visibility == "everyone",
        and_(UploadedFile.visibility == "users", UploadedFile.id.in_(shared_with_me)),
    )


def get_visible(db: Session, file_id: int, user: User) -> UploadedFile | None:
    return db.scalar(select(UploadedFile).where(UploadedFile.id == file_id, visibility_filter(user)))


def visible_ids(db: Session, user: User, file_ids: list[int]) -> set[int]:
    return set(db.scalars(select(UploadedFile.id).where(UploadedFile.id.in_(file_ids), visibility_filter(user))))


def newest_visible_id(db: Session, user: User) -> int | None:
    return db.scalar(select(UploadedFile.id).where(visibility_filter(user))
                     .order_by(UploadedFile.uploaded_at.desc(), UploadedFile.id.desc()).limit(1))


def can_edit(f: UploadedFile, user: User) -> bool:
    return user.role == "admin" or f.uploaded_by_id == user.id
