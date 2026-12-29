"""Fee Management: installments, a student's discount and installment status."""

from datetime import date

import pytest
from fastapi import HTTPException

from app.services import fee_desk


def test_add_months_keeps_the_day_or_the_month_end():
    assert fee_desk.add_months(date(2027, 1, 31), 1) == date(2027, 2, 28)
    assert fee_desk.add_months(date(2027, 11, 10), 3) == date(2028, 2, 10)


def test_schedule_splits_in_whole_rupees_first_takes_the_rest():
    rows = fee_desk.build_schedule(100000, 0, 3, "2027-01-10", 3)
    assert [row["amount"] for row in rows] == [33334.0, 33333.0, 33333.0]
    assert [row["due_date"] for row in rows] == ["2027-01-10", "2027-04-10", "2027-07-10"]
    assert sum(row["amount"] for row in rows) == 100000
    single = fee_desk.build_schedule(5000, 0, 1, "2027-01-10", 1)
    assert single == [{"label": "Full fee", "due_date": "2027-01-10", "amount": 5000.0}]


def test_schedule_rejects_bad_input():
    for args in [(1000, 1000, 2, "2027-01-01", 1), (1000, 0, 0, "2027-01-01", 1), (1000, 0, 2, "2027-01-01", 5), (1000, 0, 2, "x", 1)]:
        with pytest.raises(HTTPException):
            fee_desk.build_schedule(*args)


def test_installments_must_add_up_to_the_fee():
    good = fee_desk._clean_installments(
        [{"due_date": "2027-02-01", "amount": 600}, {"label": "First", "due_date": "2027-01-01", "amount": 400}],
        fee_desk._money(1000),
    )
    assert [row["label"] for row in good] == ["First", "Installment 1"]
    with pytest.raises(HTTPException):
        fee_desk._clean_installments([{"due_date": "2027-01-01", "amount": 900}], fee_desk._money(1000))


def test_student_discount_comes_off_the_last_installments():
    plan = {"id": "p", "metadata": {"installments": [
        {"label": "I1", "due_date": "2027-01-01", "amount": 3000},
        {"label": "I2", "due_date": "2027-02-01", "amount": 3000},
        {"label": "I3", "due_date": "2027-03-01", "amount": 1000},
    ]}}
    rows = fee_desk._rows_for("s", plan, "st", fee_desk._money(2500))
    assert [row["amount_due"] for row in rows] == [3000.0, 1500.0, 0.0]
    assert [row["discount_amount"] for row in rows] == [0, 1500.0, 1000.0]
    assert rows[2]["status"] == "paid"


def test_due_status():
    today = date(2027, 2, 1)
    assert fee_desk.due_status({"amount_due": 100, "amount_paid": 100, "due_date": "2027-01-01"}, today) == "paid"
    assert fee_desk.due_status({"amount_due": 100, "amount_paid": 40, "due_date": "2027-01-01"}, today) == "overdue"
    assert fee_desk.due_status({"amount_due": 100, "amount_paid": 40, "due_date": "2027-03-01"}, today) == "partial"
    assert fee_desk.due_status({"amount_due": 100, "amount_paid": 0, "due_date": "2027-03-01"}, today) == "pending"
    assert fee_desk.due_status({"status": "cancelled", "amount_due": 100}, today) == "cancelled"


def test_cheque_is_kept_as_bank_transfer_with_a_tag():
    row = {"payment_method": "bank_transfer", "notes": "[cheque] No. 1234"}
    assert fee_desk._method_label(row) == "cheque"
    assert fee_desk._note(row) == "No. 1234"
    assert fee_desk._receipt_base("R000012/2") == "R000012"
