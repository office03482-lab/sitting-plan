"""An assignment sent to chosen batches reaches only students of those batches."""

from app.services import supabase_lms as lms

SCHOOL = "school-1"
COURSE = {"id": "course-1", "is_active": True, "is_published": True, "visibility": "batch", "batch_id": None}


def _assignment(assignment_id, batch_ids, status="published"):
    return {"id": assignment_id, "course_id": "course-1", "status": status, "batch_assignment_ids": batch_ids}


def _patch(monkeypatch, assignments):
    monkeypatch.setattr(lms, "_load_assignment_rows", lambda *args, **kwargs: list(assignments))
    monkeypatch.setattr(lms, "list_courses", lambda school_id, student=None, **kwargs: [COURSE])


def test_student_sees_only_assignments_for_own_batch(monkeypatch):
    _patch(monkeypatch, [
        _assignment("for-a", ["batch-a"]),
        _assignment("for-b", ["batch-b"]),
        _assignment("for-a-and-b", ["batch-a", "batch-b"]),
        _assignment("for-everyone", []),
        _assignment("draft-for-a", ["batch-a"], status="draft"),
    ])

    seen = {item["id"] for item in lms.list_assignments(SCHOOL, student={"id": "s1", "batch_id": "batch-a"})}

    assert seen == {"for-a", "for-a-and-b", "for-everyone"}


def test_student_without_batch_sees_only_whole_course_assignments(monkeypatch):
    _patch(monkeypatch, [_assignment("for-a", ["batch-a"]), _assignment("for-everyone", [])])

    seen = {item["id"] for item in lms.list_assignments(SCHOOL, student={"id": "s2", "batch_id": None})}

    assert seen == {"for-everyone"}


def test_staff_list_is_not_filtered_by_batch(monkeypatch):
    _patch(monkeypatch, [_assignment("for-a", ["batch-a"]), _assignment("for-b", ["batch-b"])])

    seen = {item["id"] for item in lms.list_assignments(SCHOOL)}

    assert seen == {"for-a", "for-b"}
