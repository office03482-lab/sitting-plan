"""Live classes: dates must match the timetable, only live classes can be joined, ending closes attendance."""
from datetime import date, datetime, timezone

import pytest
from fastapi import HTTPException

from app.services import supabase_live_classes as live


def test_session_date_must_be_a_day_the_class_runs():
    monday_one_day = {"day_of_week": "monday", "start_date": "2026-12-28", "end_date": "2026-12-28"}
    live._check_session_date(monday_one_day, date(2026, 12, 28))
    with pytest.raises(HTTPException) as wrong_day:
        live._check_session_date(monday_one_day, date(2026, 12, 27))
    assert "Monday" in wrong_day.value.detail and "Sunday" in wrong_day.value.detail
    with pytest.raises(HTTPException):
        live._check_session_date(monday_one_day, date(2027, 1, 4))  # a Monday, but after the one day
    live._check_session_date({"day_of_week": "monday"}, date(2027, 1, 4))  # weekly class


def test_scheduled_times_default_to_the_timetable_time_in_school_time():
    start, end = live._timetable_times_on(date(2026, 12, 28), {"start_time": "17:00:00", "end_time": "18:00"})
    assert start == "2026-12-28T17:00:00+05:30"
    assert end == "2026-12-28T18:00:00+05:30"


def test_student_must_be_in_one_of_the_class_batches(monkeypatch):
    monkeypatch.setattr(live, "_resolve_batch_name", lambda school_id, batch_id: {"b7": "DROPPER NEET | D7", "b1": "DROPPER NEET | D1"}[batch_id])
    combined = {"class_name": "DROPPER NEET | D7, DROPPER NEET | D8"}
    d7_student = {"school_id": "s", "batch_id": "b7", "class_name": "DROPPER NEET", "section": "D7"}
    d1_student = {"school_id": "s", "batch_id": "b1", "class_name": "DROPPER NEET", "section": "D1"}
    assert live._session_matches_student({}, combined, d7_student)
    # The old "class name is inside the text" rule let every DROPPER NEET student in.
    assert not live._session_matches_student({}, combined, d1_student)


class _Query:
    """Records updates; returns the rows it was given."""

    def __init__(self, store, name):
        self.store, self.name, self._update = store, name, None

    def select(self, *_a):
        return self

    def eq(self, *_a):
        return self

    def is_(self, *_a):
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, _n):
        return self

    def in_(self, *_a):
        return self

    def update(self, payload):
        self._update = payload
        return self

    def execute(self):
        class R:
            pass
        r = R()
        if self._update is not None:
            self.store.setdefault("updates", []).append((self.name, self._update))
            r.data = [{**self.store.get("row", {}), **self._update}]
        else:
            r.data = list(self.store.get(self.name, []))
        return r


def test_join_is_refused_unless_the_class_is_live(monkeypatch):
    monkeypatch.setattr(live, "_get_session_row", lambda school_id, session_id: {"id": session_id, "status": "scheduled"})
    with pytest.raises(HTTPException) as refused:
        live.join_live_class("s", "sess", profile_id="p", role_key="student")
    assert refused.value.detail == "This class is not live right now"


def test_ending_a_class_closes_attendance_of_students_still_in_it(monkeypatch):
    store = {
        "live_class_attendance": [
            {"id": "a1", "join_timestamp": "2026-12-28T11:30:00+00:00", "leave_timestamp": None},
            {"id": "a2", "join_timestamp": "2026-12-28T11:35:00+00:00", "leave_timestamp": "2026-12-28T11:40:00+00:00"},
        ],
    }
    monkeypatch.setattr(live, "_academic_table", lambda name: _Query(store, name))
    monkeypatch.setattr(live, "_list_timetable_rows", lambda school_id, ids: {})
    session_row = {
        "id": "sess",
        "timetable_entry_id": "t1",
        "scheduled_start_at": "2026-12-28T11:30:00+00:00",
        "scheduled_end_at": "2026-12-28T12:30:00+00:00",
    }
    live._close_open_attendance("s", session_row, datetime(2026, 12, 28, 12, 30, tzinfo=timezone.utc))
    updates = [payload for name, payload in store["updates"] if name == "live_class_attendance"]
    assert len(updates) == 1  # a2 had already left
    assert updates[0]["total_duration_seconds"] == 3600
    assert updates[0]["attendance_status"] == "present"


def test_end_and_start_respect_the_status(monkeypatch):
    monkeypatch.setattr(live, "_get_session_row", lambda school_id, session_id: {"id": session_id, "status": "scheduled"})
    with pytest.raises(HTTPException):
        live.end_live_class("s", "sess", "p")
    monkeypatch.setattr(live, "_get_session_row", lambda school_id, session_id: {"id": session_id, "status": "ended"})
    with pytest.raises(HTTPException):
        live.start_live_class("s", "sess", "p")
    with pytest.raises(HTTPException):
        live.delete_live_class("s", "sess", "p")


def test_a_deleted_timetable_class_does_not_break_the_list(monkeypatch):
    def gone(school_id, entry_id):
        raise HTTPException(status_code=404, detail="Timetable entry not found")

    monkeypatch.setattr(live, "get_timetable_entry", gone)
    assert live._timetable_view_or_none("s", "t1") is None


def test_create_inserts_a_new_session_without_upsert(monkeypatch):
    calls = []

    class Table:
        def __init__(self):
            self._mode = "select"

        def select(self, *_a):
            return self

        def eq(self, *_a):
            return self

        def is_(self, *_a):
            return self

        def limit(self, _n):
            return self

        def insert(self, row):
            calls.append(("insert", row))
            self._mode, self._row = "insert", row
            return self

        def update(self, row):
            calls.append(("update", row))
            self._mode, self._row = "update", row
            return self

        def upsert(self, *_a, **_k):  # the database has no matching unique key
            raise AssertionError("upsert must not be used")

        def execute(self):
            class R:
                pass
            r = R()
            r.data = [] if self._mode == "select" else [{"id": "new", **self._row}]
            return r

    monkeypatch.setattr(live, "_academic_table", lambda name: Table())
    monkeypatch.setattr(live, "_get_timetable_row", lambda s, t: {"day_of_week": "monday", "start_time": "17:00", "end_time": "18:00"})
    for name in ("_sync_timetable_live_fields", "_log_audit_entry", "create_notification"):
        monkeypatch.setattr(live, name, lambda *a, **k: None)
    monkeypatch.setattr(live, "_timetable_view_or_none", lambda *a: None)
    monkeypatch.setattr(live, "_summarize_session_metrics", lambda _id: (0.0, 0.0, 0))
    session = live.create_live_class(
        "11111111-1111-1111-1111-111111111111",
        None,
        {"timetable_entry_id": "22222222-2222-2222-2222-222222222222", "session_date": "2026-12-28"},
    )
    assert calls[0][0] == "insert"
    assert calls[0][1]["scheduled_start_at"] == "2026-12-28T17:00:00+05:30"
    assert session["status"] == "scheduled"
