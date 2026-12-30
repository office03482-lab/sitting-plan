"""A login ended in the app (logout, "logout device", takeover) stops working on every route,
whether or not the browser sends the X-Active-Session header."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.middleware import auth as auth_middleware
from app.services import supabase_account_security as sec


class _Q:
    def __init__(self, rows):
        self.rows, self.filters = rows, {}

    def select(self, *_a, **_k):
        return self

    def eq(self, key, value):
        self.filters[key] = value
        return self

    def limit(self, *_a):
        return self

    def execute(self):
        def value(row, key):
            if key == "metadata->>auth_session_id":
                return (row.get("metadata") or {}).get("auth_session_id")
            return row.get(key)

        data = [r for r in self.rows if all(value(r, k) == v for k, v in self.filters.items())]
        return SimpleNamespace(data=data)


@pytest.fixture
def sessions(monkeypatch):
    rows: list[dict] = []
    monkeypatch.setattr(sec, "_schema_table", lambda _schema, _name, **_k: _Q(rows))
    sec._auth_session_cache.clear()
    yield rows
    sec._auth_session_cache.clear()


def test_ended_session_is_refused(sessions):
    sessions.append({"is_active": False, "metadata": {"auth_session_id": "sid-1"}})
    with pytest.raises(HTTPException) as err:
        sec.validate_auth_session("sid-1")
    assert err.value.status_code == 401
    assert err.value.detail == "Session has been terminated"


def test_active_or_unregistered_session_passes(sessions):
    sessions.append({"is_active": True, "metadata": {"auth_session_id": "sid-2"}})
    sec.validate_auth_session("sid-2")
    sec.validate_auth_session("never-registered")  # students, parents, platform admins
    sec.validate_auth_session("")


def test_middleware_checks_without_the_header(sessions):
    sessions.append({"is_active": False, "metadata": {"auth_session_id": "sid-3"}})
    request = SimpleNamespace(state=SimpleNamespace())
    with pytest.raises(HTTPException):
        auth_middleware._enforce_auth_session(request, {"sub": "p1", "session_id": "sid-3"})
    # A token with no session id (this server's own tokens) is not affected.
    auth_middleware._enforce_auth_session(SimpleNamespace(state=SimpleNamespace()), {"sub": "p1"})


def test_middleware_lets_requests_through_when_table_unreadable(monkeypatch):
    def broken(*_a, **_k):
        raise RuntimeError("database down")

    monkeypatch.setattr(sec, "_schema_table", broken)
    sec._auth_session_cache.clear()
    request = SimpleNamespace(state=SimpleNamespace())
    auth_middleware._enforce_auth_session(request, {"session_id": "sid-4"})


def test_logout_forgets_cached_answer(sessions, monkeypatch):
    row = {"id": "r1", "profile_id": "p1", "session_key": "k1", "is_active": True, "metadata": {"auth_session_id": "sid-5"}}
    sessions.append(row)
    sec.validate_auth_session("sid-5")  # remembered as allowed

    class _Writable(_Q):
        def update(self, values):
            row.update(values)
            return self

    monkeypatch.setattr(sec, "_schema_table", lambda _schema, _name, **_k: _Writable(sessions))
    sec.logout_session("p1", "k1")
    with pytest.raises(HTTPException):
        sec.validate_auth_session("sid-5")
