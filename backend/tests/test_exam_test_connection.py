"""Exam Test connection: what goes out, what comes back, and this school only."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from fastapi import HTTPException
from starlette.requests import Request

from app.config import settings
from app.routes import exam_test as exam_test_route
from app.services import exam_reports, exam_test_connection as et


class _Q:
    def __init__(self, db: "_Db", table: str):
        self.db, self.table, self.filters, self.ins, self.op, self.values = db, table, [], {}, "select", None

    def select(self, *_a):
        return self

    def eq(self, key, value):
        self.filters.append((key, value))
        return self

    def in_(self, key, values):
        self.ins[key] = {str(v) for v in values}
        return self

    def order(self, *_a, **_k):
        return self

    def is_(self, *_a):
        return self

    def limit(self, *_a):
        return self

    def range(self, start, end):
        self._range = (start, end)
        return self

    def upsert(self, values, on_conflict=""):
        self.op, self.values, self.conflict = "upsert", values, on_conflict.split(",")
        return self

    def execute(self):
        rows = self.db.tables.setdefault(self.table, [])
        if self.op == "upsert":
            for value in self.values:
                key = tuple(value[k] for k in self.conflict)
                for row in rows:
                    if tuple(row.get(k) for k in self.conflict) == key:
                        row.update(value)
                        break
                else:
                    rows.append(dict(value, id=f"r{len(rows) + 1}"))

            class R:
                data: list = []
            return R()
        matched = [
            r for r in rows
            if all(r.get(k) == v for k, v in self.filters) and all(str(r.get(k)) in vs for k, vs in self.ins.items())
        ]
        start, end = getattr(self, "_range", (0, 10**9))

        class R:
            data = [dict(r) for r in matched[start:end + 1]]
        return R()


class _Db:
    def __init__(self):
        self.tables: dict[str, list[dict[str, Any]]] = {
            "schools": [{"id": "A", "school_code": "ACS-001"}, {"id": "B", "school_code": ""}],
            "batches": [
                {"id": "b1", "school_id": "A", "name": "11th Newton", "class_name": "11th", "academic_session": "2026-27", "is_active": True},
                {"id": "b9", "school_id": "B", "name": "Other school", "class_name": "9th", "academic_session": "", "is_active": True},
            ],
            "students": [
                {"id": "s1", "school_id": "A", "batch_id": "b1", "roll_number": "1023", "full_name": "Riya", "father_name": "R K", "phone": "9800000001", "is_active": True, "profile_id": "p1"},
                {"id": "s2", "school_id": "A", "batch_id": "b1", "roll_number": " ", "full_name": "No Roll", "is_active": True, "profile_id": "p2"},
                {"id": "s9", "school_id": "B", "batch_id": "b9", "roll_number": "1023", "full_name": "Other", "is_active": True, "profile_id": "p9"},
            ],
            "external_exam_results": [],
        }

    def table(self, name):
        return _Q(self, name)


@pytest.fixture
def setup(monkeypatch):
    db = _Db()
    monkeypatch.setattr(et, "_client", lambda: db)
    monkeypatch.setattr(exam_reports, "_client", lambda: db)
    monkeypatch.setattr(
        et.school_integrations,
        "active_connection",
        lambda school_id, provider: {"base_url": "https://exam.example", "api_key": "etk_x"} if school_id in ("A", "B") else None,
    )
    sent: list[tuple[str, str, Any]] = []
    answers: dict[str, Any] = {}

    def fake_call(connection, method, path, *, params=None, json=None):
        sent.append((method, path, json if json is not None else params))
        return answers.get(path, {})

    monkeypatch.setattr(et, "_call", fake_call)
    return db, sent, answers


def test_school_code_goes_out_cleaned_and_missing_code_is_refused(setup):
    assert et.school_code("A") == "ACS001"
    with pytest.raises(HTTPException) as err:
        et.school_code("B")
    assert err.value.status_code == 409


def test_sync_sends_this_schools_batch_and_students_and_reports_no_roll(setup):
    db, sent, answers = setup
    answers["/integrations/sitting-plan/students/sync"] = {"batches": {"created": 1}, "students": {"created": 1, "updated": 0, "skipped": []}}
    out = et.sync_students("A", ["b1"])
    method, path, body = sent[-1]
    assert (method, path) == ("POST", "/integrations/sitting-plan/students/sync")
    assert body["school_code"] == "ACS001"
    assert body["batches"] == [{"external_id": "b1", "name": "11th Newton", "class_name": "11th", "academic_session": "2026-27"}]
    assert [s["external_id"] for s in body["students"]] == ["s1"]
    assert body["students"][0]["mobile"] == "9800000001"
    assert out["students"]["skipped"] == [{"name": "No Roll", "reason": "No roll number"}]


def test_another_schools_batch_cannot_be_sent(setup):
    with pytest.raises(HTTPException) as err:
        et.sync_students("A", ["b9"])
    assert err.value.status_code == 404


def test_results_keep_only_this_schools_students_and_update_in_place(setup):
    db, _, answers = setup
    answers["/integrations/sitting-plan/results"] = [
        {"test_id": 7, "test_name": "Mock 1", "student_external_id": "s1", "marks_obtained": 8, "max_marks": 10, "percentage": 80},
        {"test_id": 7, "test_name": "Mock 1", "student_external_id": "s9", "marks_obtained": 9, "max_marks": 10, "percentage": 90},
    ]
    assert et.fetch_results("A")["results"] == 1
    answers["/integrations/sitting-plan/results"][0]["percentage"] = 85
    et.fetch_results("A")
    rows = db.tables["external_exam_results"]
    assert len(rows) == 1 and rows[0]["student_id"] == "s1" and rows[0]["percentage"] == 85


def test_exam_reports_show_exam_test_results_to_school_wide_viewers_only(setup):
    db, _, _ = setup
    db.tables["external_exam_results"] = [
        {"id": "r1", "school_id": "A", "provider": "exam_test", "external_test_id": "7", "test_name": "Mock 1", "test_date": "2026-12-01",
         "marks_obtained": 8, "max_marks": 10, "percentage": 80},
        {"id": "r2", "school_id": "B", "provider": "exam_test", "external_test_id": "7", "test_name": "Mock 1", "test_date": "2026-12-01",
         "marks_obtained": 2, "max_marks": 10, "percentage": 20},
    ]
    db.tables.update({"online_test_tests": [], "exam_exams": []})
    school_wide = exam_reports.list_exam_reports("A", lambda row: True, include_exam_test=True)
    assert [(i["source"], i["students"], i["average_percentage"]) for i in school_wide["items"]] == [("exam_test", 1, 80.0)]
    teacher = exam_reports.list_exam_reports("A", lambda row: True, include_exam_test=False)
    assert teacher["items"] == []


def test_student_sees_nothing_when_off_and_page_survives_errors(setup, monkeypatch):
    db, _, answers = setup
    monkeypatch.setattr(et.school_integrations, "active_connection", lambda school_id, provider: None)
    assert et.student_tests("A", "p1") == {"enabled": False, "tests": []}

    monkeypatch.setattr(et.school_integrations, "active_connection", lambda school_id, provider: {"base_url": "https://exam.example", "api_key": "k"})

    def boom(*_a, **_k):
        raise HTTPException(status_code=409, detail="Exam Test has switched the Sitting Plan connection off.")

    monkeypatch.setattr(et, "_call", boom)
    out = et.student_tests("A", "p1")
    assert out["tests"] == [] and "switched" in out["message"]


def test_login_link_must_be_a_safe_link(setup):
    db, sent, answers = setup
    answers["/integrations/sitting-plan/login-link"] = {"url": "https://exam.example/sitting-plan-login#ticket=abc"}
    assert et.login_link("A", "p1")["url"].startswith("https://")
    assert sent[-1][2] == {"school_code": "ACS001", "student_external_id": "s1"}
    answers["/integrations/sitting-plan/login-link"] = {"url": "javascript:alert(1)"}
    with pytest.raises(HTTPException):
        et.login_link("A", "p1")
    with pytest.raises(HTTPException) as err:
        et.login_link("A", "p-unknown")
    assert err.value.status_code == 403


def test_login_link_forwards_the_optional_return_page(setup):
    _, sent, answers = setup
    answers["/integrations/sitting-plan/login-link"] = {"url": "https://exam.example/sitting-plan-login#ticket=abc"}

    et.login_link("A", "p1", return_url="https://sitting-plan.example/online-tests")

    assert sent[-1][2] == {
        "school_code": "ACS001",
        "student_external_id": "s1",
        "return_url": "https://sitting-plan.example/online-tests",
    }


def test_open_link_returns_only_to_a_configured_sitting_plan_origin(monkeypatch):
    monkeypatch.setattr(settings, "cors_origins", ["https://sitting-plan-frontend.onrender.com"])
    sent = []
    monkeypatch.setattr(
        exam_test_route.exam_test,
        "login_link",
        lambda school_id, profile_id, return_url=None: sent.append((school_id, profile_id, return_url)) or {"url": "exam"},
    )

    def open_from(origin):
        request = Request({"type": "http", "headers": [(b"origin", origin.encode())]})
        return exam_test_route.api_open(
            request, SimpleNamespace(school_id="school-a"), {"profile_id": "profile-a"}, None
        )

    open_from("https://sitting-plan-frontend.onrender.com")
    open_from("https://attacker.example")

    assert sent == [
        ("school-a", "profile-a", "https://sitting-plan-frontend.onrender.com/online-tests"),
        ("school-a", "profile-a", None),
    ]


def test_clear_messages_from_exam_test():
    off = httpx.Response(403, json={"detail": {"code": "CONNECTION_OFF", "message": "x"}})
    assert "switched the Sitting Plan connection off" in et._refusal(off).detail
    assert "did not accept" in et._refusal(httpx.Response(401, json={"detail": "bad"})).detail


def test_refused_when_switched_off_here(setup, monkeypatch):
    monkeypatch.setattr(et.school_integrations, "active_connection", lambda school_id, provider: None)
    with pytest.raises(HTTPException) as err:
        et.list_tests("A")
    assert err.value.status_code == 409
