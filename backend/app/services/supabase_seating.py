"""Supabase-native seating plan repository for production-safe routes."""

from __future__ import annotations

import json
from typing import Any, Iterable

from fastapi import HTTPException

from app.services.supabase_admin import get_supabase_admin_client
from app.services.seating_engine import SeatingAlgorithmEngine
from app.utils.academic_batches import split_batch_to_class_section

# Only exam.seating_plans holds seating plans. exam.seating is the per-student seat table of
# Offline Exams; falling back to it read offline-exam seats as "plans" and failed every insert.
_SEATING_TABLE_CANDIDATES = ("seating_plans",)
SEATING_TABLE_MISSING_DETAIL = (
    "The seating plans table (exam.seating_plans) is missing in the database. "
    "Run the migration supabase/migrations/20261227_074_recreate_seating_plans.sql, then try again."
)
_preferred_exam_seating_table = "seating_plans"


def _sanitize_lookup_ids(values: Iterable[str]) -> list[str]:
    normalized = []
    for value in values:
        text = str(value or "").strip()
        if not text or text == "None":
            continue
        normalized.append(text)
    return sorted(set(normalized))


def _fetch_exam_lookup(exam_ids: Iterable[str]) -> dict[str, dict[str, Any]]:
    ids = _sanitize_lookup_ids(exam_ids)
    if not ids:
        return {}
    supabase = get_supabase_admin_client()
    response = (
        supabase
        .schema("exam")
        .table("exams")
        .select("id, title, metadata")  # exam.exams has "title", not "name"
        .in_("id", ids)
        .execute()
    )
    return {str(item["id"]): {**item, "name": item.get("title")} for item in list(response.data or [])}


def _fetch_room_lookup(room_ids: Iterable[str]) -> dict[str, dict[str, Any]]:
    ids = _sanitize_lookup_ids(room_ids)
    if not ids:
        return {}
    supabase = get_supabase_admin_client()
    response = supabase.table("rooms").select("id, name, length_feet, width_feet, capacity, exam_capacity").in_("id", ids).execute()
    return {str(item["id"]): item for item in list(response.data or [])}


def _fetch_latest_plan_id(
    *,
    supabase: Any,
    school_id: str,
    exam_id: str,
    room_id: str,
    plan_name: str,
) -> str | None:
    response = _execute_exam_seating_query(
        supabase,
        lambda table_name: (
            supabase
            .schema("exam")
            .table(table_name)
            .select("id")
            .eq("school_id", school_id)
            .eq("exam_id", exam_id)
            .eq("room_id", room_id)
            .eq("plan_name", plan_name)
            .order("created_at", desc=True)
            .limit(1)
        ),
    )
    rows = list(response.data or [])
    if not rows:
        return None
    return str(rows[0].get("id") or "").strip() or None


def _normalize_batch_distribution(batch_distribution: Any) -> tuple[list[str], list[dict[str, Any]]]:
    if isinstance(batch_distribution, dict):
        batches = [str(item) for item in batch_distribution.keys()]
        total = sum(int(value or 0) for value in batch_distribution.values()) or 0
        return batches, [
            {
                "batch": str(batch_name),
                "count": int(count or 0),
                "percentage": round((int(count or 0) / total) * 100, 2) if total else 0.0,
            }
            for batch_name, count in batch_distribution.items()
        ]
    if isinstance(batch_distribution, list):
        batches = []
        normalized = []
        for item in batch_distribution:
            if isinstance(item, dict):
                batch_name = str(item.get("batch") or "").strip()
                if batch_name:
                    batches.append(batch_name)
                normalized.append(item)
        return batches, normalized
    return [], []


def _is_plan_type_constraint_error(error: Exception) -> bool:
    error_text = str(error or "").lower()
    return "seating_plans_plan_type_check" in error_text or "violates check constraint" in error_text


def _normalize_batch_key(value: Any) -> str:
    return " ".join(str(value or "").replace("|", " | ").split()).strip().lower()


def _is_missing_exam_seating_table_error(error: Exception) -> bool:
    text = str(error or "")
    lowered = text.lower()
    return "pgrst205" in lowered and "exam.seating_plans" in lowered


def _execute_exam_seating_query(supabase: Any, build_query) -> Any:
    global _preferred_exam_seating_table

    ordered_candidates = [_preferred_exam_seating_table] + [
        candidate for candidate in _SEATING_TABLE_CANDIDATES if candidate != _preferred_exam_seating_table
    ]

    last_error: Exception | None = None
    for table_name in ordered_candidates:
        try:
            response = build_query(table_name).execute()
            _preferred_exam_seating_table = table_name
            return response
        except Exception as error:
            last_error = error
            if _is_missing_exam_seating_table_error(error):
                raise HTTPException(status_code=503, detail=SEATING_TABLE_MISSING_DETAIL) from error
            raise

    if last_error is not None:
        raise last_error
    raise RuntimeError("Unable to execute exam seating query")


def _fetch_batch_lookup(school_id: str, selected_batches: Iterable[str]) -> dict[str, dict[str, Any]]:
    normalized_names = [str(name or "").strip() for name in selected_batches if str(name or "").strip()]
    if not normalized_names:
        return {}

    response = (
        get_supabase_admin_client()
        .table("batches")
        .select("id, name, class_name, section, category")
        .eq("school_id", school_id)
        .in_("name", normalized_names)
        .execute()
    )
    rows = list(response.data or [])
    return {_normalize_batch_key(row.get("name")): row for row in rows}


def _student_matches_selected_batches(
    student: dict[str, Any],
    selected_batches: list[str],
    selected_batch_lookup: dict[str, dict[str, Any]],
) -> bool:
    student_batch = str(student.get("batch") or "").strip()
    student_class = str(student.get("class_name") or "").strip()
    student_section = str(student.get("section") or "").strip()
    student_batch_id = str(student.get("batch_id") or "").strip()
    student_candidates = {
        _normalize_batch_key(student_batch),
        _normalize_batch_key(student_class),
        _normalize_batch_key(f"{student_class} | {student_section}") if student_section else "",
    }

    for selected_batch in selected_batches:
        normalized_selected = _normalize_batch_key(selected_batch)
        if normalized_selected and normalized_selected in student_candidates:
            return True

        matched_batch = selected_batch_lookup.get(normalized_selected) or {}
        matched_batch_id = str(matched_batch.get("id") or "").strip()
        matched_class_name = str(matched_batch.get("class_name") or "").strip()
        matched_section = str(matched_batch.get("section") or "").strip()

        if matched_batch_id and student_batch_id and matched_batch_id == student_batch_id:
            return True

        if matched_class_name:
            if _normalize_batch_key(matched_class_name) == _normalize_batch_key(student_class):
                if not matched_section or _normalize_batch_key(matched_section) == _normalize_batch_key(student_section):
                    return True

        class_name, _section = split_batch_to_class_section(selected_batch)
        normalized_class = _normalize_batch_key(class_name)
        if normalized_class and normalized_class in student_candidates:
            return True

    return False


def _fetch_students_for_selected_batches(
    school_id: str,
    selected_batches: list[str],
) -> list[dict[str, Any]]:
    from app.services import supabase_students

    supabase = get_supabase_admin_client()
    selected_batch_lookup = _fetch_batch_lookup(school_id, selected_batches)
    students_by_id: dict[str, dict[str, Any]] = {}

    def _store_student(student: dict[str, Any], *, fallback_batch_name: str | None = None) -> None:
        student_id = str(student.get("id") or "").strip()
        if not student_id:
            return
        normalized = {
            "id": student.get("id"),
            "name": student.get("full_name") or student.get("name") or "",
            "father_name": student.get("father_name") or "",
            "roll_number": student.get("roll_number") or "",
            "batch": student.get("batch") or fallback_batch_name or student.get("class_name") or "Unassigned",
            "email": student.get("email") or "",
        }
        students_by_id[student_id] = normalized

    for batch_name in selected_batches:
        matched_students = supabase_students.list_students(
            school_id,
            batch=batch_name,
            is_active=True,
            limit=10000,
        )
        for student in matched_students:
            _store_student(student, fallback_batch_name=batch_name)

        matched_batch = selected_batch_lookup.get(_normalize_batch_key(batch_name)) or {}
        matched_class_name = str(matched_batch.get("class_name") or "").strip()
        matched_section = str(matched_batch.get("section") or "").strip()

        if not matched_class_name:
            matched_class_name, matched_section = split_batch_to_class_section(batch_name)
            matched_class_name = str(matched_class_name or "").strip()
            matched_section = str(matched_section or "").strip()

        if not matched_class_name:
            continue

        query = (
            supabase
            .table("students")
            .select("id, full_name, father_name, roll_number, class_name, section, batch_id, email")
            .eq("school_id", school_id)
            .eq("is_active", True)
            .eq("class_name", matched_class_name)
        )
        if matched_section:
            query = query.eq("section", matched_section)

        response = query.execute()
        for row in list(response.data or []):
            _store_student(row, fallback_batch_name=batch_name)

    return list(students_by_id.values())


def serialize_seating_plan_row(
    row: dict[str, Any],
    *,
    exam_lookup: dict[str, dict[str, Any]],
    room_lookup: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    exam = exam_lookup.get(str(row.get("exam_id"))) or {}
    room = room_lookup.get(str(row.get("room_id"))) or {}
    metadata = row.get("plan_metadata") or {}
    batches, batch_distribution = _normalize_batch_distribution(row.get("batch_distribution"))
    return {
        "id": row.get("id"),
        "exam_id": row.get("exam_id"),
        "room_id": row.get("room_id"),
        "exam_name": exam.get("name") or metadata.get("exam_name"),
        "exam_subject": (exam.get("metadata") or {}).get("subject_text") if isinstance(exam.get("metadata"), dict) else metadata.get("exam_subject"),
        "room_name": room.get("name") or metadata.get("room_name"),
        "batches": batches,
        "batch_distribution": batch_distribution,
        "name": row.get("plan_name") or metadata.get("plan_name") or "",
        "plan_type": metadata.get("ui_plan_type") or row.get("plan_type") or "strict",
        "status": row.get("status") or "draft",
        "students_assigned": int(row.get("students_assigned") or 0),
        "is_valid": bool(row.get("is_valid", True)),
        "validation_errors": row.get("validation_errors") or None,
        "created_at": row.get("created_at"),
    }


def list_seating_plans(school_id: str, *, exam_id: str | None = None, room_id: str | None = None) -> list[dict[str, Any]]:
    return list_seating_plans_with_lookups(school_id, exam_id=exam_id, room_id=room_id)


def list_seating_plans_with_lookups(
    school_id: str,
    *,
    exam_id: str | None = None,
    room_id: str | None = None,
    exam_lookup: dict[str, dict[str, Any]] | None = None,
    room_lookup: dict[str, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    supabase = get_supabase_admin_client()
    def build_query(table_name: str):
        query = (
            supabase
            .schema("exam")
            .table(table_name)
            .select("*")
            .eq("school_id", school_id)
            .eq("is_active", True)
        )
        if exam_id:
            query = query.eq("exam_id", exam_id)
        if room_id:
            query = query.eq("room_id", room_id)
        return query.order("created_at", desc=True)

    response = _execute_exam_seating_query(
        supabase,
        build_query,
    )
    rows = list(response.data or [])
    effective_exam_lookup = exam_lookup or _fetch_exam_lookup([row.get("exam_id") for row in rows])
    effective_room_lookup = room_lookup or _fetch_room_lookup([row.get("room_id") for row in rows])
    return [
        serialize_seating_plan_row(row, exam_lookup=effective_exam_lookup, room_lookup=effective_room_lookup)
        for row in rows
    ]


def get_seating_plan_layout(school_id: str, plan_id: str) -> dict[str, Any]:
    supabase = get_supabase_admin_client()
    result = _execute_exam_seating_query(
        supabase,
        lambda table_name: (
            supabase
            .schema("exam")
            .table(table_name)
            .select("*")
            .eq("id", plan_id)
            .eq("school_id", school_id)
            .single()
        ),
    )
    row = result.data
    if not row:
        raise HTTPException(status_code=404, detail="Plan not found")

    metadata = row.get("plan_metadata") or {}
    layout = metadata.get("layout") if isinstance(metadata, dict) else None
    if isinstance(layout, dict) and isinstance(layout.get("desks"), list):
        room_lookup = _fetch_room_lookup([row.get("room_id")])
        room = room_lookup.get(str(row.get("room_id"))) or {}
        return {
            "room_id": row.get("room_id"),
            "room_name": room.get("name") or metadata.get("room_name") or "Room",
            "desks": layout.get("desks") or [],
            "dimensions": {
                "length_feet": room.get("length_feet") or 0,
                "width_feet": room.get("width_feet") or 0,
            },
            "capacity": int(room.get("exam_capacity") or room.get("capacity") or 0),
            "occupied": int(layout.get("occupied") or 0),
        }

    raise HTTPException(status_code=404, detail="Plan layout metadata not found")


def finalize_seating_plan(school_id: str, plan_id: str) -> dict[str, Any]:
    return update_plan_status(school_id, plan_id, "finalized")


def update_plan_status(school_id: str, plan_id: str, status: str) -> dict[str, Any]:
    supabase = get_supabase_admin_client()
    updated = _execute_exam_seating_query(
        supabase,
        lambda table_name: (
            supabase
            .schema("exam")
            .table(table_name)
            .update({"status": status})
            .eq("id", plan_id)
            .eq("school_id", school_id)
            .select("id")
        ),
    )
    if not list(updated.data or []):
        raise HTTPException(status_code=404, detail="Plan not found")
    return {"message": f"Plan status updated to {status}", "plan_id": plan_id, "status": status}


def audit_seating_plan(school_id: str, plan_id: str) -> dict[str, Any]:
    supabase = get_supabase_admin_client()
    result = _execute_exam_seating_query(
        supabase,
        lambda table_name: (
            supabase
            .schema("exam")
            .table(table_name)
            .select("*")
            .eq("id", plan_id)
            .eq("school_id", school_id)
            .single()
        ),
    )
    row = result.data
    if not row:
        raise HTTPException(status_code=404, detail="Plan not found")

    metadata = row.get("plan_metadata") or {}
    layout = metadata.get("layout") if isinstance(metadata, dict) else {}
    desks = layout.get("desks") if isinstance(layout, dict) else []
    batch_distribution = row.get("batch_distribution") or []
    issues = []
    stats = {}

    total_students_in_desks = 0
    batch_counts: dict[str, int] = {}
    for desk in desks:
        for student in (desk.get("students") or []):
            total_students_in_desks += 1
            batch = student.get("batch") or "Unknown"
            batch_counts[batch] = batch_counts.get(batch, 0) + 1

    stats["total_students_in_layout"] = total_students_in_desks
    stats["students_assigned"] = int(row.get("students_assigned") or 0)
    stats["total_desks"] = len(desks)
    stats["occupied"] = int(layout.get("occupied") or 0)
    stats["batch_distribution"] = batch_counts

    if total_students_in_desks != stats["students_assigned"]:
        issues.append(f"Layout student count ({total_students_in_desks}) differs from plan students_assigned ({stats['students_assigned']})")

    if stats["occupied"] != total_students_in_desks:
        issues.append(f"Layout occupied count ({stats['occupied']}) differs from actual students in desks ({total_students_in_desks})")

    for desk in desks:
        sid = desk.get("desk_id")
        students = desk.get("students") or []
        if sid is not None and len(students) > 2:
            issues.append(f"Desk {sid} has {len(students)} students (max 2)")

    return {
        "plan_id": plan_id,
        "status": row.get("status") or "draft",
        "plan_type": metadata.get("ui_plan_type") or row.get("plan_type") or "strict",
        "is_valid": row.get("is_valid", True),
        "validation_errors": row.get("validation_errors") or [],
        "stats": stats,
        "issues": issues,
        "healthy": len(issues) == 0,
    }


def delete_seating_plan(school_id: str, plan_id: str) -> dict[str, Any]:
    supabase = get_supabase_admin_client()
    deleted = _execute_exam_seating_query(
        supabase,
        lambda table_name: (
            supabase
            .schema("exam")
            .table(table_name)
            .delete()
            .eq("id", plan_id)
            .eq("school_id", school_id)
            .select("id")
        ),
    )
    if not list(deleted.data or []):
        raise HTTPException(status_code=404, detail="Plan not found")
    return {"message": "Seating plan deleted successfully"}


def delete_all_seating_plans(school_id: str) -> dict[str, Any]:
    supabase = get_supabase_admin_client()
    existing = _execute_exam_seating_query(
        supabase,
        lambda table_name: (
            supabase
            .schema("exam")
            .table(table_name)
            .select("id")
            .eq("school_id", school_id)
        ),
    )
    rows = list(existing.data or [])
    if rows:
        _execute_exam_seating_query(
            supabase,
            lambda table_name: (
                supabase.schema("exam").table(table_name).delete().eq("school_id", school_id)
            ),
        )
    return {
        "message": f"All {len(rows)} seating plans deleted successfully",
        "deleted_count": len(rows),
    }


def _compute_desk_positions(num_benches: int) -> dict[int, tuple[int, int]]:
    return {
        idx: (idx // 3, idx % 3)
        for idx in range(num_benches)
    }


def generate_seating_plans(
    school_id: str,
    exam_id: str,
    room_ids: list[str],
    plan_type: str,
    batches: list[str] | None = None,
    batch_conflict_groups: list[list[str]] | None = None,
    algorithm_version: str = "2.1",
) -> dict[str, Any]:
    from app.services import supabase_exams, supabase_students, supabase_rooms

    supabase = get_supabase_admin_client()

    # Verify exam exists
    exam = supabase_exams.get_exam(school_id, exam_id)

    if batches:
        students_data = _fetch_students_for_selected_batches(school_id, batches)
    else:
        all_students = supabase_students.list_students(school_id, is_active=True, limit=100000)
        students_data = [
            {
                "id": s.get("id"),
                "name": s.get("full_name") or s.get("name") or "",
                "father_name": s.get("father_name") or "",
                "roll_number": s.get("roll_number") or "",
                "batch": s.get("batch") or s.get("class_name") or "Unassigned",
                "email": s.get("email") or "",
            }
            for s in all_students
        ]

    if not students_data:
        raise HTTPException(status_code=400, detail="No students found")

    # Build batch distribution
    batch_distribution: dict[str, int] = {}
    for item in students_data:
        batch_name = item.get("batch") or "Unassigned"
        batch_distribution[batch_name] = batch_distribution.get(batch_name, 0) + 1

    batch_label = ", ".join(batches) if batches else ", ".join(batch_distribution.keys())

    # Normalize plan type
    requested_plan_type = (plan_type or "").strip().lower()
    if requested_plan_type not in {"strict", "compact", "all_in_one"}:
        requested_plan_type = "all_in_one"
    requested_plan_types = [requested_plan_type]

    # Allocate students to rooms
    def _interleave_students_by_batch(students: list[dict]) -> list[dict]:
        by_batch: dict[str, list[dict]] = {}
        for s in students:
            bn = str(s.get("batch") or "").strip() or "Unassigned"
            by_batch.setdefault(bn, []).append(s)
        ordered = sorted(by_batch.keys(), key=lambda b: len(by_batch[b]), reverse=True)
        result = []
        forward = True
        while any(by_batch.values()):
            bp = ordered if forward else list(reversed(ordered))
            for b in bp:
                if by_batch[b]:
                    result.append(by_batch[b].pop(0))
            forward = not forward
        return result

    def _select_room_candidates(pending: list[dict], capacity: int) -> list[dict]:
        if capacity <= 0 or not pending:
            return []
        grouped: dict[str, list[dict]] = {}
        for s in _interleave_students_by_batch(pending):
            bn = str(s.get("batch") or "").strip() or "Unassigned"
            grouped.setdefault(bn, []).append(s)
        limit = min(len(pending), capacity + min(max(capacity // 4, 6), 18))
        selected = []
        counts: dict[str, int] = {}
        forward = True
        while len(selected) < limit and any(grouped.values()):
            ob = sorted(grouped.keys(), key=lambda b: (counts.get(b, 0), -len(grouped[b]), b))
            bp = ob if forward else list(reversed(ob))
            for b in bp:
                if grouped[b] and len(selected) < limit:
                    selected.append(grouped[b].pop(0))
                    counts[b] = counts.get(b, 0) + 1
            forward = not forward
        return selected

    # Build room contexts
    room_contexts: list[dict] = []
    for room_id in room_ids:
        room = supabase_rooms.get_room(school_id, room_id)
        num_benches = int(room.get("num_benches") or 0)
        if num_benches == 0:
            continue
        desk_positions = _compute_desk_positions(num_benches)
        room_contexts.append({
            "room_id": room_id,
            "room": room,
            "num_desks": num_benches,
            "seat_capacity": num_benches * 2,
            "desk_positions": desk_positions,
            "sequence": len(room_contexts),
        })

    # Rooms are filled one after another. Each room gets a few more candidates than seats so the
    # engine can avoid same-batch neighbours; only the students it actually seats leave the pending
    # list. (Before, every candidate left the list, so students the engine could not seat were in no
    # room and not counted as unassigned either: they silently disappeared from the plan.)
    pending_students = list(students_data)

    engine = SeatingAlgorithmEngine()
    plans = []

    for context in room_contexts:
        room_id = context["room_id"]
        room = context["room"]
        num_desks = context["num_desks"]
        desk_positions = context["desk_positions"]
        room_students = _select_room_candidates(pending_students, context["seat_capacity"])

        generated = {"room_id": room_id, "plan_ids": []}

        if not room_students:
            plans.append(generated)
            continue

        plan_type_name_map = {
            "all_in_one": "All-in-One Plan",
            "strict": "Plan A (Strict)",
            "compact": "Plan B (Compact)",
        }

        for pt in requested_plan_types:
            if pt == "all_in_one":
                result = engine.generate_all_in_one_plan(
                    room_students, num_desks,
                    desk_positions=desk_positions,
                    batch_conflict_groups=batch_conflict_groups,
                )
            elif pt == "strict":
                result = engine.generate_strict_plan(
                    room_students, num_desks,
                    desk_positions=desk_positions,
                    batch_conflict_groups=batch_conflict_groups,
                )
            else:
                result = engine.generate_compact_plan(
                    room_students, num_desks,
                    desk_positions=desk_positions,
                    batch_conflict_groups=batch_conflict_groups,
                )

            assigned_set = {
                sid
                for assigned_list in result.get("assignment", {}).values()
                for student in assigned_list
                for sid in [student.get("id")]
            }
            assigned_students = [s for s in room_students if s["id"] in assigned_set]
            if pt == requested_plan_types[0]:
                pending_students = [s for s in pending_students if s["id"] not in assigned_set]
            plan_batch_dist: dict[str, int] = {}
            for item in assigned_students:
                bn = item.get("batch") or "Unassigned"
                plan_batch_dist[bn] = plan_batch_dist.get(bn, 0) + 1

            layout_desks = [
                {
                    "desk_id": desk_id,
                    "row": pos[0],
                    "col": pos[1],
                        "students": [
                            {"student_id": s.get("id"), "student_name": s.get("name"), "father_name": s.get("father_name") or "", "roll_number": s.get("roll_number"), "batch": s.get("batch")}
                            for s in student_group
                        ],
                }
                for desk_id, pos in desk_positions.items()
                for student_group in [result.get("assignment", {}).get(desk_id, [])]
            ]

            plan_row = {
                "school_id": school_id,
                "exam_id": exam_id,
                "room_id": room_id,
                "plan_name": f"{room.get('name')} - Batches: {batch_label} - {plan_type_name_map.get(pt, pt)}",
                "plan_type": pt,
                "status": "draft",
                "students_assigned": len(assigned_students),
                "batch_distribution": plan_batch_dist,
                # Candidates left for the next room are not a fault of this room's plan.
                "is_valid": not result.get("errors"),
                "validation_errors": result.get("errors", []),
                "algorithm_version": algorithm_version,
                "plan_metadata": {
                    "layout": {
                        "desks": layout_desks,
                        "occupied": len(assigned_students),
                    },
                    "exam_name": exam.get("name"),
                    "room_name": room.get("name"),
                    "ui_plan_type": pt,
                },
            }

            try:
                insert_resp = _execute_exam_seating_query(
                    supabase,
                    lambda table_name: (
                        supabase
                        .schema("exam")
                        .table(table_name)
                        .insert(plan_row)
                    ),
                )
            except Exception as error:
                if pt != "all_in_one" or not _is_plan_type_constraint_error(error):
                    raise

                compatibility_row = {
                    **plan_row,
                    "plan_type": "strict",
                }
                insert_resp = _execute_exam_seating_query(
                    supabase,
                    lambda table_name: (
                        supabase
                        .schema("exam")
                        .table(table_name)
                        .insert(compatibility_row)
                    ),
                )
            inserted = list(insert_resp.data or [])
            inserted_id = str(inserted[0].get("id") or "").strip() if inserted else ""
            if not inserted_id:
                inserted_id = _fetch_latest_plan_id(
                    supabase=supabase,
                    school_id=school_id,
                    exam_id=exam_id,
                    room_id=room_id,
                    plan_name=str(plan_row.get("plan_name") or ""),
                ) or ""
            if inserted_id:
                generated["plan_ids"].append(inserted_id)

        plans.append(generated)

    all_plan_ids = [pid for g in plans for pid in g.get("plan_ids", [])]
    return {
        "message": f"Generated {len(all_plan_ids)} seating plan(s)",
        "generated_plan_type": requested_plan_type,
        "plan_ids": all_plan_ids,
        "selected_student_count": len(students_data),
        "seated_count": len(students_data) - len(pending_students),
        "unassigned_count": len(pending_students),
        "unassigned_students": [
            {"id": s.get("id"), "name": s.get("name"), "roll_number": s.get("roll_number"), "batch": s.get("batch")}
            for s in pending_students
        ],
        "plans": [
            {
                "room_id": g.get("room_id"),
                "plan_ids": g.get("plan_ids", []),
            }
            for g in plans
        ],
    }
