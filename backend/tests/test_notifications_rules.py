"""Notifications: pure rules, authorization, push endpoint validation and event templates."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.models import UserRole
from app.modules.notifications import authz, rules


def _user(role, role_key="", permissions=""):
    return SimpleNamespace(role=role, role_key=role_key, permissions=permissions)


def test_category_priority_and_text_rules():
    assert rules.normalize_category(None) == "general"
    assert rules.normalize_category("Exams") == "exams"
    assert rules.normalize_priority("URGENT") == "urgent"
    with pytest.raises(ValueError):
        rules.normalize_category("spam")
    with pytest.raises(ValueError):
        rules.normalize_priority("extreme")
    assert len(rules.clean_title("  " + "x" * 300)) == 160
    with pytest.raises(ValueError):
        rules.clean_title("   ")
    with pytest.raises(ValueError):
        rules.clean_body("")
    with pytest.raises(ValueError):
        rules.clean_body("x" * 5001)
    assert rules.clean_template_name("  Fee reminder ") == "Fee reminder"
    with pytest.raises(ValueError):
        rules.clean_template_name("x" * 81)


def test_action_url_rules():
    assert rules.clean_action_url(None) is None
    assert rules.clean_action_url("  ") is None
    assert rules.clean_action_url("/fees") == "/fees"
    assert rules.clean_action_url("https://school.example/fees/1") == "https://school.example/fees/1"
    for bad_url in (
        "http://school.example/fees",
        "javascript:alert(1)",
        "//evil.example/path",
        "https://school.example/a b",
        "/\\evil",
        "x" * 501,
    ):
        with pytest.raises(ValueError):
            rules.clean_action_url(bad_url)


def test_audience_normalization():
    assert rules.normalize_audience(None) == {
        "scope": "school",
        "roles": [],
        "batch_ids": [],
        "profile_ids": [],
    }
    assert rules.normalize_audience({"scope": "roles", "roles": ["teacher", "Teacher"]}) == {
        "scope": "roles",
        "roles": ["teacher"],
        "batch_ids": [],
        "profile_ids": [],
    }
    with pytest.raises(ValueError):
        rules.normalize_audience({"scope": "roles", "roles": []})
    with pytest.raises(ValueError):
        rules.normalize_audience({"scope": "roles", "roles": ["parent", "universe"]})
    with pytest.raises(ValueError):
        rules.normalize_audience({"scope": "batches", "batch_ids": ["not-a-uuid"]})
    with pytest.raises(ValueError):
        rules.normalize_audience({"scope": "users", "profile_ids": []})
    with pytest.raises(ValueError):
        rules.normalize_audience({"scope": "planet"})
    normalized = rules.normalize_audience({"scope": "school", "roles": ["teacher"], "profile_ids": ["x"]})
    assert normalized == {"scope": "school", "roles": [], "batch_ids": [], "profile_ids": []}


def test_channel_resolution_and_urgency():
    assert rules.resolve_channels("general", "normal", {"in_app_enabled": False, "push_enabled": False}) == (
        False,
        False,
    )
    assert rules.resolve_channels("general", "normal", {"in_app_enabled": False, "push_enabled": True}) == (
        False,
        True,
    )
    assert rules.resolve_channels("general", "normal", None) == (True, True)
    assert rules.resolve_channels("general", "normal", {"in_app_enabled": False, "push_enabled": False}) != (True, True)
    assert rules.resolve_channels("emergency", "normal", {"in_app_enabled": False, "push_enabled": False}) == (
        True,
        True,
    )
    assert rules.resolve_channels("general", "urgent", {"in_app_enabled": False, "push_enabled": False}) == (
        True,
        True,
    )
    assert rules.is_urgent("general", "urgent") and rules.is_urgent("emergency", "normal")
    assert not rules.is_urgent("general", "normal")
    assert rules.push_urgency("general", "high") == "high"
    assert rules.push_urgency("general", "urgent") == "high"
    assert rules.push_urgency("emergency", "normal") == "high"
    assert rules.push_urgency("general", "normal") == "normal"


def test_push_endpoint_allowlist():
    valid = [
        "https://fcm.googleapis.com/fcm/send/abc123",
        "https://updates.push.services.mozilla.com/wpush/v2/xyz",
        "https://push.services.mozilla.com/wpush/v2/xyz",
        "https://web.push.apple.com/abc",
        "https://abc.notify.windows.com/w/?token=1",
    ]
    for endpoint in valid:
        assert rules.validate_push_endpoint(endpoint) == endpoint
    invalid = [
        "",
        "http://fcm.googleapis.com/fcm/send/abc",
        "https://user:pass@fcm.googleapis.com/fcm/send/abc",
        "https://fcm.googleapis.com:8443/fcm/send/abc",
        "https://evil.example/fcm/send/abc",
        "https://fcm.googleapis.com.evil.example/fcm/send/abc",
        "https://notify.windows.com/w/?token=1",
        "not a url",
        "https://fcm.googleapis.com/" + "a" * 2100,
    ]
    for endpoint in invalid:
        with pytest.raises(ValueError):
            rules.validate_push_endpoint(endpoint)


def test_key_validation_and_hashing():
    p256dh = rules.b64url_encode(b"\x04" + b"\x01" * 64)
    auth = rules.b64url_encode(b"\x02" * 16)
    assert rules.validate_p256dh(p256dh) == p256dh
    assert rules.validate_auth_secret(auth) == auth
    with pytest.raises(ValueError):
        rules.validate_p256dh(rules.b64url_encode(b"\x04" + b"\x01" * 63))
    with pytest.raises(ValueError):
        rules.validate_p256dh(rules.b64url_encode(b"\x05" + b"\x01" * 64))
    with pytest.raises(ValueError):
        rules.validate_auth_secret(rules.b64url_encode(b"\x02" * 15))
    with pytest.raises(ValueError):
        rules.b64url_decode("")
    digest = rules.endpoint_hash("https://fcm.googleapis.com/fcm/send/abc")
    assert len(digest) == 64 and digest == rules.endpoint_hash("https://fcm.googleapis.com/fcm/send/abc")
    assert digest != rules.endpoint_hash("https://fcm.googleapis.com/fcm/send/abd")


def test_push_payload_shape():
    payload = rules.build_push_payload(
        notification_id="n1",
        recipient_id="r1",
        title="Holiday",
        body="Closed tomorrow",
        category="general",
        priority="urgent",
        action_url=None,
    )
    assert payload["title"] == "Holiday"
    assert payload["body"] == "Closed tomorrow"
    assert payload["tag"] == "notification-n1"
    assert payload["requireInteraction"] is True
    assert payload["data"]["url"] == "/notifications"
    assert payload["data"]["notification_id"] == "n1"
    assert payload["data"]["recipient_id"] == "r1"


def test_event_content_and_audience():
    content = rules.build_event_content(
        "fee.reminder",
        {"student_name": "Sam", "amount": "500", "due_date": "2027-01-10"},
    )
    assert content["title"] == "Fee payment reminder"
    assert content["category"] == "fees"
    assert content["priority"] == "high"
    assert "Sam" in content["body"] and "500" in content["body"] and "2027-01-10" in content["body"]

    custom = rules.build_event_content(
        "meeting.scheduled",
        {"title": "PTM", "body": "Meet the teachers", "category": "events", "priority": "urgent"},
    )
    assert custom["title"] == "PTM"
    assert custom["body"] == "Meet the teachers"
    assert custom["priority"] == "urgent"

    with pytest.raises(ValueError):
        rules.build_event_content("unknown.event", {})
    with pytest.raises(ValueError):
        rules.build_event_content("exam.published", {"title": "x", "body": "y", "action_url": "javascript:x"})

    assert rules.event_audience({"profile_ids": ["p1"]}) == {
        "scope": "users",
        "roles": [],
        "batch_ids": [],
        "profile_ids": ["p1"],
    }
    assert rules.event_audience({"audience": {"scope": "roles", "roles": ["teacher"]}})["scope"] == "roles"
    with pytest.raises(ValueError):
        rules.event_audience({})


def test_authorization_rules():
    admin = _user(UserRole.ADMIN, "school_admin")
    legacy_admin = _user(UserRole.ADMIN)
    platform_admin = _user(UserRole.VIEWER, "platform_admin")
    permitted_teacher = _user(UserRole.TEACHER, "teacher", "settings")
    access_teacher = _user(UserRole.TEACHER, "teacher", "admin_office.access_control")
    plain_teacher = _user(UserRole.TEACHER, "teacher", "")
    plain_student = _user(UserRole.VIEWER, "student", "edupay.parent_portal")

    assert authz.can_manage_notifications(admin)
    assert authz.can_manage_notifications(legacy_admin)
    assert authz.can_manage_notifications(platform_admin)
    assert authz.can_manage_notifications(permitted_teacher)
    assert authz.can_manage_notifications(access_teacher)
    assert not authz.can_manage_notifications(plain_teacher)
    assert not authz.can_manage_notifications(plain_student)
    assert not authz.can_manage_notifications(None)

    authz.require_notification_manager(admin)
    with pytest.raises(HTTPException) as error:
        authz.require_notification_manager(plain_teacher)
    assert error.value.status_code == 403

    assert authz.actor_profile_id({"profile_id": "0"}) == ""
    assert authz.actor_profile_id({"profile_id": " p1 "}) == "p1"
    assert authz.actor_name({}, "Fallback") == "Fallback"
