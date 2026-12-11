import io

from openpyxl import load_workbook

from conftest import API, login, make_sales_workbook


def upload(client, content, name="shipments.xlsx", sheet=None):
    params = {"sheet": sheet} if sheet else None
    return client.post(f"{API}/files", params=params,
                       files={"file": (name, content, "application/octet-stream")})


def make_user(admin, username="staff", password="Staff12345", role="user"):
    r = admin.post(f"{API}/users", json={"username": username, "password": password, "role": role})
    assert r.status_code == 201, r.text
    return r.json()


# --- auth -------------------------------------------------------------------

def test_api_requires_login(client):
    assert client.get(f"{API}/auth/me").status_code == 401
    assert client.get(f"{API}/files").status_code == 401
    assert client.post(f"{API}/data/summary", json={}).status_code == 401


def test_login_logout(client):
    assert login(client, password="wrong").status_code == 401
    r = login(client)
    assert r.status_code == 200 and r.json()["role"] == "admin"
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "path=/yusen" in cookie
    assert client.get(f"{API}/auth/me").json()["username"] == "admin"
    assert client.post(f"{API}/auth/logout").status_code == 204
    assert client.get(f"{API}/auth/me").status_code == 401


def test_login_throttle(client):
    for _ in range(5):
        assert login(client, password="nope").status_code == 401
    assert login(client).status_code == 429


def test_change_password(admin):
    r = admin.post(f"{API}/auth/change-password",
                   json={"current_password": "Admin12345", "new_password": "short"})
    assert r.status_code == 400
    r = admin.post(f"{API}/auth/change-password",
                   json={"current_password": "Admin12345", "new_password": "NewPass123"})
    assert r.status_code == 204
    admin.post(f"{API}/auth/logout")
    assert login(admin, password="Admin12345").status_code == 401
    assert login(admin, password="NewPass123").status_code == 200


# --- users ------------------------------------------------------------------

def test_user_management(admin):
    staff = make_user(admin)
    assert admin.post(f"{API}/users", json={"username": "STAFF", "password": "Staff12345"}).status_code == 409
    assert admin.post(f"{API}/users", json={"username": "weak", "password": "12345678"}).status_code == 400

    me = admin.get(f"{API}/auth/me").json()
    assert admin.patch(f"{API}/users/{me['id']}", json={"is_active": False}).status_code == 400
    assert admin.delete(f"{API}/users/{me['id']}").status_code == 400

    admin.post(f"{API}/auth/logout")
    assert login(admin, "staff", "Staff12345").status_code == 200
    assert admin.get(f"{API}/users").status_code == 403
    admin.post(f"{API}/auth/logout")

    login(admin)
    assert admin.patch(f"{API}/users/{staff['id']}", json={"is_active": False}).status_code == 200
    admin.post(f"{API}/auth/logout")
    assert login(admin, "staff", "Staff12345").status_code == 401


# --- files ------------------------------------------------------------------

def test_upload_validation(admin):
    assert upload(admin, b"hello", "notes.txt").status_code == 400
    assert upload(admin, b"hello", "fake.xlsx").status_code == 400
    assert upload(admin, b"PK\x03\x04junk", "broken.xlsx").status_code == 422
    assert upload(admin, b"PK\x03\x04" + b"0" * (3 * 1024 * 1024), "big.xlsx").status_code == 413
    assert upload(admin, make_sales_workbook(), "s.xlsx", sheet="Notes").status_code == 422


def test_shipment_upload_query_export_delete(admin, sample_xlsx, settings):
    r = upload(admin, sample_xlsx)
    assert r.status_code == 201, r.text
    info = r.json()
    assert info["row_count"] == 5 and info["skipped_rows"] == 1 and info["can_edit"]
    assert info["config"]["profile"] == "shipment"
    assert any("ACME LINE." in w for w in info["warnings"])

    sch = admin.post(f"{API}/data/schema", json={}).json()       # default = newest file
    assert sch["file_ids"] == [info["id"]]
    origin = next(c for c in sch["columns"] if c["key"] == "origin port")
    assert origin["values"] == ["Chittagong", "Haiphong", "Semarang"]
    ata = next(c for c in sch["columns"] if c["key"] == "ata")
    assert (ata["min"], ata["max"]) == ("2026-09-01", "2026-09-07")

    s = admin.post(f"{API}/data/summary", json={}).json()
    assert s["kpis"]["values"]["__units"] == 4 and s["kpis"]["values"]["__entities"] == 4

    body = {"include": {"origin port": ["Chittagong", "Semarang"]}, "sort": "job no", "order": "desc"}
    rows = admin.post(f"{API}/data/rows", json=body).json()
    assert rows["total"] == 3 and [r["job no"] for r in rows["rows"]] == ["J-D", "J-C", "J-B"]
    assert rows["rows"][0]["_file_name"] == "shipments"

    assert admin.post(f"{API}/data/rows", json={"sort": "nope"}).status_code == 400
    assert admin.post(f"{API}/data/rows", json={"include": {"nope": ["x"]}}).status_code == 400

    x = admin.post(f"{API}/data/export", json={"blanks": {"delivery date": "filled"}})
    assert x.status_code == 200 and "attachment" in x.headers["content-disposition"]
    wb = load_workbook(io.BytesIO(x.content))
    assert wb.sheetnames[0] == "Summary" and wb.sheetnames[-1] == "Detail" and "Timeline" in wb.sheetnames
    assert wb["Detail"].max_row == 1 + 3

    c = admin.post(f"{API}/data/export", json={"format": "csv", "q": "J-A"})
    assert c.content.startswith("﻿".encode()) and c.content.decode("utf-8-sig").count("\n") == 3

    d = admin.get(f"{API}/files/{info['id']}/download")
    assert d.status_code == 200 and d.content == sample_xlsx

    assert admin.patch(f"{API}/files/{info['id']}", json={"display_name": "Sep 2026"}).json()["display_name"] == "Sep 2026"

    assert admin.delete(f"{API}/files/{info['id']}").status_code == 204
    assert admin.get(f"{API}/files").json() == []
    assert admin.post(f"{API}/data/summary", json={"file_ids": [info["id"]]}).status_code == 404
    assert list(settings.upload_dir.iterdir()) == []


def test_any_workbook_settings_and_sheet_switch(admin):
    info = upload(admin, make_sales_workbook(), "sales.xlsx").json()
    assert info["sheet_name"] == "Orders" and info["sheet_names"] == ["Notes", "Orders"]
    assert info["config"]["profile"] is None

    # Make "Customer" the counting unit and hide a column.
    r = admin.put(f"{API}/files/{info['id']}/settings", json={
        "columns": [{"key": "remark (2)", "role": "hidden"}, {"key": "amount", "label": "Amount (THB)"}],
        "config": {"count_key": "customer", "lead_times": [{"start": "order date", "end": "order date"}]},
    })
    assert r.status_code == 200, r.text
    assert r.json()["config"]["count_key"] == "customer"
    s = admin.post(f"{API}/data/summary", json={}).json()
    assert s["kpis"]["values"]["__units"] == 3            # Acme, Beta, Gamma
    metrics = {m["key"]: m["label"] for m in s["kpis"]["metrics"]}
    assert metrics["amount"] == "Sum of Amount (THB)"

    bad = admin.put(f"{API}/files/{info['id']}/settings", json={"columns": [{"key": "amount", "role": "date"}]})
    assert bad.status_code == 400

    x = admin.post(f"{API}/data/export", json={})
    detail = load_workbook(io.BytesIO(x.content))["Detail"]
    assert [c.value for c in detail[1]][:6] == ["Order Date", "Customer", "Region", "SKU", "Qty", "Amount (THB)"]
    assert "Remark (2)" not in [c.value for c in detail[1]]

    # Switching to a sheet without a table is refused and keeps the data.
    assert admin.patch(f"{API}/files/{info['id']}", json={"sheet_name": "Notes"}).status_code == 422
    assert admin.post(f"{API}/data/summary", json={}).json()["kpis"]["rows"] == 5

    reset = admin.post(f"{API}/files/{info['id']}/settings/reset").json()
    assert reset["config"]["count_key"] is None


def test_combining_files_of_the_same_template(admin, sample_xlsx):
    a = upload(admin, sample_xlsx, "aug.xlsx").json()["id"]
    b = upload(admin, sample_xlsx, "sep.xlsx").json()["id"]
    s = admin.post(f"{API}/data/summary", json={"file_ids": [a, b]}).json()
    assert s["kpis"]["rows"] == 10
    assert s["kpis"]["values"]["__units"] == 4            # same containers, counted once


def test_only_owner_or_admin_can_change_a_file(admin, sample_xlsx):
    make_user(admin, "alice", "Alice12345")
    make_user(admin, "bob", "Bob1234567")
    admin.post(f"{API}/auth/logout")

    login(admin, "alice", "Alice12345")
    file_id = upload(admin, sample_xlsx).json()["id"]
    assert admin.put(f"{API}/files/{file_id}/sharing", json={"visibility": "everyone"}).status_code == 200
    admin.post(f"{API}/auth/logout")

    login(admin, "bob", "Bob1234567")
    assert admin.get(f"{API}/files").json()[0]["can_edit"] is False
    assert admin.post(f"{API}/data/summary", json={}).json()["kpis"]["rows"] == 5   # can read
    assert admin.delete(f"{API}/files/{file_id}").status_code == 403                # cannot delete
    assert admin.put(f"{API}/files/{file_id}/settings", json={}).status_code == 403
    admin.post(f"{API}/auth/logout")

    login(admin)
    assert admin.delete(f"{API}/files/{file_id}").status_code == 204


# --- frontend serving ---------------------------------------------------------

def test_fonts_served_with_font_type(client, settings):
    (settings.static_dir / "assets" / "f.woff2").write_bytes(b"wOF2")
    r = client.get("/yusen/assets/f.woff2")
    assert r.status_code == 200 and r.headers["content-type"] == "font/woff2"


def test_spa_routes(client):
    assert client.get("/yusen", follow_redirects=False).headers["location"] == "/yusen/"
    assert "<title>app</title>" in client.get("/yusen/").text
    assert "<title>app</title>" in client.get("/yusen/files").text           # client-side route
    asset = client.get("/yusen/assets/app.js")
    assert asset.status_code == 200 and "immutable" in asset.headers["cache-control"]
    assert client.get("/yusen/api/nope").status_code == 404
    sneaky = client.get("/yusen/..%2F..%2Fdata%2Fapp.db")                     # traversal -> index.html
    assert sneaky.text.startswith("<!doctype html>")
    assert client.get("/yusen/").headers["x-frame-options"] == "DENY"
