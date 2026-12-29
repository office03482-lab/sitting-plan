"""External exam connections: platform admin only, key kept secret, each school on its own."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
from fastapi import HTTPException

from app.services import exam_reports, school_integrations as si


class _Query:
    def __init__(self, store: "_Store", table: str):
        self.store = store
        self.table = table
        self.filters: dict[str, Any] = {}
        self.op = "select"
        self.values: Any = None

    def select(self, *_a, **_k):
        self.op = "select"
        return self

    def insert(self, values):
        self.op = "insert"
        self.values = values
        return self

    def update(self, values):
        self.op = "update"
        self.values = values
        return self

    def eq(self, key, value):
        self.filters[key] = value
        return self

    def limit(self, *_a):
        return self

    def execute(self):
        rows = self.store.tables.setdefault(self.table, [])
        if self.op == "insert":
            rows.append(dict(self.values))
            matched = [self.values]
        else:
            matched = [row for row in rows if all(row.get(k) == v for k, v in self.filters.items())]
            if self.op == "update":
                for row in matched:
                    row.update(self.values)

        class _R:
            data = [dict(row) for row in matched]

        return _R()


class _Store:
    def __init__(self):
        self.tables: dict[str, list[dict[str, Any]]] = {
            "schools": [{"id": "A"}, {"id": "B"}],
            "school_integrations": [],
            "audit_logs": [],
        }

    def table(self, name):
        return _Query(self, name)


@pytest.fixture
def store(monkeypatch):
    s = _Store()
    monkeypatch.setattr(si, "_client", lambda: s)
    monkeypatch.setattr(si.settings, "integration_secret_key", "test-secret-for-integrations")
    return s


KEY = "qb_live_abcdefghijklmnop1234"


def test_new_school_has_both_connections_switched_off(store):
    items = si.list_integrations("A")
    assert [i["provider"] for i in items] == ["question_bank", "exam_test"]
    assert all(not i["enabled"] and not i["has_key"] for i in items)


def test_key_is_stored_encrypted_and_never_returned(store):
    view = si.update_integration("A", "question_bank", {"base_url": "qb.example.com", "api_key": KEY}, "admin")
    row = store.tables["school_integrations"][0]
    assert row["api_key_encrypted"] != KEY and KEY not in row["api_key_encrypted"]
    assert si.decrypt_key(row["api_key_encrypted"]) == KEY
    assert view["key_hint"] == "1234" and view["has_key"] is True
    assert KEY not in str(view)
    assert view["base_url"] == "https://qb.example.com"
    # Nothing about the key itself in the audit log.
    assert KEY not in str(store.tables["audit_logs"])


def test_cannot_switch_on_without_link_and_key(store):
    with pytest.raises(HTTPException) as err:
        si.update_integration("A", "exam_test", {"enabled": True}, "admin")
    assert err.value.status_code == 400
    si.update_integration("A", "exam_test", {"base_url": "https://exam.example.com", "api_key": KEY}, "admin")
    assert si.update_integration("A", "exam_test", {"enabled": True}, "admin")["enabled"] is True


def test_empty_key_keeps_saved_key_and_clear_key_removes_it(store):
    si.update_integration("A", "question_bank", {"base_url": "https://qb.example.com", "api_key": KEY, "enabled": True}, "admin")
    view = si.update_integration("A", "question_bank", {"base_url": "https://qb.example.com", "api_key": ""}, "admin")
    assert view["has_key"] is True
    # Switched on with a key: removing the key is refused until it is switched off.
    with pytest.raises(HTTPException):
        si.update_integration("A", "question_bank", {"clear_key": True}, "admin")
    view = si.update_integration("A", "question_bank", {"clear_key": True, "enabled": False}, "admin")
    assert view["has_key"] is False and view["enabled"] is False


def test_one_school_never_changes_another(store):
    si.update_integration("A", "question_bank", {"base_url": "https://qb.example.com", "api_key": KEY, "enabled": True}, "admin")
    assert all(not i["enabled"] and not i["has_key"] for i in si.list_integrations("B"))
    assert si.active_connection("B", "question_bank") is None
    assert si.active_connection("A", "question_bank")["api_key"] == KEY


def test_switched_off_connection_is_not_active(store):
    si.update_integration("A", "exam_test", {"base_url": "https://exam.example.com", "api_key": KEY}, "admin")
    assert si.active_connection("A", "exam_test") is None


@pytest.mark.parametrize(
    "link",
    ["javascript:alert(1)", "ftp://qb.example.com", "http://qb.example.com", "https://user:pw@qb.example.com", "https://qb.example.com/?x=1"],
)
def test_unsafe_links_are_refused(link):
    with pytest.raises(HTTPException):
        si.clean_base_url(link)


def test_local_http_link_is_allowed_for_testing():
    assert si.clean_base_url("http://localhost:8000/") == "http://localhost:8000"


def test_unknown_school_or_app_is_refused(store):
    with pytest.raises(HTTPException) as err:
        si.list_integrations("Z")
    assert err.value.status_code == 404
    with pytest.raises(HTTPException) as err:
        si.update_integration("A", "other_app", {}, "admin")
    assert err.value.status_code == 404


@pytest.mark.parametrize(
    ("code", "ok", "words"),
    [(200, True, "Connected"), (401, False, "did not accept the key"), (403, False, "switched this connection off"), (404, False, "does not have the Sitting Plan connection")],
)
def test_check_connection_saves_a_plain_answer(store, monkeypatch, code, ok, words):
    si.update_integration("A", "exam_test", {"base_url": "https://exam.example.com", "api_key": KEY}, "admin")
    seen: dict[str, Any] = {}

    def fake_get(url, headers, **_k):
        seen.update(url=url, headers=headers)
        return httpx.Response(code, json={}) if code == 200 else httpx.Response(code)

    monkeypatch.setattr(si.httpx, "get", fake_get)
    view = si.check_connection("A", "exam_test")
    assert seen["url"] == "https://exam.example.com/integrations/sitting-plan/status"
    assert seen["headers"]["X-Integration-Key"] == KEY
    assert view["last_check_ok"] is ok and words in view["last_check_message"]


def test_website_link_is_not_taken_for_the_api(store, monkeypatch):
    si.update_integration("A", "question_bank", {"base_url": "https://qb-site.example.com", "api_key": KEY}, "admin")
    monkeypatch.setattr(si.httpx, "get", lambda *a, **k: httpx.Response(200, html="<!doctype html><title>Question Bank</title>"))
    view = si.check_connection("A", "question_bank")
    assert view["last_check_ok"] is False and "website" in view["last_check_message"]


def test_check_connection_when_app_is_down(store, monkeypatch):
    si.update_integration("A", "question_bank", {"base_url": "https://qb.example.com", "api_key": KEY}, "admin")

    def boom(*_a, **_k):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(si.httpx, "get", boom)
    view = si.check_connection("A", "question_bank")
    assert view["last_check_ok"] is False and "Could not reach" in view["last_check_message"]


# ─── Exam Reports numbers ─────────────────────────────────────────────


def test_summary_of_results():
    rows = [
        {"score_obtained": 40, "max_score": 50, "percentage": 80, "metadata": {"passed": True}},
        {"score_obtained": 10, "max_score": 50, "percentage": None, "metadata": {"passed": False}},
    ]
    summary = exam_reports.summarize(rows)
    assert summary == {"students": 2, "average_percentage": 50.0, "highest_score": 40.0, "lowest_score": 10.0, "pass_rate": 50.0}


def test_summary_without_pass_marks_has_no_pass_rate():
    summary = exam_reports.summarize([{"score_obtained": 5, "max_score": 10, "percentage": 50, "metadata": {}}])
    assert summary["pass_rate"] is None


def test_summary_of_no_results():
    assert exam_reports.summarize([]) == {
        "students": 0, "average_percentage": None, "highest_score": None, "lowest_score": None, "pass_rate": None,
    }
