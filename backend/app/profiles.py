"""Dataset configuration: generic defaults for any sheet, plus known-template presets.

A config says how to read the numbers:
- count_key:   the column whose distinct values are "the thing being counted"
               (e.g. container no.). None = count rows.
- measure_key: measures are repeated on every row of this key and are summed
               once per distinct value (e.g. cartons per job). None = per row.
- date_filter: default column for the date-range filter.
- date_series: date columns drawn on the timeline (max 4).
- lead_times:  pairs of date columns to average the gap between.

Presets only pick defaults by matching header text; every value can be
changed per file in the UI, and files that match no preset still work.
"""

from __future__ import annotations

import re
from typing import Any

MAX_SERIES = 4


def _find(columns: list[dict[str, Any]], pattern: str, role: str | None = None) -> str | None:
    rx = re.compile(pattern, re.I)
    for col in columns:
        if rx.search(col["label"]) and (role is None or col["role"] == role):
            return col["key"]
    return None


def generic_config(columns: list[dict[str, Any]]) -> dict[str, Any]:
    dates = [c["key"] for c in columns if c["role"] == "date"]
    return {
        "profile": None,
        "count_key": None,
        "measure_key": None,
        "date_filter": dates[0] if dates else None,
        "date_series": dates[:MAX_SERIES],
        "lead_times": [],
    }


def _shipment(columns: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Import-shipment layout: one row per container line of a job."""
    job = _find(columns, r"^job")
    container = _find(columns, r"^(ctnr|container)\s*(no\.?|number)$")
    ata = _find(columns, r"^ata\b", "date") or _find(columns, r"^eta\b", "date")
    if not (job and container and ata):
        return None
    customs = _find(columns, r"^customs\s*rele", "date")
    delivery = _find(columns, r"^delivery\s*date", "date")
    doc_first = _find(columns, r"^shipping\s*document\s*receive.*\(first\)", "date")
    doc_done = _find(columns, r"^shipping\s*document\s*complete", "date")

    pairs = [(ata, customs, "ATA → Customs release"),
             (doc_first, doc_done, "Doc received → Doc complete"),
             (customs, delivery, "Customs release → Delivery"),
             (ata, delivery, "ATA → Delivery")]
    return {
        "profile": "shipment",
        "count_key": container,
        "measure_key": job,
        "date_filter": ata,
        "date_series": [k for k in (ata, customs, delivery) if k],
        "lead_times": [{"start": s, "end": e, "label": label} for s, e, label in pairs if s and e],
    }


PRESETS = (_shipment,)


def default_config(columns: list[dict[str, Any]]) -> dict[str, Any]:
    for preset in PRESETS:
        config = preset(columns)
        if config:
            return config
    return generic_config(columns)


def validate_config(config: dict[str, Any], columns: list[dict[str, Any]]) -> dict[str, Any]:
    """Drop references to columns that do not exist or have the wrong role."""
    by_key = {c["key"]: c for c in columns}
    dates = {k for k, c in by_key.items() if c["role"] == "date"}
    visible = {k for k, c in by_key.items() if c["role"] != "hidden"}

    def ok(key: Any, allowed: set[str]) -> str | None:
        return key if isinstance(key, str) and key in allowed else None

    return {
        "profile": config.get("profile"),
        "count_key": ok(config.get("count_key"), visible),
        "measure_key": ok(config.get("measure_key"), visible),
        "date_filter": ok(config.get("date_filter"), dates),
        "date_series": [k for k in config.get("date_series") or [] if k in dates][:MAX_SERIES],
        "lead_times": [
            {"start": p["start"], "end": p["end"],
             "label": str(p.get("label") or f"{by_key[p['start']]['label']} → {by_key[p['end']]['label']}")[:80]}
            for p in config.get("lead_times") or []
            if isinstance(p, dict) and p.get("start") in dates and p.get("end") in dates
        ][:8],
    }
