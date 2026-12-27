"""
Report generation routes
"""
import logging
import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from postgrest.exceptions import APIError
from sqlalchemy.orm import Session
from app.database import get_db
from app.middleware.auth import get_authenticated_actor_context, require_permissions
from app.models import User
from app.services.scope_engine import PermissionScopeContext, build_scope_context, ensure_school_wide_scope
from app.models import SeatingPlan, Student, Room, Invigilator, RoomInvigilator
from app.services.supabase_admin import fetch_all, get_supabase_admin_client
from app.services.supabase_seating import _execute_exam_seating_query
from app.services.supabase_context import (
    is_legacy_sqlite_mode,
    resolve_school_id_from_exam_context,
    resolve_school_id_from_seating_plan_context,
)
from app.utils.excel import create_multi_room_seating_export_excel, create_seating_export_excel
from app.utils.pdf import create_seating_report_pdf
import json
router = APIRouter()
logger = logging.getLogger(__name__)
EXPORT_ALL_ROOMS_WARN_ROOM_COUNT = 75
EXPORT_ALL_ROOMS_WARN_STUDENT_COUNT = 5000


def require_reports_scope(
    school_id: str = Depends(resolve_school_id_from_seating_plan_context),
    actor: dict[str, str] = Depends(get_authenticated_actor_context),
    user: User = Depends(
        require_permissions(
            "admin_office.reports",
            "admin_office.seating_generation",
            "admin_office.seating_plans",
        )
    ),
) -> PermissionScopeContext:
    return build_scope_context(
        user=user,
        actor=actor,
        school_id=school_id,
        permission_key="admin_office.reports",
    )


def require_exam_reports_scope(
    school_id: str = Depends(resolve_school_id_from_exam_context),
    actor: dict[str, str] = Depends(get_authenticated_actor_context),
    user: User = Depends(
        require_permissions(
            "admin_office.reports",
            "admin_office.seating_generation",
            "admin_office.seating_plans",
        )
    ),
) -> PermissionScopeContext:
    """Same check as require_reports_scope, for routes keyed by exam_id. The plan-keyed one asks
    for a plan_id, which the all-rooms route does not have: every all-rooms export got a 422."""
    return build_scope_context(
        user=user,
        actor=actor,
        school_id=school_id,
        permission_key="admin_office.reports",
    )


def parse_plan_batches(plan: SeatingPlan) -> list[str]:
    if not plan.batch_distribution:
        return []
    try:
        parsed = json.loads(plan.batch_distribution)
        if isinstance(parsed, dict):
            return [str(key) for key in parsed.keys()]
        if isinstance(parsed, list):
            return [str(item) for item in parsed]
    except Exception:
        return []
    return []


def _parse_supabase_batch_names(batch_distribution: Any) -> list[str]:
    if isinstance(batch_distribution, dict):
        return [str(key) for key in batch_distribution.keys()]
    if isinstance(batch_distribution, list):
        names = []
        for item in batch_distribution:
            if isinstance(item, dict) and item.get("batch"):
                names.append(str(item["batch"]))
        return names
    return []


def _count_assigned_students(assignment: Any) -> int:
    if not isinstance(assignment, dict):
        return 0
    total = 0
    for students in assignment.values():
        if isinstance(students, list):
            total += len(students)
    return total


def _log_export_timing(
    *,
    step: str,
    started_at: float,
    exam_id: str,
    room_count: int = 0,
    student_count: int = 0,
    mode: str = "",
) -> None:
    logger.info(
        "reports.export_all_rooms_excel.timing",
        extra={
            "step": step,
            "latency_ms": round((time.perf_counter() - started_at) * 1000, 2),
            "exam_id": exam_id,
            "room_count": room_count,
            "student_count": student_count,
            "mode": mode,
        },
    )


def _get_supabase_plan_assignment(metadata: Any) -> dict[str, Any]:
    if not isinstance(metadata, dict):
        logger.warning("_get_supabase_plan_assignment: metadata not a dict, type=%s", type(metadata).__name__)
        return {}
    assignment = metadata.get("assignment")
    if isinstance(assignment, dict):
        logger.warning("_get_supabase_plan_assignment: using top-level assignment key, keys=%s", list(assignment.keys()))
        return assignment

    layout = metadata.get("layout")
    logger.warning("_get_supabase_plan_assignment: layout type=%s, keys=%s", type(layout).__name__, list((layout or {}).keys()))
    desks = layout.get("desks") if isinstance(layout, dict) else None
    if not isinstance(desks, list):
        logger.warning("_get_supabase_plan_assignment: desks not a list, type=%s, count=%s", type(desks).__name__, len(desks) if isinstance(desks, (list, dict)) else "N/A")
        return {}

    logger.warning("_get_supabase_plan_assignment: found %d desks", len(desks))
    derived_assignment: dict[str, list[dict[str, Any]]] = {}
    total_students = 0
    for desk in desks:
        if not isinstance(desk, dict):
            continue
        raw_id = desk.get("desk_id")
        desk_id = str(raw_id).strip() if raw_id is not None else ""
        if not desk_id:
            continue
        students = desk.get("students")
        if not isinstance(students, list):
            derived_assignment[desk_id] = []
            continue

        derived_assignment[desk_id] = [
            {
                "id": student.get("student_id"),
                "name": student.get("student_name") or "",
                "roll_number": student.get("roll_number") or "",
                "father_name": student.get("father_name") or "",
                "batch": student.get("batch") or "",
            }
            for student in students
            if isinstance(student, dict)
        ]
        total_students += len(derived_assignment[desk_id])

    logger.warning("_get_supabase_plan_assignment: derived %d desks, %d students total", len(derived_assignment), total_students)
    return derived_assignment


def _get_effective_supabase_plan_type(plan_row: dict[str, Any]) -> str:
    metadata = plan_row.get("plan_metadata")
    if isinstance(metadata, dict):
        return str(metadata.get("ui_plan_type") or plan_row.get("plan_type") or "").strip().lower()
    return str(plan_row.get("plan_type") or "").strip().lower()


def _build_supabase_room_plans(school_id: str, exam_id: str, plan_type: str | None = None) -> list[dict[str, Any]]:
    fetch_started_at = time.perf_counter()
    supabase = get_supabase_admin_client()
    rows = fetch_all(
        supabase,
        "seating_plans",
        schema="exam",
        select="id, exam_id, room_id, plan_name, plan_type, plan_metadata, batch_distribution, created_at",
        filters={"school_id": school_id, "exam_id": exam_id, "is_active": True},
    )

    normalized_plan_type = (plan_type or "").strip().lower()
    if normalized_plan_type:
        rows = [row for row in rows if _get_effective_supabase_plan_type(row) == normalized_plan_type]

    room_count = len(rows)
    student_count = sum(
        _count_assigned_students(_get_supabase_plan_assignment(row.get("plan_metadata")))
        for row in rows
    )
    _log_export_timing(
        step="supabase_fetch_seating_plans",
        started_at=fetch_started_at,
        exam_id=exam_id,
        room_count=room_count,
        student_count=student_count,
        mode="supabase_native",
    )

    if not rows:
        return []

    room_fetch_started_at = time.perf_counter()
    room_lookup = {
        str(item.get("id")): item
        for item in fetch_all(
            supabase,
            "rooms",
            select="id, name, capacity, length_feet, width_feet, num_benches",
            filters={"school_id": school_id},
        )
    }
    exam_lookup = {
        str(item.get("id")): item
        for item in fetch_all(
            supabase,
            "exams",
            schema="exam",
            select="id, title, metadata",
            filters={"school_id": school_id},
        )
    }
    for exam_row in exam_lookup.values():
        exam_row["name"] = exam_row.get("title")  # exam.exams has "title", not "name"
    _log_export_timing(
        step="supabase_fetch_rooms_and_exams",
        started_at=room_fetch_started_at,
        exam_id=exam_id,
        room_count=room_count,
        student_count=student_count,
        mode="supabase_native",
    )

    transform_started_at = time.perf_counter()
    room_plans: list[dict[str, Any]] = []
    for row in rows:
        metadata = row.get("plan_metadata") if isinstance(row.get("plan_metadata"), dict) else {}
        room = room_lookup.get(str(row.get("room_id"))) or {}
        exam = exam_lookup.get(str(row.get("exam_id"))) or {}
        assignment = _get_supabase_plan_assignment(metadata)
        s_count = sum(len(v) for v in assignment.values())
        logger.warning(
            "_build_supabase_room_plans: plan row %s room=%s metadata_type=%s desks_in_metadata=%s assignment_keys=%d students=%d",
            row.get("id"), row.get("room_id"), type(row.get("plan_metadata")).__name__,
            len(metadata.get("layout", {}).get("desks", [])) if isinstance(metadata.get("layout"), dict) else "N/A",
            len(assignment), s_count,
        )
        room_plans.append(
            {
                "plan_data": {
                    "assignment": assignment,
                    "batches": _parse_supabase_batch_names(row.get("batch_distribution")),
                    "plan_type": metadata.get("ui_plan_type") or row.get("plan_type"),
                    "exam": {
                        "name": exam.get("name") or metadata.get("exam_name"),
                        "subject": (exam.get("metadata") or {}).get("subject_text") if isinstance(exam.get("metadata"), dict) else metadata.get("exam_subject"),
                    },
                },
                "room_data": {
                    "name": room.get("name") or metadata.get("room_name") or f"Room {row.get('room_id')}",
                    "capacity": room.get("capacity"),
                    "length_feet": room.get("length_feet"),
                    "width_feet": room.get("width_feet"),
                    "num_benches": room.get("num_benches"),
                    "plan_type": metadata.get("ui_plan_type") or row.get("plan_type"),
                    "exam_name": exam.get("name") or metadata.get("exam_name"),
                    "exam_subject": (exam.get("metadata") or {}).get("subject_text") if isinstance(exam.get("metadata"), dict) else metadata.get("exam_subject"),
                    "invigilator": None,
                },
            }
        )

    _log_export_timing(
        step="supabase_transform_room_plans",
        started_at=transform_started_at,
        exam_id=exam_id,
        room_count=room_count,
        student_count=student_count,
        mode="supabase_native",
    )
    return room_plans


def _build_supabase_single_room_plan(school_id: str, plan_id: str) -> dict:
    supabase = get_supabase_admin_client()
    try:
        response = _execute_exam_seating_query(
            supabase,
            lambda table_name: (
                supabase
                .schema("exam")
                .table(table_name)
                .select("id, exam_id, room_id, plan_name, plan_type, plan_metadata, batch_distribution")
                .eq("id", plan_id)
                .eq("school_id", school_id)
                .eq("is_active", True)
                .limit(1)
            ),
        )
    except APIError as exc:
        raise HTTPException(status_code=404, detail="Plan not found") from exc

    rows = list(response.data or [])
    row = rows[0] if rows else None
    if not row:
        raise HTTPException(status_code=404, detail="Plan not found")

    metadata = row.get("plan_metadata") if isinstance(row.get("plan_metadata"), dict) else {}
    room_lookup = {
        str(item.get("id")): item
        for item in fetch_all(
            supabase,
            "rooms",
            select="id, name, capacity, length_feet, width_feet, num_benches",
            filters={"school_id": school_id},
        )
    }
    exam_lookup = {
        str(item.get("id")): item
        for item in fetch_all(
            supabase,
            "exams",
            schema="exam",
            select="id, title, metadata",
            filters={"school_id": school_id},
        )
    }
    for exam_row in exam_lookup.values():
        exam_row["name"] = exam_row.get("title")  # exam.exams has "title", not "name"
    room = room_lookup.get(str(row.get("room_id"))) or {}
    exam = exam_lookup.get(str(row.get("exam_id"))) or {}
    return {
        "plan_data": {
            "assignment": _get_supabase_plan_assignment(metadata),
            "batches": _parse_supabase_batch_names(row.get("batch_distribution")),
            "plan_type": metadata.get("ui_plan_type") or row.get("plan_type"),
            "exam": {
                "name": exam.get("name") or metadata.get("exam_name"),
                "subject": (exam.get("metadata") or {}).get("subject_text") if isinstance(exam.get("metadata"), dict) else metadata.get("exam_subject"),
            },
        },
        "room_data": {
            "name": room.get("name") or metadata.get("room_name") or f"Room {row.get('room_id')}",
            "capacity": room.get("capacity"),
            "length_feet": room.get("length_feet"),
            "width_feet": room.get("width_feet"),
            "num_benches": room.get("num_benches"),
            "plan_type": metadata.get("ui_plan_type") or row.get("plan_type"),
            "exam_name": exam.get("name") or metadata.get("exam_name"),
            "exam_subject": (exam.get("metadata") or {}).get("subject_text") if isinstance(exam.get("metadata"), dict) else metadata.get("exam_subject"),
            "invigilator": None,
        },
    }


def load_plan_data(plan: SeatingPlan) -> dict:
    raw_plan_data = getattr(plan, "plan_data", None)
    if raw_plan_data:
        try:
            parsed = json.loads(raw_plan_data)
            if isinstance(parsed, dict):
                parsed.setdefault("assignment", {})
                parsed.setdefault("batches", parse_plan_batches(plan))
                return parsed
        except Exception:
            pass

    # Fallback for legacy plans that were saved without plan_data.
    return {
        "assignment": {},
        "batches": parse_plan_batches(plan),
        "plan_type": getattr(plan, "plan_type", None),
        "exam": {
            "name": getattr(getattr(plan, "exam", None), "name", None),
            "subject": getattr(getattr(plan, "exam", None), "subject", None),
        },
    }


def build_enriched_room_plan(db: Session, plan: SeatingPlan) -> dict:
    room = db.query(Room).filter(Room.id == plan.room_id).first()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")

    room_assignment = (
        db.query(RoomInvigilator)
        .filter(RoomInvigilator.room_id == room.id)
        .order_by(RoomInvigilator.id.desc())
        .first()
    )
    invigilator = None
    if room_assignment:
        invigilator = db.query(Invigilator).filter(Invigilator.id == room_assignment.invigilator_id).first()

    plan_data = load_plan_data(plan)
    student_ids = []
    for desk_students in plan_data.get('assignment', {}).values():
        for student in desk_students:
            if student.get('id'):
                student_ids.append(student['id'])

    students = db.query(Student).filter(Student.id.in_(student_ids)).all()
    student_dict = {s.id: s for s in students}

    enriched_assignment = {}
    for desk_id, desk_students in plan_data.get('assignment', {}).items():
        enriched_students = []
        for student in desk_students:
            student_id = student.get('id')
            if student_id and student_id in student_dict:
                db_student = student_dict[student_id]
                enriched_students.append({
                    'id': student_id,
                    'name': db_student.name,
                    'roll_number': db_student.roll_number,
                    'father_name': db_student.father_name,
                    'batch': db_student.batch.value if hasattr(db_student.batch, "value") else db_student.batch,
                    'email': db_student.email,
                    'phone': db_student.phone,
                })
            else:
                enriched_students.append(student)
        enriched_assignment[desk_id] = enriched_students

    enriched_plan_data = plan_data.copy()
    enriched_plan_data['assignment'] = enriched_assignment

    room_data = {
        'name': room.name,
        'capacity': room.capacity,
        'length_feet': room.length_feet,
        'width_feet': room.width_feet,
        'num_benches': room.num_benches,
        'plan_type': getattr(plan, 'plan_type', None),
        'exam_name': getattr(getattr(plan, 'exam', None), 'name', None),
        'exam_subject': getattr(getattr(plan, 'exam', None), 'subject', None),
        'invigilator': {
            'name': invigilator.name if invigilator else 'Not Assigned',
            'staff_id': invigilator.staff_id if invigilator else '',
            'phone': invigilator.phone if invigilator else '',
            'email': invigilator.email if invigilator else '',
        } if invigilator else None,
    }
    return {"plan_data": enriched_plan_data, "room_data": room_data}


@router.get("/pdf/{plan_id}")
def export_pdf(
    plan_id: str,
    school_id: str = Depends(resolve_school_id_from_seating_plan_context),
    scope_context: PermissionScopeContext = Depends(require_reports_scope),
    db: Session = Depends(get_db),
):
    """
    Export seating plan as PDF
    """
    ensure_school_wide_scope(scope_context, "Only school-wide report access can export seating plan PDFs")
    if not is_legacy_sqlite_mode():
        enriched_room_plan = _build_supabase_single_room_plan(school_id, plan_id)
        pdf_buffer = create_seating_report_pdf(enriched_room_plan["plan_data"], enriched_room_plan["room_data"])
        return StreamingResponse(
            pdf_buffer,
            media_type='application/pdf',
            headers={"Content-Disposition": f'attachment; filename="seating-plan-{plan_id}.pdf"'}
        )

    plan = db.query(SeatingPlan).filter(SeatingPlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    # Get room data
    room = db.query(Room).filter(Room.id == plan.room_id).first()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")

    room_assignment = (
        db.query(RoomInvigilator)
        .filter(RoomInvigilator.room_id == room.id)
        .order_by(RoomInvigilator.id.desc())
        .first()
    )
    invigilator = None
    if room_assignment:
        invigilator = db.query(Invigilator).filter(Invigilator.id == room_assignment.invigilator_id).first()

    plan_data = load_plan_data(plan)

    # Get student details for the plan
    student_ids = []
    for desk_students in plan_data.get('assignment', {}).values():
        for student in desk_students:
            if student.get('id'):
                student_ids.append(student['id'])

    students = db.query(Student).filter(Student.id.in_(student_ids)).all()
    student_dict = {s.id: s for s in students}

    # Enrich plan data with student details
    enriched_assignment = {}
    for desk_id, desk_students in plan_data.get('assignment', {}).items():
        enriched_students = []
        for student in desk_students:
            student_id = student.get('id')
            if student_id and student_id in student_dict:
                db_student = student_dict[student_id]
                enriched_students.append({
                    'id': student_id,
                    'name': db_student.name,
                    'roll_number': db_student.roll_number,
                    'father_name': db_student.father_name,
                    'batch': db_student.batch.value if hasattr(db_student.batch, "value") else db_student.batch,
                    'email': db_student.email,
                    'phone': db_student.phone,
                })
            else:
                enriched_students.append(student)
        enriched_assignment[desk_id] = enriched_students

    enriched_plan_data = plan_data.copy()
    enriched_plan_data['assignment'] = enriched_assignment

    # Prepare room data
    room_data = {
        'name': room.name,
        'capacity': room.capacity,
        'length_feet': room.length_feet,
        'width_feet': room.width_feet,
        'num_benches': room.num_benches,
        'plan_type': getattr(plan, 'plan_type', None),
        'exam_name': getattr(getattr(plan, 'exam', None), 'name', None),
        'exam_subject': getattr(getattr(plan, 'exam', None), 'subject', None),
        'invigilator': {
            'name': invigilator.name if invigilator else 'Not Assigned',
            'staff_id': invigilator.staff_id if invigilator else '',
            'phone': invigilator.phone if invigilator else '',
            'email': invigilator.email if invigilator else '',
        } if invigilator else None,
    }

    # Generate PDF
    pdf_buffer = create_seating_report_pdf(enriched_plan_data, room_data)

    return StreamingResponse(
        pdf_buffer,
        media_type='application/pdf',
        headers={"Content-Disposition": f'attachment; filename="seating-plan-{plan_id}.pdf"'}
    )


@router.get("/excel/{plan_id}")
def export_excel(
    plan_id: str,
    school_id: str = Depends(resolve_school_id_from_seating_plan_context),
    scope_context: PermissionScopeContext = Depends(require_reports_scope),
    db: Session = Depends(get_db),
):
    """
    Export seating plan as Excel file
    """
    ensure_school_wide_scope(scope_context, "Only school-wide report access can export seating plan spreadsheets")
    if not is_legacy_sqlite_mode():
        enriched_room_plan = _build_supabase_single_room_plan(school_id, plan_id)
        excel_buffer = create_seating_export_excel(enriched_room_plan["plan_data"], enriched_room_plan["room_data"])
        return StreamingResponse(
            excel_buffer,
            media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            headers={"Content-Disposition": f'attachment; filename="seating-plan-{plan_id}.xlsx"'}
        )

    plan = db.query(SeatingPlan).filter(SeatingPlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    enriched_room_plan = build_enriched_room_plan(db, plan)

    # Generate Excel
    excel_buffer = create_seating_export_excel(enriched_room_plan["plan_data"], enriched_room_plan["room_data"])

    return StreamingResponse(
        excel_buffer,
        media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers={"Content-Disposition": f'attachment; filename="seating-plan-{plan_id}.xlsx"'}
    )


@router.get("/excel/all-rooms/{exam_id}")
def export_all_rooms_excel(
    exam_id: str,
    plan_type: str | None = None,
    school_id: str = Depends(resolve_school_id_from_exam_context),
    actor: dict = Depends(get_authenticated_actor_context),
    scope_context: PermissionScopeContext = Depends(require_exam_reports_scope),
    db: Session = Depends(get_db),
):
    """Export all seating plans for an exam into one workbook, one sheet per room."""
    ensure_school_wide_scope(scope_context, "Only school-wide report access can export all seating plan rooms")
    request_started_at = time.perf_counter()
    logger.info(
        "reports.export_all_rooms_excel.request",
        extra={
            "school_id": school_id,
            "actor_user_id": str(actor.get("user_id") or ""),
            "actor_profile_id": str(actor.get("profile_id") or ""),
            "actor_role": str(actor.get("role") or ""),
            "exam_id": exam_id,
            "plan_type": plan_type or "",
            "mode": "legacy_sqlite" if is_legacy_sqlite_mode() else "supabase_native",
        },
    )
    _log_export_timing(
        step="route_entry",
        started_at=request_started_at,
        exam_id=exam_id,
        mode="legacy_sqlite" if is_legacy_sqlite_mode() else "supabase_native",
    )
    if not is_legacy_sqlite_mode():
        fetch_started_at = time.perf_counter()
        room_plans = _build_supabase_room_plans(school_id, exam_id, plan_type)
        room_count = len(room_plans)
        student_count = sum(_count_assigned_students((item.get("plan_data") or {}).get("assignment")) for item in room_plans)
        _log_export_timing(
            step="build_supabase_room_plans_total",
            started_at=fetch_started_at,
            exam_id=exam_id,
            room_count=room_count,
            student_count=student_count,
            mode="supabase_native",
        )
        if not room_plans:
            logger.warning(
                "reports.export_all_rooms_excel.not_found",
                extra={
                    "school_id": school_id,
                    "actor_user_id": str(actor.get("user_id") or ""),
                    "exam_id": exam_id,
                    "plan_type": plan_type or "",
                    "failure_reason": "no_supabase_room_plans",
                },
            )
            raise HTTPException(status_code=404, detail="No seating plans found for this exam")
    else:
        fetch_started_at = time.perf_counter()
        normalized_exam_id = int(exam_id) if str(exam_id).isdigit() else None
        if normalized_exam_id is None:
            logger.warning(
                "reports.export_all_rooms_excel.not_found",
                extra={
                    "school_id": school_id,
                    "actor_user_id": str(actor.get("user_id") or ""),
                    "exam_id": exam_id,
                    "plan_type": plan_type or "",
                    "failure_reason": "invalid_legacy_exam_id",
                },
            )
            raise HTTPException(status_code=404, detail="No seating plans found for this exam")

        query = db.query(SeatingPlan).filter(SeatingPlan.exam_id == normalized_exam_id)
        if plan_type:
            query = query.filter(SeatingPlan.plan_type == plan_type)
        plans = query.order_by(SeatingPlan.room_id.asc(), SeatingPlan.id.asc()).all()

        if not plans:
            logger.warning(
                "reports.export_all_rooms_excel.not_found",
                extra={
                    "school_id": school_id,
                    "actor_user_id": str(actor.get("user_id") or ""),
                    "exam_id": exam_id,
                    "plan_type": plan_type or "",
                    "failure_reason": "no_legacy_room_plans",
                },
            )
            raise HTTPException(status_code=404, detail="No seating plans found for this exam")

        room_plans = [build_enriched_room_plan(db, plan) for plan in plans]
        room_count = len(room_plans)
        student_count = sum(_count_assigned_students((item.get("plan_data") or {}).get("assignment")) for item in room_plans)
        _log_export_timing(
            step="build_legacy_room_plans_total",
            started_at=fetch_started_at,
            exam_id=exam_id,
            room_count=room_count,
            student_count=student_count,
            mode="legacy_sqlite",
        )

    room_count = len(room_plans)
    student_count = sum(_count_assigned_students((item.get("plan_data") or {}).get("assignment")) for item in room_plans)
    if room_count >= EXPORT_ALL_ROOMS_WARN_ROOM_COUNT or student_count >= EXPORT_ALL_ROOMS_WARN_STUDENT_COUNT:
        logger.warning(
            "reports.export_all_rooms_excel.large_export",
            extra={
                "exam_id": exam_id,
                "room_count": room_count,
                "student_count": student_count,
                "plan_type": plan_type or "",
                "mode": "legacy_sqlite" if is_legacy_sqlite_mode() else "supabase_native",
            },
        )

    excel_started_at = time.perf_counter()
    excel_buffer = create_multi_room_seating_export_excel(room_plans)
    _log_export_timing(
        step="excel_generation",
        started_at=excel_started_at,
        exam_id=exam_id,
        room_count=room_count,
        student_count=student_count,
        mode="legacy_sqlite" if is_legacy_sqlite_mode() else "supabase_native",
    )
    suffix = f"-{plan_type}" if plan_type else ""
    response_started_at = time.perf_counter()
    response = StreamingResponse(
        excel_buffer,
        media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers={"Content-Disposition": f'attachment; filename="seating-plan-all-rooms-exam-{exam_id}{suffix}.xlsx"'}
    )
    _log_export_timing(
        step="response_ready",
        started_at=response_started_at,
        exam_id=exam_id,
        room_count=room_count,
        student_count=student_count,
        mode="legacy_sqlite" if is_legacy_sqlite_mode() else "supabase_native",
    )
    _log_export_timing(
        step="route_total",
        started_at=request_started_at,
        exam_id=exam_id,
        room_count=room_count,
        student_count=student_count,
        mode="legacy_sqlite" if is_legacy_sqlite_mode() else "supabase_native",
    )
    return response
