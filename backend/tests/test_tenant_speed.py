"""School membership checks are remembered briefly (they ran on every request)."""
from __future__ import annotations

from types import SimpleNamespace

from app.services import supabase_admin, supabase_context


class CountingTable:
    def __init__(self, calls, rows):
        self.calls, self.rows = calls, rows

    def select(self, *_a, **_k):
        return self

    def eq(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def execute(self):
        self.calls.append(1)
        return SimpleNamespace(data=self.rows)


def _client(calls, rows):
    return SimpleNamespace(table=lambda _name: CountingTable(calls, rows))


def test_a_confirmed_membership_is_not_asked_again_within_the_minute(monkeypatch):
    supabase_context._membership_cache.clear()
    calls: list[int] = []
    monkeypatch.setattr(supabase_admin, "get_supabase_admin_client", lambda: _client(calls, [{"id": "m1"}]))
    actor = {"profile_id": "p1"}
    assert supabase_context._validate_school_membership(actor, "s1") is True
    assert supabase_context._validate_school_membership(actor, "s1") is True
    assert len(calls) == 1


def test_not_a_member_is_checked_every_time(monkeypatch):
    supabase_context._membership_cache.clear()
    calls: list[int] = []
    monkeypatch.setattr(supabase_admin, "get_supabase_admin_client", lambda: _client(calls, []))
    actor = {"profile_id": "p2"}
    assert supabase_context._validate_school_membership(actor, "s1") is False
    assert supabase_context._validate_school_membership(actor, "s1") is False
    assert len(calls) == 2
