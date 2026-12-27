"""Seating generation: every selected student is either seated once or reported as unassigned."""
from app.services import supabase_exams, supabase_rooms, supabase_seating, supabase_students


class _Resp:
    def __init__(self, data):
        self.data = data


def _run(monkeypatch, students, rooms):
    """Runs generation with rooms, students and an exam in memory; returns the result and saved plan rows."""
    rows: list[dict] = []

    class Chain:
        def schema(self, _name):
            return self

        def table(self, _name):
            return self

        def insert(self, row):
            rows.append(row)
            return self

    monkeypatch.setattr(supabase_exams, "get_exam", lambda school_id, exam_id: {"id": exam_id, "name": "Unit Test"})
    monkeypatch.setattr(supabase_rooms, "get_room", lambda school_id, room_id: rooms[room_id])
    monkeypatch.setattr(supabase_students, "list_students", lambda school_id, **kwargs: students)
    monkeypatch.setattr(supabase_seating, "get_supabase_admin_client", lambda: Chain())
    monkeypatch.setattr(
        supabase_seating,
        "_execute_exam_seating_query",
        lambda supabase, build_query: (build_query("exam_seating_plans"), _Resp([{"id": f"plan-{len(rows)}"}]))[1],
    )
    result = supabase_seating.generate_seating_plans("school", "exam", list(rooms), "all_in_one")
    return result, rows


def _students(count_by_batch: dict[str, int]):
    students = []
    for batch, count in count_by_batch.items():
        for index in range(count):
            students.append({"id": f"{batch}-{index}", "full_name": f"{batch} {index}", "roll_number": f"{batch}{index}", "batch": batch})
    return students


def _seated_ids(rows):
    return [
        student["student_id"]
        for row in rows
        for desk in row["plan_metadata"]["layout"]["desks"]
        for student in desk["students"]
    ]


def test_no_selected_student_disappears_between_rooms(monkeypatch):
    # Two batches only: the anti-cheat rules leave seats empty, so some students cannot be seated.
    # Before the fix, room 1 took 12 candidates, seated 2 and the other 10 vanished.
    rooms = {"r1": {"name": "Room 1", "num_benches": 3}, "r2": {"name": "Room 2", "num_benches": 3}}
    students = _students({"D1": 7, "D2": 7})
    result, rows = _run(monkeypatch, students, rooms)

    seated = _seated_ids(rows)
    assert len(seated) == len(set(seated)), "a student was seated twice"
    unassigned = [item["id"] for item in result["unassigned_students"]]
    assert sorted(seated + unassigned) == sorted(item["id"] for item in students)
    assert result["seated_count"] == len(seated)
    assert result["unassigned_count"] == len(unassigned) == len(students) - len(seated)
    assert all(row["is_valid"] for row in rows)


def test_leftovers_of_the_first_room_go_to_the_next(monkeypatch):
    # Room 1 can seat 4 of these 12; with the old code the next 8+ candidates were lost.
    rooms = {"r1": {"name": "Room 1", "num_benches": 3}, "r2": {"name": "Room 2", "num_benches": 10}}
    students = _students({"A": 3, "B": 3, "C": 3, "D": 3})
    result, rows = _run(monkeypatch, students, rooms)
    seated = _seated_ids(rows)
    assert len(seated) == len(set(seated)) == 12
    assert result["unassigned_count"] == 0


def test_exam_name_comes_from_the_title_column():
    exam = {"id": "e1", "title": "ranker", "metadata": {"subjects": ["Physics", "Chemistry"]}}
    serialized = supabase_exams.serialize_exam_response(exam)
    assert serialized["name"] == "ranker"
    assert serialized["subject"] == "Physics, Chemistry"
    payload = supabase_exams.normalize_exam_payload({"name": "Weekly Test", "exam_date": "2026-12-28"})
    assert payload["title"] == "Weekly Test" and "name" not in payload


def test_deleting_an_exam_marks_it_deleted_and_removes_its_seating_plans(monkeypatch):
    calls = []

    class Table:
        current = ""

        def schema(self, _n):
            return self

        def table(self, name):
            self.current = name
            return self

        def select(self, *_a):
            return self

        def eq(self, *_a):
            return self

        def limit(self, _n):
            return self

        def update(self, payload):
            calls.append((self.current, "update", payload))
            return self

        def delete(self):
            calls.append((self.current, "delete", None))
            return self

        def execute(self):
            return _Resp([{"id": "e1"}])

    monkeypatch.setattr(supabase_exams, "get_supabase_admin_client", lambda: Table())
    supabase_exams.delete_exam("school", "e1")
    # The exam row itself is never removed (its marks and results hang off it) ...
    assert ("exams", "delete", None) not in calls
    update = [c for c in calls if c[:2] == ("exams", "update")][0][2]
    assert update["is_active"] is False and update["deleted_at"]
    # ... but its seating plans are, as the confirm message says.
    assert ("seating_plans", "delete", None) in calls


def test_a_new_exam_without_duration_uses_the_table_default():
    # duration_minutes is NOT NULL (default 120): sending null failed every "Add Exam".
    payload = supabase_exams.normalize_exam_payload({"name": "Weekly Test", "exam_date": "2026-12-28"})
    assert "duration_minutes" not in payload
    assert payload["exam_type"] == "custom" and payload["status"] == "draft"


def test_renaming_an_exam_keeps_its_type_status_and_duration():
    payload = supabase_exams.normalize_exam_payload(
        {"name": "Weekly Test 2", "exam_date": "2026-12-29"}, for_update=True
    )
    assert payload == {"title": "Weekly Test 2", "exam_date": "2026-12-29", "metadata": {}}


def test_a_missing_seating_table_gives_a_clear_message_not_offline_seats():
    import pytest
    from fastapi import HTTPException

    tried = []

    def build(table_name):
        tried.append(table_name)

        class Query:
            def execute(self):
                raise RuntimeError("{'code': 'PGRST205', 'message': \"Could not find the table 'exam.seating_plans' in the schema cache\"}")

        return Query()

    with pytest.raises(HTTPException) as missing:
        supabase_seating._execute_exam_seating_query(object(), build)
    assert missing.value.status_code == 503
    assert "20261227_074_recreate_seating_plans.sql" in missing.value.detail
    assert tried == ["seating_plans"]  # never the offline exam seat table
