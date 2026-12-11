import io
from pathlib import Path

import pytest
from openpyxl import Workbook

from app import analytics
from app.parser import ParseError, parse_workbook
from app.profiles import default_config, validate_config
from conftest import make_sales_workbook, make_workbook

REAL_FILE = Path(__file__).resolve().parents[2] / "input" / "File for Test_Candidate.xlsx"


def dataset(content: bytes, sheet=None) -> analytics.Dataset:
    t = parse_workbook(content, sheet)
    return analytics.Dataset(t.columns, default_config(t.columns), [{**r, "_file": 1} for r in t.rows])


# --- generic parsing ------------------------------------------------------------

def test_any_workbook_is_detected():
    t = parse_workbook(make_sales_workbook())
    assert t.sheet_name == "Orders"            # largest sheet, not the notes sheet
    assert t.sheet_names == ["Notes", "Orders"]
    assert t.header_row == 3                   # title row + blank row skipped
    assert len(t.rows) == 5 and t.skipped_rows == 1  # the "Total" row
    ds = dataset(make_sales_workbook())
    by_label = {c["label"]: c for c in ds.columns}
    assert by_label["Order Date"]["role"] == "date"
    assert by_label["Amount"]["type"] == "number" and by_label["Amount"]["role"] == "measure"
    assert by_label["SKU"]["role"] == "id"
    assert by_label["Region"]["role"] == "category"
    assert [c["key"] for c in ds.columns if c["label"] == "Remark"] == ["remark", "remark (2)"]
    assert ds.rows[0]["amount"] == 1200.5                 # "1,200.50" text -> number
    assert ds.rows[4]["order date"] == "2026-03-30T00:00:00"  # date typed as text
    assert {r["region"] for r in ds.rows} == {"North", "South"}  # 'north.' merged
    assert any("north." in w for w in t.warnings)


def test_generic_config_and_summary():
    ds = dataset(make_sales_workbook())
    assert ds.config["profile"] is None
    assert ds.config["date_filter"] == "order date"
    s = analytics.summary(ds, ds.rows)
    assert s["kpis"]["values"]["__units"] == 5             # counts rows when no count key
    assert {m["key"]: m["sum"] for m in s["kpis"]["measures"]} == {"qty": 15, "amount": 5900.5}
    assert s["timeline"]["bucket"] == "week"               # Jan..Mar spans > 62 days
    region = next(g for g in s["groups"] if g["key"] == "region")
    assert [(i["label"], i["values"]["amount"]) for i in region["items"]] == [("North", 4000.5), ("South", 1900)]


def test_user_chosen_sheet_and_errors():
    assert parse_workbook(make_sales_workbook(), "Orders").sheet_name == "Orders"
    with pytest.raises(ParseError):
        parse_workbook(make_sales_workbook(), "Notes")     # no table there
    with pytest.raises(ParseError):
        parse_workbook(make_sales_workbook(), "Missing")
    with pytest.raises(ParseError):
        parse_workbook(b"PK\x03\x04 not a workbook")
    wb = Workbook()
    wb.active.append(["only one cell"])
    buf = io.BytesIO()
    wb.save(buf)
    with pytest.raises(ParseError):
        parse_workbook(buf.getvalue())


def test_validate_config_drops_bad_references():
    ds = dataset(make_sales_workbook())
    cfg = validate_config({"count_key": "nope", "date_series": ["order date", "amount"],
                           "lead_times": [{"start": "order date", "end": "order date"}]}, ds.columns)
    assert cfg["count_key"] is None
    assert cfg["date_series"] == ["order date"]
    assert cfg["lead_times"][0]["label"] == "Order Date → Order Date"


# --- shipment template preset -------------------------------------------------------

def test_shipment_template_preset(sample_xlsx):
    ds = dataset(sample_xlsx)
    cfg = ds.config
    assert cfg["profile"] == "shipment"
    assert cfg["count_key"] == "ctnr no." and cfg["measure_key"] == "job no"
    assert cfg["date_filter"] == "ata"
    assert len(cfg["lead_times"]) == 4
    by_label = {c["label"]: c for c in ds.columns}
    assert by_label["CTNR NO. Count"]["role"] == "category"
    assert by_label["Container Size"]["role"] == "category"
    assert "Shipping Document Received (วันที่รับเอกสาร) (first)" in by_label
    first = ds.rows[0]
    assert first["shipping document received (วันที่รับเอกสาร) (first)"] == "2026-08-18T19:04:32"
    assert first["shipping document received (วันที่รับเอกสาร) (last)"] == "2026-08-20T10:00:00"
    assert first["report date"] == "2026-09-13T00:00:00"   # 20260913 -> date
    assert {r["carrier name"] for r in ds.rows} == {"Maersk", "ACME LINE"}


def test_shipment_counting_rules(sample_xlsx):
    ds = dataset(sample_xlsx)
    k = analytics.kpis(ds, ds.rows)
    v = k["values"]
    assert (v["__rows"], v["__units"], v["__entities"]) == (5, 4, 4)  # CTNR003 shared by J-B/J-C
    assert v["cartons"] == 1000 + 300 + 200 + 500                      # once per job
    assert v["cbm"] == 50.5 + 10.0 + 0 + 25.0
    delivered = next(m for m in k["milestones"] if m["key"] == "delivery date")
    assert (delivered["filled"], delivered["total"]) == (3, 4)          # shared container delivered by J-C
    clearance = k["lead_times"][0]
    assert clearance["avg_days"] == 7.33 and clearance["count"] == 3     # per job: 8, 7, 7


def test_filters(sample_xlsx):
    ds = dataset(sample_xlsx)

    def count(**kw):
        return len(analytics.apply_filters(ds, analytics.Scope(**kw)))

    assert count() == 5
    assert count(date_col="ata", date_from="2026-09-04") == 3
    assert count(date_col="ata", date_from="2026-09-02", date_to="2026-09-05") == 2
    assert count(date_col="ata", date_to="2026-09-01") == 2                    # inclusive end day
    assert count(q=analytics.search_tokens("900000123")) == 2                  # number inside invoice
    assert count(q=analytics.search_tokens("inv-b-111-0\nCTNR004")) == 2
    assert count(include={"origin port": ["Chittagong"]}) == 2
    assert count(include={"declaration status": ["409"]}) == 3                 # numeric category
    assert count(include={"document issue reason": [""]}) == 4  # blank value
    assert count(blanks={"delivery date": "blank"}) == 2
    assert count(blanks={"customs release": "filled"},
                 include={"carrier name": ["ACME LINE"]}) == 2


def test_group_by_timeline_and_sort(sample_xlsx):
    ds = dataset(sample_xlsx)
    g = analytics.group_by(ds, ds.rows, "origin port")
    assert [i["label"] for i in g["items"]] == ["Haiphong", "Chittagong", "Semarang"]
    assert g["items"][1]["values"]["__units"] == 1 and g["items"][1]["values"]["cartons"] == 500

    tl = analytics.timeline(ds, ds.rows)
    assert tl["bucket"] == "day" and len(tl["points"]) == 12   # 1..12 Sep, gaps filled
    by_day = {p["date"]: p for p in tl["points"]}
    assert by_day["2026-09-01"]["ata"] == 2
    assert by_day["2026-09-11"]["customs release"] == 1

    out = analytics.sort_rows(ds.rows, "customs release", desc=True)
    assert out[-1].get("customs release") is None


def test_top_groups_fold_into_other():
    wb = Workbook()
    ws = wb.active
    ws.append(["Day", "Shop", "Sales Amount"])
    for i in range(40):
        ws.append([f"2026-01-{i % 28 + 1:02d}", f"Shop {i % 20}", 10])
    buf = io.BytesIO()
    wb.save(buf)
    ds = dataset(buf.getvalue())
    shop = next(c for c in ds.columns if c["key"] == "shop")
    shop["role"] = "category"
    g = analytics.group_by(ds, ds.rows, "shop")
    assert len(g["items"]) == analytics.TOP_GROUPS and g["items"][-1]["label"].startswith("Other")
    assert sum(i["values"]["__rows"] for i in g["items"]) == 40


@pytest.mark.skipif(not REAL_FILE.is_file(), reason="confidential sample file not present")
def test_real_file_reads_as_a_shipment_file():
    """Runs only where the confidential sample exists locally; it checks consistency,
    never the file's contents, so no figures from it are kept in this repository."""
    ds = dataset(REAL_FILE.read_bytes())
    assert ds.config["profile"] == "shipment"
    v = analytics.kpis(ds, ds.rows)["values"]
    assert 0 < v["__entities"] <= v["__units"] <= v["__rows"]
    assert all(v[m["key"]] > 0 for m in analytics.metrics(ds) if not m["key"].startswith("__"))
