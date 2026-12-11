"""Excel and CSV report builders for any dataset."""

from __future__ import annotations

import csv
import io
import re
from datetime import date, datetime
from typing import Any

from openpyxl import Workbook
from openpyxl.chart import BarChart, LineChart, Reference
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

from . import analytics
from .analytics import Dataset, Scope

MAX_GROUP_SHEETS = 10
SERIES_COLORS = ("257DE0", "F47230", "00B894", "F2A600")

BRAND = "1F3A5F"
HEADER_FILL = PatternFill("solid", fgColor=BRAND)
HEADER_FONT = Font(bold=True, color="FFFFFF")
TITLE_FONT = Font(bold=True, size=16, color=BRAND)
SUBTLE_FONT = Font(color="666666")
THIN = Side(style="thin", color="D9D9D9")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)


def _style_header(ws: Worksheet, row: int, first_col: int, last_col: int) -> None:
    for col in range(first_col, last_col + 1):
        cell = ws.cell(row=row, column=col)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        cell.border = BOX


def _write_table(ws: Worksheet, top: int, headers: list[str], rows: list[list[Any]],
                 formats: list[str | None] | None = None) -> tuple[int, int]:
    for i, h in enumerate(headers, start=1):
        ws.cell(row=top, column=i, value=h)
    _style_header(ws, top, 1, len(headers))
    for r, values in enumerate(rows, start=top + 1):
        for i, value in enumerate(values, start=1):
            cell = ws.cell(row=r, column=i, value=value)
            cell.border = BOX
            if formats and formats[i - 1]:
                cell.number_format = formats[i - 1]
    return top + 1, top + len(rows)


def _autosize(ws: Worksheet, max_width: int = 45) -> None:
    widths: dict[int, int] = {}
    for row in ws.iter_rows():
        for cell in row:
            if cell.value is None:
                continue
            text = cell.value.strftime("%d/%m/%Y %H:%M") if isinstance(cell.value, (datetime, date)) else str(cell.value)
            widths[cell.column] = max(widths.get(cell.column, 0), len(text))
    for col, width in widths.items():
        ws.column_dimensions[get_column_letter(col)].width = max(8, min(max_width, width + 2))


_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")
_PLAIN_NUMBER = re.compile(r"[+-]?\d[\d,]*(\.\d+)?")


def _neutralize_formulas(wb: Workbook) -> None:
    """Keep every cell as data: uploaded text such as '=HYPERLINK(...)' must not
    become a live formula in someone else's Excel (CSV/formula injection)."""
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for cell in row:
                if cell.data_type == "f":
                    cell.data_type = "s"


def _csv_safe(value: Any) -> Any:
    if isinstance(value, str) and value.startswith(_FORMULA_START) and not _PLAIN_NUMBER.fullmatch(value):
        return "'" + value
    return value


def _sheet_title(wb: Workbook, title: str) -> str:
    base = re.sub(r"[\[\]:*?/\\]", " ", title).strip()[:31] or "Sheet"
    name, n = base, 2
    while name in wb.sheetnames:
        suffix = f" ({n})"
        name, n = base[:31 - len(suffix)] + suffix, n + 1
    return name


def _excel_value(col: dict[str, Any], value: Any) -> Any:
    if col["type"] == "date" and isinstance(value, str):
        try:
            return datetime.fromisoformat(value)
        except ValueError:
            return value
    return value


def _date_format(rows: list[dict[str, Any]], key: str) -> str:
    has_time = any(isinstance(v := r.get(key), str) and not v.endswith("T00:00:00") for r in rows)
    return "dd/mm/yyyy hh:mm" if has_time else "dd/mm/yyyy"


def _days(value: float | None) -> str:
    return "-" if value is None else f"{value:.2f} days"


def build_excel(ds: Dataset, rows: list[dict[str, Any]], scope: Scope, files: list[str],
                generated_by: str) -> bytes:
    data = analytics.summary(ds, rows)
    k = data["kpis"]
    metric_labels = {m["key"]: m["label"] for m in k["metrics"]}
    wb = Workbook()

    # --- Summary --------------------------------------------------------------
    ws = wb.active
    ws.title = "Summary"
    ws["A1"] = "Data Report"
    ws["A1"].font = TITLE_FONT
    ws["A2"] = f"Generated {datetime.now():%d/%m/%Y %H:%M} by {generated_by}"
    ws["A3"] = "Source files: " + (", ".join(files) or "-")
    for ref in ("A2", "A3"):
        ws[ref].font = SUBTLE_FONT

    row = 5
    ws.cell(row=row, column=1, value="Filters").font = Font(bold=True)
    for label, value in scope.describe(ds) or [("Filters", "None (all data)")]:
        row += 1
        ws.cell(row=row, column=1, value=label)
        ws.cell(row=row, column=2, value=value)

    kpi_rows: list[list[Any]] = [[m["label"], k["values"].get(m["key"])] for m in k["metrics"]
                                 if m["key"] in (analytics.M_UNITS, analytics.M_ENTITIES, analytics.M_ROWS)]
    if ds.config.get("measure_key"):
        note = f" (counted once per {ds.label(ds.config['measure_key'])})"
    else:
        note = ""
    kpi_rows += [[f"Sum of {m['label']}{note}", m["sum"]] for m in k["measures"]]
    kpi_rows += [[f"Average {lt['label']}", _days(lt["avg_days"])] for lt in k["lead_times"]]
    kpi_rows += [[f"With {m['label']}", f"{m['filled']:,} / {m['total']:,}"] for m in k["milestones"]]
    if k["date_range"]:
        dr = k["date_range"]
        kpi_rows.append([f"{dr['label']} range", f"{dr['min']} to {dr['max']}"])
    first, last = _write_table(ws, row + 2, ["KPI", "Value"], kpi_rows)
    for r in range(first, last + 1):
        cell = ws.cell(row=r, column=2)
        if isinstance(cell.value, (int, float)):
            cell.number_format = "#,##0.###"
    _autosize(ws, max_width=60)

    # --- One sheet per category column, with a native bar chart -----------------
    metric_keys = [m["key"] for m in k["metrics"]]
    for group in [g for g in data["groups"] if g["distinct"] > 1][:MAX_GROUP_SHEETS]:
        gws = wb.create_sheet(_sheet_title(wb, f"By {group['label']}"))
        gws["A1"] = f"By {group['label']}"
        gws["A1"].font = TITLE_FONT
        table = [[g["label"]] + [g["values"].get(m) for m in metric_keys] for g in group["items"]]
        first, last = _write_table(gws, 3, [group["label"]] + [metric_labels[m] for m in metric_keys],
                                   table, [None] + ["#,##0.###"] * len(metric_keys))
        _autosize(gws)
        chart = BarChart()
        chart.type = "bar"
        chart.title = f"{metric_labels[analytics.M_UNITS]} by {group['label']}"
        chart.legend = None
        chart.add_data(Reference(gws, min_col=2, min_row=3, max_row=last), titles_from_data=True)
        chart.set_categories(Reference(gws, min_col=1, min_row=first, max_row=last))
        chart.x_axis.scaling.orientation = "maxMin"  # largest on top
        chart.series[0].graphicalProperties.solidFill = SERIES_COLORS[0]
        chart.height, chart.width = max(6, 0.9 * len(table) + 3), 16
        gws.add_chart(chart, f"{get_column_letter(len(metric_keys) + 3)}3")

    # --- Timeline -------------------------------------------------------------
    tl = data["timeline"]
    if tl["points"]:
        tws = wb.create_sheet(_sheet_title(wb, "Timeline"))
        unit = metric_labels[analytics.M_UNITS]
        per = {"day": "day", "week": "week", "month": "month"}[tl["bucket"]]
        tws["A1"] = f"{unit} per {per}"
        tws["A1"].font = TITLE_FONT
        table = [[date.fromisoformat(p["date"])] + [p[s["key"]] for s in tl["series"]] for p in tl["points"]]
        first, last = _write_table(tws, 3, ["Date"] + [s["label"] for s in tl["series"]], table,
                                   ["dd/mm/yyyy"] + ["0"] * len(tl["series"]))
        _autosize(tws)
        tws.column_dimensions["A"].width = 13
        chart = LineChart()
        chart.title = unit
        chart.add_data(Reference(tws, min_col=2, max_col=1 + len(tl["series"]), min_row=3, max_row=last),
                       titles_from_data=True)
        chart.set_categories(Reference(tws, min_col=1, min_row=first, max_row=last))
        chart.x_axis.number_format = "dd/mm"
        chart.height, chart.width = 9, 22
        for series, color in zip(chart.series, SERIES_COLORS):
            series.graphicalProperties.line.solidFill = color
            series.graphicalProperties.line.width = 22000
            series.smooth = False
        tws.add_chart(chart, f"{get_column_letter(len(tl['series']) + 3)}3")

    # --- Detail ------------------------------------------------------------------
    xws = wb.create_sheet("Detail")
    visible = [c for c in ds.columns if c["role"] != "hidden"]
    formats = [(_date_format(rows, c["key"]) if c["type"] == "date"
                else "#,##0.###" if c["type"] == "number" else None) for c in visible]
    detail = [[_excel_value(c, r.get(c["key"])) for c in visible] for r in rows]
    _write_table(xws, 1, [c["label"] for c in visible], detail, formats)
    xws.freeze_panes = "B2"
    if detail:
        xws.auto_filter.ref = f"A1:{get_column_letter(len(visible))}{len(detail) + 1}"
    _autosize(xws, max_width=30)
    xws.row_dimensions[1].height = 32

    _neutralize_formulas(wb)
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def build_csv(ds: Dataset, rows: list[dict[str, Any]]) -> bytes:
    visible = [c for c in ds.columns if c["role"] != "hidden"]
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([_csv_safe(c["label"]) for c in visible])
    for r in rows:
        out = []
        for c in visible:
            value = r.get(c["key"])
            if c["type"] == "date" and isinstance(value, str):
                value = value.replace("T", " ").removesuffix(" 00:00:00")
            out.append("" if value is None else _csv_safe(value))
        writer.writerow(out)
    return ("﻿" + buffer.getvalue()).encode("utf-8")  # BOM so Excel reads Thai
