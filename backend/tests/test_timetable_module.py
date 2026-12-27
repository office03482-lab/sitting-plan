"""Timetable module fixes: paging, time order, export filters/order, dates in views, Excel upload parsing."""

from __future__ import annotations

from datetime import date, datetime, time
from io import BytesIO

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.middleware.tenant_context import TenantContext
from app.models import UserRole
from app.routes import timetable
from app.services import supabase_timetable
from app.services.scope_engine import PermissionScopeContext


# ---------------------------------------------------------------- fake Supabase table
class _Result:
    def __init__(self, data):
        self.data = data


class _FakeQuery:
    """Enough of the PostgREST builder for the timetable reads; caps every request at 1000 rows."""

    def __init__(self, rows, calls):
        self._rows = rows
        self._filters: list = []
        self._range = None
        self._order = None
        self._calls = calls

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, key, value):
        self._filters.append(lambda row, k=key, v=value: row.get(k) == v)
        return self

    def ilike(self, key, pattern):
        needle = pattern.strip("%").lower()
        self._filters.append(lambda row, k=key: needle in str(row.get(k) or "").lower())
        return self

    def order(self, key, desc=False):
        self._order = key
        return self

    def range(self, start, end):
        self._range = (start, end)
        return self

    def execute(self):
        self._calls.append(self._range)
        rows = [row for row in self._rows if all(f(row) for f in self._filters)]
        if self._order:
            rows.sort(key=lambda row: str(row.get(self._order)))
        if self._range:
            rows = rows[self._range[0]: self._range[1] + 1]
        return _Result(rows[:1000])


def _db_row(index: int, **overrides):
    row = {
        "id": f"e-{index:05d}",
        "school_id": "school-1",
        "is_active": True,
        "staff_member_id": "t-1",
        "room_id": None,
        "day_of_week": "monday",
        "start_time": "09:00:00",
        "end_time": "10:00:00",
        "class_name": f"Batch {index}",
        "metadata": {"subject": "Physics", "ui_session_type": "regular_class"},
        "session_mode": "offline",
        "start_date": None,
        "end_date": None,
    }
    row.update(overrides)
    return row


@pytest.fixture
def fake_table(monkeypatch):
    state = {"rows": [], "calls": []}
    monkeypatch.setattr(
        supabase_timetable,
        "get_timetable_table_query",
        lambda supabase=None: _FakeQuery(state["rows"], state["calls"]),
    )
    for name in ("_fetch_staff_lookup", "_fetch_room_lookup", "_fetch_subject_lookup"):
        monkeypatch.setattr(supabase_timetable, name, lambda school_id, ids: {})
    supabase_timetable._clear_timetable_caches()
    yield state
    supabase_timetable._clear_timetable_caches()


def test_list_reads_every_page_past_1000_rows(fake_table):
    fake_table["rows"] = [_db_row(i) for i in range(2350)]
    rows = supabase_timetable.list_timetable_entries("school-1")
    assert len(rows) == 2350
    assert len({row["id"] for row in rows}) == 2350
    assert len(fake_table["calls"]) == 3  # 1000 + 1000 + 350


def test_batch_conflict_sees_rows_beyond_first_page(fake_table):
    rows = [_db_row(i, start_time="07:00:00", end_time="08:00:00") for i in range(1200)]
    rows.append(_db_row(9999, class_name="Target Batch", start_time="09:00:00", end_time="10:00:00"))
    fake_table["rows"] = rows
    conflicts = supabase_timetable.check_batch_conflicts("school-1", "Target Batch", "monday", "09:30", "10:30")
    assert [row["id"] for row in conflicts] == ["e-09999"]


def test_conflict_compares_single_digit_hours_correctly(fake_table):
    fake_table["rows"] = [_db_row(1, start_time="09:00:00", end_time="10:00:00")]
    # '9:30' as text is greater than '10:00'; normalised it overlaps 09:00-10:00.
    assert supabase_timetable.check_teacher_conflicts("school-1", "t-1", "monday", "9:30", "10:30")
    assert not supabase_timetable.check_teacher_conflicts("school-1", "t-1", "monday", "10:00", "11:00")


def test_create_rejects_end_before_start():
    with pytest.raises(HTTPException) as caught:
        supabase_timetable.create_timetable_entry(
            "school-1",
            {
                "teacher_id": "t-1",
                "day_of_week": "monday",
                "start_time": "11:00",
                "end_time": "10:00",
                "class_name": "Batch 1",
                "subject": "Physics",
            },
        )
    assert caught.value.status_code == 400
    assert "End time must be after start time" in caught.value.detail


def test_normalize_time_value():
    assert supabase_timetable.normalize_time_value("9:05") == "09:05"
    assert supabase_timetable.normalize_time_value("09:05:00") == "09:05"
    assert supabase_timetable.normalize_time_value("") == ""


# ---------------------------------------------------------------- routes
def _admin_app() -> FastAPI:
    app = FastAPI()
    app.include_router(timetable.utility_router, prefix="/api/timetable")
    app.include_router(timetable.router, prefix="/api/timetable")
    app.dependency_overrides[timetable.get_tenant_context] = lambda: TenantContext(school_id="school-1")
    app.dependency_overrides[timetable.get_authenticated_actor_context] = lambda: {"role": "school_admin"}
    user = type("TestUser", (), {"role": UserRole.ADMIN, "role_key": "school_admin", "user_type": "staff"})()
    for dep, key in (
        (timetable.require_timetable_view_scope, "timetable.view"),
        (timetable.require_timetable_manage_scope, "timetable.manage"),
    ):
        app.dependency_overrides[dep] = lambda key=key: PermissionScopeContext(
            user=user, permission_key=key, scope="school", role_key="school_admin",
            school_id="school-1", profile_id="p-1", staff_member_id=None,
        )
    return app


def _view_row(entry_id, **overrides):
    row = {
        "id": entry_id, "teacher_id": "t-1", "teacher_name": "Asha", "room_id": None, "room_name": "",
        "school_id": "school-1", "session_mode": "offline", "session_type": "regular_class",
        "day_of_week": "monday", "start_time": "09:00", "end_time": "10:00", "class_name": "10 A",
        "subject": "Physics", "is_active": True, "created_at": datetime(2026, 1, 1), "updated_at": datetime(2026, 1, 1),
        "start_date": "2026-01-05", "end_date": None,
    }
    row.update(overrides)
    return row


def test_list_and_get_return_the_entry_dates(monkeypatch):
    monkeypatch.setattr(timetable, "list_timetable_entries_supabase", lambda *a, **k: [_view_row("e-1")])
    monkeypatch.setattr(timetable, "get_timetable_entry_supabase", lambda school_id, entry_id: _view_row(entry_id))
    client = TestClient(_admin_app())
    assert client.get("/api/timetable").json()[0]["start_date"] == "2026-01-05"
    assert client.get("/api/timetable/e-1").json()["start_date"] == "2026-01-05"


def test_export_applies_mode_and_exact_batch_filters(monkeypatch):
    rows = [
        _view_row("e-1", class_name="10 A", session_mode="offline"),
        _view_row("e-2", class_name="10 A", session_mode="online", start_time="11:00", end_time="12:00"),
        _view_row("e-3", class_name="110 A", session_mode="offline", start_time="12:00", end_time="13:00"),
    ]
    monkeypatch.setattr(timetable, "list_timetable_entries_supabase", lambda *a, **k: rows)
    seen: dict = {}

    def fake_excel(entries, view_by, session_mode_filter="all"):
        seen["ids"] = [entry.id for entry in entries]
        return BytesIO(b"xlsx")

    monkeypatch.setattr(timetable, "create_timetable_excel", fake_excel)
    client = TestClient(_admin_app())
    response = client.get(
        "/api/timetable/export",
        params={"export_format": "excel", "view_by": "day", "session_mode_filter": "offline", "batch_name": "10 A"},
    )
    assert response.status_code == 200
    assert seen["ids"] == ["e-1"]


def test_export_sections_follow_week_order():
    views = [
        timetable.build_timetable_view(_view_row("e-fri", day_of_week="friday")),
        timetable.build_timetable_view(_view_row("e-mon", day_of_week="monday", start_time="10:00", end_time="11:00", session_mode="online")),
        timetable.build_timetable_view(_view_row("e-mon-early", day_of_week="monday", start_time="9:00")),
    ]
    sections = timetable.group_entries_for_export(views, "day")
    assert [section["title"] for section in sections] == ["MONDAY TIMETABLE", "FRIDAY TIMETABLE"]
    assert [entry.id for entry in sections[0]["entries"]] == ["e-mon-early", "e-mon"]
    merged = timetable.group_entries_for_export(views, "day", "merged")
    assert [section["title"] for section in merged] == ["OFFLINE | MONDAY TIMETABLE", "OFFLINE | FRIDAY TIMETABLE", "ONLINE | MONDAY TIMETABLE"]
    teacher_sections = timetable.group_entries_for_export(views, "teacher")
    assert [entry.id for entry in teacher_sections[0]["entries"]] == ["e-mon-early", "e-mon", "e-fri"]


def test_subjects_route_lists_names(monkeypatch):
    monkeypatch.setattr(timetable, "list_active_subject_names", lambda school_id: ["Chemistry", "Physics"])
    client = TestClient(_admin_app())
    assert client.get("/api/timetable/subjects").json() == ["Chemistry", "Physics"]


# ---------------------------------------------------------------- Excel upload
def test_excel_value_parsers():
    assert timetable.parse_excel_time(time(9, 0)) == "09:00"
    assert timetable.parse_excel_time("9:00") == "09:00"
    assert timetable.parse_excel_time("2:30 pm") == "14:30"
    assert timetable.parse_excel_time("09:00:00") == "09:00"
    assert timetable.parse_excel_time("nine") is None
    assert timetable.parse_excel_date(datetime(2026, 1, 5)) == "2026-01-05"
    assert timetable.parse_excel_date(date(2026, 1, 5)) == "2026-01-05"
    assert timetable.parse_excel_date("05/01/2026") == "2026-01-05"
    assert timetable.parse_excel_date("2026-13-40") is None
    assert timetable.normalize_day_name("Mon") == "monday"
    assert timetable.normalize_day_name(" Tuesday ") == "tuesday"
    assert timetable.normalize_day_name("xyz") is None


class _NoRows:
    """Supabase stand-in for the lookups the upload does: teachers by name, no rooms, no subjects."""

    def __init__(self):
        self._table = ""

    def schema(self, _name):
        return self

    def table(self, name):
        self._table = name
        return self

    def select(self, *a, **_k):
        self._select = " ".join(str(x) for x in a)
        return self

    def eq(self, *_a):
        return self

    def ilike(self, _key, pattern):
        self._pattern = pattern
        return self

    def limit(self, _n):
        return self

    def single(self):
        return self

    def execute(self):
        if self._table == "staff_members" and "full_name" in getattr(self, "_select", ""):
            # Teaching staff of the school; "Asha Rani" makes a partial "Asha" ambiguous only if exact is missing.
            return _Result([{"id": "t-1", "full_name": "Asha"}, {"id": "t-2", "full_name": "Asha Rani"}])
        if self._table == "staff_members" and "asha" in getattr(self, "_pattern", "").lower():
            return _Result([{"id": "t-1"}])
        if self._table == "staff_members":
            return _Result({"department": "Physics"} if not hasattr(self, "_pattern") else [])
        return _Result([])


def test_upload_reports_real_row_numbers_and_reads_mode_and_times(monkeypatch):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Date", "Day", "Teacher", "Batch/Class", "Subject", "Start Time", "End Time", "Room", "Mode"])
    sheet.append([datetime(2026, 1, 5), None, "Asha", "10 A", "Physics", time(9, 0), time(10, 0), None, "Online"])
    sheet.append(["2026-01-05", "Monday", "Nobody", "10 A", "Physics", "9:00", "10:00", None, None])
    sheet.append([None, None, None, None, None, None, None, None, None])
    sheet.append(["2026-01-06", "Tue", "Asha", "10 B", "Physics", "2:00 PM", "3:00 PM", None, "offline"])
    sheet.append(["2026-01-06", "Tue", "Asha", "10 C", "Physics", "11:00", "10:00", None, None])
    buffer = BytesIO()
    workbook.save(buffer)

    created: list[dict] = []

    def fake_create(school_id, payload):
        if payload["class_name"] == "10 B":
            raise HTTPException(status_code=400, detail="Teacher conflict: Asha is already assigned during this time")
        created.append(payload)
        return {"id": f"new-{len(created)}"}

    monkeypatch.setattr(timetable, "get_supabase_admin_client", lambda: _NoRows())
    monkeypatch.setattr(timetable, "create_timetable_entry_supabase", fake_create)
    client = TestClient(_admin_app())
    response = client.post(
        "/api/timetable/upload",
        files={"file": ("Timetable.XLSX", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["created"] == 1
    assert created[0]["session_mode"] == "online"
    assert created[0]["start_time"] == "09:00" and created[0]["start_date"] == "2026-01-05"
    assert created[0]["day_of_week"] == "monday"
    errors = body["errors"]
    assert any(e.startswith("Row 3:") and "Nobody" in e for e in errors)
    assert any(e.startswith("Row 5:") and "Teacher conflict" in e for e in errors)
    assert any(e.startswith("Row 6:") and "End Time must be after Start Time" in e for e in errors)
    assert not any(e.startswith("Row 4:") for e in errors)  # blank line skipped


def test_upload_only_this_date_and_break_rows(monkeypatch):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Date", "Day", "Teacher", "Batch/Class", "Subject", "Start Time", "End Time", "Room", "Mode"])
    sheet.append(["2026-12-28", None, "Asha", "D1", "Physics", "8:00 AM", "9:00 AM", None, None])
    sheet.append(["2026-12-28", None, "BREAK", "D1", None, "10:00 AM", "10:20 AM", None, None])
    sheet.append(["2026-12-28", None, "Self Study", "D1", None, "9:00 AM", "10:00 AM", None, None])
    buffer = BytesIO()
    workbook.save(buffer)

    created: list[dict] = []
    monkeypatch.setattr(timetable, "get_supabase_admin_client", lambda: _NoRows())
    monkeypatch.setattr(timetable, "ensure_system_staff_member", lambda school_id, session_type: {"id": "sys"})
    monkeypatch.setattr(timetable, "create_timetable_entry_supabase", lambda school_id, payload: created.append(payload) or {"id": "x"})
    client = TestClient(_admin_app())
    files = {"file": ("t.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}

    body = client.post("/api/timetable/upload?only_this_date=true", files=files).json()
    assert body["created"] == 3 and body["errors"] == []
    assert all(p["start_date"] == "2026-12-28" and p["end_date"] == "2026-12-28" for p in created)
    assert all(p["day_of_week"] == "monday" for p in created)
    by_type = {p["session_type"]: p for p in created}
    assert by_type["break_time"]["teacher_id"] is None and by_type["break_time"]["subject"] == "Break Time"
    assert by_type["self_study"]["subject"] == "Self Study"

    created.clear()
    client.post("/api/timetable/upload", files=files)
    assert created and all(p["end_date"] is None for p in created)  # repeats every week from the date


def test_one_day_break_keeps_to_its_date():
    weekly_break = {"metadata": {"ui_session_type": "break_time"}, "start_date": "2026-12-28", "end_date": None}
    assert not supabase_timetable._is_outside_date_range(weekly_break, "2026-01-05")
    one_day_break = {**weekly_break, "end_date": "2026-12-28"}
    assert not supabase_timetable._is_outside_date_range(one_day_break, "2026-12-28")
    assert supabase_timetable._is_outside_date_range(one_day_break, "2027-01-04")
    assert supabase_timetable._is_outside_date_range(one_day_break, "2026-12-21")


# ---------------------------------------------------------------- clashes respect the entries' dates
def test_teacher_entries_in_separate_date_ranges_do_not_clash(fake_table):
    # Ended in January; the new entry starts in March: same day and time, no clash.
    fake_table["rows"] = [_db_row(1, start_date="2026-01-01", end_date="2026-01-31")]
    assert not supabase_timetable.check_teacher_conflicts(
        "school-1", "t-1", "monday", "09:00", "10:00", start_date="2026-03-01", end_date=None
    )
    # The reverse order (existing entry later than the new one) is also no clash.
    fake_table["rows"] = [_db_row(2, start_date="2026-03-01", end_date=None)]
    assert not supabase_timetable.check_teacher_conflicts(
        "school-1", "t-1", "monday", "09:00", "10:00", start_date="2026-01-01", end_date="2026-02-28"
    )


def test_teacher_entries_with_overlapping_date_ranges_clash(fake_table):
    fake_table["rows"] = [_db_row(1, start_date="2026-01-01", end_date="2026-03-15")]
    assert supabase_timetable.check_teacher_conflicts(
        "school-1", "t-1", "monday", "09:30", "10:30", start_date="2026-03-01", end_date="2026-04-30"
    )
    # Ranges that share only one day still clash.
    assert supabase_timetable.check_teacher_conflicts(
        "school-1", "t-1", "monday", "09:30", "10:30", start_date="2026-03-15", end_date=None
    )


def test_open_ended_and_undated_entries_clash_with_everything_after_their_start(fake_table):
    # Existing entry without any dates runs always.
    fake_table["rows"] = [_db_row(1)]
    assert supabase_timetable.check_teacher_conflicts(
        "school-1", "t-1", "monday", "09:00", "10:00", start_date="2030-05-01", end_date="2030-05-31"
    )
    # Existing open-ended entry from March clashes with a new entry from June...
    fake_table["rows"] = [_db_row(2, start_date="2026-03-01", end_date=None)]
    assert supabase_timetable.check_teacher_conflicts(
        "school-1", "t-1", "monday", "09:00", "10:00", start_date="2026-06-01", end_date=None
    )
    # ...and with a new undated entry, but not with one that ends before March.
    assert supabase_timetable.check_teacher_conflicts("school-1", "t-1", "monday", "09:00", "10:00")
    assert not supabase_timetable.check_teacher_conflicts(
        "school-1", "t-1", "monday", "09:00", "10:00", start_date=None, end_date="2026-02-27"
    )


def test_room_and_batch_clashes_respect_dates(fake_table):
    fake_table["rows"] = [
        _db_row(1, room_id="r-1", class_name="Target Batch", start_date="2026-01-01", end_date="2026-01-31"),
    ]
    assert not supabase_timetable.check_room_conflicts(
        "school-1", "r-1", "monday", "09:00", "10:00", start_date="2026-03-01"
    )
    assert supabase_timetable.check_room_conflicts(
        "school-1", "r-1", "monday", "09:00", "10:00", start_date="2026-01-15"
    )
    assert not supabase_timetable.check_batch_conflicts(
        "school-1", "Target Batch", "monday", "09:00", "10:00", start_date="2026-02-01", end_date="2026-02-28"
    )
    assert [row["id"] for row in supabase_timetable.check_batch_conflicts(
        "school-1", "Target Batch", "monday", "09:00", "10:00", start_date="2026-01-31", end_date="2026-02-28"
    )] == ["e-00001"]


def test_break_and_self_study_staff_is_created_without_select_after_insert(monkeypatch):
    """insert() has no .select().single() in supabase-py; the first Self Study used to fail with that error."""

    class _InsertOnly:
        def __init__(self, store):
            self.store = store

        def execute(self):
            row = {"id": "sys-1", **self.store["payload"]}
            self.store["rows"].append(row)
            return _Result([row])

    class _Client:
        def __init__(self):
            self.store = {"rows": [], "payload": None}

        def table(self, _name):
            return self

        def select(self, *_a):
            return self

        def eq(self, *_a):
            return self

        def limit(self, _n):
            return self

        def execute(self):
            return _Result(list(self.store["rows"]))

        def insert(self, payload):
            self.store["payload"] = payload
            return _InsertOnly(self.store)

    client = _Client()
    monkeypatch.setattr(supabase_timetable, "get_supabase_admin_client", lambda: client)
    created = supabase_timetable._ensure_system_staff_member("school-1", "self_study")
    assert created == {"id": "sys-1", "full_name": "SELF STUDY"}
    # The second call finds the same row instead of adding another.
    assert supabase_timetable._ensure_system_staff_member("school-1", "self_study")["id"] == "sys-1"
    assert len(client.store["rows"]) == 1


def test_upload_reports_a_room_it_cannot_find(monkeypatch):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Date", "Day", "Teacher", "Batch/Class", "Subject", "Start Time", "End Time", "Room", "Mode"])
    sheet.append(["2026-12-28", None, "Asha", "D1", "Physics", "8:00 AM", "9:00 AM", "Room 999", None])
    buffer = BytesIO()
    workbook.save(buffer)
    created: list[dict] = []
    monkeypatch.setattr(timetable, "get_supabase_admin_client", lambda: _NoRows())
    monkeypatch.setattr(timetable, "create_timetable_entry_supabase", lambda school_id, payload: created.append(payload) or {"id": "x"})
    body = TestClient(_admin_app()).post(
        "/api/timetable/upload",
        files={"file": ("t.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    ).json()
    assert body["created"] == 0 and not created
    assert body["errors"] == ["Row 2: Room 'Room 999' was not found in the room list"]


def test_ilike_pattern_avoids_percent_escapes():
    from app.services.supabase_admin import ilike_contains

    # '%203%' would reach PostgREST as ' 3%', and '%Aakash%' as a broken byte.
    assert ilike_contains("203") == "*203*"
    assert ilike_contains("Aakash") == "*Aakash*"
    assert ilike_contains("BLOCK A - 201", loose_spaces=True) == "*BLOCK*A*-*201*"
    assert ilike_contains("11th AIIMS | 1") == "*11th AIIMS | 1*"
    assert "%" not in ilike_contains("50% off")


def test_upload_finds_clashes_inside_the_sheet(monkeypatch):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Date", "Day", "Teacher", "Batch/Class", "Subject", "Start Time", "End Time", "Room", "Mode"])
    sheet.append(["2026-12-28", None, "Asha", "D1", "Physics", "8:00 AM", "9:00 AM", None, None])
    sheet.append(["2026-12-28", None, "Asha", "D2", "Physics", "8:30 AM", "9:30 AM", None, None])   # same teacher
    sheet.append(["2026-12-28", None, "BREAK", "D1", None, "8:00 AM", "8:20 AM", None, None])        # same batch
    sheet.append(["2026-12-28", None, "Asha", "D1, D3", "Physics", "9:00 AM", "10:00 AM", None, None])  # starts as row 2 ends
    buffer = BytesIO()
    workbook.save(buffer)
    created: list[dict] = []
    monkeypatch.setattr(timetable, "get_supabase_admin_client", lambda: _NoRows())
    monkeypatch.setattr(timetable, "ensure_system_staff_member", lambda school_id, session_type: {"id": "sys"})
    monkeypatch.setattr(timetable, "create_timetable_entry_supabase", lambda school_id, payload: created.append(payload) or {"id": "x"})
    body = TestClient(_admin_app()).post(
        "/api/timetable/upload?only_this_date=true",
        files={"file": ("t.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    ).json()
    assert body["created"] == 2
    assert body["errors"] == [
        "Row 3: Teacher is also in row 2 of this sheet at the same time",
        "Row 4: Batch already has row 2 of this sheet at the same time",
    ]


def test_upload_teacher_lookup_prefers_the_exact_name_and_refuses_a_guess(monkeypatch):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Date", "Day", "Teacher", "Batch/Class", "Subject", "Start Time", "End Time", "Room", "Mode"])
    sheet.append(["2026-12-28", None, "asha", "D1", "Physics", "8:00 AM", "9:00 AM", None, None])     # exact, any case
    sheet.append(["2026-12-28", None, "Rani", "D2", "Physics", "8:00 AM", "9:00 AM", None, None])     # one partial match
    sheet.append(["2026-12-28", None, "As", "D3", "Physics", "8:00 AM", "9:00 AM", None, None])       # two partial matches
    buffer = BytesIO()
    workbook.save(buffer)
    created: list[dict] = []
    monkeypatch.setattr(timetable, "get_supabase_admin_client", lambda: _NoRows())
    monkeypatch.setattr(timetable, "create_timetable_entry_supabase", lambda school_id, payload: created.append(payload) or {"id": "x"})
    body = TestClient(_admin_app()).post(
        "/api/timetable/upload",
        files={"file": ("t.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    ).json()
    assert sorted(p["teacher_id"] for p in created) == ["t-1", "t-2"]
    assert body["errors"] == ["Row 4: Teacher 'As' matches more than one teacher (Asha, Asha Rani); write the full name"]


def test_week_range_keeps_entries_that_run_on_any_day_of_the_week():
    one_day = {"start_date": "2026-12-28", "end_date": "2026-12-28", "metadata": {}}
    weekly_from_jan = {"start_date": "2027-01-04", "end_date": None, "metadata": {}}
    weekly_break = {"start_date": "2027-02-01", "end_date": None, "metadata": {"ui_session_type": "break_time"}}
    week = ("2026-12-28", "2027-01-03")
    assert supabase_timetable._runs_within_range(one_day, *week)
    assert not supabase_timetable._runs_within_range(one_day, "2027-01-04", "2027-01-10")
    assert not supabase_timetable._runs_within_range(weekly_from_jan, *week)
    assert supabase_timetable._runs_within_range(weekly_break, *week)
