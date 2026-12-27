"""Offline Exam backend routes using Supabase-native storage."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import JSONResponse
from io import BytesIO

from app.middleware.auth import get_authenticated_actor_context, get_authenticated_user, require_permissions
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User, UserRole
from app.schemas import (
    OfflineExamAttendanceCreate,
    OfflineExamCreate,
    OfflineExamEvaluationCreate,
    OfflineExamQuestionCreate,
    OfflineExamQuestionUpdate,
    OfflineExamUpdate,
)
from app.services.bulk_action_requests import is_platform_admin_user
from app.services.route_retrofit import commit_route_retrofit, prepare_route_retrofit
from app.services.scope_engine import PermissionScopeContext, build_scope_context
from app.services.supabase_admin import get_supabase_admin_client
from app.services.supabase_offline_exams import (
    create_exam,
    create_question,
    delete_exam,
    delete_question,
    duplicate_exam,
    generate_hall_tickets,
    generate_seating,
    get_analytics,
    get_exam,
    import_evaluations_from_excel,
    list_attendance,
    list_evaluations,
    list_exams,
    list_hall_tickets,
    list_questions,
    list_results,
    list_seating,
    mark_attendance,
    publish_exam,
    publish_results,
    save_evaluation,
    unpublish_exam,
    update_exam,
    update_question,
)

router = APIRouter(prefix="/api/offline-exams", tags=["Offline Exams"])

_STUDENT_VISIBLE_STATUSES = {"published", "scheduled", "ongoing", "in_progress", "completed", "closed"}


def _role_key(user: User) -> str:
    return str(getattr(user, "role_key", "") or "").strip().lower()


def _is_teacher_user(user: User) -> bool:
    return getattr(user, "role", None) == UserRole.TEACHER or _role_key(user) == "teacher"


def _is_student_user(user: User) -> bool:
    return str(getattr(user, "user_type", "") or "").strip().lower() == "student" or _role_key(user) == "student"


def _is_school_admin_user(user: User) -> bool:
    return getattr(user, "role", None) == UserRole.ADMIN and not is_platform_admin_user(user)


def require_manage_user(
    _: User = Depends(require_permissions("offline_exams.manage", "online_tests.manage")),
    user: User = Depends(get_authenticated_user),
) -> User:
    if _is_teacher_user(user) or _is_school_admin_user(user) or is_platform_admin_user(user):
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only teachers or administrators can manage offline exams")


def require_view_user(
    _: User = Depends(
        require_permissions(
            "offline_exams.view",
            "offline_exams.manage",
            "online_tests.view",
            "online_tests.manage",
        )
    ),
    user: User = Depends(get_authenticated_user),
) -> User:
    if _is_teacher_user(user) or _is_student_user(user) or _is_school_admin_user(user) or is_platform_admin_user(user):
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have access to offline exam resources")


def require_reports_user(
    _: User = Depends(require_permissions("offline_exams.reports", "offline_exams.manage", "online_tests.reports")),
    user: User = Depends(get_authenticated_user),
) -> User:
    if _is_teacher_user(user) or _is_school_admin_user(user) or is_platform_admin_user(user):
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only teachers or administrators can view offline exam analytics")


def require_offline_exams_manage_scope(
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict = Depends(get_authenticated_actor_context),
    user: User = Depends(require_manage_user),
) -> PermissionScopeContext:
    return build_scope_context(
        user=user,
        actor=actor,
        school_id=tenant.school_id,
        permission_key="offline_exams.manage",
        include_students=True,
        include_teacher_batches=True,
    )


def require_offline_exams_view_scope(
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict = Depends(get_authenticated_actor_context),
    user: User = Depends(require_view_user),
) -> PermissionScopeContext:
    return build_scope_context(
        user=user,
        actor=actor,
        school_id=tenant.school_id,
        permission_key="offline_exams.view",
        include_students=True,
        include_teacher_batches=True,
    )


def require_offline_exams_reports_scope(
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict = Depends(get_authenticated_actor_context),
    user: User = Depends(require_reports_user),
) -> PermissionScopeContext:
    return build_scope_context(
        user=user,
        actor=actor,
        school_id=tenant.school_id,
        permission_key="offline_exams.reports",
        include_students=True,
        include_teacher_batches=True,
    )


def _student_record(context: PermissionScopeContext) -> dict | None:
    """The signed-in student's record, or None for staff."""
    if not _is_student_user(context.user):
        return None
    from app.services.supabase_online_tests import _get_student_by_profile_id

    profile_id = str(context.profile_id or "").strip()
    if not profile_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Student profile context is missing")
    return _get_student_by_profile_id(context.school_id, profile_id)


def _exam_visible_to_student(exam: dict, student: dict) -> bool:
    if str(exam.get("status") or "").strip().lower() not in _STUDENT_VISIBLE_STATUSES:
        return False
    exam_batch = str(exam.get("batch_id") or "").strip()
    return not exam_batch or exam_batch == str(student.get("batch_id") or "").strip()


def _student_guard(context: PermissionScopeContext, exam_id: str) -> dict | None:
    """Students may open only released exams of their own batch, and only their own rows."""
    student = _student_record(context)
    if student is None:
        return None
    if not _exam_visible_to_student(get_exam(context.school_id, exam_id), student):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exam not found")
    return student


def _only_student_rows(rows: list[dict], student: dict | None) -> list[dict]:
    if student is None:
        return rows
    student_id = str(student.get("id") or "").strip()
    return [row for row in rows if str(row.get("student_id") or "").strip() == student_id]


def _deny_students(context: PermissionScopeContext, detail: str) -> None:
    if _is_student_user(context.user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


# ─── Subjects ──────────────────────────────────────────────────────────

@router.get("/subjects")
def list_offline_exam_subjects(
    context: PermissionScopeContext = Depends(require_offline_exams_view_scope),
):
    rows = list(
        get_supabase_admin_client()
        .table("subjects")
        .select("id, school_id, name, class_name, is_active")
        .eq("school_id", context.school_id)
        .eq("is_active", True)
        .order("name", desc=False)
        .execute()
        .data
        or []
    )
    return JSONResponse(content=rows)


# ─── Exam CRUD ──────────────────────────────────────────────────────────

@router.get("")
def list_offline_exams(context: PermissionScopeContext = Depends(require_offline_exams_view_scope)):
    exams = list_exams(context.school_id)
    student = _student_record(context)
    if student is not None:
        exams = [exam for exam in exams if _exam_visible_to_student(exam, student)]
    return JSONResponse(content=exams)


@router.get("/{exam_id}")
def get_offline_exam(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_view_scope),
):
    _student_guard(context, exam_id)
    return JSONResponse(content=get_exam(context.school_id, exam_id))


@router.post("")
def create_offline_exam(
    payload: OfflineExamCreate,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = create_exam(context.school_id, context.profile_id, payload.model_dump())
    commit_route_retrofit(reservation)
    return JSONResponse(content=result, status_code=status.HTTP_201_CREATED)


@router.put("/{exam_id}")
def update_offline_exam(
    exam_id: str,
    payload: OfflineExamUpdate,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = update_exam(context.school_id, exam_id, context.profile_id, payload.model_dump(exclude_unset=True))
    commit_route_retrofit(reservation)
    return JSONResponse(content=result)


@router.delete("/{exam_id}")
def delete_offline_exam(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    delete_exam(context.school_id, exam_id, context.profile_id)
    commit_route_retrofit(reservation)
    return JSONResponse(content={"success": True})


@router.post("/{exam_id}/publish")
def publish_offline_exam(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = publish_exam(context.school_id, exam_id, context.profile_id)
    commit_route_retrofit(reservation)
    return JSONResponse(content=result)


@router.post("/{exam_id}/unpublish")
def unpublish_offline_exam(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = unpublish_exam(context.school_id, exam_id, context.profile_id)
    commit_route_retrofit(reservation)
    return JSONResponse(content=result)


@router.post("/{exam_id}/duplicate")
def duplicate_offline_exam(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = duplicate_exam(context.school_id, exam_id, context.profile_id)
    commit_route_retrofit(reservation)
    return JSONResponse(content=result, status_code=status.HTTP_201_CREATED)


# ─── Questions ──────────────────────────────────────────────────────────

@router.get("/{exam_id}/questions")
def list_offline_exam_questions(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_view_scope),
):
    # The question paper holds the answer key.
    _deny_students(context, "Question papers are not shown to students")
    return JSONResponse(content=list_questions(context.school_id, exam_id))


@router.post("/{exam_id}/questions")
def create_offline_exam_question(
    exam_id: str,
    payload: OfflineExamQuestionCreate,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    data = payload.model_dump()
    data["exam_id"] = exam_id
    result = create_question(context.school_id, exam_id, context.profile_id, data)
    commit_route_retrofit(reservation)
    return JSONResponse(content=result, status_code=status.HTTP_201_CREATED)


@router.put("/questions/{question_id}")
def update_offline_exam_question(
    question_id: str,
    payload: OfflineExamQuestionUpdate,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = update_question(context.school_id, question_id, context.profile_id, payload.model_dump(exclude_unset=True))
    commit_route_retrofit(reservation)
    return JSONResponse(content=result)


@router.delete("/questions/{question_id}")
def delete_offline_exam_question(
    question_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    delete_question(context.school_id, question_id, context.profile_id)
    commit_route_retrofit(reservation)
    return JSONResponse(content={"success": True})


# ─── Hall Tickets ───────────────────────────────────────────────────────

@router.get("/{exam_id}/hall-tickets")
def list_offline_exam_hall_tickets(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_view_scope),
):
    student = _student_guard(context, exam_id)
    return JSONResponse(content=_only_student_rows(list_hall_tickets(context.school_id, exam_id), student))


@router.post("/{exam_id}/hall-tickets/generate")
def generate_offline_exam_hall_tickets(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = generate_hall_tickets(context.school_id, exam_id, context.profile_id)
    commit_route_retrofit(reservation)
    return JSONResponse(content=result, status_code=status.HTTP_201_CREATED)


# ─── Attendance ─────────────────────────────────────────────────────────

@router.get("/{exam_id}/attendance")
def list_offline_exam_attendance(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_view_scope),
):
    student = _student_guard(context, exam_id)
    return JSONResponse(content=_only_student_rows(list_attendance(context.school_id, exam_id), student))


@router.post("/{exam_id}/attendance")
def mark_offline_exam_attendance(
    exam_id: str,
    payload: OfflineExamAttendanceCreate,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = mark_attendance(context.school_id, exam_id, context.profile_id, payload.model_dump())
    commit_route_retrofit(reservation)
    return JSONResponse(content=result, status_code=status.HTTP_201_CREATED)


# ─── Evaluations ────────────────────────────────────────────────────────

@router.get("/{exam_id}/evaluations")
def list_offline_exam_evaluations(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_view_scope),
):
    _deny_students(context, "Marks entry is not shown to students")
    return JSONResponse(content=list_evaluations(context.school_id, exam_id))


@router.post("/{exam_id}/evaluations")
def save_offline_exam_evaluation(
    exam_id: str,
    payload: OfflineExamEvaluationCreate,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = save_evaluation(context.school_id, exam_id, context.profile_id, payload.model_dump())
    commit_route_retrofit(reservation)
    return JSONResponse(content=result, status_code=status.HTTP_201_CREATED)


@router.post("/{exam_id}/evaluations/bulk")
def save_offline_exam_evaluations_bulk(
    exam_id: str,
    payload: list[OfflineExamEvaluationCreate],
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    """Save a whole marks sheet at once: every row is checked first, totals are worked out once."""
    if len(payload) > 20000:
        raise HTTPException(status_code=400, detail="Save at most 20000 marks at a time")
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = import_evaluations_from_excel(context.school_id, exam_id, context.profile_id, [row.model_dump() for row in payload])
    commit_route_retrofit(reservation)
    return JSONResponse(content={"saved_count": result["created_count"]})


@router.post("/{exam_id}/evaluations/import")
async def import_offline_exam_scores(
    exam_id: str,
    file: UploadFile = File(...),
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    import openpyxl
    content = await file.read()
    try:
        # load_workbook needs a file object; raw bytes made every import fail.
        workbook = openpyxl.load_workbook(BytesIO(content), read_only=True, data_only=True)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="The file could not be read. Upload an .xlsx file.") from exc
    sheet = workbook.active
    if not sheet:
        raise HTTPException(status_code=400, detail="Uploaded file has no data")
    headers = [str(cell.value or "").strip().lower() for cell in sheet[1]]
    rows_data = []
    for row in sheet.iter_rows(min_row=2, values_only=True):
        row_dict = dict(zip(headers, row))
        rows_data.append(row_dict)
    result = import_evaluations_from_excel(context.school_id, exam_id, context.profile_id, rows_data)
    commit_route_retrofit(reservation)
    return JSONResponse(content=result)


# ─── Results ────────────────────────────────────────────────────────────

@router.get("/{exam_id}/results")
def list_offline_exam_results(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_view_scope),
):
    student = _student_guard(context, exam_id)
    results = list_results(context.school_id, exam_id)
    if student is not None:
        # Students see their own result, and only after it is published.
        results = [row for row in _only_student_rows(results, student) if row.get("published_at")]
    return JSONResponse(content=results)


@router.post("/{exam_id}/results/publish")
def publish_offline_exam_results(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = publish_results(context.school_id, exam_id, context.profile_id)
    commit_route_retrofit(reservation)
    return JSONResponse(content=result)


# ─── Analytics ──────────────────────────────────────────────────────────

@router.get("/{exam_id}/analytics")
def get_offline_exam_analytics(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_reports_scope),
):
    return JSONResponse(content=get_analytics(context.school_id, exam_id))


# ─── Seating ────────────────────────────────────────────────────────────

@router.get("/{exam_id}/seating")
def list_offline_exam_seating(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_view_scope),
):
    student = _student_guard(context, exam_id)
    return JSONResponse(content=_only_student_rows(list_seating(context.school_id, exam_id), student))


@router.post("/{exam_id}/seating/generate")
def generate_offline_exam_seating(
    exam_id: str,
    context: PermissionScopeContext = Depends(require_offline_exams_manage_scope),
    actor: dict = Depends(get_authenticated_actor_context),
):
    reservation = prepare_route_retrofit(
        flag_name="offline_exams",
        user=context.user,
        actor=actor,
        permission_key="offline_exams.manage",
        school_id=context.school_id,
    )
    result = generate_seating(context.school_id, exam_id, context.profile_id)
    commit_route_retrofit(reservation)
    return JSONResponse(content=result, status_code=status.HTTP_201_CREATED)
