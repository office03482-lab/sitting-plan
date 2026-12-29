"""Fee Management keeps every school apart.

An in-memory stand-in for the Supabase client holds two schools. School A makes a plan,
gives it to its batch and collects a payment; school B then tries to see or touch any of it.
Every query must also carry a school_id filter (inserts: a school_id in each row).
"""

from __future__ import annotations

import copy
import itertools
import uuid

import pytest
from fastapi import HTTPException

from app.services import fee_desk

SCHOOL_A = str(uuid.UUID(int=1))
SCHOOL_B = str(uuid.UUID(int=2))
BATCH_A = str(uuid.UUID(int=11))
BATCH_B = str(uuid.UUID(int=12))
STUDENT_A = str(uuid.UUID(int=21))
STUDENT_B = str(uuid.UUID(int=22))

_ids = itertools.count(1000)


class _Result:
    def __init__(self, data):
        self.data = data


class _Query:
    def __init__(self, db: "_Db", table: str):
        self.db = db
        self.table = table
        self.filters: list = []
        self.action = "select"
        self.payload = None
        self.window = None

    # building
    def select(self, *_args, **_kwargs):
        self.action = "select"
        return self

    def insert(self, rows):
        self.action, self.payload = "insert", rows
        return self

    def update(self, values):
        self.action, self.payload = "update", values
        return self

    def delete(self):
        self.action = "delete"
        return self

    def eq(self, column, value):
        self.filters.append(("eq", column, value))
        return self

    def in_(self, column, values):
        self.filters.append(("in", column, list(values)))
        return self

    def gte(self, column, value):
        self.filters.append(("gte", column, value))
        return self

    def lte(self, column, value):
        self.filters.append(("lte", column, value))
        return self

    def ilike(self, column, pattern):
        self.filters.append(("ilike", column, pattern))
        return self

    def order(self, *_args, **_kwargs):
        return self

    def limit(self, count):
        self.window = (0, count - 1)
        return self

    def range(self, start, end):
        self.window = (start, end)
        return self

    # running
    def _match(self, row) -> bool:
        for kind, column, value in self.filters:
            cell = row.get(column)
            if kind == "eq" and str(cell) != str(value):
                return False
            if kind == "in" and str(cell) not in {str(item) for item in value}:
                return False
            if kind == "gte" and str(cell) < str(value):
                return False
            if kind == "lte" and str(cell) > str(value):
                return False
            if kind == "ilike" and not str(cell).lower().startswith(str(value).rstrip("%").lower()):
                return False
        return True

    def execute(self):
        rows = self.db.tables.setdefault(self.table, [])
        if self.action == "insert":
            new_rows = self.payload if isinstance(self.payload, list) else [self.payload]
            for row in new_rows:
                assert row.get("school_id"), f"insert into {self.table} without school_id"
            created = []
            for row in new_rows:
                item = {"id": str(uuid.UUID(int=next(_ids))), "is_active": True, "created_at": "2027-01-01T00:00:00", **copy.deepcopy(row)}
                rows.append(item)
                created.append(copy.deepcopy(item))
            return _Result(created)
        if self.table != "schools":
            assert any(kind == "eq" and column == "school_id" for kind, column, _ in self.filters), (
                f"{self.action} on {self.table} without a school_id filter: {self.filters}"
            )
        hits = [row for row in rows if self._match(row)]
        if self.action == "update":
            for row in hits:
                row.update(copy.deepcopy(self.payload))
            return _Result(copy.deepcopy(hits))
        if self.action == "delete":
            self.db.tables[self.table] = [row for row in rows if row not in hits]
            if self.table == "fee_structures":  # ON DELETE CASCADE
                gone = {row["id"] for row in hits}
                self.db.tables["fee_assignments"] = [
                    row for row in self.db.tables.get("fee_assignments", []) if row["fee_structure_id"] not in gone
                ]
            return _Result(copy.deepcopy(hits))
        if self.window:
            hits = hits[self.window[0]:self.window[1] + 1]
        return _Result(copy.deepcopy(hits))


class _Db:
    def __init__(self):
        self.tables: dict[str, list[dict]] = {
            "schools": [{"id": SCHOOL_A, "name": "School A"}, {"id": SCHOOL_B, "name": "School B"}],
            "batches": [
                {"id": BATCH_A, "school_id": SCHOOL_A, "name": "A Batch"},
                {"id": BATCH_B, "school_id": SCHOOL_B, "name": "B Batch"},
            ],
            "students": [
                {"id": STUDENT_A, "school_id": SCHOOL_A, "batch_id": BATCH_A, "full_name": "Asha", "is_active": True, "guardian_phone": "9000000001"},
                {"id": STUDENT_B, "school_id": SCHOOL_B, "batch_id": BATCH_B, "full_name": "Bina", "is_active": True, "guardian_phone": "9000000002"},
            ],
        }

    def table(self, name):
        return _Query(self, name)

    def schema(self, _name):
        return self


@pytest.fixture()
def db(monkeypatch):
    fake = _Db()
    monkeypatch.setattr(fee_desk, "_client", lambda: fake)
    return fake


def _plan(school_id, batch_id):
    return {
        "name": "Tuition",
        "batch_id": batch_id,
        "total_amount": 3000,
        "installments": fee_desk.build_schedule(3000, 0, 3, "2027-01-10", 1),
        "gap_months": 1,
        "assign_now": True,
    }


def test_school_b_cannot_see_or_touch_school_a_fees(db):
    plan_a = fee_desk.create_plan(SCHOOL_A, _plan(SCHOOL_A, BATCH_A), profile_id=None)
    assert plan_a["assigned_now"] == 1
    receipt_a = fee_desk.collect_payment(SCHOOL_A, {"student_id": STUDENT_A, "amount": 1500, "method": "cash"}, profile_id=None)
    assert receipt_a["receipt_number"] == "R000001"
    assert receipt_a["school_name"] == "School A"

    # Lists of school B hold nothing of school A.
    assert fee_desk.list_plans(SCHOOL_B) == []
    assert [row["id"] for row in fee_desk.list_students_with_dues(SCHOOL_B)] == [STUDENT_B]
    assert fee_desk.list_payments(SCHOOL_B) == []
    board = fee_desk.dashboard(SCHOOL_B)
    assert (board["collected"], board["expected"], board["school_name"]) == (0, 0, "School B")

    # School B cannot open or change school A's student, plan or receipt.
    for call in (
        lambda: fee_desk.student_ledger(SCHOOL_B, STUDENT_A),
        lambda: fee_desk.collect_payment(SCHOOL_B, {"student_id": STUDENT_A, "amount": 100}, profile_id=None),
        lambda: fee_desk.receipt(SCHOOL_B, "R000001"),
        lambda: fee_desk.cancel_receipt(SCHOOL_B, "R000001", "try"),
        lambda: fee_desk.assign_plan(SCHOOL_B, plan_a["id"], {"batch": True}),
        lambda: fee_desk.update_plan(SCHOOL_B, plan_a["id"], {"is_active": False}),
        lambda: fee_desk.delete_plan(SCHOOL_B, plan_a["id"]),
        lambda: fee_desk.remove_plan_from_student(SCHOOL_B, plan_a["id"], STUDENT_A),
    ):
        with pytest.raises(HTTPException) as error:
            call()
        assert error.value.status_code in (400, 404)

    # School B's own plan cannot take school A's batch or students.
    with pytest.raises(HTTPException):
        fee_desk.create_plan(SCHOOL_B, _plan(SCHOOL_B, BATCH_A), profile_id=None)
    plan_b = fee_desk.create_plan(SCHOOL_B, _plan(SCHOOL_B, None) | {"assign_now": False}, profile_id=None)
    with pytest.raises(HTTPException):
        fee_desk.assign_plan(SCHOOL_B, plan_b["id"], {"student_ids": [STUDENT_A]})

    # Receipt numbers count per school.
    fee_desk.assign_plan(SCHOOL_B, plan_b["id"], {"student_ids": [STUDENT_B]})
    assert fee_desk.collect_payment(SCHOOL_B, {"student_id": STUDENT_B, "amount": 500}, profile_id=None)["receipt_number"] == "R000001"

    # School A's data is untouched by all of the above.
    ledger_a = fee_desk.student_ledger(SCHOOL_A, STUDENT_A)
    assert (ledger_a["paid"], ledger_a["balance"]) == (1500, 1500)
    assert [plan["id"] for plan in fee_desk.list_plans(SCHOOL_A)] == [plan_a["id"]]
    assert fee_desk.receipt(SCHOOL_A, "R000001")["status"] == "verified"
