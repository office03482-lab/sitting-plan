"""Learning Hub (LMS): saves that crashed, paging past 1000 rows, due-date time zone, progress maths."""
from __future__ import annotations

import json
from datetime import datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.services import supabase_lms

SCHOOL = "school-1"


class FakeQuery:
    """Answers like Supabase/PostgREST: filters, ordering, and never more than 1000 rows per response."""

    def __init__(self, db, name):
        self.db, self.name = db, name
        self.filters, self.orders, self.window, self.cap = [], [], None, None
        self.mode, self.payload = "select", None

    # read
    def select(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self.filters.append(lambda r, c=col, v=val: str(r.get(c)) == str(v) if not isinstance(v, bool) else r.get(c) is v)
        return self

    def in_(self, col, vals):
        wanted = {str(v) for v in vals}
        self.filters.append(lambda r, c=col: str(r.get(c)) in wanted)
        return self

    def is_(self, col, val):
        assert val == "null"
        self.filters.append(lambda r, c=col: r.get(c) is None)
        return self

    def order(self, col, desc=False):
        self.orders.append((col, desc))
        return self

    def range(self, start, end):
        self.window = (start, end)
        return self

    def limit(self, n):
        self.cap = n
        return self

    # write
    def insert(self, payload):
        self.mode, self.payload = "insert", payload
        return self

    def update(self, payload):
        self.mode, self.payload = "update", payload
        return self

    def execute(self):
        rows = self.db.setdefault(self.name, [])
        if self.mode == "insert":
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            created = []
            for item in items:
                json.dumps(item)  # the real client sends JSON: datetimes etc. would fail here
                row = {"id": str(uuid4()), "deleted_at": None, "created_at": datetime.utcnow().isoformat(), **item}
                rows.append(row)
                created.append(dict(row))
            return SimpleNamespace(data=created)
        hit = [r for r in rows if all(f(r) for f in self.filters)]
        if self.mode == "update":
            json.dumps(self.payload)
            for r in hit:
                r.update(self.payload)
            return SimpleNamespace(data=[dict(r) for r in hit])
        for col, desc in reversed(self.orders):
            hit.sort(key=lambda r, c=col: (r.get(c) is None, str(r.get(c) or "")), reverse=desc)
        start, end = self.window or (0, 999)
        size = min(end - start + 1, 1000)
        if self.cap is not None:
            size = min(size, self.cap)
        return SimpleNamespace(data=[dict(r) for r in hit[start : start + size]])


class FakeClient:
    def __init__(self, db=None):
        self.db = db if db is not None else {}

    def table(self, name):
        return FakeQuery(self.db, name)

    def schema(self, schema):
        return SimpleNamespace(table=lambda name: FakeQuery(self.db, f"{schema}.{name}"))


@pytest.fixture
def db(monkeypatch):
    client = FakeClient()
    monkeypatch.setattr(supabase_lms, "get_supabase_admin_client", lambda: client)
    return client.db


def _course(db, **extra):
    row = {"id": str(uuid4()), "school_id": SCHOOL, "title": "Physics", "visibility": "public", "is_published": True,
           "is_active": True, "deleted_at": None, "metadata": "{}", "created_at": "2026-01-01T00:00:00"}
    row.update(extra)
    db.setdefault("lms_courses", []).append(row)
    return row


def _module(db, course_id):
    row = {"id": str(uuid4()), "school_id": SCHOOL, "course_id": course_id, "title": "Unit 1", "display_order": 1,
           "is_active": True, "deleted_at": None, "metadata": "{}", "created_at": "2026-01-01T00:00:00"}
    db.setdefault("lms_course_modules", []).append(row)
    return row


def _lesson(db, course_id, module_id, title="L", created_at="2026-01-01T00:00:00"):
    row = {"id": str(uuid4()), "school_id": SCHOOL, "course_id": course_id, "module_id": module_id, "title": title,
           "lesson_type": "video", "display_order": 1, "is_active": True, "deleted_at": None, "metadata": "{}",
           "created_at": created_at}
    db.setdefault("lms_lessons", []).append(row)
    return row


def _assignment(db, course_id, status="published", **extra):
    row = {"id": str(uuid4()), "school_id": SCHOOL, "course_id": course_id, "title": "HW", "status": status,
           "max_score": 10, "is_active": True, "deleted_at": None, "metadata": "{}", "due_at": None}
    row.update(extra)
    db.setdefault("lms_assignments", []).append(row)
    return row


STUDENT = {"id": "stu-1", "batch_id": "b1", "class_name": "XI", "section": "A", "full_name": "Asha"}


def test_json_object_is_always_a_dict():
    assert supabase_lms._normalize_json_object(None) == {}
    assert supabase_lms._normalize_json_object("{}") == {}
    assert supabase_lms._normalize_json_object('{"a": 1}') == {"a": 1}
    assert supabase_lms._normalize_json_object("not json") == {}
    assert supabase_lms._normalize_json_object({"a": 1}) == {"a": 1}


def test_create_assignment_with_files_and_a_local_due_time(db):
    course = _course(db)
    created = supabase_lms.create_assignment(SCHOOL, None, {
        "course_id": course["id"], "title": "Worksheet 1", "status": "published",
        "due_at": datetime(2026, 12, 28, 10, 0),  # from <input type="datetime-local">: no zone
        "reference_files": [{"title": "Sheet", "url": "https://x/s.pdf", "file_type": "pdf"}],
        "batch_assignment_ids": ["b1", " "], "metadata": {},
    })
    stored = db["lms_assignments"][-1]
    assert stored["due_at"] == "2026-12-28T10:00:00+05:30"
    assert created["reference_files"] == [{"title": "Sheet", "url": "https://x/s.pdf", "file_type": "pdf"}]
    assert created["batch_assignment_ids"] == ["b1"]


def test_update_assignment_due_date_and_metadata(db):
    course = _course(db)
    assignment = _assignment(db, course["id"])
    updated = supabase_lms.update_assignment(SCHOOL, assignment["id"], None, {
        "due_at": datetime(2026, 12, 28, 23, 30), "metadata": {"note": "x"}, "reference_files": [{"title": "A"}],
    })
    assert db["lms_assignments"][0]["due_at"] == "2026-12-28T23:30:00+05:30"
    assert updated["metadata"]["note"] == "x" and updated["reference_files"] == [{"title": "A"}]


def test_student_can_submit_with_files_but_not_to_a_draft(db):
    course = _course(db)
    published = _assignment(db, course["id"])
    draft = _assignment(db, course["id"], status="draft")
    result = supabase_lms.submit_assignment(SCHOOL, published["id"], STUDENT, None, {
        "submission_text": "answer", "submission_files": [{"title": "a.pdf", "url": "https://x/a.pdf"}], "metadata": {},
    })
    assert result["status"] == "submitted"
    assert result["submission_files"] == [{"title": "a.pdf", "url": "https://x/a.pdf"}]
    with pytest.raises(HTTPException) as err:
        supabase_lms.submit_assignment(SCHOOL, draft["id"], STUDENT, None, {"submission_text": "x", "metadata": {}})
    assert err.value.status_code == 403


def test_lesson_with_resources_is_saved(db):
    course = _course(db)
    module = _module(db, course["id"])
    lesson = supabase_lms.create_lesson(SCHOOL, None, {
        "course_id": course["id"], "module_id": module["id"], "title": "Kinematics", "metadata": {},
        "resources": [{"title": "Notes", "resource_type": "pdf", "resource_url": "https://x/n.pdf", "metadata": {}}],
    })
    assert [r["title"] for r in lesson["resources"]] == ["Notes"]


def test_progress_saves_and_completion_sticks(db):
    course = _course(db)
    module = _module(db, course["id"])
    lesson = _lesson(db, course["id"], module["id"])
    base = {"course_id": course["id"], "lesson_id": lesson["id"], "metadata": {}}
    first = supabase_lms.update_progress(SCHOOL, STUDENT, {**base, "watch_percentage": 140, "last_watched_position_seconds": 30})
    assert first["watch_percentage"] == 100 and first["is_completed"] is True
    later = supabase_lms.update_progress(SCHOOL, STUDENT, {**base, "watch_percentage": 20})
    assert later["is_completed"] is True and later["completed_at"] == first["completed_at"]
    assert len(db["lms_student_progress"]) == 1


def test_private_course_reads_assigned_students_from_text_metadata():
    course = {"is_active": True, "is_published": True, "visibility": "private",
              "metadata": json.dumps({"assigned_student_ids": ["stu-1"]})}
    assert supabase_lms._course_visible_to_student(course, STUDENT) is True
    assert supabase_lms._course_visible_to_student(course, {**STUDENT, "id": "other"}) is False


def test_parent_fallback_reads_every_student(db):
    students = [{"id": f"st{i:05d}", "school_id": SCHOOL, "is_active": True, "metadata": "{}"} for i in range(1248)]
    students[-1]["metadata"] = json.dumps({"parent_email": "mom@example.com"})
    db["students"] = students
    linked = supabase_lms._list_parent_linked_students(SCHOOL, None, "Mom@example.com")
    assert [s["id"] for s in linked] == ["st01247"]


def test_assignments_of_deleted_courses_are_hidden_and_counts_are_paged(db):
    live = _course(db)
    gone = _course(db, deleted_at="2026-06-17T00:00:00", is_active=False)
    kept = _assignment(db, live["id"])
    _assignment(db, gone["id"])
    db["lms_assignment_submissions"] = [
        {"id": f"sub{i:05d}", "school_id": SCHOOL, "assignment_id": kept["id"], "student_id": f"s{i}", "deleted_at": None}
        for i in range(1500)
    ]
    rows = supabase_lms._load_assignment_rows(SCHOOL, include_inactive=True)
    assert [r["id"] for r in rows] == [kept["id"]]
    assert rows[0]["submission_count"] == 1500


def test_student_course_cards_do_not_count_draft_assignments(db):
    course = _course(db)
    _assignment(db, course["id"])
    _assignment(db, course["id"], status="draft")
    [card] = supabase_lms.list_courses(SCHOOL, student=STUDENT)
    assert card["assignment_count"] == 1
    assert supabase_lms.get_course(SCHOOL, course["id"], student=STUDENT)["assignment_count"] == 1
    assert supabase_lms.list_courses(SCHOOL, include_inactive=True)[0]["assignment_count"] == 2


def test_lessons_with_the_same_order_number_keep_creation_order(db):
    course = _course(db)
    module = _module(db, course["id"])
    _lesson(db, course["id"], module["id"], "Second", created_at="2026-01-02T00:00:00")
    _lesson(db, course["id"], module["id"], "First", created_at="2026-01-01T00:00:00")
    [loaded] = supabase_lms.list_modules(SCHOOL, course["id"])
    assert [lesson["title"] for lesson in loaded["lessons"]] == ["First", "Second"]


def test_dashboard_course_progress_uses_current_lessons(db, monkeypatch):
    monkeypatch.setattr(supabase_lms, "_attendance_signal", lambda *_a: 0.0)
    course = _course(db)
    module = _module(db, course["id"])
    done = _lesson(db, course["id"], module["id"], "Done")
    _lesson(db, course["id"], module["id"], "Added later")
    progress = [{"student_id": "stu-1", "course_id": course["id"], "lesson_id": done["id"], "is_completed": True,
                 "course_completion_percentage": 100.0, "watch_percentage": 100}]
    enrolled = [supabase_lms.get_course(SCHOOL, course["id"], student=STUDENT)]
    dashboard = supabase_lms._build_student_success_dashboard(SCHOOL, STUDENT, progress, enrolled)
    assert dashboard["course_summaries"][0]["progress_percentage"] == 50.0


def test_dashboard_course_with_no_lessons_is_zero_percent(db, monkeypatch):
    monkeypatch.setattr(supabase_lms, "_attendance_signal", lambda *_a: 0.0)
    course = _course(db)
    enrolled = [supabase_lms.get_course(SCHOOL, course["id"], student=STUDENT)]
    dashboard = supabase_lms._build_student_success_dashboard(SCHOOL, STUDENT, [], enrolled)
    assert dashboard["course_summaries"][0]["progress_percentage"] == 0.0


def test_grade_must_be_within_max_score(db):
    course = _course(db)
    assignment = _assignment(db, course["id"])
    supabase_lms.submit_assignment(SCHOOL, assignment["id"], STUDENT, None, {"submission_text": "x", "metadata": {}})
    with pytest.raises(HTTPException) as err:
        supabase_lms.grade_submission(SCHOOL, assignment["id"], "stu-1", None, {"score_awarded": 11})
    assert err.value.status_code == 400
    graded = supabase_lms.grade_submission(SCHOOL, assignment["id"], "stu-1", None, {"score_awarded": 8, "feedback": "Good"})
    assert graded["score_awarded"] == 8 and graded["status"] == "graded"


def test_naive_due_date_is_school_time():
    assert supabase_lms._iso_datetime("2026-12-28T10:00") == "2026-12-28T10:00:00+05:30"
    assert supabase_lms._iso_datetime("2026-12-28T04:30:00Z") == "2026-12-28T04:30:00+00:00"
    assert supabase_lms._iso_datetime(None) is None
    with pytest.raises(HTTPException):
        supabase_lms._iso_datetime("tomorrow")


# ---- private submission files, marking list, edit/delete ----

import asyncio

from app.middleware.tenant_context import TenantContext
from app.routes import lms as lms_routes
from app.services import lms_submission_files
from app.services.scope_engine import PermissionScopeContext


class FakeBucket:
    def __init__(self, calls):
        self.calls = calls

    def create_signed_urls(self, paths, seconds):
        self.calls.append(list(paths))
        return [{"path": path, "signedURL": f"https://signed/{path}?t={seconds}"} for path in paths]


@pytest.fixture
def signed(monkeypatch):
    calls: list[list[str]] = []
    monkeypatch.setattr(lms_submission_files, "_storage", lambda: SimpleNamespace(from_=lambda bucket: FakeBucket(calls)))
    return calls


def _scope(scope="school", batches=None, profile_id="teacher-1"):
    return PermissionScopeContext(
        user=SimpleNamespace(), permission_key="lms.manage", scope=scope, role_key="teacher", school_id=SCHOOL,
        profile_id=profile_id, assigned_batches=batches or [],
    )


def test_private_submission_file_is_saved_by_path_only(db):
    course = _course(db)
    assignment = _assignment(db, course["id"])
    path = f"{SCHOOL}/stu-1/abc-answer.pdf"
    result = supabase_lms.submit_assignment(SCHOOL, assignment["id"], STUDENT, None, {
        "attachment_url": "https://signed/link?token=1",
        "submission_files": [
            {"title": "answer.pdf", "url": "https://signed/link?token=1", "file_type": "pdf", "storage_path": path},
            {"title": "old.pdf", "url": "https://public/old.pdf", "file_type": "pdf"},
        ],
        "metadata": {},
    })
    stored = db["lms_assignment_submissions"][0]
    assert stored["attachment_url"] is None  # a signed link expires; it must not be stored
    assert result["submission_files"] == [
        {"title": "answer.pdf", "file_type": "pdf", "storage_path": path, "bucket": "assignment-submissions-private"},
        {"title": "old.pdf", "url": "https://public/old.pdf", "file_type": "pdf"},
    ]


def test_student_cannot_attach_another_students_file(db):
    course = _course(db)
    assignment = _assignment(db, course["id"])
    for path in (f"{SCHOOL}/stu-2/x.pdf", f"other-school/stu-1/x.pdf", f"{SCHOOL}/stu-1/../stu-2/x.pdf"):
        with pytest.raises(HTTPException) as err:
            supabase_lms.submit_assignment(SCHOOL, assignment["id"], STUDENT, None, {
                "submission_files": [{"title": "x", "storage_path": path}], "metadata": {},
            })
        assert err.value.status_code == 400
    assert not db.get("lms_assignment_submissions")


def test_private_files_get_signed_links_in_one_call_and_old_links_stay(signed):
    first = {"submission_files": [{"title": "a", "storage_path": "s/1/a.pdf"}, {"title": "old", "url": "https://public/old.pdf"}]}
    second = {"submission_files": [{"title": "b", "storage_path": "s/2/b.pdf"}]}
    lms_submission_files.sign_submissions([first, None, second])
    assert len(signed) == 1 and sorted(signed[0]) == ["s/1/a.pdf", "s/2/b.pdf"]
    assert first["submission_files"][0]["url"].startswith("https://signed/s/1/a.pdf")
    assert first["submission_files"][0]["private"] is True
    assert first["submission_files"][1] == {"title": "old", "url": "https://public/old.pdf"}
    lms_submission_files.sign_submissions([{"submission_files": [{"url": "https://public/x"}]}])
    assert len(signed) == 1  # nothing private: no storage call


def test_marking_list_shows_students_late_flag_and_who_has_not_submitted(db, signed):
    course = _course(db, visibility="batch", batch_id="b1")
    assignment = _assignment(db, course["id"], due_at="2026-12-20T10:00:00+05:30")
    db["students"] = [
        {"id": "stu-1", "school_id": SCHOOL, "full_name": "Asha", "roll_number": "R1", "batch_id": "b1", "is_active": True},
        {"id": "stu-2", "school_id": SCHOOL, "full_name": "Bala", "roll_number": "R2", "batch_id": "b1", "is_active": True},
        {"id": "stu-3", "school_id": SCHOOL, "full_name": "Chitra", "roll_number": "R3", "batch_id": "b1", "is_active": True},
        {"id": "stu-9", "school_id": SCHOOL, "full_name": "Other batch", "batch_id": "b2", "is_active": True},
    ]
    db["batches"] = [{"id": "b1", "school_id": SCHOOL, "name": "JEE 2027"}]
    db["lms_assignment_submissions"] = [
        {"id": "s1", "school_id": SCHOOL, "assignment_id": assignment["id"], "student_id": "stu-2", "status": "submitted",
         "submitted_at": "2026-12-20T05:00:00+00:00", "deleted_at": None,
         "metadata": json.dumps({"submission_files": [{"title": "w.pdf", "storage_path": f"{SCHOOL}/stu-2/w.pdf"}]})},
        {"id": "s2", "school_id": SCHOOL, "assignment_id": assignment["id"], "student_id": "stu-1", "status": "graded",
         "submitted_at": "2026-12-20T04:00:00+00:00", "score_awarded": 7, "feedback": "Good", "deleted_at": None,
         "attachment_url": "https://public/old.pdf", "metadata": "{}"},
    ]
    result = lms_routes.api_list_assignment_submissions(assignment["id"], tenant=TenantContext(school_id=SCHOOL), scope_context=_scope())
    rows = result["submissions"]
    assert [row["student_name"] for row in rows] == ["Asha", "Bala"]
    assert [row["is_late"] for row in rows] == [False, True]  # due 04:30 UTC
    assert rows[0]["batch_name"] == "JEE 2027" and rows[0]["roll_number"] == "R1" and rows[0]["score_awarded"] == 7
    assert rows[0]["submission_files"] == [{"title": "Attachment", "url": "https://public/old.pdf", "file_type": "file"}]
    assert rows[1]["submission_files"][0]["url"].startswith("https://signed/")
    assert (result["audience_count"], result["not_submitted_count"]) == (3, 1)
    assert (result["submitted_count"], result["graded_count"], result["late_count"]) == (2, 1, 1)
    assert all(row["can_grade"] for row in rows)


def test_marking_list_is_closed_to_teachers_outside_the_course(db, signed):
    course = _course(db, visibility="batch", batch_id="b1", created_by_profile_id="someone-else")
    assignment = _assignment(db, course["id"])
    outsider = _scope(scope="assigned", batches=[("b2", None)])
    with pytest.raises(HTTPException) as err:
        lms_routes.api_list_assignment_submissions(assignment["id"], tenant=TenantContext(school_id=SCHOOL), scope_context=outsider)
    assert err.value.status_code == 403
    insider = _scope(scope="assigned", batches=[("b1", None)])
    result = lms_routes.api_list_assignment_submissions(assignment["id"], tenant=TenantContext(school_id=SCHOOL), scope_context=insider)
    assert result["submissions"] == []


def test_deleting_a_module_takes_its_lessons_with_it(db):
    course = _course(db)
    gone = _module(db, course["id"])
    kept = _module(db, course["id"])
    _lesson(db, course["id"], gone["id"], "Old")
    _lesson(db, course["id"], kept["id"], "Stays")
    supabase_lms.delete_module(SCHOOL, gone["id"], None)
    assert [lesson["title"] for lesson in supabase_lms.list_lessons(SCHOOL, course_id=course["id"])] == ["Stays"]
    assert supabase_lms.get_course(SCHOOL, course["id"])["lesson_count"] == 1


def test_edit_cannot_blank_a_title(db):
    course = _course(db)
    module = _module(db, course["id"])
    lesson = _lesson(db, course["id"], module["id"])
    assignment = _assignment(db, course["id"])
    for update, item_id in (
        (supabase_lms.update_course, course["id"]),
        (supabase_lms.update_module, module["id"]),
        (supabase_lms.update_lesson, lesson["id"]),
        (supabase_lms.update_assignment, assignment["id"]),
    ):
        with pytest.raises(HTTPException) as err:
            update(SCHOOL, item_id, None, {"title": "  "})
        assert err.value.status_code == 400
    assert supabase_lms.update_module(SCHOOL, module["id"], None, {"title": " Unit 2 "})["title"] == "Unit 2"


def test_edit_clears_due_date_and_description(db):
    course = _course(db)
    assignment = _assignment(db, course["id"], due_at="2026-12-20T10:00:00+05:30", description="old")
    updated = supabase_lms.update_assignment(SCHOOL, assignment["id"], None, {"due_at": None, "description": None, "status": "closed"})
    assert updated["due_at"] is None and updated["description"] is None and updated["status"] == "closed"


def test_teacher_cannot_move_a_course_to_another_batch(db):
    course = _course(db, visibility="batch", batch_id="b1", created_by_profile_id="teacher-1")
    teacher = _scope(scope="assigned", batches=[("b1", None)])
    tenant = TenantContext(school_id=SCHOOL)
    edit = lms_routes.LmsCourseUpdate
    # Saving the full form unchanged (title edit) is fine.
    result = lms_routes.api_update_course(course["id"], edit(title="Physics 2", batch_id="b1"), tenant=tenant, actor={}, scope_context=teacher)
    assert result["title"] == "Physics 2"
    with pytest.raises(HTTPException) as err:
        lms_routes.api_update_course(course["id"], edit(batch_id="b2"), tenant=tenant, actor={}, scope_context=teacher)
    assert err.value.status_code == 403
