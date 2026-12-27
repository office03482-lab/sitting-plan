"""Supabase-native student repository for read and delete operations."""

from __future__ import annotations

import json
from typing import Any

from fastapi import HTTPException

from app.services.supabase_admin import get_supabase_admin_client
from app.services.supabase_metrics import get_school_core_counts_cached


def _normalize(value: Any) -> str:
    return str(value or "").strip()


def _normalize_optional_id(value: Any) -> str | None:
    normalized = _normalize(value)
    return normalized or None


def _normalize_class_name(class_name: str | None, batch_name: str | None = None) -> str | None:
    normalized = _normalize(class_name)
    if not normalized:
        return None
    return normalized


def _get_batch_name_map(school_id: str) -> dict[str, str]:
    response = (
        get_supabase_admin_client()
        .table("batches")
        .select("id, name")
        .eq("school_id", school_id)
        .execute()
    )
    return {str(row["id"]): str(row["name"]) for row in list(response.data or [])}


def _resolve_batch_id(school_id: str, batch_name: str) -> str | None:
    normalized_name = _normalize(batch_name)
    if not normalized_name:
        return None
    response = (
        get_supabase_admin_client()
        .table("batches")
        .select("id, name")
        .eq("school_id", school_id)
        .execute()
    )
    for row in list(response.data or []):
        if _normalize(row.get("name")).lower() == normalized_name.lower():
            return str(row["id"])
    return None


def _resolve_batch_name(school_id: str, batch_id: Any) -> str | None:
    normalized_batch_id = _normalize(batch_id)
    if not normalized_batch_id:
        return None
    response = (
        get_supabase_admin_client()
        .table("batches")
        .select("id, name")
        .eq("school_id", school_id)
        .eq("id", normalized_batch_id)
        .limit(1)
        .execute()
    )
    rows = list(response.data or [])
    if not rows:
        return None
    return _normalize(rows[0].get("name")) or None


def _get_metadata(row: dict[str, Any]) -> dict[str, Any]:
    metadata = row.get("metadata") or {}
    if isinstance(metadata, str):
        try:
            metadata = json.loads(metadata)
        except (json.JSONDecodeError, TypeError):
            metadata = {}
    if not isinstance(metadata, dict):
        metadata = {}
    return metadata


# Admission details from the Add Student form. The same names are used by the
# Excel import (routes/students.py build_student_import_metadata), so a student
# added by hand and one imported look the same.
STUDENT_DETAIL_COLUMNS: tuple[str, ...] = (
    "admission_no",
    "mother_name",
    "guardian_name",
    "guardian_phone",
    "date_of_birth",
    "gender",
)
STUDENT_DETAIL_METADATA_KEYS: tuple[str, ...] = (
    "first_name", "middle_name", "last_name", "local_name", "age_as_of_today",
    "program", "course", "admission_date", "admission_type", "fee_schedule", "tc_number",
    "previous_school", "previous_exam", "previous_board", "previous_percentage",
    "previous_total_marks", "previous_average",
    "father_mobile", "father_occupation", "mother_mobile", "mother_occupation",
    "category", "sub_category", "sibling_name", "sibling_school",
    "guardian_relation", "guardian_address", "emergency_name", "emergency_mobile", "priority_contact",
    "address_line_1", "address_line_2", "city", "state", "country", "pincode", "region",
    "availing_mess_facility", "pickup_enabled", "drop_enabled",
    "transport_month", "transport_route", "transport_stop",
)
DUPLICATE_ADMISSION_NO = "Another student already has this Admission ID"


def _clean_detail(value: Any) -> Any:
    if isinstance(value, bool):
        return value
    text = _normalize(value)
    return text or None


def _student_details(row: dict[str, Any]) -> dict[str, Any]:
    metadata = _get_metadata(row)
    details: dict[str, Any] = {}
    for key in STUDENT_DETAIL_COLUMNS:
        value = _clean_detail(row.get(key))
        if value is not None:
            details[key] = value
    for key in STUDENT_DETAIL_METADATA_KEYS:
        value = _clean_detail(metadata.get(key))
        if value is not None:
            details[key] = value
    return details


def _serialize_student(row: dict[str, Any], batch_name_map: dict[str, str] | None = None) -> dict[str, Any]:
    metadata = _get_metadata(row)

    batch_id = _normalize(row.get("batch_id"))
    batch_name = ""
    if batch_id and batch_name_map and batch_id in batch_name_map:
        batch_name = batch_name_map[batch_id]
    if not batch_name:
        batch_name = _normalize(metadata.get("legacy_batch_label"))

    class_name = _normalize(row.get("class_name"))
    safe_class_name = _normalize_class_name(class_name, batch_name)

    return {
        "id": row.get("id"),
        "roll_number": _normalize(row.get("roll_number")),
        "full_name": _normalize(row.get("full_name")),
        "name": _normalize(row.get("full_name")),
        "father_name": _normalize(row.get("father_name")) or None,
        "batch_id": batch_id or None,
        "batch_name": batch_name or None,
        "batch": batch_name,
        "class_name": safe_class_name,
        "section": _normalize(row.get("section")) or None,
        "academic_session": _normalize(row.get("academic_session")) or None,
        "email": _normalize(row.get("email")) or None,
        "phone": _normalize(row.get("phone")) or None,
        "special_needs": _normalize(row.get("special_needs")) or None,
        "requires_near_exit": bool(row.get("requires_near_exit", False)),
        "requires_extra_time": bool(row.get("requires_extra_time", False)),
        "boarding_type": _normalize(row.get("boarding_type")) or None,
        "hostel_required": bool(row.get("hostel_required", False)),
        "preferred_hostel_id": _normalize_optional_id(metadata.get("preferred_hostel_id")),
        "hostel_request_status": _normalize(metadata.get("hostel_request_status", "not_requested")),
        "assigned_hostel_id": _normalize_optional_id(metadata.get("assigned_hostel_id")),
        "assigned_hostel_name": None,
        "assigned_room_id": _normalize_optional_id(metadata.get("assigned_room_id")),
        "assigned_room_number": None,
        "assigned_bed_label": _normalize(metadata.get("assigned_bed_label")) or None,
        "hostel_notes": _normalize(metadata.get("hostel_notes")) or None,
        "reference_name": _normalize(metadata.get("reference_name")) or None,
        "reference_number": _normalize(metadata.get("reference_number")) or None,
        "reference_remark": _normalize(metadata.get("reference_remark")) or None,
        "details": _student_details(row),
        "has_photo": bool(_normalize(metadata.get("photo_path"))),
        "school_id": row.get("school_id"),
        "is_active": bool(row.get("is_active", True)),
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }


def list_students(
    school_id: str,
    *,
    batch: str | None = None,
    is_active: bool | None = None,
    skip: int = 0,
    limit: int = 100,
) -> list[dict[str, Any]]:
    supabase = get_supabase_admin_client()
    chunk_size = 1000

    def build_query():
        query = (
            supabase
            .table("students")
            .select("*")
            .eq("school_id", school_id)
        )
        if is_active is not None:
            query = query.eq("is_active", is_active)
        if batch:
            batch_id = _resolve_batch_id(school_id, batch)
            if batch_id:
                query = query.eq("batch_id", batch_id)
            else:
                return None
        return query

    remaining = max(int(limit or 0), 0)
    offset = max(int(skip or 0), 0)
    rows: list[dict[str, Any]] = []

    if remaining == 0:
        return []

    while remaining > 0:
        query = build_query()
        if query is None:
            return []

        current_chunk = min(remaining, chunk_size)
        response = (
            query
            .order("created_at", desc=True)
            .order("id", desc=True)
            .range(offset, offset + current_chunk - 1)
            .execute()
        )

        chunk_rows = list(response.data or [])
        if not chunk_rows:
            break

        rows.extend(chunk_rows)
        if len(chunk_rows) < current_chunk:
            break

        offset += current_chunk
        remaining -= current_chunk

    if not rows:
        return []
    batch_name_map = _get_batch_name_map(school_id)
    return [_serialize_student(row, batch_name_map) for row in rows]


def get_student(school_id: str, student_id: str) -> dict[str, Any]:
    response = (
        get_supabase_admin_client()
        .table("students")
        .select("*")
        .eq("school_id", school_id)
        .eq("id", student_id)
        .limit(1)
        .execute()
    )
    rows = list(response.data or [])
    if not rows:
        raise HTTPException(status_code=404, detail="Student not found")

    batch_name_map = _get_batch_name_map(school_id)
    return _serialize_student(rows[0], batch_name_map)


def get_students_by_ids(school_id: str, student_ids: list[str]) -> list[dict[str, Any]]:
    if not student_ids:
        return []

    response = (
        get_supabase_admin_client()
        .table("students")
        .select("*")
        .eq("school_id", school_id)
        .in_("id", student_ids)
        .execute()
    )

    rows = list(response.data or [])
    if not rows:
        return []
    batch_name_map = _get_batch_name_map(school_id)
    return [_serialize_student(row, batch_name_map) for row in rows]


def get_students_count(school_id: str) -> int:
    try:
        payload = get_school_core_counts_cached(school_id)
        rpc_value = payload.get("students_count")
        if rpc_value is not None:
            return int(rpc_value)
    except Exception:
        pass

    response = (
        get_supabase_admin_client()
        .table("students")
        .select("id", count="exact")
        .eq("school_id", school_id)
        .eq("is_active", True)
        .limit(0)
        .execute()
    )
    return response.count or 0


def _find_student_rows_by_roll_number(school_id: str, roll_number: str) -> list[dict[str, Any]]:
    """Raw rows whose roll number matches, ignoring case (the database keeps roll numbers unique on
    lower(roll_number), so "ab1" and "AB1" are the same student)."""
    normalized = _normalize(roll_number)
    if not normalized:
        return []
    pattern = normalized.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    response = (
        get_supabase_admin_client()
        .table("students")
        .select("*")
        .eq("school_id", school_id)
        .ilike("roll_number", pattern)
        .limit(5)
        .execute()
    )
    return [dict(row) for row in list(response.data or []) if _normalize(row.get("roll_number")).lower() == normalized.lower()]


def find_student_by_roll_number(school_id: str, roll_number: str) -> dict[str, Any] | None:
    rows = _find_student_rows_by_roll_number(school_id, roll_number)
    if not rows:
        return None
    batch_name_map = _get_batch_name_map(school_id)
    return _serialize_student(rows[0], batch_name_map)


def _get_student_row(school_id: str, student_id: str) -> dict[str, Any]:
    response = (
        get_supabase_admin_client()
        .table("students")
        .select("*")
        .eq("school_id", school_id)
        .eq("id", student_id)
        .limit(1)
        .execute()
    )
    rows = list(response.data or [])
    if not rows:
        raise HTTPException(status_code=404, detail="Student not found")
    return dict(rows[0])


DUPLICATE_ROLL_NUMBER = "Student with this roll number already exists"


def upsert_student(
    school_id: str,
    payload: dict[str, Any],
    *,
    mode: str = "upsert",
    student_id: str | None = None,
) -> dict[str, Any]:
    """Save one student.

    mode="create": a new student; a roll number that is already used is refused (never overwritten).
    mode="update": the student with `student_id`; its roll number may change if no one else has it.
    mode="upsert": by roll number (kept for callers that sync by roll number).
    Details kept in metadata that this form does not show (from the Excel import) are kept.
    """
    roll_number = _normalize(payload.get("roll_number") or payload.get("roll_no"))
    if not roll_number:
        raise HTTPException(status_code=400, detail="Roll number is required")

    full_name = _normalize(payload.get("full_name") or payload.get("name") or payload.get("candidate_name"))
    if not full_name:
        raise HTTPException(status_code=400, detail="Student name is required")

    batch_name = _normalize(payload.get("batch_name") or payload.get("batch") or payload.get("managed_batch"))
    batch_id = _normalize_optional_id(payload.get("batch_id"))
    if batch_name and not batch_id:
        batch_id = _resolve_batch_id(school_id, batch_name)
    elif batch_id:
        batch_name = _resolve_batch_name(school_id, batch_id) or ""
    elif not batch_name:
        raise HTTPException(status_code=400, detail="Batch reference is required")

    class_name = _normalize_class_name(payload.get("class_name"), batch_name)

    existing_row: dict[str, Any] | None = None
    if mode == "update":
        if not student_id:
            raise HTTPException(status_code=400, detail="Student id is required")
        existing_row = _get_student_row(school_id, student_id)
        if any(_normalize(row.get("id")) != _normalize(student_id) for row in _find_student_rows_by_roll_number(school_id, roll_number)):
            raise HTTPException(status_code=400, detail=DUPLICATE_ROLL_NUMBER)
    else:
        matches = _find_student_rows_by_roll_number(school_id, roll_number)
        if matches and mode == "create":
            raise HTTPException(status_code=400, detail=DUPLICATE_ROLL_NUMBER)
        existing_row = matches[0] if matches else None

    row = {
        "school_id": school_id,
        "roll_number": roll_number,
        "full_name": full_name,
        "batch_id": batch_id,
        "class_name": class_name or None,
        "is_active": bool(payload.get("is_active", True)),
    }
    metadata = {
        "legacy_batch_label": batch_name or None,
        "preferred_hostel_id": _normalize_optional_id(payload.get("preferred_hostel_id")),
        "hostel_request_status": _normalize(payload.get("hostel_request_status")) or ("pending" if payload.get("hostel_required") and payload.get("preferred_hostel_id") else "not_requested"),
        "assigned_hostel_id": _normalize_optional_id(payload.get("assigned_hostel_id")),
        "assigned_room_id": _normalize_optional_id(payload.get("assigned_room_id")),
        "assigned_bed_label": _normalize(payload.get("assigned_bed_label")) or None,
        "hostel_notes": _normalize(payload.get("hostel_notes")) or None,
        "reference_name": _normalize(payload.get("reference_name")) or None,
        "reference_number": _normalize(payload.get("reference_number")) or None,
        "reference_remark": _normalize(payload.get("reference_remark")) or None,
    }
    details = payload.get("details")
    if isinstance(details, dict):
        for key in STUDENT_DETAIL_METADATA_KEYS:
            if key in details:
                metadata[key] = _clean_detail(details.get(key))
        for key in STUDENT_DETAIL_COLUMNS:
            if key in details:
                row[key] = _clean_detail(details.get(key))
        admission_no = row.get("admission_no")
        if admission_no:
            clashes = (
                get_supabase_admin_client()
                .table("students")
                .select("id")
                .eq("school_id", school_id)
                .ilike("admission_no", str(admission_no).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_"))
                .execute()
                .data
                or []
            )
            own_id = _normalize((existing_row or {}).get("id"))
            if any(_normalize(item.get("id")) != own_id for item in clashes):
                raise HTTPException(status_code=400, detail=DUPLICATE_ADMISSION_NO)
    # Keep what the form does not edit (address, parents' mobiles, admission details from import...).
    row["metadata"] = {**(_get_metadata(existing_row) if existing_row else {}), **metadata}
    row["hostel_required"] = bool(payload.get("hostel_required", False))
    for flag in ("requires_near_exit", "requires_extra_time"):
        if flag in payload:
            row[flag] = bool(payload.get(flag))
    if "father_name" in payload:
        row["father_name"] = _normalize(payload.get("father_name")) or None
    if "section" in payload:
        row["section"] = _normalize(payload.get("section")) or None
    if "academic_session" in payload:
        row["academic_session"] = _normalize(payload.get("academic_session")) or None
    if "special_needs" in payload:
        row["special_needs"] = _normalize(payload.get("special_needs")) or None
    if "boarding_type" in payload:
        row["boarding_type"] = _normalize(payload.get("boarding_type")) or None
    if "email" in payload:
        row["email"] = _normalize(payload.get("email")) or None
    if "phone" in payload:
        row["phone"] = _normalize(payload.get("phone")) or None

    if existing_row:
        response = (
            get_supabase_admin_client()
            .table("students")
            .update(row)
            .eq("school_id", school_id)
            .eq("id", existing_row["id"])
            .execute()
        )
        rows = list(response.data or [])
        if rows:
            return _serialize_student(rows[0])
        return get_student(school_id, str(existing_row["id"]))

    response = get_supabase_admin_client().table("students").insert(row).execute()
    rows = list(response.data or [])
    if not rows:
        raise HTTPException(status_code=500, detail="Failed to create student")
    return _serialize_student(rows[0])


def delete_student(school_id: str, student_id: str) -> None:
    response = (
        get_supabase_admin_client()
        .table("students")
        .delete()
        .eq("school_id", school_id)
        .eq("id", student_id)
        .execute()
    )
    if not response.data:
        raise HTTPException(status_code=404, detail="Student not found")


def delete_students(school_id: str, student_ids: list[str]) -> dict[str, int]:
    normalized_ids = [str(student_id).strip() for student_id in student_ids if str(student_id).strip()]
    unique_ids = sorted(set(normalized_ids))
    if not unique_ids:
        return {"matched": 0, "deleted": 0, "remaining": 0}

    matched_response = (
        get_supabase_admin_client()
        .table("students")
        .select("id", count="exact")
        .eq("school_id", school_id)
        .in_("id", unique_ids)
        .execute()
    )
    matched_rows = list(matched_response.data or [])
    matched_count = len(matched_rows)
    if matched_count == 0:
        return {"matched": 0, "deleted": 0, "remaining": 0}

    delete_response = (
        get_supabase_admin_client()
        .table("students")
        .delete()
        .eq("school_id", school_id)
        .in_("id", unique_ids)
        .execute()
    )
    deleted_count = len(delete_response.data or [])
    remaining_count = max(matched_count - deleted_count, 0)
    return {
        "matched": matched_count,
        "deleted": deleted_count,
        "remaining": remaining_count,
    }


def delete_all_students(school_id: str) -> int:
    response = (
        get_supabase_admin_client()
        .table("students")
        .delete()
        .eq("school_id", school_id)
        .execute()
    )
    return len(response.data or [])


def find_batch(school_id: str, batch_name: str) -> dict[str, str] | None:
    """The school's batch with this name (ignoring case), or None."""
    batch_id = _resolve_batch_id(school_id, batch_name)
    if not batch_id:
        return None
    return {"id": batch_id, "name": _resolve_batch_name(school_id, batch_id) or _normalize(batch_name)}


def transfer_students(school_id: str, student_ids: list[str], target_batch_id: str) -> int:
    """Move students to another batch. Returns how many rows changed."""
    ids = sorted({_normalize(item) for item in student_ids if _normalize(item)})
    changed = 0
    for start in range(0, len(ids), 200):
        response = (
            get_supabase_admin_client()
            .table("students")
            .update({"batch_id": target_batch_id})
            .eq("school_id", school_id)
            .in_("id", ids[start:start + 200])
            .execute()
        )
        changed += len(response.data or [])
    return changed
