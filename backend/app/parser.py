"""Read any Excel sheet into typed columns and JSON-ready rows.

Nothing here knows the shipment template. The parser:
1. picks a sheet (the largest one unless the caller names one),
2. finds the header row (the first row that is mostly text labels),
3. infers each column's type (date / number / text) and role
   (date, category, measure, id, text, hidden),
4. converts values, merges spelling variants in category columns and
   reports every fix as a warning.

Values are stored JSON-ready: dates as 'YYYY-MM-DDTHH:MM:SS' strings (sortable
as text), numbers as int/float, everything else as str.
"""

from __future__ import annotations

import math
import re
import zipfile
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time
from io import BytesIO
from typing import Any

from openpyxl import load_workbook

MAX_ROWS = 200_000
HEADER_SCAN_ROWS = 30
EXCEL_ERRORS = {"#N/A", "#REF!", "#VALUE!", "#DIV/0!", "#NAME?", "#NULL!", "#NUM!", "N/A"}

ROLES_BY_TYPE = {
    "date": ("date", "hidden"),
    "number": ("measure", "category", "id", "hidden"),
    "text": ("category", "id", "text", "hidden"),
}

_DT_RE = re.compile(r"\d{4}-\d{1,2}-\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?|\d{1,2}/\d{1,2}/\d{4}(?: \d{1,2}:\d{2}(?::\d{2})?)?")
_DT_FORMATS = ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M",
               "%Y-%m-%d", "%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%d/%m/%Y")
_NUM_RE = re.compile(r"^[-+]?\d{1,3}(,\d{3})*(\.\d+)?$|^[-+]?\d+(\.\d+)?$")
_TOTAL_RE = re.compile(r"^(grand\s*)?total\b|^sum\b|^รวม", re.I)

ID_HINT = re.compile(r"\b(no|number|id|code|ref|invoice|inv|po|job|seal|ctnr|awb|bl|booking|order|sku|serial)\b|เลข|รหัส", re.I)
CATEGORY_HINT = re.compile(r"size|type|status|port|place|carrier|origin|destination|country|mode|reason|category|group|branch|customer|vendor|supplier|สถานะ|ประเภท|ท่า", re.I)
MEASURE_HINT = re.compile(r"qty|quantity|amount|total|cbm|weight|kg|carton|price|cost|volume|value|pcs|pieces|teu|pallet|จำนวน|ยอด|ราคา|น้ำหนัก", re.I)


class ParseError(ValueError):
    pass


@dataclass
class ParsedTable:
    sheet_name: str
    sheet_names: list[str]
    header_row: int
    columns: list[dict[str, Any]]
    rows: list[dict[str, Any]]  # {"_row": excel row number, <column key>: value, ...}
    skipped_rows: int = 0
    warnings: list[str] = field(default_factory=list)


# --- value helpers ------------------------------------------------------------

def _clean(value: Any) -> Any:
    if isinstance(value, str):
        value = re.sub(r"\s+", " ", value).strip()
        if not value or value.upper() in EXCEL_ERRORS:
            return None
    return value


def _parse_dt_text(text: str) -> datetime | None:
    for fmt in _DT_FORMATS:
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            continue
    return None


def as_datetime(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value.replace(tzinfo=None)
    if isinstance(value, date):
        return datetime.combine(value, time())
    if isinstance(value, str) and _DT_RE.fullmatch(value):
        return _parse_dt_text(value)
    return None


def as_number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return None if isinstance(value, float) and math.isnan(value) else float(value)
    if isinstance(value, str) and _NUM_RE.match(value):
        return float(value.replace(",", ""))
    return None


def _yyyymmdd(value: Any) -> datetime | None:
    number = as_number(value)
    if number is None or not number.is_integer() or not 19000101 <= number <= 21001231:
        return None
    try:
        return datetime.strptime(str(int(number)), "%Y%m%d")
    except ValueError:
        return None


def _iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%S")


def _num_out(number: float) -> int | float:
    return int(number) if number.is_integer() and abs(number) < 2**53 else number


def _text_out(value: Any) -> str:
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, datetime):
        return _iso(value).replace("T00:00:00", "")
    if isinstance(value, time):
        return value.strftime("%H:%M")
    return str(value)


def _is_label(value: Any) -> bool:
    return isinstance(value, str) and as_number(value) is None and as_datetime(value) is None


# --- structure detection --------------------------------------------------------

def _find_header(rows: list[list[Any]]) -> int | None:
    sample = rows[:HEADER_SCAN_ROWS]
    width = max((sum(v is not None for v in r) for r in sample), default=0)
    if width < 2:
        return None
    for i, row in enumerate(sample):
        values = [v for v in row if v is not None]
        labels = [v for v in values if _is_label(v)]
        if len(labels) >= max(2, math.ceil(width * 0.5)) and len(labels) >= 0.8 * len(values):
            following = rows[i + 1:i + 21]
            if any(sum(v is not None for v in r) >= 2 for r in following):
                return i
    return None


def _column_letter(index: int) -> str:
    letters = ""
    index += 1
    while index:
        index, rem = divmod(index - 1, 26)
        letters = chr(65 + rem) + letters
    return letters


def _unique_key(label: str, used: set[str]) -> str:
    base = re.sub(r"\s+", " ", label).strip().lower() or "column"
    key, n = base, 2
    while key in used:
        key, n = f"{base} ({n})", n + 1
    used.add(key)
    return key


def _infer_type(label: str, values: list[Any]) -> str:
    present = [v for v in values if v is not None]
    if not present:
        return "text"
    n = len(present)
    if sum(1 for v in present if as_datetime(v)) >= 0.9 * n:
        return "date"
    if sum(1 for v in present if isinstance(v, str) and len(_DT_RE.findall(v)) == 2) >= 0.8 * n:
        return "date_pair"
    if sum(1 for v in present if as_number(v) is not None) >= 0.9 * n:
        if "date" in label.lower() and all(_yyyymmdd(v) for v in present):
            return "yyyymmdd"
        return "number"
    return "text"


def infer_role(label: str, col_type: str, values: list[Any]) -> str:
    present = [v for v in values if v is not None]
    if not present:
        return "hidden"
    if col_type == "date":
        return "date"
    n = len(present)
    distinct = len(set(present))
    if col_type == "number":
        if MEASURE_HINT.search(label):
            return "measure"
        integer = all(float(v).is_integer() for v in present)
        if ID_HINT.search(label) and distinct > 0.5 * n and distinct > 10:
            return "id"
        if integer and distinct <= 10 and (n < 50 or distinct <= 0.2 * n):
            return "category"
        return "measure"
    if CATEGORY_HINT.search(label) and distinct <= 50:
        return "category"
    if ID_HINT.search(label):
        return "id"
    if distinct <= 30 and (n < 50 or distinct <= 0.3 * n):
        return "category"
    if sum(len(str(v)) for v in present) / n > 60:
        return "text"
    return "id"


def _category_key(text: str) -> str:
    return re.sub(r"[\s.,;:]+$", "", text).upper()


def _unify_categories(rows: list[dict[str, Any]], columns: list[dict[str, Any]], warnings: list[str]) -> None:
    """Merge spelling variants ('ACME LINE.' vs 'acme line') into the most common form."""
    for col in columns:
        if col["role"] != "category" or col["type"] != "text":
            continue
        key = col["key"]
        variants: dict[str, Counter[str]] = defaultdict(Counter)
        for row in rows:
            if row.get(key):
                variants[_category_key(row[key])][row[key]] += 1
        for counter in variants.values():
            if len(counter) < 2:
                continue
            canonical = counter.most_common(1)[0][0]
            for variant, count in counter.items():
                if variant == canonical:
                    continue
                for row in rows:
                    if row.get(key) == variant:
                        row[key] = canonical
                warnings.append(f"{col['label']}: merged '{variant}' into '{canonical}' ({count} rows)")


def _ranges(numbers: list[int]) -> str:
    spans: list[list[int]] = []
    for n in sorted(numbers):
        if spans and n == spans[-1][1] + 1:
            spans[-1][1] = n
        else:
            spans.append([n, n])
    parts = [str(a) if a == b else f"{a}-{b}" for a, b in spans]
    return ", ".join(parts[:20]) + (" …" if len(parts) > 20 else "")


# --- entry points ---------------------------------------------------------------

MAX_UNPACKED_BYTES = 200 * 1024 * 1024  # an .xlsx is a zip; refuse "zip bombs"
MAX_ZIP_MEMBERS = 5000


def _check_archive(content: bytes) -> None:
    try:
        members = zipfile.ZipFile(BytesIO(content)).infolist()
    except zipfile.BadZipFile as exc:
        raise ParseError("Cannot open the file: it must be an Excel workbook (.xlsx)") from exc
    # Declared sizes are binding: zipfile stops at the declared size and fails the CRC.
    if len(members) > MAX_ZIP_MEMBERS or sum(m.file_size for m in members) > MAX_UNPACKED_BYTES:
        raise ParseError("The workbook is too large to import once unpacked")


def _open(content: bytes):
    _check_archive(content)
    try:
        return load_workbook(BytesIO(content), read_only=True, data_only=True)
    except Exception as exc:  # openpyxl raises many exception types for bad input
        raise ParseError("Cannot open the file: it must be an Excel workbook (.xlsx)") from exc


def _read(ws) -> list[list[Any]]:
    rows: list[list[Any]] = []
    for row in ws.iter_rows(values_only=True):
        rows.append([_clean(v) for v in row])
        if len(rows) > MAX_ROWS:
            raise ParseError(f"Sheet '{ws.title}' has more than {MAX_ROWS:,} rows")
    while rows and all(v is None for v in rows[-1]):
        rows.pop()
    return rows


def parse_workbook(content: bytes, sheet: str | None = None) -> ParsedTable:
    wb = _open(content)
    try:
        names = wb.sheetnames
        if sheet is not None:
            if sheet not in names:
                raise ParseError(f"Sheet '{sheet}' not found")
            order = [sheet]
        else:
            # Largest sheet first: real data usually beats notes/cover sheets.
            sizes = {ws.title: (ws.max_row or 0) * (ws.max_column or 0) for ws in wb.worksheets}
            order = sorted(names, key=lambda n: -sizes[n])
        for name in order:
            rows = _read(wb[name])
            header = _find_header(rows)
            if header is not None:
                return _build(name, names, rows, header)
    finally:
        wb.close()
    raise ParseError("No data table found: a sheet needs a header row (column names) and at least one data row")


def _build(sheet_name: str, sheet_names: list[str], rows: list[list[Any]], header: int) -> ParsedTable:
    warnings: list[str] = []
    header_cells = rows[header]
    body = rows[header + 1:]
    width = max(len(header_cells), max((len(r) for r in body), default=0))

    def cell(r: list[Any], i: int) -> Any:
        return r[i] if i < len(r) else None

    # Columns: keep those with a header or with any data.
    indices = [i for i in range(width)
               if cell(header_cells, i) is not None or any(cell(r, i) is not None for r in body)]
    labels = {i: (_text_out(cell(header_cells, i)) if cell(header_cells, i) is not None
                  else f"Column {_column_letter(i)}") for i in indices}

    kept: list[tuple[int, list[Any]]] = []
    skipped: list[int] = []
    min_cells = min(3, len(indices))
    for offset, r in enumerate(body):
        values = [cell(r, i) for i in indices]
        filled = [v for v in values if v is not None]
        if not filled:
            continue
        excel_row = header + 2 + offset
        if len(filled) < min_cells or (isinstance(filled[0], str) and _TOTAL_RE.match(filled[0])):
            skipped.append(excel_row)
            continue
        kept.append((excel_row, values))
    if not kept:
        raise ParseError(f"Sheet '{sheet_name}' has no data below the header row")

    used: set[str] = set()
    columns: list[dict[str, Any]] = []
    converters: list[tuple[int, list[tuple[str, Any]]]] = []  # position -> [(key, fn)]
    for pos, i in enumerate(indices):
        label = labels[i]
        values = [vals[pos] for _, vals in kept]
        col_type = _infer_type(label, values)
        if col_type == "date_pair":
            outputs = []
            for part, pick in (("first", min), ("last", max)):
                key = _unique_key(f"{label} ({part})", used)
                columns.append({"key": key, "label": f"{label} ({part})", "type": "date", "role": "date"})
                outputs.append((key, lambda v, pick=pick: _pair(v, pick)))
            converters.append((pos, outputs))
            warnings.append(f"{label}: two dates in one cell, split into (first) and (last)")
            continue
        key = _unique_key(label, used)
        if key != re.sub(r"\s+", " ", label).strip().lower():
            warnings.append(f"Duplicate column name '{label}': stored as '{key}'")
        final_type = "date" if col_type in ("date", "yyyymmdd") else col_type
        fn = {"date": _to_date, "yyyymmdd": _to_yyyymmdd, "number": _to_number, "text": _to_text}[col_type]
        columns.append({"key": key, "label": label, "type": final_type, "role": "text"})
        converters.append((pos, [(key, fn)]))

    out_rows: list[dict[str, Any]] = []
    bad: Counter[str] = Counter()
    for excel_row, values in kept:
        row: dict[str, Any] = {"_row": excel_row}
        for pos, outputs in converters:
            raw = values[pos]
            for key, fn in outputs:
                converted = fn(raw) if raw is not None else None
                if raw is not None and converted is None:
                    bad[key] += 1
                row[key] = converted
        out_rows.append(row)

    by_key = {c["key"]: c for c in columns}
    for col in columns:
        values = [r[col["key"]] for r in out_rows]
        col["role"] = infer_role(col["label"], col["type"], values)
    for key, count in bad.items():
        warnings.append(f"{by_key[key]['label']}: {count} values did not match the column type (stored as blank)")
    if skipped:
        warnings.insert(0, f"Skipped {len(skipped)} non-data rows (too few values, or a totals row): row {_ranges(skipped)}")

    _unify_categories(out_rows, columns, warnings)
    return ParsedTable(sheet_name, sheet_names, header + 1, columns, out_rows, len(skipped), warnings)


def _to_date(value: Any) -> str | None:
    dt = as_datetime(value)
    return _iso(dt) if dt else None


def _to_yyyymmdd(value: Any) -> str | None:
    dt = _yyyymmdd(value)
    return _iso(dt) if dt else None


def _pair(value: Any, pick) -> str | None:
    if isinstance(value, (datetime, date)):
        return _to_date(value)
    stamps = [_parse_dt_text(m) for m in _DT_RE.findall(str(value))]
    stamps = [s for s in stamps if s]
    return _iso(pick(stamps)) if stamps else None


def _to_number(value: Any) -> int | float | None:
    number = as_number(value)
    return None if number is None else _num_out(number)


def _to_text(value: Any) -> str | None:
    return _text_out(value)
