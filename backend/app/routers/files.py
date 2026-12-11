"""Upload, list, rename, re-import, configure, download and delete Excel files."""

from __future__ import annotations

import json
import logging
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import access, datasets
from ..config import Settings
from ..deps import current_user, get_db, get_settings
from ..models import FileShare, UploadedFile, User
from ..parser import ParseError, parse_workbook
from ..schemas import FileOut, FileSettingsIn, FileUpdateIn, SharingIn

router = APIRouter(prefix="/files", tags=["files"])
audit = logging.getLogger("yusen.audit")

ALLOWED_SUFFIXES = {".xlsx", ".xlsm"}
ZIP_MAGIC = b"PK\x03\x04"
XLSX_MEDIA = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def file_out(f: UploadedFile, user: User) -> FileOut:
    editable = access.can_edit(f, user)
    return FileOut(
        id=f.id,
        display_name=f.display_name,
        original_name=f.original_name,
        size_bytes=f.size_bytes,
        sheet_name=f.sheet_name,
        sheet_names=json.loads(f.sheet_names_json or "[]"),
        header_row=f.header_row,
        row_count=f.row_count,
        skipped_rows=f.skipped_rows,
        warnings=json.loads(f.warnings_json or "[]"),
        columns=datasets.columns_of(f),
        config=datasets.config_of(f),
        uploaded_by=(f.uploaded_by.display_name or f.uploaded_by.username) if f.uploaded_by else None,
        uploaded_at=f.uploaded_at,
        can_edit=editable,
        visibility=f.visibility,
        shared_with=sorted(s.user_id for s in f.shares) if editable else [],
    )


def _get(db: Session, file_id: int, user: User, *, edit: bool = False) -> UploadedFile:
    f = access.get_visible(db, file_id, user)
    if not f:  # missing, or not shared with this user: same answer, so ids don't leak
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    if edit and not access.can_edit(f, user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the uploader or an admin can change this file")
    return f


def _parse(content: bytes, sheet: str | None):
    try:
        return parse_workbook(content, sheet)
    except ParseError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("", response_model=list[FileOut])
def list_files(db: Session = Depends(get_db), user: User = Depends(current_user)):
    files = db.scalars(select(UploadedFile).where(access.visibility_filter(user))
                       .order_by(UploadedFile.uploaded_at.desc(), UploadedFile.id.desc()))
    return [file_out(f, user) for f in files]


@router.post("", response_model=FileOut, status_code=201)
def upload_file(file: UploadFile, sheet: str | None = Query(None, description="Sheet to import; default = largest"),
                db: Session = Depends(get_db), user: User = Depends(current_user),
                settings: Settings = Depends(get_settings)):
    name = Path(file.filename or "upload.xlsx").name[-200:]
    if Path(name).suffix.lower() not in ALLOWED_SUFFIXES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Only Excel files (.xlsx, .xlsm) are supported")
    limit = settings.max_upload_mb * 1024 * 1024
    content = file.file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(413, f"File is larger than {settings.max_upload_mb} MB")
    if not content.startswith(ZIP_MAGIC):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Not a valid Excel (.xlsx) file")
    table = _parse(content, sheet)

    stored_name = f"{uuid.uuid4().hex}.xlsx"
    path = settings.upload_dir / stored_name
    path.write_bytes(content)
    try:
        record = UploadedFile(display_name=Path(name).stem, original_name=name, stored_name=stored_name,
                              size_bytes=len(content), uploaded_by_id=user.id)
        db.add(record)
        datasets.store_table(db, record, table)
        db.commit()
    except Exception:
        db.rollback()
        path.unlink(missing_ok=True)
        raise
    audit.info("file uploaded user=%s file=%s rows=%s bytes=%s", user.username, record.id, record.row_count, len(content))
    return file_out(record, user)


@router.patch("/{file_id}", response_model=FileOut)
def update_file(file_id: int, body: FileUpdateIn, db: Session = Depends(get_db),
                user: User = Depends(current_user), settings: Settings = Depends(get_settings)):
    """Rename, or re-import from a different sheet of the stored original."""
    f = _get(db, file_id, user, edit=True)
    if body.display_name:
        f.display_name = body.display_name.strip()
    if body.sheet_name and body.sheet_name != f.sheet_name:
        content = (settings.upload_dir / f.stored_name).read_bytes()
        datasets.store_table(db, f, _parse(content, body.sheet_name))
    db.commit()
    return file_out(f, user)


@router.put("/{file_id}/settings", response_model=FileOut)
def update_file_settings(file_id: int, body: FileSettingsIn, db: Session = Depends(get_db),
                         user: User = Depends(current_user)):
    """Change column roles/labels and how the dataset is counted."""
    f = _get(db, file_id, user, edit=True)
    problems = datasets.update_settings(f, [c.model_dump() for c in body.columns], body.config)
    if problems:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "; ".join(problems))
    db.commit()
    return file_out(f, user)


@router.post("/{file_id}/settings/reset", response_model=FileOut)
def reset_file_settings(file_id: int, db: Session = Depends(get_db), user: User = Depends(current_user),
                        settings: Settings = Depends(get_settings)):
    """Re-detect columns and defaults from the original file."""
    f = _get(db, file_id, user, edit=True)
    content = (settings.upload_dir / f.stored_name).read_bytes()
    datasets.store_table(db, f, _parse(content, f.sheet_name))
    db.commit()
    return file_out(f, user)


@router.put("/{file_id}/sharing", response_model=FileOut)
def update_sharing(file_id: int, body: SharingIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Set who can see the file: only the uploader and admins, everyone, or chosen users."""
    f = _get(db, file_id, user, edit=True)
    wanted = set(body.user_ids) if body.visibility == "users" else set()
    if wanted:
        known = set(db.scalars(select(User.id).where(User.id.in_(wanted))))
        if known != wanted:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown user in the share list")
    f.visibility = body.visibility
    f.shares = [FileShare(file_id=f.id, user_id=uid) for uid in sorted(wanted)]
    db.commit()
    db.refresh(f)
    audit.info("file sharing user=%s file=%s visibility=%s users=%s", user.username, f.id, f.visibility,
               ",".join(map(str, sorted(wanted))))
    return file_out(f, user)


@router.get("/{file_id}/download")
def download_file(file_id: int, db: Session = Depends(get_db), user: User = Depends(current_user),
                  settings: Settings = Depends(get_settings)):
    f = _get(db, file_id, user)
    audit.info("file downloaded user=%s file=%s", user.username, f.id)
    path = settings.upload_dir / f.stored_name
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Original file is missing on the server")
    return FileResponse(path, filename=f.original_name, media_type=XLSX_MEDIA)


@router.delete("/{file_id}", status_code=204)
def delete_file(file_id: int, db: Session = Depends(get_db), user: User = Depends(current_user),
                settings: Settings = Depends(get_settings)):
    f = _get(db, file_id, user, edit=True)
    stored = settings.upload_dir / f.stored_name
    db.delete(f)
    db.commit()
    stored.unlink(missing_ok=True)
    audit.info("file deleted user=%s file=%s", user.username, file_id)
