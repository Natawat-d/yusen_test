"""Store parsed sheets and load them back as analytics.Dataset."""

from __future__ import annotations

import json
from typing import Any

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from .analytics import Dataset
from .models import DataRow, UploadedFile
from .parser import ROLES_BY_TYPE, ParsedTable
from .profiles import default_config, validate_config


def columns_of(f: UploadedFile) -> list[dict[str, Any]]:
    return json.loads(f.columns_json or "[]")


def config_of(f: UploadedFile) -> dict[str, Any]:
    return json.loads(f.config_json or "{}")


def store_table(db: Session, f: UploadedFile, table: ParsedTable) -> None:
    """Write (or replace) the rows and metadata of a file from a parsed sheet."""
    f.sheet_name = table.sheet_name
    f.sheet_names_json = json.dumps(table.sheet_names, ensure_ascii=False)
    f.header_row = table.header_row
    f.row_count = len(table.rows)
    f.skipped_rows = table.skipped_rows
    f.warnings_json = json.dumps(table.warnings, ensure_ascii=False)
    f.columns_json = json.dumps(table.columns, ensure_ascii=False)
    f.config_json = json.dumps(default_config(table.columns), ensure_ascii=False)
    db.flush()
    db.execute(delete(DataRow).where(DataRow.file_id == f.id))
    payload = []
    for row in table.rows:
        data = {k: v for k, v in row.items() if k != "_row" and v is not None}
        payload.append({"file_id": f.id, "row_number": row["_row"],
                        "data": json.dumps(data, ensure_ascii=False)})
    if payload:
        db.execute(insert(DataRow), payload)


def update_settings(f: UploadedFile, columns_in: list[dict[str, Any]] | None,
                    config_in: dict[str, Any] | None) -> list[str]:
    """Apply role/label edits and config; return a list of problems (empty = ok)."""
    columns = columns_of(f)
    by_key = {c["key"]: c for c in columns}
    problems: list[str] = []
    for edit in columns_in or []:
        col = by_key.get(edit.get("key"))
        if not col:
            problems.append(f"Column '{edit.get('key')}' not found")
            continue
        role = edit.get("role")
        if role is not None:
            if role not in ROLES_BY_TYPE[col["type"]]:
                problems.append(f"{col['label']}: role '{role}' is not allowed for a {col['type']} column")
                continue
            col["role"] = role
        label = (edit.get("label") or "").strip()
        if label:
            col["label"] = label[:120]
    if problems:
        return problems
    config = {**config_of(f), **(config_in or {})}
    f.columns_json = json.dumps(columns, ensure_ascii=False)
    f.config_json = json.dumps(validate_config(config, columns), ensure_ascii=False)
    return []


def load(db: Session, file_ids: list[int]) -> tuple[Dataset, list[UploadedFile]]:
    """Load one or more files as one dataset.

    Columns are matched by key (the normalised header text), so monthly files
    from the same template combine. Column roles and the config come from the
    newest selected file.
    """
    if not file_ids:
        return Dataset([], {}, []), []
    files = list(db.scalars(select(UploadedFile).where(UploadedFile.id.in_(file_ids))
                            .order_by(UploadedFile.uploaded_at.desc(), UploadedFile.id.desc())))
    if not files:
        return Dataset([], {}, []), []
    columns: list[dict[str, Any]] = []
    seen: set[str] = set()
    for f in files:
        for col in columns_of(f):
            if col["key"] not in seen:
                seen.add(col["key"])
                columns.append(col)
    config = validate_config(config_of(files[0]), columns)

    names = {f.id: f.display_name for f in files}
    rows: list[dict[str, Any]] = []
    query = (select(DataRow.file_id, DataRow.row_number, DataRow.data)
             .where(DataRow.file_id.in_([f.id for f in files]))
             .order_by(DataRow.file_id, DataRow.row_number))
    for file_id, row_number, data in db.execute(query):
        row = json.loads(data)
        row["_file"] = file_id
        row["_file_name"] = names[file_id]
        row["_row"] = row_number
        rows.append(row)
    return Dataset(columns, config, rows), files
