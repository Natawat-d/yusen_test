"""Filtering and aggregation for any parsed sheet.

Works from column metadata (type + role) and the dataset config (see
profiles.py), so it never assumes particular column names.

Rows are dicts: {"_row": n, "_file": id, <column key>: value}. Dates are
'YYYY-MM-DDTHH:MM:SS' strings, so comparing them as text is correct.
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any, Iterable

BLANK_LABEL = "(blank)"
TOP_GROUPS = 12

# Metric keys shared with the frontend.
M_UNITS, M_ROWS, M_ENTITIES = "__units", "__rows", "__entities"


@dataclass
class Dataset:
    columns: list[dict[str, Any]]
    config: dict[str, Any]
    rows: list[dict[str, Any]]

    def col(self, key: str | None) -> dict[str, Any] | None:
        return next((c for c in self.columns if c["key"] == key), None) if key else None

    def label(self, key: str | None, default: str = "") -> str:
        col = self.col(key)
        return col["label"] if col else default

    def by_role(self, role: str) -> list[dict[str, Any]]:
        return [c for c in self.columns if c["role"] == role]


@dataclass
class Scope:
    date_col: str | None = None
    date_from: str | None = None  # 'YYYY-MM-DD'
    date_to: str | None = None
    q: list[str] = field(default_factory=list)
    include: dict[str, list[str]] = field(default_factory=dict)  # column -> allowed values
    blanks: dict[str, str] = field(default_factory=dict)  # column -> "blank" | "filled"

    def describe(self, ds: Dataset) -> list[tuple[str, str]]:
        out: list[tuple[str, str]] = []
        if self.date_col and (self.date_from or self.date_to):
            out.append((f"Date range ({ds.label(self.date_col, self.date_col)})",
                        f"{self.date_from or '…'} to {self.date_to or '…'}"))
        if self.q:
            out.append(("Search", ", ".join(self.q)))
        for key, values in self.include.items():
            if values:
                out.append((ds.label(key, key), ", ".join(v or BLANK_LABEL for v in values)))
        for key, mode in self.blanks.items():
            out.append((ds.label(key, key), "is blank" if mode == "blank" else "has a value"))
        return out


def search_tokens(q: str | None) -> list[str]:
    return [t.lower() for t in re.split(r"[\s,;]+", q or "") if t]


def cat_value(value: Any) -> str:
    """Category value as filter/group text ('' = blank)."""
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


# --- filtering -------------------------------------------------------------------

def apply_filters(ds: Dataset, scope: Scope) -> list[dict[str, Any]]:
    search_keys = [c["key"] for c in ds.columns
                   if c["role"] != "hidden" and (c["type"] == "text" or c["role"] == "id")]
    date_from = scope.date_from or ""
    date_to = (scope.date_to + "T99") if scope.date_to else ""
    include = {k: set(v) for k, v in scope.include.items() if v}

    def keep(row: dict[str, Any]) -> bool:
        if scope.date_col and (date_from or date_to):
            value = row.get(scope.date_col)
            if not value or (date_from and value < date_from) or (date_to and value > date_to):
                return False
        if scope.q:
            haystack = " ".join(str(row.get(k) or "") for k in search_keys).lower()
            if not any(token in haystack for token in scope.q):
                return False
        for key, allowed in include.items():
            if cat_value(row.get(key)) not in allowed:
                return False
        for key, mode in scope.blanks.items():
            empty = row.get(key) in (None, "")
            if (mode == "blank") != empty:
                return False
        return True

    return [r for r in ds.rows if keep(r)]


# --- counting helpers ----------------------------------------------------------------

def _entities(rows: Iterable[dict[str, Any]], key: str | None) -> list[dict[str, Any]]:
    """First row per distinct key value; rows without a key value count on their own."""
    if not key:
        return list(rows)
    seen: set[Any] = set()
    out = []
    for row in rows:
        value = row.get(key)
        if value in (None, ""):
            out.append(row)
        elif value not in seen:
            seen.add(value)
            out.append(row)
    return out


def _distinct(rows: Iterable[dict[str, Any]], key: str) -> int:
    return len({r.get(key) for r in rows if r.get(key) not in (None, "")})


def _units(ds: Dataset, rows: list[dict[str, Any]]) -> int:
    key = ds.config.get("count_key")
    return _distinct(rows, key) if key else len(rows)


def _measure_sums(ds: Dataset, rows: list[dict[str, Any]]) -> dict[str, float]:
    entities = _entities(rows, ds.config.get("measure_key"))
    sums = {}
    for col in ds.by_role("measure"):
        total = sum(v for r in entities if isinstance(v := r.get(col["key"]), (int, float)))
        sums[col["key"]] = round(total, 3)
    return sums


def _to_dt(value: Any) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def metrics(ds: Dataset) -> list[dict[str, str]]:
    """Metrics a chart can plot, in the order the UI offers them."""
    unit_key = ds.config.get("count_key")
    out = [{"key": M_UNITS, "label": f"{ds.label(unit_key)} (distinct)" if unit_key else "Rows"}]
    entity_key = ds.config.get("measure_key")
    if entity_key and entity_key != unit_key:
        out.append({"key": M_ENTITIES, "label": f"{ds.label(entity_key)} (distinct)"})
    if unit_key:
        out.append({"key": M_ROWS, "label": "Rows"})
    out += [{"key": c["key"], "label": f"Sum of {c['label']}"} for c in ds.by_role("measure")]
    return out


def _values(ds: Dataset, rows: list[dict[str, Any]]) -> dict[str, float]:
    values: dict[str, float] = {M_UNITS: _units(ds, rows), M_ROWS: len(rows)}
    if ds.config.get("measure_key"):
        values[M_ENTITIES] = _distinct(rows, ds.config["measure_key"])
    values.update(_measure_sums(ds, rows))
    return values


# --- KPIs ----------------------------------------------------------------------------------

def lead_times(ds: Dataset, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    entities = _entities(rows, ds.config.get("measure_key"))
    out = []
    for pair in ds.config.get("lead_times") or []:
        gaps = []
        for row in entities:
            start, end = _to_dt(row.get(pair["start"])), _to_dt(row.get(pair["end"]))
            if start and end:
                gaps.append((end - start).total_seconds() / 86400)
        out.append({**pair, "avg_days": round(sum(gaps) / len(gaps), 2) if gaps else None,
                    "count": len(gaps)})
    return out


def milestones(ds: Dataset, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """For each timeline date column: how many units already have that date."""
    unit_key = ds.config.get("count_key")
    out = []
    for key in ds.config.get("date_series") or []:
        done = [r for r in rows if r.get(key)]
        out.append({"key": key, "label": ds.label(key, key),
                    "filled": _distinct(done, unit_key) if unit_key else len(done),
                    "total": _units(ds, rows)})
    return out


def kpis(ds: Dataset, rows: list[dict[str, Any]]) -> dict[str, Any]:
    entity_key = ds.config.get("measure_key")
    entities = _entities(rows, entity_key)
    measures = []
    sums = _measure_sums(ds, rows)
    for col in ds.by_role("measure"):
        measures.append({"key": col["key"], "label": col["label"], "sum": sums[col["key"]],
                         "per_entity": round(sums[col["key"]] / len(entities), 3) if entities else None})
    date_key = ds.config.get("date_filter")
    dates = sorted(r[date_key] for r in rows if date_key and r.get(date_key))
    return {
        "rows": len(rows),
        "metrics": metrics(ds),
        "values": _values(ds, rows),
        "measures": measures,
        "lead_times": lead_times(ds, rows),
        "milestones": milestones(ds, rows),
        "date_range": {"key": date_key, "label": ds.label(date_key), "min": dates[0][:10], "max": dates[-1][:10]}
        if dates else None,
    }


# --- breakdowns -------------------------------------------------------------------------------

def group_by(ds: Dataset, rows: list[dict[str, Any]], key: str, top: int = TOP_GROUPS) -> dict[str, Any]:
    groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        groups[cat_value(row.get(key))].append(row)
    items = [{"label": label or BLANK_LABEL, "value": label, "values": _values(ds, members)}
             for label, members in groups.items()]
    items.sort(key=lambda g: (-g["values"][M_UNITS], -g["values"][M_ROWS], g["label"]))
    if len(items) > top:
        rest_labels = {g["value"] for g in items[top - 1:]}
        rest_rows = [r for r in rows if cat_value(r.get(key)) in rest_labels]
        items = items[:top - 1] + [{"label": f"Other ({len(rest_labels)} values)", "value": None,
                                    "values": _values(ds, rest_rows)}]
    return {"key": key, "label": ds.label(key, key), "distinct": len(groups), "items": items}


def _bucket_start(day: date, bucket: str) -> date:
    if bucket == "week":
        return day - timedelta(days=day.weekday())
    if bucket == "month":
        return day.replace(day=1)
    return day


def _next(day: date, bucket: str) -> date:
    if bucket == "week":
        return day + timedelta(days=7)
    if bucket == "month":
        return (day.replace(day=28) + timedelta(days=4)).replace(day=1)
    return day + timedelta(days=1)


def timeline(ds: Dataset, rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Units per day/week/month for each timeline date column."""
    keys = ds.config.get("date_series") or []
    unit_key = ds.config.get("count_key")
    days = sorted({r[k][:10] for r in rows for k in keys if r.get(k)})
    series = [{"key": k, "label": ds.label(k, k)} for k in keys]
    if not days:
        return {"bucket": "day", "series": series, "points": []}
    first, last = date.fromisoformat(days[0]), date.fromisoformat(days[-1])
    span = (last - first).days
    bucket = "day" if span <= 62 else "week" if span <= 400 else "month"

    members: dict[str, dict[date, set[Any]]] = {k: defaultdict(set) for k in keys}
    for row in rows:
        ident = row.get(unit_key) if unit_key else None
        ident = ident if ident not in (None, "") else ("row", row.get("_file"), row.get("_row"))
        for k in keys:
            if row.get(k):
                members[k][_bucket_start(date.fromisoformat(row[k][:10]), bucket)].add(ident)
    points = []
    cursor = _bucket_start(first, bucket)
    while cursor <= last:
        point: dict[str, Any] = {"date": cursor.isoformat()}
        for k in keys:
            point[k] = len(members[k].get(cursor, ()))
        points.append(point)
        cursor = _next(cursor, bucket)
    return {"bucket": bucket, "series": series, "points": points}


def summary(ds: Dataset, rows: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "kpis": kpis(ds, rows),
        "groups": [group_by(ds, rows, c["key"]) for c in ds.by_role("category")],
        "timeline": timeline(ds, rows),
    }


# --- schema / sorting ---------------------------------------------------------------------

def schema(ds: Dataset) -> list[dict[str, Any]]:
    """Columns plus what the filter UI needs (category values, date/number ranges)."""
    out = []
    for col in ds.columns:
        info = dict(col)
        present = [r.get(col["key"]) for r in ds.rows if r.get(col["key"]) not in (None, "")]
        if col["role"] == "category":
            values = sorted({cat_value(v) for v in present})
            if len(present) < len(ds.rows):
                values.append("")
            info["values"] = values[:500]
        if col["type"] in ("date", "number") and present:
            low, high = min(present), max(present)
            info["min"], info["max"] = (low[:10], high[:10]) if col["type"] == "date" else (low, high)
        out.append(info)
    return out


def sort_rows(rows: list[dict[str, Any]], key: str | None, desc: bool) -> list[dict[str, Any]]:
    if not key:
        return rows
    present = [r for r in rows if r.get(key) not in (None, "")]
    missing = [r for r in rows if r.get(key) in (None, "")]
    present.sort(key=lambda r: (0, r[key], "") if isinstance(r[key], (int, float)) else (1, 0, str(r[key])),
                 reverse=desc)
    return present + missing  # blanks always last
