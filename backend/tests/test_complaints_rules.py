"""Complaints & Suggestions: pure rules, authz and request validation."""

import base64
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.models import UserRole
from app.modules.complaints import authz, config as cfg, rules
from app.modules.complaints.schemas import AttachmentInput, TicketCreate


def _user(role=UserRole.VIEWER, role_key="", full_name="Test User", email="test@school.test"):
    return SimpleNamespace(
        id=1,
        role=role,
        role_key=role_key,
        full_name=full_name,
        username="tester",
        email=email,
        profile_id="22222222-2222-4222-8222-222222222222",
    )


def test_ticket_normalization_and_length_rules():
    assert rules.normalize_ticket_type(" Complaint ") == "complaint"
    assert rules.normalize_ticket_type("SUGGESTION") == "suggestion"
    with pytest.raises(ValueError):
        rules.normalize_ticket_type("grievance")
    assert rules.normalize_category("complaint", "ACADEMIC") == "academic"
    assert rules.normalize_category("suggestion", "events") == "events"
    with pytest.raises(ValueError):
        rules.normalize_category("complaint", "events")
    assert rules.normalize_priority(None) == "medium"
    assert rules.normalize_priority("URGENT") == "urgent"
    with pytest.raises(ValueError):
        rules.normalize_priority("extreme")
    assert rules.clean_title("  Fee receipt issue ") == "Fee receipt issue"
    with pytest.raises(ValueError):
        rules.clean_title("x" * (cfg.MAX_TITLE + 1))
    with pytest.raises(ValueError):
        rules.clean_title("   ")
    with pytest.raises(ValueError):
        rules.clean_description("")
    with pytest.raises(ValueError):
        rules.clean_description("x" * (cfg.MAX_DESCRIPTION + 1))
    with pytest.raises(ValueError):
        rules.clean_message("   ")
    assert rules.clean_file_name("../../secret\\report.pdf") == "report.pdf"
    assert rules.clean_file_name("..") == "attachment"
    assert rules.preview("a" * 300, 20).endswith("…")
    assert len(rules.search_term("fee, receipt; drop--table!")) <= 80
    assert "," not in rules.search_term("fee, receipt")


def test_attachment_validation():
    raw = b"hello attachment"
    encoded = base64.b64encode(raw).decode("ascii")
    clean = rules.decode_attachment("note.txt", "text/plain", f"data:text/plain;base64,{encoded}")
    assert clean["file_name"] == "note.txt"
    assert clean["size_bytes"] == len(raw)
    assert base64.b64decode(clean["content_base64"]) == raw
    with pytest.raises(ValueError):
        rules.decode_attachment("script.exe", "application/x-msdownload", encoded)
    with pytest.raises(ValueError):
        rules.decode_attachment("note.txt", "text/plain", "not-base64!!")
    with pytest.raises(ValueError):
        rules.decode_attachment("note.txt", "text/plain", base64.b64encode(b"x" * (cfg.MAX_ATTACHMENT_BYTES + 1)).decode())
    assert rules.clean_attachments(None) == []
    with pytest.raises(ValueError):
        rules.clean_attachments([{"file_name": "a.txt", "mime_type": "text/plain", "data_base64": encoded}] * (cfg.MAX_ATTACHMENTS + 1))


def test_status_transitions_and_overdue():
    assert rules.allowed_next_statuses("complaint", "open") == ["in_progress", "resolved", "closed"]
    assert rules.can_transition("complaint", "open", "resolved")
    assert not rules.can_transition("complaint", "closed", "open")
    assert rules.can_transition("suggestion", "submitted", "under_review")
    assert rules.can_transition("suggestion", "accepted", "implemented")
    assert not rules.can_transition("suggestion", "rejected", "implemented")
    assert rules.is_active_status("complaint", "in_progress")
    assert not rules.is_active_status("complaint", "resolved")
    now = datetime(2027, 1, 5, 12, 0, tzinfo=timezone.utc)
    old = (now - timedelta(hours=73)).isoformat()
    fresh = (now - timedelta(hours=2)).isoformat()
    assert rules.is_overdue("complaint", "open", old, now)
    assert not rules.is_overdue("complaint", "open", fresh, now)
    assert not rules.is_overdue("complaint", "resolved", old, now)
    assert rules.overdue_cutoff("complaint", now) == now - timedelta(hours=72)
    assert rules.parse_datetime("2027-01-05T12:00:00Z") == now
    assert rules.parse_datetime(None) is None
    with pytest.raises(ValueError):
        rules.parse_datetime("not a date")


def test_authorization_helpers():
    admin = _user(UserRole.ADMIN, "school_admin", "Asha Admin")
    teacher = _user(UserRole.TEACHER, "teacher", "Tina Teacher")
    student = _user(UserRole.VIEWER, "student", "Sam Student")
    assert authz.actor_role_key(None, admin) == "school_admin"
    assert authz.is_admin(admin)
    assert not authz.is_admin(teacher)
    assert authz.is_staff_role(teacher)
    assert not authz.is_staff_role(student)
    assert authz.actor_profile_id({"profile_id": "0", "user_id": "1"}, user=None) == "1"
    assert authz.actor_profile_id({"profile_id": "abc"}) == "abc"
    assert authz.actor_name({"name": "  Asha  "}) == "Asha"
    assert authz.actor_name({}, user=None) == "User"
    authz.require_admin(admin)
    with pytest.raises(HTTPException) as exc:
        authz.require_admin(teacher)
    assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        authz.require_profile(SimpleNamespace(profile_id=None, id=0), {"profile_id": "0"})
    assert exc.value.status_code == 403
    meta = authz.actor_metadata(None, admin)
    assert meta["actor_role"] == "school_admin"
    assert meta["actor_name"] == "Asha Admin"


def test_request_schema_bounds():
    payload = TicketCreate(ticket_type="complaint", title="Title", description="Details", category="academic")
    assert payload.priority == "medium"
    assert payload.attachments == []
    assert payload.student_id is None
    with pytest.raises(ValidationError):
        TicketCreate(ticket_type="complaint", title="", description="Details", category="academic")
    with pytest.raises(ValidationError):
        TicketCreate(ticket_type="complaint", title="Title", description="Details", category="academic", priority="x" * 21)
    with pytest.raises(ValidationError):
        AttachmentInput(file_name="x" * (cfg.MAX_FILENAME + 1), mime_type="text/plain", data_base64="YQ==")
