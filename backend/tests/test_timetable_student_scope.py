"""Timetable for a student login: only the classes of their own batch."""
from types import SimpleNamespace

from app.routes import timetable as routes

ROWS = [
    {"id": "1", "class_name": "Dropper JEE | D1", "teacher_id": "t1"},
    {"id": "2", "class_name": "Dropper JEE | D2", "teacher_id": "t1"},
    {"id": "3", "class_name": "DROPPER NEET | D7, Dropper JEE | D1", "teacher_id": "t2"},
]


def _context(**kwargs):
    base = dict(is_school_wide=False, staff_member_id=None, student_ids=[], school_id="s")
    base.update(kwargs)
    return SimpleNamespace(**base)


def test_a_student_sees_only_their_batch(monkeypatch):
    monkeypatch.setattr(routes, "_student_batch_labels", lambda _school, _ids: ["Dropper JEE | D1"])
    rows = routes._filter_rows_for_scope(ROWS, _context(student_ids=["stu-1"]))
    assert [row["id"] for row in rows] == ["1", "3"]  # a shared class counts too


def test_no_staff_and_no_student_sees_nothing():
    assert routes._filter_rows_for_scope(ROWS, _context()) == []


def test_a_teacher_still_sees_only_their_own_classes():
    rows = routes._filter_rows_for_scope(ROWS, _context(staff_member_id="t2"))
    assert [row["id"] for row in rows] == ["3"]
