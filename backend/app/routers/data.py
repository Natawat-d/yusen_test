"""Schema, filtered rows, dashboard summary and report export for any dataset."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from sqlalchemy.orm import Session

from .. import access, analytics, datasets, report
from ..deps import current_user, get_db
from ..models import UploadedFile, User
from ..schemas import ExportIn, RowsIn, ScopeIn

router = APIRouter(prefix="/data", tags=["data"])
audit = logging.getLogger("yusen.audit")


def _scope(body: ScopeIn, ds: analytics.Dataset) -> analytics.Scope:
    keys = {c["key"] for c in ds.columns}
    unknown = [k for k in [body.date_col, *body.include, *body.blanks] if k and k not in keys]
    if unknown:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Unknown column: {', '.join(unknown)}")
    return analytics.Scope(
        date_col=body.date_col,
        date_from=body.date_from.isoformat() if body.date_from else None,
        date_to=body.date_to.isoformat() if body.date_to else None,
        q=analytics.search_tokens(body.q),
        include={k: v for k, v in body.include.items() if v},
        blanks=dict(body.blanks),
    )


def _load(body: ScopeIn, db: Session, user: User) -> tuple[analytics.Dataset, list[UploadedFile]]:
    if body.file_ids is None:
        newest = access.newest_visible_id(db, user)
        ids = [newest] if newest else []
    else:
        ids = list(dict.fromkeys(body.file_ids))
        if access.visible_ids(db, user, ids) != set(ids):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    return datasets.load(db, ids)


def _filtered(body: ScopeIn, db: Session, user: User):
    ds, files = _load(body, db, user)
    scope = _scope(body, ds)
    return ds, files, scope, analytics.apply_filters(ds, scope)


@router.post("/schema")
def schema(body: ScopeIn, db: Session = Depends(get_db), user: User = Depends(current_user)) -> dict[str, Any]:
    """Columns (with filter values/ranges) and config of the selected files."""
    ds, files = _load(body, db, user)
    return {"file_ids": [f.id for f in files], "columns": analytics.schema(ds), "config": ds.config,
            "metrics": analytics.metrics(ds) if files else [], "rows": len(ds.rows)}


@router.post("/summary")
def summary(body: ScopeIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    ds, _files, _scope_, rows = _filtered(body, db, user)
    return analytics.summary(ds, rows)


@router.post("/rows")
def rows(body: RowsIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    ds, _files, _scope_, records = _filtered(body, db, user)
    if body.sort and body.sort not in {c["key"] for c in ds.columns} | {"_row", "_file_name"}:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid sort column")
    records = analytics.sort_rows(records, body.sort, body.order == "desc")
    start = (body.page - 1) * body.page_size
    return {"total": len(records), "page": body.page, "page_size": body.page_size,
            "rows": records[start:start + body.page_size]}


@router.post("/export")
def export(body: ExportIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    ds, files, scope, records = _filtered(body, db, user)
    stamp = f"{datetime.now():%Y%m%d-%H%M}"
    if body.format == "csv":
        content, media = report.build_csv(ds, records), "text/csv; charset=utf-8"
    else:
        content = report.build_excel(ds, records, scope, [f.display_name for f in files],
                                     user.display_name or user.username)
        media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    audit.info("export user=%s format=%s files=%s rows=%s", user.username, body.format,
               ",".join(str(f.id) for f in files), len(records))
    return Response(content, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="report-{stamp}.{body.format}"'})
