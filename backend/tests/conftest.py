from __future__ import annotations

import io
import os
import sys
from datetime import datetime
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
# Importing app.main builds a module-level app; point it at a throwaway dir.
os.environ.setdefault("DATA_DIR", str(Path(__file__).resolve().parent / ".tmp-data"))

from fastapi.testclient import TestClient  # noqa: E402
from openpyxl import Workbook  # noqa: E402

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

HEADERS = [
    "Job No", "ETA", "ATA", "Invoice No", "Origin Port", "Release Port", "Carrier Name",
    "CTNR NO.", "CTNR NO. Count", "Seal", "Container Size", "Cartons", "CBM", "Report Date",
    "DO Release", "Shipping Document Received (วันที่รับเอกสาร)",
    "Document Issue Reason",
    "Shipping Document Complete (เอกสารครบ)", "Declaration Status",
    "Customs Release", "Delivery Plan",
    "Import Release", "Delivery Date", "Delivery Place",
]

D = datetime


def _row(job, inv, ctnr, seq, size, cartons, cbm, *, origin="Haiphong", carrier="Maersk",
         ata=D(2026, 9, 1), release=D(2026, 9, 9), delivered=None, issue=None,
         doc_recv="2026-08-18 19:04:32 2026-08-20 10:00:00", doc_done=D(2026, 8, 25, 12, 0),
         port="TEST-B1"):
    return [job, ata, ata, inv, origin, port, carrier, ctnr, seq, "SEAL-" + ctnr, size, cartons, cbm,
            20260913, ata, doc_recv, issue, doc_done, 409 if delivered else None, release, release,
            release, delivered, "BKK-WH"]


SAMPLE_ROWS = [
    # Job A: 2 containers, cartons/CBM repeated on both rows (job totals).
    _row("J-A", "INV-A-900000123-0", "CTNR001", 1, "40H", 1000, 50.5, delivered=D(2026, 9, 10)),
    _row("J-A", "INV-A-900000123-0", "CTNR002", 1, "40H", 1000, 50.5, delivered=D(2026, 9, 10)),
    # Job B and Job C share one 20' container (CTNR NO. Count 1 and 2).
    _row("J-B", "INV-B-111-0", "CTNR003", 1, "20S", 300, 10.0, origin="Chittagong", carrier="ACME LINE",
         ata=D(2026, 9, 4), release=D(2026, 9, 11), issue="Revised Document", port="TEST-B5"),
    _row("J-C", "INV-C-222-0", "CTNR003", 2, "20S", 200, 0, origin="Chittagong", carrier="ACME LINE.",
         ata=D(2026, 9, 4), release=D(2026, 9, 11), delivered=D(2026, 9, 12), port="TEST-B5"),
    # Job D: not released yet.
    _row("J-D", "INV-D-333-0", "CTNR004", 1, "40S", 500, 25.0, origin="Semarang",
         ata=D(2026, 9, 7), release=None, doc_recv=D(2026, 8, 30, 8, 0)),
]


def make_workbook(rows=SAMPLE_ROWS, *, title_rows: int = 0, junk: bool = True) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "data"
    for i in range(title_rows):
        ws.append([f"Report title line {i + 1}"])
    ws.append(HEADERS)
    for r in rows:
        ws.append(r)
    if junk:
        ws.append([None] * 24)
        ws.append([None] * 5 + ["2q"] + [None] * 18)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def make_sales_workbook() -> bytes:
    """A workbook that has nothing to do with shipments."""
    wb = Workbook()
    notes = wb.active
    notes.title = "Notes"
    notes.append(["This workbook lists sales orders"])
    ws = wb.create_sheet("Orders")
    ws.append(["Monthly sales export"])          # title row above the header
    ws.append([])
    ws.append(["Order Date", "Customer", "Region", "SKU", "Qty", "Amount", "Remark", "Remark"])
    data = [
        (D(2026, 1, 5), "Acme", "North", "SKU-1", 3, "1,200.50", "rush", "a"),
        (D(2026, 1, 20), "Beta", "South", "SKU-2", 1, 300, None, None),
        (D(2026, 2, 3), "Acme", "North", "SKU-3", 5, 2000, None, None),
        (D(2026, 3, 15), "Gamma", "north.", "SKU-4", 2, 800, None, None),
        ("2026-03-30", "Beta", "South", "SKU-5", 4, 1600, None, None),
    ]
    for r in data:
        ws.append(list(r))
    ws.append(["Total", None, None, None, 15, 5900.5, None, None])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


@pytest.fixture
def sample_xlsx() -> bytes:
    return make_workbook()


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<!doctype html><title>app</title>")
    (static / "assets" / "app.js").write_text("console.log(1)")
    return Settings(
        base_path="/yusen",
        data_dir=tmp_path / "data",
        static_dir=static,
        session_ttl_hours=1,
        cookie_secure=False,
        admin_username="admin",
        admin_password="Admin12345",
        max_upload_mb=2,
    )


@pytest.fixture
def client(settings: Settings) -> TestClient:
    return TestClient(create_app(settings))


API = "/yusen/api"


def login(client: TestClient, username="admin", password="Admin12345"):
    return client.post(f"{API}/auth/login", json={"username": username, "password": password})


@pytest.fixture
def admin(client: TestClient) -> TestClient:
    assert login(client).status_code == 200
    return client
