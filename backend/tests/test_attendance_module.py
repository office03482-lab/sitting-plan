"""Attendance module: rosters, records and reports must not stop at Supabase's 1000-row page."""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timezone
from types import SimpleNamespace

from app.routes import attendance as attendance_routes
from app.services import supabase_attendance as A

SCHOOL = "11111111-1111-1111-1111-111111111111"
SUBJECT = "22222222-2222-2222-2222-222222222222"


def _uuid(prefix: int, i: int) -> str:
    return f"{prefix:08d}-0000-4000-8000-{i:012d}"


class PagedTable:
    """Answers like Supabase: never more than 1000 rows in one response."""

    def __init__(self, rows, log=None):
        self.rows = rows
        self.filters = []
        self.window = None
        self.log = log if log is not None else {}

    def select(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self.filters.append(lambda r, c=col, v=val: str(r.get(c)) == str(v))
        return self

    def in_(self, col, values):
        wanted = {str(v) for v in values}
        self.filters.append(lambda r, c=col: str(r.get(c)) in wanted)
        return self

    def gte(self, col, val):
        self.filters.append(lambda r, c=col, v=val: str(r.get(c)) >= str(v))
        return self

    def lte(self, col, val):
        self.filters.append(lambda r, c=col, v=val: str(r.get(c)) <= str(v))
        return self

    def or_(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, n):
        self.window = (0, n - 1)
        return self

    def range(self, start, end):
        self.window = (start, end)
        return self

    def update(self, payload):
        self.log["update"] = payload
        return self

    def execute(self):
        hit = [r for r in self.rows if all(f(r) for f in self.filters)]
        if "update" in self.log and self.log.get("update") is not None and self.window is None:
            return SimpleNamespace(data=[dict(r, **self.log["update"]) for r in hit])
        start, end = self.window or (0, 999)
        return SimpleNamespace(data=hit[start : min(end + 1, start + 1000)], count=len(hit))


class FakeClient:
    def __init__(self, tables, log=None):
        self.tables = tables
        self.log = log if log is not None else {}

    def table(self, name):
        return PagedTable(self.tables.get(name, []), self.log)

    def schema(self, _name):
        return self


def test_student_marking_roster_includes_students_after_the_first_thousand(monkeypatch):
    # 1200 students in the school, alphabetically the selected batch sits at the end (names Z...).
    students = [
        {"id": _uuid(1, i), "school_id": SCHOOL, "full_name": f"A{i:05d}", "class_name": "Other", "section": "A",
         "roll_number": str(i), "is_active": True}
        for i in range(1100)
    ] + [
        {"id": _uuid(2, i), "school_id": SCHOOL, "full_name": f"Z{i:05d}", "class_name": "Dropper", "section": "D1",
         "roll_number": str(i), "is_active": True}
        for i in range(100)
    ]
    client = FakeClient({
        "students": students,
        "subjects": [{"id": SUBJECT, "school_id": SCHOOL, "name": "Physics", "class_name": "", "batch_id": None, "metadata": {}}],
        "student_attendance": [],
    })
    monkeypatch.setattr(A, "get_supabase_admin_client", lambda: client)
    monkeypatch.setattr(A, "_fetch_batches", lambda _school: {})

    payload = A.get_student_marking(
        SCHOOL, date_value="2026-12-27", class_name="Dropper", section="D1", subject_id=SUBJECT
    )

    assert len(payload["students"]) == 100


def test_student_marking_prefills_saved_status_past_the_first_thousand_rows(monkeypatch):
    students = [
        {"id": _uuid(3, i), "school_id": SCHOOL, "full_name": f"S{i:05d}", "class_name": "Big", "section": "A",
         "roll_number": str(i), "is_active": True}
        for i in range(1300)
    ]
    saved = [
        {"id": _uuid(4, i), "school_id": SCHOOL, "student_id": s["id"], "subject_id": SUBJECT,
         "attendance_date": "2026-12-27", "status": "absent", "absence_reason": None}
        for i, s in enumerate(students)
    ]
    client = FakeClient({
        "students": students,
        "subjects": [{"id": SUBJECT, "school_id": SCHOOL, "name": "Physics", "class_name": "", "batch_id": None, "metadata": {}}],
        "student_attendance": saved,
    })
    monkeypatch.setattr(A, "get_supabase_admin_client", lambda: client)
    monkeypatch.setattr(A, "_fetch_batches", lambda _school: {})

    payload = A.get_student_marking(SCHOOL, date_value="2026-12-27", class_name="Big", section="A", subject_id=SUBJECT)

    assert len(payload["students"]) == 1300
    assert all(row["status"] == "absent" for row in payload["students"])


def test_staff_attendance_chunk_reads_every_row(monkeypatch):
    staff_ids = [_uuid(5, i) for i in range(60)]
    rows = [
        {"id": _uuid(6, n), "school_id": SCHOOL, "staff_member_id": staff_ids[n % 60],
         "attendance_date": f"2026-12-{(n // 60) % 28 + 1:02d}", "status": "present"}
        for n in range(1680)
    ]
    monkeypatch.setattr(A, "get_supabase_admin_client", lambda: FakeClient({"staff_attendance": rows}))

    got = A._execute_staff_attendance_chunk(SCHOOL, staff_ids)

    assert len(got) == 1680


def test_staff_records_without_limit_returns_everything_newest_first(monkeypatch):
    staff = [{"id": _uuid(7, i), "name": f"Staff {i}", "staff_id": f"E{i}", "department": "Teaching"} for i in range(3)]
    rows = [
        {"id": _uuid(8, n), "staff_member_id": staff[n % 3]["id"], "attendance_date": f"2026-12-{n % 27 + 1:02d}",
         "status": "present"}
        for n in range(700)
    ]
    monkeypatch.setattr(A, "_fetch_all_staff", lambda *_a, **_k: staff)
    monkeypatch.setattr(A, "_execute_staff_attendance_chunk", lambda *_a, **_k: rows)

    got = A.list_staff_records(SCHOOL, limit=None)

    assert len(got) == 700
    dates = [item["date"] for item in got]
    assert dates == sorted(dates, reverse=True)
    assert len(A.list_staff_records(SCHOOL, skip=0, limit=100)) == 100


def test_leave_decision_never_writes_a_name_into_the_profile_id_column(monkeypatch):
    log: dict = {}
    leave_id = _uuid(9, 1)
    client = FakeClient(
        {"leave_requests": [{"id": leave_id, "school_id": SCHOOL, "staff_member_id": "", "status": "pending"}]},
        log,
    )
    monkeypatch.setattr(A, "get_supabase_admin_client", lambda: client)

    A.approve_leave_request(SCHOOL, leave_id, status="approved", approved_by="HR Admin")
    assert log["update"] == {"status": "approved", "approver_profile_id": None}

    profile_id = _uuid(10, 1)
    A.approve_leave_request(SCHOOL, leave_id, status="rejected", approved_by=profile_id)
    assert log["update"] == {"status": "rejected", "approver_profile_id": profile_id}


def test_student_report_reads_every_page(monkeypatch):
    calls = []

    async def fake_records(_school, *, skip, limit, **_kwargs):
        calls.append((skip, limit))
        total = 1234
        return [{"student_id": f"s{i}", "status": "present"} for i in range(skip, min(skip + limit, total))]

    monkeypatch.setattr(attendance_routes, "list_supabase_student_records", fake_records)

    records = asyncio.run(
        attendance_routes.collect_student_report_records(SCHOOL, None, None, None, date(2026, 12, 1), date(2026, 12, 31))
    )

    assert len(records) == 1234
    assert calls[0] == (0, attendance_routes.REPORT_PAGE_SIZE)


def test_today_is_the_indian_date_not_the_utc_date(monkeypatch):
    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            moment = datetime(2026, 12, 26, 20, 0, tzinfo=timezone.utc)  # 01:30 IST on the 27th
            return moment.astimezone(tz) if tz else moment.replace(tzinfo=None)

    monkeypatch.setattr(A, "datetime", FrozenDateTime)
    assert A._today_school() == date(2026, 12, 27)


# ---------------------------------------------------------------- saving attendance a second time corrects it
class UpsertTable(PagedTable):
    """PagedTable plus the upsert the student attendance save uses (unique student+subject+date)."""

    def upsert(self, payload, on_conflict=None):
        keys = [key.strip() for key in str(on_conflict or "").split(",") if key.strip()]
        for item in payload:
            match = next(
                (row for row in self.rows if all(str(row.get(k)) == str(item.get(k)) for k in keys)),
                None,
            )
            if match is not None:
                match.update(item)
            else:
                self.rows.append(dict(item, id=f"att-{len(self.rows) + 1}"))
        self.log.setdefault("upserts", []).append(len(payload))
        return self


class UpsertClient(FakeClient):
    def table(self, name):
        return UpsertTable(self.tables.setdefault(name, []), self.log)


BATCH_ID = "33333333-3333-3333-3333-333333333333"


def _save_setup(monkeypatch, saved_rows=None):
    students = [
        {"id": _uuid(5, i), "school_id": SCHOOL, "full_name": f"Student {i}", "roll_number": str(1040 + i),
         "class_name": "DROPPER NEET", "section": "A", "batch_id": BATCH_ID, "is_active": True}
        for i in range(3)
    ]
    client = UpsertClient({
        "students": students,
        "subjects": [{"id": SUBJECT, "school_id": SCHOOL, "name": "Physics", "class_name": "", "batch_id": None,
                      "metadata": {}, "is_active": True}],
        "student_attendance": list(saved_rows or []),
    })
    monkeypatch.setattr(A, "get_supabase_admin_client", lambda: client)
    monkeypatch.setattr(A, "_fetch_batches", lambda _school: {BATCH_ID: {"id": BATCH_ID, "name": "DROPPER NEET | A"}})
    return client, students


def _save(students, statuses):
    return A.save_student_marking(
        SCHOOL,
        date_value="2026-12-27",
        subject_id=SUBJECT,
        marked_by="Teacher",
        entries=[{"student_id": s["id"], "status": st} for s, st in zip(students, statuses)],
    )


def test_second_save_updates_the_saved_attendance_instead_of_409(monkeypatch):
    client, students = _save_setup(monkeypatch)

    first = _save(students[:2], ["present", "absent"])
    assert first["updated"] is False and first["created_count"] == 2

    # Correct student 0 to absent, student 1 to present, and add student 2 who was not saved yet.
    second = _save(students, ["absent", "present", "present"])

    assert second["updated"] is True
    assert second["updated_count"] == 2 and second["created_count"] == 1
    assert "updated" in second["message"].lower()
    rows = client.tables["student_attendance"]
    assert len(rows) == 3  # no duplicate rows
    by_student = {row["student_id"]: row for row in rows}
    assert by_student[students[0]["id"]]["status"] == "absent"
    assert by_student[students[1]["id"]]["status"] == "present"
    assert by_student[students[1]["id"]]["absence_reason"] is None
    assert by_student[students[2]["id"]]["status"] == "present"


def test_only_newly_absent_students_get_an_absence_notification(monkeypatch):
    saved = [
        {"id": "att-1", "school_id": SCHOOL, "subject_id": SUBJECT, "attendance_date": "2026-12-27",
         "student_id": _uuid(5, 0), "status": "absent"},
    ]
    _client, students = _save_setup(monkeypatch, saved)

    result = _save(students, ["absent", "absent", "present"])

    notified = [item["student_id"] for item in result["absence_notifications"]]
    assert notified == [students[1]["id"]]  # student 0 was already absent


def test_absence_notification_names_the_student_batch_subject_and_date(monkeypatch):
    _client, students = _save_setup(monkeypatch)

    result = _save(students[:1], ["absent"])

    message = result["absence_notifications"][0]["message"]
    assert message == "Student 0 (Roll 1040, DROPPER NEET | A) was marked absent in Physics on 27 Dec 2026."
    assert students[0]["id"] not in message


def test_absence_message_without_batch_uses_class_and_section():
    message = A.build_student_absent_message(
        {"full_name": "Asha Verma", "roll_number": "1042", "class_name": "DROPPER NEET", "section": "A"},
        subject_name="Physics",
        date_value="2026-12-27",
    )
    assert message == "Asha Verma (Roll 1042, DROPPER NEET | A) was marked absent in Physics on 27 Dec 2026."


def test_save_route_sends_the_named_notifications_and_hides_them_from_the_reply(monkeypatch):
    sent = []
    monkeypatch.setattr(
        attendance_routes,
        "save_supabase_student_marking",
        lambda *_a, **_k: {
            "message": "Student attendance updated successfully",
            "updated": True,
            "absence_notifications": [{"student_id": "s-1", "message": "Asha Verma (Roll 1042) was marked absent."}],
        },
    )
    monkeypatch.setattr(
        attendance_routes,
        "create_notification",
        lambda school_id, message, kind, **kwargs: sent.append((message, kind, kwargs.get("metadata"))),
    )
    payload = attendance_routes.StudentAttendanceMarkRequest(
        date=date(2026, 12, 27), subject_id=SUBJECT,
        entries=[{"student_id": "s-1", "status": "absent"}, {"student_id": "s-2", "status": "absent"}],
    )

    result = attendance_routes.save_student_marking(
        payload, tenant=SimpleNamespace(school_id=SCHOOL), actor={"name": "Teacher", "role": "teacher"}
    )

    assert sent == [("Asha Verma (Roll 1042) was marked absent.", "student_absent", {"student_id": "s-1"})]
    assert "absence_notifications" not in result
    assert result["updated"] is True


def test_marking_list_says_when_attendance_is_already_saved(monkeypatch):
    saved = [
        {"id": "att-1", "school_id": SCHOOL, "subject_id": SUBJECT, "attendance_date": "2026-12-27",
         "student_id": _uuid(5, 0), "status": "absent", "absence_reason": None},
    ]
    _save_setup(monkeypatch, saved)
    payload = A.get_student_marking(
        SCHOOL, date_value="2026-12-27", class_name="DROPPER NEET", section="A", subject_id=SUBJECT
    )
    assert payload["already_saved"] is True

    other_day = A.get_student_marking(
        SCHOOL, date_value="2026-12-28", class_name="DROPPER NEET", section="A", subject_id=SUBJECT
    )
    assert other_day["already_saved"] is False
