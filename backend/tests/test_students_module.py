"""Students module: add never overwrites, edit works by id, import details survive an edit, transfer moves by id."""
from __future__ import annotations

import copy
import fnmatch
import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.services import supabase_students

SCHOOL = "11111111-1111-1111-1111-111111111111"


class FakeTable:
    """Just enough of the Supabase query builder for the student repository."""

    def __init__(self, db, name):
        self.db, self.name = db, name
        self.filters, self.op, self.payload, self._limit = [], "select", None, None

    def select(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self.filters.append(lambda r, c=col, v=val: str(r.get(c)) == str(v))
        return self

    def in_(self, col, vals):
        vals = {str(v) for v in vals}
        self.filters.append(lambda r, c=col: str(r.get(c)) in vals)
        return self

    def ilike(self, col, pattern):
        glob = pattern.replace("\\%", "\0").replace("\\_", "\1").replace("%", "*").replace("_", "?").replace("\0", "%").replace("\1", "_").replace("\\\\", "\\")
        self.filters.append(lambda r, c=col: fnmatch.fnmatch(str(r.get(c) or "").lower(), glob.lower()))
        return self

    def order(self, *_a, **_k):
        return self

    def range(self, start, end):
        self._range = (start, end)
        return self

    def limit(self, n):
        self._limit = n
        return self

    def update(self, payload):
        self.op, self.payload = "update", payload
        return self

    def insert(self, payload):
        self.op, self.payload = "insert", payload
        return self

    def delete(self):
        self.op = "delete"
        return self

    def execute(self):
        rows = self.db.setdefault(self.name, [])
        if self.op == "insert":
            row = {"id": str(uuid.uuid4()), **copy.deepcopy(self.payload)}
            rows.append(row)
            return SimpleNamespace(data=[copy.deepcopy(row)], count=None)
        hit = [r for r in rows if all(f(r) for f in self.filters)]
        if self.op == "update":
            for r in hit:
                r.update(copy.deepcopy(self.payload))
        if self.op == "delete":
            self.db[self.name] = [r for r in rows if r not in hit]
        if self._limit is not None:
            hit = hit[: self._limit]
        return SimpleNamespace(data=[copy.deepcopy(r) for r in hit], count=len(hit))


@pytest.fixture()
def db(monkeypatch):
    data = {
        "batches": [{"id": "b1", "name": "Batch A", "school_id": SCHOOL}, {"id": "b2", "name": "Batch B", "school_id": SCHOOL}],
        "students": [],
    }
    client = SimpleNamespace(table=lambda name: FakeTable(data, name))
    monkeypatch.setattr(supabase_students, "get_supabase_admin_client", lambda: client)
    return data


def _add(roll, name="Asha", batch="Batch A", **extra):
    return supabase_students.upsert_student(SCHOOL, {"roll_number": roll, "full_name": name, "batch_name": batch, **extra}, mode="create")


def test_add_refuses_a_roll_number_already_used_ignoring_case(db):
    first = _add("AB1")
    with pytest.raises(HTTPException) as exc:
        _add("ab1", name="Someone else")
    assert exc.value.status_code == 400 and "already exists" in exc.value.detail
    assert len(db["students"]) == 1 and db["students"][0]["full_name"] == "Asha"
    assert first["batch"] == "Batch A"


def test_editing_the_roll_number_changes_that_student_only(db):
    a = _add("R1", name="Asha")
    b = _add("R2", name="Bina")
    supabase_students.upsert_student(SCHOOL, {**a, "roll_number": "R9"}, mode="update", student_id=a["id"])
    rolls = sorted((r["roll_number"], r["full_name"]) for r in db["students"])
    assert rolls == [("R2", "Bina"), ("R9", "Asha")]  # no duplicate, Bina untouched
    with pytest.raises(HTTPException) as exc:
        supabase_students.upsert_student(SCHOOL, {**b, "roll_number": "r9"}, mode="update", student_id=b["id"])
    assert exc.value.status_code == 400
    assert sorted(r["roll_number"] for r in db["students"]) == ["R2", "R9"]


def test_an_edit_keeps_details_that_came_from_the_excel_import(db):
    a = _add("R1")
    db["students"][0]["metadata"].update({"address": "12 MG Road", "mother_mobile": "9876500000"})
    supabase_students.upsert_student(SCHOOL, {**a, "full_name": "Asha Rani"}, mode="update", student_id=a["id"])
    meta = db["students"][0]["metadata"]
    assert meta["address"] == "12 MG Road" and meta["mother_mobile"] == "9876500000"
    assert db["students"][0]["full_name"] == "Asha Rani"


def test_seating_flags_are_saved(db):
    a = _add("R1", requires_near_exit=True, requires_extra_time=True)
    assert a["requires_near_exit"] is True and a["requires_extra_time"] is True


def test_transfer_moves_students_by_id(db):
    a, b = _add("R1"), _add("R2")
    assert supabase_students.find_batch(SCHOOL, "batch b") == {"id": "b2", "name": "Batch B"}
    assert supabase_students.transfer_students(SCHOOL, [a["id"], b["id"]], "b2") == 2
    assert {r["batch_id"] for r in db["students"]} == {"b2"}


def test_a_roll_number_with_wildcards_matches_only_itself(db):
    _add("A_1")
    _add("AX1")  # "_" must not act as a wildcard
    with pytest.raises(HTTPException):
        _add("a_1")


def test_admission_details_from_the_form_are_saved_and_come_back(db):
    details = {
        "admission_no": "ADM-7",
        "date_of_birth": "2009-05-14",
        "gender": "female",
        "mother_name": "Sunita",
        "guardian_name": "Ramesh",
        "guardian_phone": "9800000000",
        "father_mobile": "9811111111",
        "address_line_1": "Main Road",
        "city": "Shimla",
        "previous_school": "GSSS",
        "pickup_enabled": True,
        "first_name": "Asha",
        "unknown_field": "ignored",
    }
    saved = _add("D1", details=details)
    row = db["students"][0]
    assert row["admission_no"] == "ADM-7" and row["date_of_birth"] == "2009-05-14" and row["gender"] == "female"
    assert row["mother_name"] == "Sunita" and row["guardian_phone"] == "9800000000"
    assert row["metadata"]["father_mobile"] == "9811111111" and row["metadata"]["city"] == "Shimla"
    assert "unknown_field" not in row["metadata"] and "unknown_field" not in row
    assert saved["details"]["admission_no"] == "ADM-7"
    assert saved["details"]["address_line_1"] == "Main Road"
    assert saved["details"]["pickup_enabled"] is True


def test_editing_details_clears_a_blanked_field_and_keeps_the_rest(db):
    saved = _add("D2", details={"city": "Shimla", "mother_name": "Sunita", "gender": "male"})
    supabase_students.upsert_student(
        SCHOOL,
        {**saved, "details": {**saved["details"], "city": "", "gender": "female"}},
        mode="update",
        student_id=saved["id"],
    )
    again = supabase_students.get_student(SCHOOL, saved["id"])
    assert "city" not in again["details"]
    assert again["details"]["gender"] == "female" and again["details"]["mother_name"] == "Sunita"


def test_an_admission_id_used_by_another_student_is_refused(db):
    first = _add("D3", details={"admission_no": "ADM-9"})
    with pytest.raises(HTTPException) as exc:
        _add("D4", name="Bina", details={"admission_no": "adm-9"})
    assert exc.value.status_code == 400 and "Admission ID" in exc.value.detail
    # The same student keeps its own admission ID when edited.
    supabase_students.upsert_student(SCHOOL, {**first, "full_name": "Asha K"}, mode="update", student_id=first["id"])
    assert len(db["students"]) == 1
