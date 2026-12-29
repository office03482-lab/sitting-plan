"""Fee Management: plans, dues, payments and receipts on the finance tables.

How it works
------------
* A **plan** (finance.fee_structures) has a name, a fee type, a batch, a total, a discount and a
  list of installments (label, due date, amount) kept in ``metadata.installments``. The
  installments add up to total − discount.
* **Assigning** a plan gives each student one row per installment in finance.fee_assignments
  (``amount_due`` is what the student must pay for that installment). A plan is assigned to the
  students of its batch, or to chosen students; a student never gets the same plan twice.
* A **payment** is collected for a student: the amount is spread over their open installments,
  oldest due date first (or over one chosen installment). Each installment touched gets one row
  in finance.payments; all rows of one collection share a receipt number (``R000012``,
  ``R000012/2``…).
* A receipt can be **cancelled** (rows marked ``reversed``); the paid amounts go back.
* Status of an installment: paid, partial, overdue (due date passed and money left) or pending.

The data is per school: every query filters on school_id.
"""

from __future__ import annotations

import calendar
import re
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_DOWN, Decimal, InvalidOperation
from typing import Any, Callable, Iterable
from uuid import UUID, uuid4

from fastapi import HTTPException, status

from app.services.supabase_admin import get_supabase_admin_client

PAGE = 1000
FEE_TYPES = ("tuition", "admission", "exam", "hostel", "transport", "books", "other")
METHODS = ("cash", "upi", "card", "bank_transfer", "cheque", "wallet")
GAPS = (1, 2, 3, 4, 6, 12)
CHEQUE_TAG = "[cheque]"


# ── helpers ───────────────────────────────────────────────────────────────────

def _client():
    return get_supabase_admin_client()


def _finance(table: str):
    return _client().schema("finance").table(table)


def _public(table: str):
    return _client().table(table)


def _text(value: Any) -> str:
    return str(value or "").strip()


def _money(value: Any) -> Decimal:
    try:
        return Decimal(str(value or 0)).quantize(Decimal("0.01"))
    except (InvalidOperation, TypeError, ValueError):
        return Decimal("0")


def _f(value: Decimal) -> float:
    return float(value)


def _is_uuid(value: Any) -> bool:
    try:
        UUID(str(value))
        return True
    except (TypeError, ValueError):
        return False


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _parse_date(value: Any, field: str) -> date:
    try:
        return date.fromisoformat(_text(value)[:10])
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"{field}: use a valid date") from exc


def _all_rows(build: Callable[[], Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    start = 0
    while True:
        page = list(build().order("id").range(start, start + PAGE - 1).execute().data or [])
        rows.extend(dict(row) for row in page)
        if len(page) < PAGE:
            return rows
        start += PAGE


def _chunks(items: list[str], size: int = 150) -> Iterable[list[str]]:
    for index in range(0, len(items), size):
        yield items[index:index + size]


def add_months(day: date, months: int) -> date:
    month_index = day.month - 1 + months
    year = day.year + month_index // 12
    month = month_index % 12 + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


# ── installments ──────────────────────────────────────────────────────────────

def build_schedule(total: Any, discount: Any, count: int, first_due: str, gap_months: int) -> list[dict[str, Any]]:
    """Equal installments in whole rupees; the first one takes what is left over."""
    net = _money(total) - _money(discount)
    if net <= 0:
        raise HTTPException(status_code=400, detail="The amount after discount must be more than 0")
    count = int(count if count is not None else 1)
    if not 1 <= count <= 24:
        raise HTTPException(status_code=400, detail="Choose 1 to 24 installments")
    if int(gap_months or 1) not in GAPS:
        raise HTTPException(status_code=400, detail="Gap between installments must be 1, 2, 3, 4, 6 or 12 months")
    start = _parse_date(first_due, "First due date")
    each = (net / count).quantize(Decimal("1"), rounding=ROUND_DOWN)
    first = net - each * (count - 1)
    return [
        {
            "label": f"Installment {index + 1}" if count > 1 else "Full fee",
            "due_date": add_months(start, index * int(gap_months)).isoformat(),
            "amount": _f(first if index == 0 else each),
        }
        for index in range(count)
    ]


def _clean_installments(items: Any, net: Decimal) -> list[dict[str, Any]]:
    if not isinstance(items, list) or not items:
        raise HTTPException(status_code=400, detail="Add at least one installment")
    if len(items) > 24:
        raise HTTPException(status_code=400, detail="A plan can have up to 24 installments")
    cleaned: list[dict[str, Any]] = []
    for index, item in enumerate(items):
        amount = _money(item.get("amount"))
        if amount <= 0:
            raise HTTPException(status_code=400, detail=f"Installment {index + 1}: amount must be more than 0")
        cleaned.append({
            "label": _text(item.get("label"))[:60] or f"Installment {index + 1}",
            "due_date": _parse_date(item.get("due_date"), f"Installment {index + 1}").isoformat(),
            "amount": _f(amount),
        })
    total = sum((_money(item["amount"]) for item in cleaned), Decimal("0"))
    if total != net:
        raise HTTPException(
            status_code=400,
            detail=f"Installments add up to {_f(total):,.2f} but the fee after discount is {_f(net):,.2f}",
        )
    return sorted(cleaned, key=lambda item: item["due_date"])


def _plan_kind(gap_months: int | None, count: int) -> str:
    if count == 1:
        return "yearly"
    return {1: "monthly", 3: "quarterly", 12: "yearly"}.get(int(gap_months or 0), "custom")


# ── reading students, plans, dues ─────────────────────────────────────────────

def _batches(school_id: str) -> dict[str, str]:
    rows = _all_rows(lambda: _public("batches").select("id,name").eq("school_id", school_id))
    return {_text(row.get("id")): _text(row.get("name")) for row in rows}


def _students(school_id: str, ids: list[str] | None = None) -> list[dict[str, Any]]:
    columns = "id,full_name,admission_no,roll_number,batch_id,class_name,section,guardian_name,father_name,guardian_phone,phone"
    if ids is not None:
        rows: list[dict[str, Any]] = []
        for chunk in _chunks([item for item in ids if _is_uuid(item)]):
            rows.extend(
                dict(row) for row in
                _public("students").select(columns).eq("school_id", school_id).in_("id", chunk).execute().data or []
            )
        return rows
    return _all_rows(lambda: _public("students").select(columns).eq("school_id", school_id).eq("is_active", True))


def _plans(school_id: str, include_inactive: bool = True) -> list[dict[str, Any]]:
    def build():
        query = _finance("fee_structures").select("*").eq("school_id", school_id)
        return query if include_inactive else query.eq("is_active", True)
    return _all_rows(build)


def _get_plan(school_id: str, plan_id: str) -> dict[str, Any]:
    if not _is_uuid(plan_id):
        raise HTTPException(status_code=404, detail="Fee plan not found")
    rows = _finance("fee_structures").select("*").eq("school_id", school_id).eq("id", plan_id).limit(1).execute().data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Fee plan not found")
    return dict(rows[0])


def _dues(school_id: str, student_id: str | None = None) -> list[dict[str, Any]]:
    def build():
        query = _finance("fee_assignments").select("*").eq("school_id", school_id).eq("is_active", True)
        return query.eq("student_id", student_id) if student_id else query
    return _all_rows(build)


def _payments(school_id: str, student_id: str | None = None) -> list[dict[str, Any]]:
    def build():
        query = _finance("payments").select("*").eq("school_id", school_id)
        return query.eq("student_id", student_id) if student_id else query
    return _all_rows(build)


def due_status(row: dict[str, Any], today: date | None = None) -> str:
    if _text(row.get("status")) == "cancelled":
        return "cancelled"
    due = _money(row.get("amount_due"))
    paid = _money(row.get("amount_paid"))
    if paid >= due:
        return "paid"
    try:
        overdue = date.fromisoformat(_text(row.get("due_date"))[:10]) < (today or _today())
    except ValueError:
        overdue = False
    if overdue:
        return "overdue"
    return "partial" if paid > 0 else "pending"


def _stored_status(amount_due: Decimal, amount_paid: Decimal) -> str:
    if amount_paid >= amount_due:
        return "paid"
    return "partial" if amount_paid > 0 else "pending"


def _method_label(row: dict[str, Any]) -> str:
    method = _text(row.get("payment_method"))
    if method == "bank_transfer" and _text(row.get("notes")).lower().startswith(CHEQUE_TAG):
        return "cheque"
    return method or "cash"


def _note(row: dict[str, Any]) -> str:
    notes = _text(row.get("notes"))
    return notes[len(CHEQUE_TAG):].strip() if notes.lower().startswith(CHEQUE_TAG) else notes


def _receipt_base(receipt: str) -> str:
    return _text(receipt).split("/")[0]


def _serialize_due(row: dict[str, Any], plan_names: dict[str, str], today: date) -> dict[str, Any]:
    due = _money(row.get("amount_due"))
    paid = _money(row.get("amount_paid"))
    return {
        "id": _text(row.get("id")),
        "student_id": _text(row.get("student_id")),
        "plan_id": _text(row.get("fee_structure_id")),
        "plan_name": plan_names.get(_text(row.get("fee_structure_id")), "Fee"),
        "label": row.get("installment_label") or "",
        "due_date": _text(row.get("due_date"))[:10],
        "amount_due": _f(due),
        "amount_paid": _f(paid),
        "balance": _f(max(due - paid, Decimal("0"))),
        "discount": _f(_money(row.get("discount_amount"))),
        "status": due_status(row, today),
    }


def _plan_summary(plan: dict[str, Any], batches: dict[str, str], dues: list[dict[str, Any]]) -> dict[str, Any]:
    metadata = plan.get("metadata") if isinstance(plan.get("metadata"), dict) else {}
    plan_id = _text(plan.get("id"))
    own = [row for row in dues if _text(row.get("fee_structure_id")) == plan_id]
    expected = sum((_money(row.get("amount_due")) for row in own), Decimal("0"))
    collected = sum((_money(row.get("amount_paid")) for row in own), Decimal("0"))
    return {
        "id": plan_id,
        "name": plan.get("name") or "",
        "fee_code": plan.get("fee_code") or "",
        "fee_type": plan.get("fee_type") or "tuition",
        "batch_id": _text(plan.get("batch_id")) or None,
        "batch_name": batches.get(_text(plan.get("batch_id")), ""),
        "total_amount": _f(_money(plan.get("total_amount"))),
        "discount_amount": _f(_money(plan.get("discount_amount"))),
        "net_amount": _f(_money(plan.get("total_amount")) - _money(plan.get("discount_amount"))),
        "installments": metadata.get("installments") or [],
        "description": plan.get("description") or "",
        "is_active": bool(plan.get("is_active", True)),
        "students": len({_text(row.get("student_id")) for row in own}),
        "expected": _f(expected),
        "collected": _f(collected),
        "created_at": plan.get("created_at"),
    }


# ── plans ─────────────────────────────────────────────────────────────────────

def list_plans(school_id: str) -> list[dict[str, Any]]:
    batches = _batches(school_id)
    dues = _dues(school_id)
    plans = sorted(_plans(school_id), key=lambda item: (not item.get("is_active", True), _text(item.get("name")).lower()))
    return [_plan_summary(plan, batches, dues) for plan in plans]


def _unique_code(school_id: str, name: str) -> str:
    base = re.sub(r"[^A-Z0-9]+", "-", name.upper()).strip("-")[:20] or "FEE"
    return f"{base}-{uuid4().hex[:5].upper()}"


def create_plan(school_id: str, payload: dict[str, Any], *, profile_id: str | None) -> dict[str, Any]:
    name = _text(payload.get("name"))[:120]
    if not name:
        raise HTTPException(status_code=400, detail="Give the fee plan a name")
    fee_type = _text(payload.get("fee_type")).lower() or "tuition"
    if fee_type not in FEE_TYPES:
        fee_type = "other"
    total = _money(payload.get("total_amount"))
    discount = _money(payload.get("discount_amount"))
    if total <= 0:
        raise HTTPException(status_code=400, detail="Total fee must be more than 0")
    if discount < 0 or discount >= total:
        raise HTTPException(status_code=400, detail="Discount must be less than the total fee")
    installments = _clean_installments(payload.get("installments"), total - discount)
    batch_id = _text(payload.get("batch_id")) or None
    batches = _batches(school_id)
    if batch_id and batch_id not in batches:
        raise HTTPException(status_code=400, detail="The chosen batch does not belong to this school")
    gap = payload.get("gap_months")
    row = {
        "school_id": school_id,
        "fee_code": _unique_code(school_id, name),
        "name": name,
        "fee_type": fee_type,
        "class_name": batches.get(batch_id or "", "") or None,
        "batch_id": batch_id,
        "installment_plan": _plan_kind(gap, len(installments)),
        "total_amount": _f(total),
        "discount_amount": _f(discount),
        "description": _text(payload.get("description"))[:500] or None,
        "metadata": {"installments": installments, "gap_months": gap, "created_by": profile_id},
        "is_active": True,
    }
    created = _finance("fee_structures").insert(row).execute().data or []
    if not created:
        raise HTTPException(status_code=500, detail="Could not save the fee plan")
    plan = dict(created[0])
    assigned = 0
    if payload.get("assign_now") and batch_id:
        assigned = assign_plan(school_id, _text(plan.get("id")), {"batch": True})["assigned"]
    summary = _plan_summary(plan, batches, _dues(school_id) if assigned else [])
    return {**summary, "assigned_now": assigned}


def update_plan(school_id: str, plan_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    plan = _get_plan(school_id, plan_id)
    changes: dict[str, Any] = {}
    if payload.get("name") is not None:
        name = _text(payload.get("name"))[:120]
        if not name:
            raise HTTPException(status_code=400, detail="Give the fee plan a name")
        changes["name"] = name
    if payload.get("description") is not None:
        changes["description"] = _text(payload.get("description"))[:500] or None
    if payload.get("is_active") is not None:
        changes["is_active"] = bool(payload.get("is_active"))
    if changes:
        changes["updated_at"] = datetime.now(timezone.utc).isoformat()
        updated = _finance("fee_structures").update(changes).eq("school_id", school_id).eq("id", plan_id).execute().data or []
        plan = dict(updated[0]) if updated else {**plan, **changes}
    return _plan_summary(plan, _batches(school_id), _dues(school_id))


def delete_plan(school_id: str, plan_id: str) -> dict[str, Any]:
    _get_plan(school_id, plan_id)
    rows = _dues(school_id)
    own_ids = {_text(row.get("id")) for row in rows if _text(row.get("fee_structure_id")) == plan_id}
    if any(_money(row.get("amount_paid")) > 0 for row in rows if _text(row.get("id")) in own_ids):
        raise HTTPException(
            status_code=400,
            detail="Some students have already paid this fee. Turn the plan off instead of deleting it.",
        )
    _finance("fee_structures").delete().eq("school_id", school_id).eq("id", plan_id).execute()
    return {"message": "Fee plan deleted", "removed_dues": len(own_ids)}


def _rows_for(school_id: str, plan: dict[str, Any], student_id: str, discount: Decimal) -> list[dict[str, Any]]:
    metadata = plan.get("metadata") if isinstance(plan.get("metadata"), dict) else {}
    installments = [dict(item) for item in metadata.get("installments") or []]
    # A student's own discount comes off the last installments first.
    left = discount
    for item in reversed(installments):
        if left <= 0:
            break
        cut = min(left, _money(item["amount"]))
        item["amount"] = _f(_money(item["amount"]) - cut)
        item["discount"] = _f(cut)
        left -= cut
    return [
        {
            "school_id": school_id,
            "student_id": student_id,
            "fee_structure_id": _text(plan.get("id")),
            "installment_label": item.get("label") or "Installment",
            "due_date": item.get("due_date"),
            "amount_due": item["amount"],
            "amount_paid": 0,
            "discount_amount": item.get("discount", 0),
            "status": "paid" if _money(item["amount"]) <= 0 else "pending",
            "is_active": True,
        }
        for item in installments
    ]


def assign_plan(school_id: str, plan_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Give the plan to the students of its batch (batch=True) or to chosen students."""
    plan = _get_plan(school_id, plan_id)
    if not plan.get("is_active", True):
        raise HTTPException(status_code=400, detail="This fee plan is turned off. Turn it on to assign it.")
    if payload.get("batch"):
        batch_id = _text(plan.get("batch_id"))
        if not batch_id:
            raise HTTPException(status_code=400, detail="This plan has no batch. Choose the students instead.")
        targets = [
            _text(row.get("id")) for row in _students(school_id) if _text(row.get("batch_id")) == batch_id
        ]
    else:
        wanted = [_text(item) for item in payload.get("student_ids") or [] if _is_uuid(item)]
        targets = [_text(row.get("id")) for row in _students(school_id, wanted)]
        if len(targets) != len(set(wanted)):
            raise HTTPException(status_code=400, detail="One of the chosen students does not belong to this school")
    discount = _money(payload.get("discount"))
    net = _money(plan.get("total_amount")) - _money(plan.get("discount_amount"))
    if discount < 0 or discount >= net:
        raise HTTPException(status_code=400, detail="The student's discount must be less than the plan's fee")
    has_plan = {
        _text(row.get("student_id")) for row in _dues(school_id) if _text(row.get("fee_structure_id")) == plan_id
    }
    new_rows: list[dict[str, Any]] = []
    skipped = 0
    for student_id in dict.fromkeys(targets):
        if student_id in has_plan:
            skipped += 1
            continue
        new_rows.extend(_rows_for(school_id, plan, student_id, discount))
    for start in range(0, len(new_rows), 500):
        _finance("fee_assignments").insert(new_rows[start:start + 500]).execute()
    assigned = len(dict.fromkeys(targets)) - skipped
    return {"assigned": assigned, "already_had_it": skipped, "message": f"Plan given to {assigned} student(s)"}


def remove_plan_from_student(school_id: str, plan_id: str, student_id: str) -> dict[str, Any]:
    rows = [row for row in _dues(school_id, student_id) if _text(row.get("fee_structure_id")) == plan_id]
    if not rows:
        raise HTTPException(status_code=404, detail="This student does not have this fee plan")
    if any(_money(row.get("amount_paid")) > 0 for row in rows):
        raise HTTPException(status_code=400, detail="This student has already paid part of this fee. Cancel those receipts first.")
    for chunk in _chunks([_text(row.get("id")) for row in rows]):
        _finance("fee_assignments").delete().eq("school_id", school_id).in_("id", chunk).execute()
    return {"message": "Fee plan removed from the student"}


# ── students and dues ─────────────────────────────────────────────────────────

def _student_card(student: dict[str, Any], batches: dict[str, str]) -> dict[str, Any]:
    return {
        "id": _text(student.get("id")),
        "name": student.get("full_name") or "",
        "admission_no": student.get("admission_no") or "",
        "roll_number": student.get("roll_number") or "",
        "batch_id": _text(student.get("batch_id")) or None,
        "batch_name": batches.get(_text(student.get("batch_id")), "") or _text(student.get("class_name")),
        "guardian_name": student.get("guardian_name") or student.get("father_name") or "",
        "guardian_phone": student.get("guardian_phone") or student.get("phone") or "",
    }


def list_students_with_dues(school_id: str) -> list[dict[str, Any]]:
    today = _today()
    batches = _batches(school_id)
    by_student: dict[str, list[dict[str, Any]]] = {}
    for row in _dues(school_id):
        by_student.setdefault(_text(row.get("student_id")), []).append(row)
    result = []
    for student in _students(school_id):
        rows = by_student.get(_text(student.get("id")), [])
        total = sum((_money(row.get("amount_due")) for row in rows), Decimal("0"))
        paid = sum((_money(row.get("amount_paid")) for row in rows), Decimal("0"))
        statuses = [due_status(row, today) for row in rows]
        overdue = sum(
            (max(_money(row.get("amount_due")) - _money(row.get("amount_paid")), Decimal("0"))
             for row, state in zip(rows, statuses) if state == "overdue"),
            Decimal("0"),
        )
        open_dates = sorted(_text(row.get("due_date"))[:10] for row, state in zip(rows, statuses) if state not in ("paid", "cancelled"))
        result.append({
            **_student_card(student, batches),
            "total": _f(total),
            "paid": _f(paid),
            "balance": _f(max(total - paid, Decimal("0"))),
            "overdue": _f(overdue),
            "next_due_date": open_dates[0] if open_dates else None,
            "status": "no_plan" if not rows else "overdue" if overdue > 0 else "paid" if paid >= total else "due",
        })
    return sorted(result, key=lambda item: item["name"].lower())


def student_ledger(school_id: str, student_id: str) -> dict[str, Any]:
    students = _students(school_id, [student_id])
    if not students:
        raise HTTPException(status_code=404, detail="Student not found")
    today = _today()
    batches = _batches(school_id)
    plans = {_text(plan.get("id")): plan.get("name") or "Fee" for plan in _plans(school_id)}
    dues = sorted(
        (_serialize_due(row, plans, today) for row in _dues(school_id, student_id)),
        key=lambda item: (item["due_date"], item["label"]),
    )
    payments = [_serialize_payment(row, {}, plans, {}) for row in _payments(school_id, student_id)]
    payments.sort(key=lambda item: (item["payment_date"], item["receipt_number"]), reverse=True)
    total = sum((Decimal(str(item["amount_due"])) for item in dues), Decimal("0"))
    paid = sum((Decimal(str(item["amount_paid"])) for item in dues), Decimal("0"))
    return {
        "student": _student_card(students[0], batches),
        "dues": dues,
        "payments": payments,
        "plans": [
            {"id": plan_id, "name": name}
            for plan_id, name in sorted({(item["plan_id"], item["plan_name"]) for item in dues}, key=lambda item: item[1])
        ],
        "total": _f(total),
        "paid": _f(paid),
        "balance": _f(max(total - paid, Decimal("0"))),
    }


# ── payments ──────────────────────────────────────────────────────────────────

def _serialize_payment(
    row: dict[str, Any],
    students: dict[str, dict[str, Any]],
    plan_names: dict[str, str],
    due_rows: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    student = students.get(_text(row.get("student_id")), {})
    due = due_rows.get(_text(row.get("fee_assignment_id")), {})
    return {
        "id": _text(row.get("id")),
        "receipt_number": row.get("receipt_number") or "",
        "receipt_base": _receipt_base(row.get("receipt_number") or ""),
        "student_id": _text(row.get("student_id")),
        "student_name": student.get("name", ""),
        "batch_name": student.get("batch_name", ""),
        "due_id": _text(row.get("fee_assignment_id")),
        "installment": due.get("installment_label") or "",
        "plan_name": plan_names.get(_text(due.get("fee_structure_id")), ""),
        "amount": _f(_money(row.get("amount"))),
        "method": _method_label(row),
        "reference": row.get("transaction_reference") or "",
        "note": _note(row),
        "payment_date": _text(row.get("payment_date"))[:10],
        "status": row.get("verification_status") or "verified",
        "created_at": row.get("created_at"),
    }


def list_payments(school_id: str, date_from: str | None = None, date_to: str | None = None) -> list[dict[str, Any]]:
    def build():
        query = _finance("payments").select("*").eq("school_id", school_id)
        if date_from:
            query = query.gte("payment_date", _parse_date(date_from, "From date").isoformat())
        if date_to:
            query = query.lte("payment_date", _parse_date(date_to, "To date").isoformat())
        return query
    rows = _all_rows(build)
    batches = _batches(school_id)
    students = {
        _text(student.get("id")): _student_card(student, batches)
        for student in _students(school_id, sorted({_text(row.get("student_id")) for row in rows}))
    }
    due_ids = sorted({_text(row.get("fee_assignment_id")) for row in rows})
    due_rows: dict[str, dict[str, Any]] = {}
    for chunk in _chunks(due_ids):
        for due in _finance("fee_assignments").select("id,installment_label,fee_structure_id").eq("school_id", school_id).in_("id", chunk).execute().data or []:
            due_rows[_text(due.get("id"))] = dict(due)
    plan_names = {_text(plan.get("id")): plan.get("name") or "" for plan in _plans(school_id)}
    result = [_serialize_payment(row, students, plan_names, due_rows) for row in rows]
    result.sort(key=lambda item: (item["payment_date"], _text(item["created_at"]), item["receipt_number"]), reverse=True)
    return result


def _next_receipt(school_id: str) -> str:
    rows = _all_rows(lambda: _finance("payments").select("id,receipt_number").eq("school_id", school_id))
    highest = 0
    for row in rows:
        match = re.match(r"^R(\d+)", _text(row.get("receipt_number")))
        if match:
            highest = max(highest, int(match.group(1)))
    return f"R{highest + 1:06d}"


def collect_payment(school_id: str, payload: dict[str, Any], *, profile_id: str | None) -> dict[str, Any]:
    """Take one payment from a student and spread it over their open installments (oldest first)."""
    student_id = _text(payload.get("student_id"))
    if not _students(school_id, [student_id]):
        raise HTTPException(status_code=404, detail="Student not found")
    amount = _money(payload.get("amount"))
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Amount must be more than 0")
    method = _text(payload.get("method")).lower() or "cash"
    if method not in METHODS:
        raise HTTPException(status_code=400, detail="Choose cash, UPI, card, bank transfer, cheque or wallet")
    paid_on = _parse_date(payload.get("payment_date") or _today().isoformat(), "Payment date")
    if paid_on > _today() + timedelta(days=1):
        raise HTTPException(status_code=400, detail="Payment date cannot be in the future")

    rows = [row for row in _dues(school_id, student_id) if due_status(row) not in ("paid", "cancelled")]
    only = _text(payload.get("due_id"))
    if only:
        rows = [row for row in rows if _text(row.get("id")) == only]
        if not rows:
            raise HTTPException(status_code=400, detail="This installment is already paid or does not belong to the student")
    rows.sort(key=lambda row: (_text(row.get("due_date")), _text(row.get("installment_label"))))
    open_total = sum((_money(row.get("amount_due")) - _money(row.get("amount_paid")) for row in rows), Decimal("0"))
    if not rows or open_total <= 0:
        raise HTTPException(status_code=400, detail="This student has nothing left to pay")
    if amount > open_total:
        raise HTTPException(status_code=400, detail=f"Amount is more than what is due ({_f(open_total):,.2f})")

    note = _text(payload.get("note"))[:300]
    db_method = "bank_transfer" if method == "cheque" else method
    notes = f"{CHEQUE_TAG} {note}".strip() if method == "cheque" else (note or None)
    reference = _text(payload.get("reference"))[:120] or None

    for attempt in range(3):
        base = _next_receipt(school_id)
        left = amount
        plans: list[tuple[dict[str, Any], Decimal]] = []
        for row in rows:
            if left <= 0:
                break
            take = min(left, _money(row.get("amount_due")) - _money(row.get("amount_paid")))
            if take > 0:
                plans.append((row, take))
                left -= take
        inserts = [
            {
                "school_id": school_id,
                "fee_assignment_id": _text(row.get("id")),
                "student_id": student_id,
                "received_by_profile_id": profile_id if _is_uuid(profile_id) else None,
                "amount": _f(take),
                "payment_method": db_method,
                "payment_date": paid_on.isoformat(),
                "transaction_reference": reference,
                "receipt_number": base if index == 0 else f"{base}/{index + 1}",
                "verification_status": "verified",
                "notes": notes,
            }
            for index, (row, take) in enumerate(plans)
        ]
        try:
            _finance("payments").insert(inserts).execute()
        except Exception as exc:  # another collection took this receipt number at the same moment
            if "receipt" in str(exc).lower() and attempt < 2:
                continue
            raise HTTPException(status_code=500, detail="Could not save the payment") from exc
        for row, take in plans:
            new_paid = _money(row.get("amount_paid")) + take
            _finance("fee_assignments").update({
                "amount_paid": _f(new_paid),
                "status": _stored_status(_money(row.get("amount_due")), new_paid),
            }).eq("school_id", school_id).eq("id", _text(row.get("id"))).execute()
        return receipt(school_id, base)
    raise HTTPException(status_code=500, detail="Could not save the payment")


def receipt(school_id: str, receipt_number: str) -> dict[str, Any]:
    base = _receipt_base(receipt_number)
    if not base:
        raise HTTPException(status_code=404, detail="Receipt not found")
    rows = [
        row for row in _all_rows(
            lambda: _finance("payments").select("*").eq("school_id", school_id).ilike("receipt_number", f"{base}%")
        )
        if _receipt_base(row.get("receipt_number") or "").lower() == base.lower()
    ]
    if not rows:
        raise HTTPException(status_code=404, detail="Receipt not found")
    student_id = _text(rows[0].get("student_id"))
    ledger = student_ledger(school_id, student_id)
    due_rows = {
        _text(row.get("id")): row for row in _finance("fee_assignments").select("id,installment_label,fee_structure_id")
        .eq("school_id", school_id).in_("id", [_text(row.get("fee_assignment_id")) for row in rows]).execute().data or []
    }
    plan_names = {_text(plan.get("id")): plan.get("name") or "" for plan in _plans(school_id)}
    school = _public("schools").select("name").eq("id", school_id).limit(1).execute().data or [{}]
    lines = [_serialize_payment(row, {student_id: ledger["student"]}, plan_names, due_rows) for row in rows]
    lines.sort(key=lambda item: item["receipt_number"])
    return {
        "receipt_number": base,
        "school_name": school[0].get("name") or "",
        "student": ledger["student"],
        "payment_date": lines[0]["payment_date"],
        "method": lines[0]["method"],
        "reference": lines[0]["reference"],
        "note": lines[0]["note"],
        "status": "reversed" if all(line["status"] == "reversed" for line in lines) else lines[0]["status"],
        "lines": [{"plan_name": line["plan_name"], "installment": line["installment"], "amount": line["amount"]} for line in lines],
        "total": _f(sum((_money(line["amount"]) for line in lines), Decimal("0"))),
        "balance_after": ledger["balance"],
    }


def cancel_receipt(school_id: str, receipt_number: str, reason: str) -> dict[str, Any]:
    base = _receipt_base(receipt_number)
    rows = [
        row for row in _all_rows(
            lambda: _finance("payments").select("*").eq("school_id", school_id).ilike("receipt_number", f"{base}%")
        )
        if _receipt_base(row.get("receipt_number") or "").lower() == base.lower()
    ]
    if not rows:
        raise HTTPException(status_code=404, detail="Receipt not found")
    if all(_text(row.get("verification_status")) == "reversed" for row in rows):
        raise HTTPException(status_code=400, detail="This receipt is already cancelled")
    text = _text(reason)[:200]
    if not text:
        raise HTTPException(status_code=400, detail="Write why the receipt is cancelled")
    for row in rows:
        if _text(row.get("verification_status")) == "reversed":
            continue
        dues = _finance("fee_assignments").select("*").eq("school_id", school_id).eq("id", _text(row.get("fee_assignment_id"))).limit(1).execute().data or []
        if dues:
            due = dict(dues[0])
            new_paid = max(_money(due.get("amount_paid")) - _money(row.get("amount")), Decimal("0"))
            _finance("fee_assignments").update({
                "amount_paid": _f(new_paid),
                "status": _stored_status(_money(due.get("amount_due")), new_paid),
            }).eq("school_id", school_id).eq("id", _text(due.get("id"))).execute()
        old_note = _text(row.get("notes"))
        _finance("payments").update({
            "verification_status": "reversed",
            "notes": f"{old_note} | Cancelled: {text}".strip(" |"),
        }).eq("school_id", school_id).eq("id", _text(row.get("id"))).execute()
    return {"message": f"Receipt {base} cancelled"}


# ── dashboard ─────────────────────────────────────────────────────────────────

def dashboard(school_id: str) -> dict[str, Any]:
    today = _today()
    dues = _dues(school_id)
    payments = [row for row in _payments(school_id) if _text(row.get("verification_status")) != "reversed"]
    expected = sum((_money(row.get("amount_due")) for row in dues), Decimal("0"))
    collected = sum((_money(row.get("amount_paid")) for row in dues), Decimal("0"))
    overdue_rows = [row for row in dues if due_status(row, today) == "overdue"]
    overdue = sum((_money(row.get("amount_due")) - _money(row.get("amount_paid")) for row in overdue_rows), Decimal("0"))
    week_end = today + timedelta(days=7)
    upcoming = [
        row for row in dues
        if due_status(row, today) in ("pending", "partial")
        and today.isoformat() <= _text(row.get("due_date"))[:10] <= week_end.isoformat()
    ]
    today_total = sum((_money(row.get("amount")) for row in payments if _text(row.get("payment_date"))[:10] == today.isoformat()), Decimal("0"))
    month_key = today.isoformat()[:7]
    month_total = sum((_money(row.get("amount")) for row in payments if _text(row.get("payment_date"))[:7] == month_key), Decimal("0"))

    months = [add_months(today.replace(day=1), -offset).isoformat()[:7] for offset in range(5, -1, -1)]
    trend = {key: Decimal("0") for key in months}
    methods: dict[str, Decimal] = {}
    for row in payments:
        key = _text(row.get("payment_date"))[:7]
        if key in trend:
            trend[key] += _money(row.get("amount"))
        method = _method_label(row)
        methods[method] = methods.get(method, Decimal("0")) + _money(row.get("amount"))

    school = _public("schools").select("name").eq("id", school_id).limit(1).execute().data or [{}]
    return {
        "school_name": school[0].get("name") or "",
        "expected": _f(expected),
        "collected": _f(collected),
        "pending": _f(max(expected - collected, Decimal("0"))),
        "overdue": _f(overdue),
        "overdue_students": len({_text(row.get("student_id")) for row in overdue_rows}),
        "today": _f(today_total),
        "this_month": _f(month_total),
        "due_this_week": _f(sum((_money(row.get("amount_due")) - _money(row.get("amount_paid")) for row in upcoming), Decimal("0"))),
        "due_this_week_count": len({_text(row.get("student_id")) for row in upcoming}),
        "students_with_plan": len({_text(row.get("student_id")) for row in dues}),
        "active_plans": len([plan for plan in _plans(school_id) if plan.get("is_active", True)]),
        "trend": [{"month": key, "amount": _f(value)} for key, value in trend.items()],
        "methods": [{"method": key, "amount": _f(value)} for key, value in sorted(methods.items(), key=lambda item: -item[1])],
    }
