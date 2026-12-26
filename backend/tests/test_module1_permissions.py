"""Module 1 permission fixes: each screen's own permission, and billing records kept to their school."""
from __future__ import annotations

from types import SimpleNamespace

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import pytest

from app.middleware.auth import get_authenticated_actor_context, get_authenticated_user
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import UserRole
from app.routes import attendance, billing, bulk_action_requests, question_bank

SCHOOL_A = "11111111-1111-1111-1111-111111111111"
SCHOOL_B = "22222222-2222-2222-2222-222222222222"


def _user(permissions: str, role_key: str = "teacher"):
    return SimpleNamespace(role=UserRole.VIEWER, role_key=role_key, permissions=permissions, user_type="staff", metadata={})


def _client(router, user, actor=None):
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_authenticated_user] = lambda: user
    app.dependency_overrides[get_tenant_context] = lambda: TenantContext(school_id=SCHOOL_A)
    app.dependency_overrides[get_authenticated_actor_context] = lambda: actor or {"profile_id": "me", "school_id": SCHOOL_A, "role": "teacher"}
    return TestClient(app)


def _reached(*_a, **_k):
    raise HTTPException(status_code=418, detail="reached the handler")


# ---------------------------------------------------------------- attendance

def test_attendance_part_opens_only_its_own_screens(monkeypatch):
    monkeypatch.setattr(attendance, "get_supabase_attendance_overview", _reached)
    student_only = _client(attendance.router, _user("attendance.student"))
    assert student_only.get("/api/attendance/overview").status_code == 403
    assert student_only.get("/api/attendance/staff-records").status_code == 403
    assert student_only.get("/api/attendance/reports/data", params={"report_type": "student_summary"}).status_code == 403

    overview = _client(attendance.router, _user("attendance.overview"))
    assert overview.get("/api/attendance/overview").status_code == 418


def test_attendance_module_permission_still_opens_every_screen(monkeypatch):
    monkeypatch.setattr(attendance, "get_supabase_attendance_overview", _reached)
    teacher = _client(attendance.router, _user("attendance"))
    assert teacher.get("/api/attendance/overview").status_code == 418
    assert teacher.get("/api/attendance/holidays").status_code == 418


def test_staff_tab_may_read_approved_leaves(monkeypatch):
    monkeypatch.setattr(attendance, "list_supabase_attendance_leaves", _reached)
    staff = _client(attendance.router, _user("attendance.staff"))
    assert staff.get("/api/attendance/leaves").status_code == 418


# ---------------------------------------------------------------- question bank

def test_students_cannot_open_the_question_bank(monkeypatch):
    monkeypatch.setattr(question_bank.qb_service, "list_tags", _reached)
    student = _client(question_bank.router, _user("online_tests.attempt", role_key="student"))
    assert student.get("/api/question-bank/tags").status_code == 403
    assert student.post("/api/question-bank/tags", json={"name": "x", "slug": "x"}).status_code == 403


def test_test_managers_open_the_bank_and_offline_exam_managers_only_read_it(monkeypatch):
    monkeypatch.setattr(question_bank.qb_service, "list_tags", _reached)
    monkeypatch.setattr(question_bank.qb_service, "create_tag", _reached, raising=False)
    manager = _client(question_bank.router, _user("online_tests.manage"))
    assert manager.get("/api/question-bank/tags").status_code == 418

    offline = _client(question_bank.router, _user("offline_exams.manage"))
    assert offline.get("/api/question-bank/tags").status_code == 418
    assert offline.post("/api/question-bank/tags", json={"name": "x", "slug": "x"}).status_code == 403


# ---------------------------------------------------------------- billing

class _FakeRepo:
    def __init__(self, records):
        self.records = records

    def get_invoice(self, invoice_id):
        return self.records.get(invoice_id)

    def get_order(self, order_id):
        return self.records.get(order_id)


@pytest.fixture()
def accountant():
    return _client(billing.router, _user("edupay.payments,edupay.revenue", role_key="staff"))


def test_invoice_of_another_school_is_not_found(monkeypatch, accountant):
    repo = _FakeRepo({"inv-a": {"id": "inv-a", "school_id": SCHOOL_A}, "inv-b": {"id": "inv-b", "school_id": SCHOOL_B}})
    monkeypatch.setattr(billing, "payment_service", SimpleNamespace(repository=repo))
    assert accountant.get("/api/billing/invoices/inv-a").json()["data"]["id"] == "inv-a"
    assert accountant.get("/api/billing/invoices/inv-b").status_code == 404


def test_order_of_another_school_cannot_be_cancelled_or_verified(monkeypatch, accountant):
    service = SimpleNamespace(
        repository=_FakeRepo({"ord-b": {"id": "ord-b", "school_id": SCHOOL_B}}),
        cancel_payment=_reached,
        verify_payment=_reached,
    )
    monkeypatch.setattr(billing, "payment_service", service)
    assert accountant.post("/api/billing/orders/ord-b/cancel", json={}).status_code == 404
    verify = {"order_id": "ord-b", "provider_order_id": "x", "provider_payment_id": "y"}
    assert accountant.post("/api/billing/orders/verify", json=verify).status_code == 404


def test_order_is_always_for_the_callers_own_school(monkeypatch):
    seen: dict = {}

    def fake_create(payload, **_k):
        seen.update(payload)
        return {"order_id": "o1"}

    monkeypatch.setattr(billing, "payment_service", SimpleNamespace(create_order=fake_create))
    client = _client(billing.router, _user("edupay.commerce", role_key="staff"))
    client.post(
        "/api/billing/orders",
        json={"purchase_type": "external_student_subscription", "school_id": SCHOOL_B, "profile_id": "someone-else", "external_plan_key": "basic", "amount": 50},
    )
    assert seen["school_id"] == SCHOOL_A
    assert seen["profile_id"] == "me"


# ---------------------------------------------------------------- bulk action requests

def test_bulk_requests_list_shows_only_my_own_unless_super_admin(monkeypatch):
    rows = [
        {"id": "r1", "requested_by_profile_id": "me"},
        {"id": "r2", "requested_by_profile_id": "other"},
    ]
    base = {"school_id": SCHOOL_A, "module_name": "attendance", "action_type": "delete_all", "requested_role": "teacher", "status": "pending"}
    rows = [{**base, **row} for row in rows]
    monkeypatch.setattr(bulk_action_requests, "list_bulk_action_requests", lambda *a, **k: [dict(r) for r in rows])

    teacher = _client(bulk_action_requests.router, _user("attendance"))
    assert [r["id"] for r in teacher.get("/api/bulk-action-requests").json()] == ["r1"]

    admin = _client(bulk_action_requests.router, _user("", role_key="platform_admin"))
    assert [r["id"] for r in admin.get("/api/bulk-action-requests").json()] == ["r1", "r2"]


# ---------------------------------------------------------------- dashboard metrics

def test_dashboard_metrics_need_an_admin_office_permission():
    from app.main import app

    route = next(r for r in app.routes if getattr(r, "path", "") == "/api/dashboard/metrics")
    keys: set[str] = set()
    for dep in route.dependant.dependencies:
        closure = getattr(dep.call, "__closure__", None) or ()
        for cell in closure:
            value = cell.cell_contents
            if isinstance(value, list) and all(isinstance(v, str) for v in value):
                keys.update(value)
    assert "admin_office" in keys
    assert "attendance" not in keys
