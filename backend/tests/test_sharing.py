"""Files are private to the uploader and admins until the uploader shares them."""

from __future__ import annotations

import sqlite3

from fastapi.testclient import TestClient

from app.main import create_app
from conftest import API, login


def _user(admin: TestClient, username: str) -> int:
    r = admin.post(f"{API}/users", json={"username": username, "password": f"{username.title()}12345"})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _as(app, username: str) -> TestClient:
    c = TestClient(app)
    assert login(c, username, f"{username.title()}12345").status_code == 200
    return c


def _setup(admin: TestClient, sample_xlsx: bytes):
    ids = {name: _user(admin, name) for name in ("alice", "bob", "carol")}
    alice = _as(admin.app, "alice")
    file_id = alice.post(f"{API}/files", files={"file": ("a.xlsx", sample_xlsx)}).json()["id"]
    return alice, _as(admin.app, "bob"), _as(admin.app, "carol"), file_id, ids


def _can_see(c: TestClient, file_id: int) -> bool:
    listed = any(f["id"] == file_id for f in c.get(f"{API}/files").json())
    data = c.post(f"{API}/data/summary", json={"file_ids": [file_id]}).status_code
    download = c.get(f"{API}/files/{file_id}/download").status_code
    export = c.post(f"{API}/data/export", json={"file_ids": [file_id], "format": "csv"}).status_code
    assert {data, download, export} <= {200, 404}
    assert len({listed, data == 200, download == 200, export == 200}) == 1, "all paths must agree"
    return listed


def test_new_files_are_private(admin, sample_xlsx):
    alice, bob, _carol, file_id, _ = _setup(admin, sample_xlsx)
    assert alice.get(f"{API}/files").json()[0]["visibility"] == "private"
    assert _can_see(alice, file_id)
    assert _can_see(admin, file_id)            # admins see everything
    assert not _can_see(bob, file_id)
    # the default dataset (no file_ids) never falls back to someone else's file
    assert bob.post(f"{API}/data/summary", json={}).json()["kpis"]["rows"] == 0
    # changing it looks exactly like a missing file
    assert bob.delete(f"{API}/files/{file_id}").status_code == 404
    assert bob.put(f"{API}/files/{file_id}/sharing", json={"visibility": "everyone"}).status_code == 404


def test_share_with_chosen_users(admin, sample_xlsx):
    alice, bob, carol, file_id, ids = _setup(admin, sample_xlsx)
    r = alice.put(f"{API}/files/{file_id}/sharing", json={"visibility": "users", "user_ids": [ids["bob"]]})
    assert r.status_code == 200 and r.json()["shared_with"] == [ids["bob"]]
    assert _can_see(bob, file_id)
    assert not _can_see(carol, file_id)
    # a viewer cannot edit, re-share or see the share list
    assert bob.get(f"{API}/files").json()[0]["shared_with"] == []
    assert bob.put(f"{API}/files/{file_id}/sharing", json={"visibility": "everyone"}).status_code == 403
    assert bob.delete(f"{API}/files/{file_id}").status_code == 403
    # unsharing takes effect at once
    alice.put(f"{API}/files/{file_id}/sharing", json={"visibility": "private"})
    assert not _can_see(bob, file_id)


def test_share_with_everyone_and_admin_override(admin, sample_xlsx):
    alice, bob, carol, file_id, _ = _setup(admin, sample_xlsx)
    assert alice.put(f"{API}/files/{file_id}/sharing", json={"visibility": "everyone"}).status_code == 200
    assert _can_see(bob, file_id) and _can_see(carol, file_id)
    assert admin.put(f"{API}/files/{file_id}/sharing", json={"visibility": "private"}).status_code == 200
    assert not _can_see(bob, file_id)


def test_mixed_selection_with_a_hidden_file_is_refused(admin, sample_xlsx):
    alice, bob, _carol, hidden, _ = _setup(admin, sample_xlsx)
    own = bob.post(f"{API}/files", files={"file": ("b.xlsx", sample_xlsx)}).json()["id"]
    assert bob.post(f"{API}/data/summary", json={"file_ids": [own, hidden]}).status_code == 404
    assert bob.post(f"{API}/data/summary", json={"file_ids": [own]}).status_code == 200


def test_share_list_rejects_unknown_users(admin, sample_xlsx):
    alice, *_rest, file_id, _ids = _setup(admin, sample_xlsx)
    r = alice.put(f"{API}/files/{file_id}/sharing", json={"visibility": "users", "user_ids": [9999]})
    assert r.status_code == 400


def test_user_directory_lists_active_users_for_everyone(admin, sample_xlsx):
    _alice, bob, *_rest, ids = _setup(admin, sample_xlsx)
    admin.patch(f"{API}/users/{ids['carol']}", json={"is_active": False})
    names = [u["username"] for u in bob.get(f"{API}/users/directory").json()]
    assert "alice" in names and "carol" not in names
    assert set(bob.get(f"{API}/users/directory").json()[0]) == {"id", "username", "display_name"}


def test_deleting_a_user_removes_their_shares(admin, sample_xlsx):
    alice, _bob, _carol, file_id, ids = _setup(admin, sample_xlsx)
    alice.put(f"{API}/files/{file_id}/sharing", json={"visibility": "users", "user_ids": [ids["bob"], ids["carol"]]})
    assert admin.delete(f"{API}/users/{ids['bob']}").status_code == 204
    assert alice.get(f"{API}/files").json()[0]["shared_with"] == [ids["carol"]]


def test_old_database_is_upgraded_to_private(settings, sample_xlsx):
    app = create_app(settings)
    admin = TestClient(app)
    login(admin)
    admin.post(f"{API}/files", files={"file": ("a.xlsx", sample_xlsx)})
    con = sqlite3.connect(settings.data_dir / "app.db")
    con.execute("ALTER TABLE files DROP COLUMN visibility")  # database from before sharing existed
    con.commit()
    con.close()
    admin = TestClient(create_app(settings))
    login(admin)
    assert admin.get(f"{API}/files").json()[0]["visibility"] == "private"
