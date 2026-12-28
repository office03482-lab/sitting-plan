"""Parent portal: fees come from EduPay; parents write to the school only about their own child."""
import pytest
from fastapi import HTTPException

from app.routes import parent_portal as routes
from app.services import parent_portal_service as svc


class _Resp:
    def __init__(self, data):
        self.data = data


class _Query:
    def __init__(self, rows):
        self.rows = rows

    def select(self, *_a):
        return self

    def eq(self, *_a):
        return self

    def in_(self, _col, values):
        self.rows = [row for row in self.rows if row["student_id"] in values]
        return self

    def execute(self):
        return _Resp(self.rows)


def test_fees_are_read_from_edupay_installments(monkeypatch):
    rows = [
        # paid installment
        {"student_id": "a", "due_date": "2026-04-10", "amount_due": 5000, "amount_paid": 5000, "late_fee_applied": 0},
        # open installment with a late fee, already overdue
        {"student_id": "a", "due_date": "2026-07-10", "amount_due": 5000, "amount_paid": 1000, "late_fee_applied": 200},
        {"student_id": "a", "due_date": "2026-10-10", "amount_due": 5000, "amount_paid": 0, "late_fee_applied": 0},
        {"student_id": "other", "due_date": "2026-04-10", "amount_due": 9, "amount_paid": 0, "late_fee_applied": 0},
    ]
    seen = {}

    def table(schema, name):
        seen["table"] = (schema, name)
        return _Query(list(rows))

    monkeypatch.setattr(svc, "_schema_table", table)
    fees = svc._batch_load_fees("s", ["a", "b"])

    assert seen["table"] == ("finance", "fee_assignments")
    assert set(fees) == {"a"}  # no installments for "b": the page shows "no fee information"
    a = fees["a"]
    assert a["paid_amount"] == 6000
    assert a["due_amount"] == 9200  # 4000 + 200 late fee + 5000
    assert a["total_fee"] == 15200
    assert a["due_date"] == "2026-07-10"  # earliest open installment
    assert a["status"] in {"overdue", "pending"}


def test_contacting_a_teacher_needs_a_linked_child(monkeypatch):
    monkeypatch.setattr(routes, "_load_visible_students", lambda *_a, **_k: [])
    with pytest.raises(HTTPException) as err:
        routes._require_visible_student("s", None, {}, None, "someone-elses-child")
    assert err.value.status_code == 403

    monkeypatch.setattr(routes, "_load_visible_students", lambda *_a, **_k: [{"id": "mine"}])
    routes._require_visible_student("s", None, {}, None, "mine")  # no error
