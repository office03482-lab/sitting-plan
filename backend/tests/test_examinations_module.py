"""Examinations: online test marking, attempt rules, offline exam marks/results, Question Bank fixes."""
from __future__ import annotations

import itertools
from datetime import datetime, timedelta, timezone
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from openpyxl import Workbook

from app.services import supabase_offline_exams as offline
from app.services import supabase_online_tests as online
from app.services import supabase_question_bank as qb

SCHOOL = "11111111-1111-1111-1111-111111111111"
_ids = itertools.count(1)


class FakeQuery:
    """Enough of the Supabase query builder for these services; never returns more than 1000 rows."""

    def __init__(self, db: "FakeDB", table: str):
        self.db, self.table = db, table
        self.filters: list = []
        self.window = None
        self.limit_n = None
        self.mode = "select"
        self.payload = None
        self.want_count = False

    # filters
    def select(self, *_a, count=None, **_k):
        self.want_count = count == "exact"
        return self

    def eq(self, col, val):
        self.filters.append(lambda r, c=col, v=val: str(r.get(c)) == str(v) if v is not None else r.get(c) is None)
        return self

    def is_(self, col, val):
        self.filters.append(lambda r, c=col: r.get(c) is None)
        return self

    def in_(self, col, values):
        allowed = {str(v) for v in values}
        self.filters.append(lambda r, c=col: str(r.get(c)) in allowed)
        return self

    def or_(self, expression):
        # only "batch_id.eq.X,batch_id.is.null" is used
        parts = expression.split(",")
        col, _, value = parts[0].split(".", 2)
        self.filters.append(lambda r: str(r.get(col)) == value or r.get(col) is None)
        return self

    def order(self, *_a, **_k):
        return self

    def range(self, start, end):
        self.window = (start, end)
        return self

    def limit(self, n):
        self.limit_n = n
        return self

    # writes
    def insert(self, payload):
        self.mode, self.payload = "insert", payload
        return self

    def update(self, payload):
        self.mode, self.payload = "update", payload
        return self

    def _match(self):
        return [r for r in self.db.rows(self.table) if all(f(r) for f in self.filters)]

    def execute(self):
        if self.mode == "insert":
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            created = []
            for item in items:
                row = {"id": f"id-{next(_ids)}", "deleted_at": None, "is_active": True, "created_at": "2026-01-01T00:00:00+00:00", **item}
                self.db.rows(self.table).append(row)
                created.append(dict(row))
            return SimpleNamespace(data=created, count=None)
        if self.mode == "update":
            hit = self._match()
            for row in hit:
                row.update(self.payload)
            return SimpleNamespace(data=[dict(r) for r in hit], count=None)
        hit = self._match()
        total = len(hit)
        if self.window:
            start, end = self.window
            hit = hit[start : min(end + 1, start + 1000)]
        else:
            hit = hit[:1000]
        if self.limit_n is not None:
            hit = hit[: self.limit_n]
        return SimpleNamespace(data=[dict(r) for r in hit], count=total if self.want_count else None)


class FakeDB:
    def __init__(self):
        self.tables: dict[str, list[dict]] = {}

    def rows(self, name):
        return self.tables.setdefault(name, [])

    def table(self, name):
        return FakeQuery(self, name)


@pytest.fixture()
def db(monkeypatch):
    fake = FakeDB()
    monkeypatch.setattr(online, "get_supabase_admin_client", lambda: fake)
    monkeypatch.setattr(offline, "get_supabase_admin_client", lambda: fake)
    monkeypatch.setattr(qb, "get_supabase_admin_client", lambda: fake)
    monkeypatch.setattr(online, "_log_audit_entry", lambda **_k: None)
    monkeypatch.setattr(offline, "_log_audit_entry", lambda **_k: None)
    import app.services.supabase_account_security as account_security

    monkeypatch.setattr(account_security, "start_test_session", lambda **_k: None)
    monkeypatch.setattr(account_security, "touch_test_session", lambda *_a, **_k: None)
    monkeypatch.setattr(account_security, "end_test_session", lambda *_a, **_k: None)
    return fake


# ─── Online test marking ─────────────────────────────────────

OPTIONS = [
    {"id": "option_1", "label": "1 ampere", "value": "1 ampere"},
    {"id": "option_2", "label": "2 amperes", "value": "2 amperes"},
    {"id": "option_3", "label": "3 amperes", "value": "3 amperes"},
]


def _q(**extra):
    base = {"question_type": "single_choice", "marks": 4, "negative_marks": 1, "option_items": OPTIONS}
    base.update(extra)
    return base


def test_wrong_answer_takes_negative_marks():
    question = _q(answer_key={"correct_option_id": "option_2"})
    assert online._score_response(question, {"selected_option_id": "option_2"}) == (True, 4.0)
    # was max(0, -1) == 0: negative marking never applied
    assert online._score_response(question, {"selected_option_id": "option_1"}) == (False, -1.0)


@pytest.mark.parametrize("key", ["2 amperes", "B", "b", "option_2", "(B)"])
def test_answer_key_written_as_text_or_letter_still_marks_correctly(key):
    question = _q(answer_key={"correct_option_id": key})
    assert online._score_response(question, {"selected_option_id": "option_2"}) == (True, 4.0)


def test_letter_options_from_the_question_bank():
    options = [{"id": "A", "label": "A", "value": "First"}, {"id": "B", "label": "B", "value": "Second"}]
    question = _q(option_items=options, answer_key={"correct_option_id": "B"})
    assert online._score_response(question, {"selected_option_id": "B"})[0] is True
    assert online._score_response(question, {"selected_option_id": "A"})[0] is False


def test_empty_answer_is_unanswered_not_wrong():
    question = _q(answer_key={"correct_option_id": "option_2"})
    assert online._score_response(question, {}) == (None, 0.0)
    assert online._score_response(question, {"selected_option_ids": []}) == (None, 0.0)
    assert online._score_response(question, {"text": ""}) == (None, 0.0)


def test_numeric_answers_compare_as_numbers():
    question = {"question_type": "numeric", "marks": 3, "negative_marks": 0, "answer_key": {"expected_value": "42"}}
    assert online._score_response(question, {"text": "42.0"}) == (True, 3.0)
    assert online._score_response(question, {"text": "41"}) == (False, 0.0)


def test_multiple_choice_needs_every_correct_option():
    question = _q(question_type="multiple_choice", answer_key={"correct_option_ids": ["option_1", "option_3"]})
    assert online._score_response(question, {"selected_option_ids": ["option_3", "option_1"]})[0] is True
    assert online._score_response(question, {"selected_option_ids": ["option_1"]}) == (False, -1.0)


def test_import_row_letter_answer_points_at_the_option_id():
    payload = online._question_bank_import_row_to_payload(
        {"Question": "Q?", "Option A": "x", "Option B": "y", "Correct Answer": "B", "Difficulty": "easy"}
    )
    assert payload["answer_key"] == {"correct_option_id": "option_2"}


# ─── Online test attempts ────────────────────────────────────

def _seed_test(db: FakeDB, **test_extra):
    test = {
        "id": "t1", "school_id": SCHOOL, "status": "published", "batch_id": "b1", "is_active": True,
        "deleted_at": None, "duration_minutes": 60, "max_attempts": 1, "pass_marks": None,
        "starts_at": None, "ends_at": None,
    }
    test.update(test_extra)
    db.rows("online_test_tests").append(test)
    db.rows("online_test_test_questions").extend(
        [
            {"id": "q1", "school_id": SCHOOL, "test_id": "t1", "deleted_at": None, **_q(answer_key={"correct_option_id": "B"})},
            {"id": "q2", "school_id": SCHOOL, "test_id": "t1", "deleted_at": None, **_q(answer_key={"correct_option_id": "option_1"})},
            {"id": "q3", "school_id": SCHOOL, "test_id": "t1", "deleted_at": None, **_q(answer_key={"correct_option_id": "option_3"})},
        ]
    )
    return test


def _seed_student(db: FakeDB, student_id: str, profile_id: str, batch_id: str | None = "b1"):
    db.rows("students").append(
        {"id": student_id, "school_id": SCHOOL, "profile_id": profile_id, "batch_id": batch_id, "full_name": student_id.upper(), "is_active": True}
    )


def test_submit_counts_attempted_and_applies_negative_marks(db):
    _seed_test(db)
    _seed_student(db, "s1", "p1")
    attempt = online.create_attempt(SCHOOL, "p1", {"test_id": "t1"})
    online.save_attempt(SCHOOL, attempt["id"], "p1", {"question_id": "q1", "response_payload": {"selected_option_id": "option_2"}})
    online.save_attempt(SCHOOL, attempt["id"], "p1", {"question_id": "q2", "response_payload": {"selected_option_id": "option_3"}})
    # marked for review but no answer chosen
    online.save_attempt(SCHOOL, attempt["id"], "p1", {"question_id": "q3", "response_payload": {}, "is_marked_for_review": True})
    result = online.submit_attempt(SCHOOL, attempt["id"], "p1")
    assert result["attempted_questions"] == 2
    assert result["correct_answers"] == 1 and result["incorrect_answers"] == 1
    assert result["unanswered_questions"] == 1
    assert result["score_obtained"] == 3.0  # 4 - 1
    assert result["max_score"] == 12.0


def test_equal_scores_share_a_rank(db):
    _seed_test(db)
    for sid, pid, answer in (("s1", "p1", "option_2"), ("s2", "p2", "option_2"), ("s3", "p3", "option_1")):
        _seed_student(db, sid, pid)
        attempt = online.create_attempt(SCHOOL, pid, {"test_id": "t1"})
        online.save_attempt(SCHOOL, attempt["id"], pid, {"question_id": "q1", "response_payload": {"selected_option_id": answer}})
        online.submit_attempt(SCHOOL, attempt["id"], pid)
    ranks = {r["student_id"]: (r["rank_in_school"], r["rank_in_batch"]) for r in db.rows("online_test_test_results")}
    assert ranks == {"s1": (1, 1), "s2": (1, 1), "s3": (3, 3)}


@pytest.mark.parametrize(
    "extra, message",
    [
        ({"status": "closed"}, "closed"),
        ({"starts_at": (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()}, "not started"),
        ({"ends_at": (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()}, "ended"),
    ],
)
def test_new_attempt_only_while_the_test_is_open(db, extra, message):
    _seed_test(db, **extra)
    _seed_student(db, "s1", "p1")
    with pytest.raises(HTTPException) as exc:
        online.create_attempt(SCHOOL, "p1", {"test_id": "t1"})
    assert message in str(exc.value.detail)


def test_answers_are_refused_after_time_is_over(db):
    _seed_test(db)
    _seed_student(db, "s1", "p1")
    attempt = online.create_attempt(SCHOOL, "p1", {"test_id": "t1"})
    started = (datetime.now(timezone.utc) - timedelta(minutes=70)).isoformat()
    db.rows("online_test_test_attempts")[0]["started_at"] = started
    with pytest.raises(HTTPException) as exc:
        online.save_attempt(SCHOOL, attempt["id"], "p1", {"question_id": "q1", "response_payload": {"selected_option_id": "B"}})
    assert "Time is over" in exc.value.detail
    # submitting still works and is flagged as auto-submitted
    result = online.submit_attempt(SCHOOL, attempt["id"], "p1")
    assert result["metadata"]["auto_submitted"] is True


def test_student_without_batch_cannot_open_a_batch_test(db):
    _seed_test(db)
    _seed_student(db, "s9", "p9", batch_id=None)
    with pytest.raises(HTTPException) as exc:
        online.get_test_for_student(SCHOOL, "t1", "p9")
    assert exc.value.status_code == 403


def test_student_list_never_shows_drafts_or_other_batches(db):
    db.rows("online_test_tests").extend(
        [
            {"id": "a", "school_id": SCHOOL, "status": "published", "batch_id": None, "is_active": True, "deleted_at": None},
            {"id": "b", "school_id": SCHOOL, "status": "published", "batch_id": "b1", "is_active": True, "deleted_at": None},
            {"id": "c", "school_id": SCHOOL, "status": "draft", "batch_id": None, "is_active": True, "deleted_at": None},
        ]
    )
    no_batch = online.list_tests(SCHOOL, student_batch_id=None, student_view=True)
    assert [t["id"] for t in no_batch] == ["a"]
    with_batch = online.list_tests(SCHOOL, student_batch_id="b1", student_view=True)
    assert sorted(t["id"] for t in with_batch) == ["a", "b"]


def test_results_list_reads_past_1000_rows_with_names(db):
    for i in range(1200):
        db.rows("online_test_test_results").append(
            {"id": f"r{i}", "school_id": SCHOOL, "test_id": "t1", "student_id": f"s{i}", "attempt_id": f"a{i}", "deleted_at": None}
        )
        db.rows("students").append({"id": f"s{i}", "school_id": SCHOOL, "full_name": f"Student {i}", "batch_id": "b1"})
    rows = online.list_results(SCHOOL, test_id="t1", skip=0, limit=5000)
    assert len(rows) == 1200
    assert rows[1100]["student_name"] == "Student 1100"


# ─── Offline exams ───────────────────────────────────────────

def test_offline_tables_use_the_real_view_names(db):
    names = {key: offline._table(key).table for key in ("exam_attendance", "exam_evaluations", "exam_seating", "exam_results", "hall_tickets")}
    assert names == {
        "exam_attendance": "exam_attendance",
        "exam_evaluations": "exam_evaluations",
        "exam_seating": "exam_seating",
        "exam_results": "exam_exam_results",
        "hall_tickets": "exam_hall_tickets",
    }


@pytest.fixture()
def offline_db(db, monkeypatch):
    monkeypatch.setattr(offline, "_log_audit_entry", lambda **_k: None)
    db.rows("exam_exams").append(
        {"id": "e1", "school_id": SCHOOL, "deleted_at": None, "total_marks": 100, "pass_marks": 5, "allow_negative_marking": False, "batch_id": None}
    )
    db.rows("exam_exam_questions").extend(
        [
            {"id": "x1", "school_id": SCHOOL, "exam_id": "e1", "marks": 4, "negative_marks": 1, "deleted_at": None},
            {"id": "x2", "school_id": SCHOOL, "exam_id": "e1", "marks": 6, "negative_marks": 0, "deleted_at": None},
        ]
    )
    for sid in ("s1", "s2", "s3"):
        db.rows("students").append({"id": sid, "school_id": SCHOOL, "full_name": sid.upper(), "batch_id": "b1", "is_active": True})
    return db


def test_marks_above_the_question_maximum_are_refused(offline_db):
    with pytest.raises(HTTPException) as exc:
        offline.save_evaluation(SCHOOL, "e1", None, {"student_id": "s1", "question_id": "x1", "marks_awarded": 5, "max_marks": 99})
    assert "between 0 and 4" in exc.value.detail
    with pytest.raises(HTTPException):
        offline.save_evaluation(SCHOOL, "e1", None, {"student_id": "s1", "question_id": "x1", "marks_awarded": -1})


def test_saving_marks_fills_results_with_shared_ranks(offline_db):
    for sid, m1, m2 in (("s1", 4, 6), ("s2", 4, 6), ("s3", 2, 0)):
        offline.save_evaluation(SCHOOL, "e1", None, {"student_id": sid, "question_id": "x1", "marks_awarded": m1})
        offline.save_evaluation(SCHOOL, "e1", None, {"student_id": sid, "question_id": "x2", "marks_awarded": m2})
    # saving again updates, does not add rows
    offline.save_evaluation(SCHOOL, "e1", None, {"student_id": "s3", "question_id": "x2", "marks_awarded": 3})
    assert len(offline_db.rows("exam_evaluations")) == 6
    results = {r["student_id"]: r for r in offline_db.rows("exam_exam_results")}
    assert results["s1"]["score_obtained"] == 10 and results["s1"]["max_score"] == 10
    assert results["s3"]["score_obtained"] == 5 and results["s3"]["percentage"] == 50.0
    assert results["s3"]["metadata"]["passed"] is True
    assert [results[s]["rank_in_school"] for s in ("s1", "s2", "s3")] == [1, 1, 3]
    assert offline_db.rows("exam_evaluations")[0]["max_marks"] == 4  # from the question, not the browser


def test_import_checks_every_row_before_saving(offline_db):
    rows = [
        {"student_id": "s1", "question_id": "x1", "marks_awarded": 3},
        {"student_id": "s2", "question_id": "x1", "marks_awarded": 9},
    ]
    with pytest.raises(HTTPException) as exc:
        offline.import_evaluations_from_excel(SCHOOL, "e1", None, rows)
    assert "Row 3" in exc.value.detail
    assert offline_db.rows("exam_evaluations") == []


def test_marking_attendance_twice_keeps_one_row(offline_db):
    offline.mark_attendance(SCHOOL, "e1", None, {"student_id": "s1", "status": "present"})
    offline.mark_attendance(SCHOOL, "e1", None, {"student_id": "s1", "status": "absent"})
    rows = offline_db.rows("exam_attendance")
    assert len(rows) == 1 and rows[0]["status"] == "absent"


def test_hall_tickets_for_more_than_1000_students(offline_db):
    for i in range(1248):
        offline_db.rows("students").append({"id": f"st{i}", "school_id": SCHOOL, "full_name": f"N{i:04d}", "is_active": True, "batch_id": "big"})
    offline_db.rows("exam_exams")[0]["batch_id"] = "big"
    tickets = offline.generate_hall_tickets(SCHOOL, "e1", None)
    assert len(tickets) == 1248


def test_publish_results_reports_the_count(offline_db):
    offline.save_evaluation(SCHOOL, "e1", None, {"student_id": "s1", "question_id": "x1", "marks_awarded": 4})
    assert offline.publish_results(SCHOOL, "e1", None) == {"published_count": 1}


def test_students_see_only_released_exams_of_their_batch():
    from app.routes import offline_exams as routes

    student = {"id": "s1", "batch_id": "b1"}
    assert routes._exam_visible_to_student({"status": "published", "batch_id": "b1"}, student)
    assert routes._exam_visible_to_student({"status": "published", "batch_id": None}, student)
    assert not routes._exam_visible_to_student({"status": "draft", "batch_id": "b1"}, student)
    assert not routes._exam_visible_to_student({"status": "published", "batch_id": "b2"}, student)
    rows = [{"student_id": "s1"}, {"student_id": "s2"}]
    assert routes._only_student_rows(rows, student) == [{"student_id": "s1"}]


# ─── Question Bank ───────────────────────────────────────────

def test_missing_question_is_none_not_a_crash(db):
    assert qb.get_question("nope", SCHOOL) is None


def test_version_restore_only_from_the_same_question_and_school(db):
    db.rows("qb_question_versions").append({"id": "v1", "question_id": "other", "school_id": "another-school", "snapshot": {}})
    assert qb.get_version("v1", "q1", SCHOOL) is None
    db.rows("qb_question_versions").append({"id": "v2", "question_id": "q1", "school_id": SCHOOL, "snapshot": {}})
    assert qb.get_version("v2", "q1", SCHOOL)["id"] == "v2"


def _workbook(rows):
    wb = Workbook()
    sheet = wb.active
    sheet.append(["Question", "Option A", "Option B", "Correct Answer", "Difficulty", "Subject"])
    for row in rows:
        sheet.append(row)
    buffer = BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def test_import_adds_questions_to_the_bank_the_page_lists(db):
    db.rows("qb_questions").append({"id": "old", "school_id": SCHOOL, "is_active": True, "prompt_text": "Already here?"})
    data = _workbook([["What is 2+2?", "3", "4", "B", "easy", "Maths"], ["Already here?", "a", "b", "A", "", ""]])
    result = qb.import_questions_workbook(SCHOOL, data)
    assert result == {"created_count": 1, "skipped_count": 1}
    created = [r for r in db.rows("qb_questions") if r["prompt_text"] == "What is 2+2?"][0]
    assert created["answer_key"] == {"correct_option_id": "option_2"}
    assert created["status"] == "draft" and created["subject"] == "Maths"


def test_search_covers_more_than_500_questions(db):
    for i in range(1300):
        db.rows("qb_questions").append({"id": f"q{i}", "school_id": SCHOOL, "is_active": True, "prompt_text": f"item {i}"})
    found = qb.list_questions(SCHOOL, {"search": "item 1299"}, 0, 50)
    assert [r["id"] for r in found] == ["q1299"]


def test_bulk_marks_sheet_updates_instead_of_duplicating(offline_db):
    sheet = [{"student_id": "s1", "question_id": "x1", "marks_awarded": 2}, {"student_id": "s1", "question_id": "x2", "marks_awarded": 6}]
    offline.import_evaluations_from_excel(SCHOOL, "e1", None, sheet)
    offline.import_evaluations_from_excel(SCHOOL, "e1", None, [{"student_id": "s1", "question_id": "x1", "marks_awarded": 3}])
    assert len(offline_db.rows("exam_evaluations")) == 2
    result = offline_db.rows("exam_exam_results")[0]
    assert result["score_obtained"] == 9 and len(offline_db.rows("exam_exam_results")) == 1


def test_seating_list_shows_names(offline_db):
    offline_db.rows("rooms").append({"id": "r1", "school_id": SCHOOL, "name": "Hall A"})
    offline_db.rows("exam_seating").append({"id": "seat1", "school_id": SCHOOL, "exam_id": "e1", "room_id": "r1", "student_id": "s1", "seat_number": 1, "deleted_at": None})
    seat = offline.list_seating(SCHOOL, "e1")[0]
    assert seat["room"]["name"] == "Hall A" and seat["student"]["full_name"] == "S1"
