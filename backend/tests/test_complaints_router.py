"""Complaints & Suggestions: router wiring, validation and authorization gates."""

from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.middleware.auth import get_authenticated_actor_context, get_authenticated_user
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import UserRole
from app.modules.complaints import router as complaints_router
from app.modules.complaints import service

SCHOOL = "11111111-1111-4111-8111-111111111111"
ADMIN = "22222222-2222-4222-8222-222222222222"
STUDENT = "44444444-4444-4444-8444-444444444444"


def _user(role_key, role=UserRole.VIEWER, name="Test User"):
    return SimpleNamespace(
        id=1,
        role=role,
        role_key=role_key,
        full_name=name,
        username=role_key,
        email=f"{role_key}@school.test",
        profile_id=None,
    )


def _actor(profile_id, name, role):
    return {
        "profile_id": profile_id,
        "name": name,
        "role": role,
        "email": f"{role}@school.test",
        "user_id": "1",
    }


def make_client(user, actor, school_id=SCHOOL):
    app = FastAPI()
    app.include_router(complaints_router.router)
    app.dependency_overrides[get_tenant_context] = lambda: TenantContext(school_id=school_id)
    app.dependency_overrides[get_authenticated_user] = lambda: user
    app.dependency_overrides[get_authenticated_actor_context] = lambda: actor
    return TestClient(app)


ADMIN_USER = _user("school_admin", UserRole.ADMIN, "Asha Admin")
ADMIN_ACTOR = _actor(ADMIN, "Asha Admin", "school_admin")
STUDENT_USER = _user("student", UserRole.VIEWER, "Sam Student")
STUDENT_ACTOR = _actor(STUDENT, "Sam Student", "student")


def test_router_exposes_expected_routes():
    routes = {(route.path, tuple(sorted(route.methods))) for route in complaints_router.router.routes}
    expected = {
        ("/api/complaints/meta", ("GET",)),
        ("/api/complaints/tickets", ("POST",)),
        ("/api/complaints/tickets/mine", ("GET",)),
        ("/api/complaints/tickets/assigned", ("GET",)),
        ("/api/complaints/tickets/admin", ("GET",)),
        ("/api/complaints/tickets/{ticket_id}", ("GET",)),
        ("/api/complaints/tickets/{ticket_id}/messages", ("POST",)),
        ("/api/complaints/tickets/{ticket_id}/status", ("POST",)),
        ("/api/complaints/tickets/{ticket_id}/assign", ("POST",)),
        ("/api/complaints/tickets/{ticket_id}/unassign", ("POST",)),
        ("/api/complaints/tickets/{ticket_id}/take-over", ("POST",)),
        ("/api/complaints/attachments/{attachment_id}", ("GET",)),
        ("/api/complaints/admin/staff", ("GET",)),
        ("/api/complaints/admin/staff/{profile_id}/permission", ("POST",)),
    }
    assert routes == expected


def test_missing_school_context_is_rejected():
    client = make_client(STUDENT_USER, STUDENT_ACTOR, school_id="")
    response = client.get("/api/complaints/meta")
    assert response.status_code == 400
    assert "school" in response.json()["detail"].lower()


def test_meta_and_create_ticket_use_context_and_validate_payload(monkeypatch):
    calls = {}

    def fake_meta(school_id, *, actor, user):
        calls["meta"] = {"school_id": school_id, "role": actor["role"], "user": user.full_name}
        return {"ticket_types": ["complaint", "suggestion"], "can_manage": False}

    def fake_create(school_id, payload, *, actor, user):
        calls["create"] = {"school_id": school_id, "payload": payload, "actor": actor["profile_id"], "user": user.full_name}
        return {"id": "ticket-1", "reference_no": "CMP-20270101-000001"}

    monkeypatch.setattr(service, "get_meta", fake_meta)
    monkeypatch.setattr(service, "create_ticket", fake_create)

    client = make_client(STUDENT_USER, STUDENT_ACTOR)
    meta = client.get("/api/complaints/meta")
    assert meta.status_code == 200
    assert meta.json()["can_manage"] is False
    assert calls["meta"] == {"school_id": SCHOOL, "role": "student", "user": "Sam Student"}

    payload = {
        "ticket_type": "complaint",
        "title": "Fee receipt",
        "description": "The receipt is missing from my portal.",
        "category": "fees",
        "priority": "high",
    }
    created = client.post("/api/complaints/tickets", json=payload)
    assert created.status_code == 200
    assert created.json()["reference_no"] == "CMP-20270101-000001"
    assert calls["create"]["school_id"] == SCHOOL
    assert calls["create"]["payload"]["title"] == "Fee receipt"
    assert calls["create"]["payload"]["priority"] == "high"
    assert calls["create"]["payload"]["attachments"] == []
    assert calls["create"]["actor"] == STUDENT

    invalid = client.post("/api/complaints/tickets", json={**payload, "title": ""})
    assert invalid.status_code == 422
    assert "create" in calls


def test_admin_endpoints_require_admin_role(monkeypatch):
    called = []

    def fake_list(school_id, **kwargs):
        called.append((school_id, kwargs))
        return {"items": [], "summary": {}, "has_more": False, "limit": 20, "offset": 0}

    monkeypatch.setattr(service, "list_admin_tickets", fake_list)
    monkeypatch.setattr(service, "list_staff", lambda school_id: {"items": [{"profile_id": "t1"}]})

    student_client = make_client(STUDENT_USER, STUDENT_ACTOR)
    for method, path, body in (
        ("get", "/api/complaints/tickets/admin", None),
        ("get", "/api/complaints/admin/staff", None),
        ("post", "/api/complaints/tickets/abc/status", {"status": "closed"}),
        ("post", "/api/complaints/tickets/abc/assign", {"staff_profile_id": "t1"}),
        ("post", "/api/complaints/tickets/abc/unassign", None),
        ("post", "/api/complaints/tickets/abc/take-over", None),
        ("post", "/api/complaints/admin/staff/t1/permission", {"can_handle": True}),
    ):
        response = getattr(student_client, method)(path, **({"json": body} if body is not None else {}))
        assert response.status_code == 403, path
    assert called == []

    admin_client = make_client(ADMIN_USER, ADMIN_ACTOR)
    response = admin_client.get(
        "/api/complaints/tickets/admin",
        params={"ticket_type": "complaint", "unassigned": "true", "limit": 10},
    )
    assert response.status_code == 200
    assert called[0][0] == SCHOOL
    assert called[0][1]["ticket_type"] == "complaint"
    assert called[0][1]["unassigned"] is True
    assert called[0][1]["limit"] == 10

    staff = admin_client.get("/api/complaints/admin/staff")
    assert staff.status_code == 200
    assert staff.json()["items"][0]["profile_id"] == "t1"


def test_my_and_assigned_lists_respect_profile(monkeypatch):
    captured = {}

    def fake_mine(school_id, profile_id, **kwargs):
        captured["mine"] = (school_id, profile_id, kwargs)
        return {"items": [], "limit": 20, "offset": 0, "has_more": False}

    def fake_assigned(school_id, profile_id, **kwargs):
        captured["assigned"] = (school_id, profile_id, kwargs)
        return {"items": []}

    monkeypatch.setattr(service, "list_my_tickets", fake_mine)
    monkeypatch.setattr(service, "list_assigned_tickets", fake_assigned)
    client = make_client(STUDENT_USER, STUDENT_ACTOR)

    mine = client.get("/api/complaints/tickets/mine", params={"ticket_type": "suggestion", "status": "submitted"})
    assert mine.status_code == 200
    assert captured["mine"][0:2] == (SCHOOL, STUDENT)
    assert captured["mine"][2]["ticket_type"] == "suggestion"
    assert captured["mine"][2]["status"] == "submitted"

    assigned = client.get("/api/complaints/tickets/assigned", params={"status": "open"})
    assert assigned.status_code == 200
    assert captured["assigned"][0:2] == (SCHOOL, STUDENT)
    assert captured["assigned"][2]["status"] == "open"

    bad_limit = client.get("/api/complaints/tickets/mine", params={"limit": 500})
    assert bad_limit.status_code == 422


def test_detail_and_reply_pass_actor(monkeypatch):
    captured = {}

    def fake_detail(school_id, ticket_id, *, actor, user):
        captured["detail"] = (school_id, ticket_id, actor["profile_id"], user.full_name)
        return {"id": ticket_id, "messages": []}

    def fake_message(school_id, ticket_id, payload, *, actor, user):
        captured["message"] = (school_id, ticket_id, payload, actor["profile_id"])
        return {"message": {"body": payload["body"]}, "ticket": {"id": ticket_id}}

    monkeypatch.setattr(service, "get_ticket_detail", fake_detail)
    monkeypatch.setattr(service, "add_message", fake_message)
    client = make_client(STUDENT_USER, STUDENT_ACTOR)

    detail = client.get("/api/complaints/tickets/ticket-1")
    assert detail.status_code == 200
    assert captured["detail"] == (SCHOOL, "ticket-1", STUDENT, "Sam Student")

    sent = client.post(
        "/api/complaints/tickets/ticket-1/messages",
        json={"body": "Adding more information."},
    )
    assert sent.status_code == 200
    assert captured["message"][2]["body"] == "Adding more information."
    assert captured["message"][2]["attachments"] == []
    assert captured["message"][3] == STUDENT

    invalid = client.post("/api/complaints/tickets/ticket-1/messages", json={"body": ""})
    assert invalid.status_code == 422


def test_attachment_download_sets_safe_headers(monkeypatch):
    monkeypatch.setattr(
        service,
        "get_attachment_file",
        lambda school_id, attachment_id, *, actor, user: {
            "file_name": "फाइल.txt",
            "mime_type": "text/plain",
            "content": b"attachment-bytes",
        },
    )
    client = make_client(STUDENT_USER, STUDENT_ACTOR)
    response = client.get("/api/complaints/attachments/att-1")
    assert response.status_code == 200
    assert response.content == b"attachment-bytes"
    assert response.headers["content-type"].startswith("text/plain")
    disposition = response.headers["content-disposition"]
    assert disposition.startswith("attachment;")
    assert "filename*=UTF-8''" in disposition
    assert "%E0%A4%AB%E0%A4%BE%E0%A4%87%E0%A4%B2.txt" in disposition
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cache-control"] == "private, no-store"
