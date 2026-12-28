"""Users & Access list: a person with no session must not trigger one more query each."""
import pytest

from app.services import supabase_account_security as sec


def test_no_session_means_no_extra_query(monkeypatch):
    monkeypatch.setattr(sec, "_latest_session_for_profile", lambda *_a: pytest.fail("queried per row"))
    record = sec._serialize_portal_status(
        entity_type="student",
        entity={"id": "s1", "full_name": "Asha"},
        profile={"id": "p1", "display_name": "asha01", "is_active": True},
        membership={"is_active": True, "role_id": "r1", "roles": {"role_key": "student"}},
        _latest_session=None,
        _active_count=0,
    )
    assert record["last_login"] is None
    assert record["profile_linked"] is True


def test_single_lookups_still_load_the_session(monkeypatch):
    calls = []
    monkeypatch.setattr(sec, "_latest_session_for_profile", lambda pid: calls.append(pid) or {"login_time": "t"})
    monkeypatch.setattr(sec, "_active_session_count", lambda *_a: 1)
    record = sec._serialize_portal_status(
        entity_type="student",
        entity={"id": "s1"},
        profile={"id": "p1", "is_active": True},
        membership={"is_active": True},
    )
    assert calls == ["p1"]
    assert record["last_login"] == "t"
