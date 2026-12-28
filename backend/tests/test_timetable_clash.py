"""Saving a timetable entry checks teacher clashes with the plain day name."""
import pytest
from fastapi import HTTPException

from app.schemas import DayOfWeek
from app.services import supabase_timetable as tt


def test_day_value_is_the_plain_day_name():
    assert tt._day_value(DayOfWeek.MONDAY) == "monday"
    assert tt._day_value("Tuesday") == "tuesday"
    assert tt._day_value(None) is None


def test_create_refuses_a_teacher_clash(monkeypatch):
    seen = {}

    def fake_teacher_conflicts(_school, _teacher, day, *_a, **_k):
        seen["day"] = day
        return [{"id": "existing"}]

    monkeypatch.setattr(tt, "_check_room_exists", lambda *_a: None)
    monkeypatch.setattr(tt, "_ensure_active_staff_member", lambda _s, tid: tid)
    monkeypatch.setattr(tt, "_fetch_staff_lookup", lambda *_a: {"t1": {"full_name": "Asha"}})
    monkeypatch.setattr(tt, "check_teacher_conflicts", fake_teacher_conflicts)

    with pytest.raises(HTTPException) as err:
        tt.create_timetable_entry("s", {
            "teacher_id": "t1",
            "day_of_week": DayOfWeek.MONDAY,  # what the request model hands over
            "start_time": "09:00",
            "end_time": "10:00",
            "class_name": "Batch A",
            "subject": "Physics",
            "session_type": "regular_class",
        })

    assert seen["day"] == "monday"
    assert err.value.status_code == 400
    assert "Teacher conflict" in err.value.detail


class _UpdateChain:
    """Mimics postgrest: after update() there is no select(), execute() returns the changed rows."""

    def __init__(self, rows):
        self.rows = rows

    def update(self, _values):
        return self

    def eq(self, *_a):
        return self

    def execute(self):
        return type("R", (), {"data": self.rows})()


def test_deleting_one_entry_works(monkeypatch):
    monkeypatch.setattr(tt, "get_timetable_table_query", lambda: _UpdateChain([{"id": "e1"}]))
    monkeypatch.setattr(tt, "_clear_timetable_caches", lambda: None)
    assert tt.delete_timetable_entry("s", "e1")["message"].startswith("Timetable entry deleted")

    monkeypatch.setattr(tt, "get_timetable_table_query", lambda: _UpdateChain([]))
    with pytest.raises(HTTPException) as err:
        tt.delete_timetable_entry("s", "missing")
    assert err.value.status_code == 404
