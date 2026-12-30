"""
Question Bank Taxonomy Routes — CRUD endpoints for hierarchical taxonomy, questions, and version history.
Does NOT modify any existing online_tests routes.
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from pydantic import BaseModel

from app.middleware.auth import get_authenticated_user, user_has_permission
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User
from app.services import master_question_bank
from app.services import supabase_question_bank as qb_service


def require_question_bank_access(request: Request, user: User = Depends(get_authenticated_user)) -> User:
    """The bank holds every answer key: only people who build tests may open it.

    Reading: online test or offline exam managers (the offline exam page picks questions from it).
    Changing: online test managers (the Question Bank page). A student attempting tests never gets in.
    """
    if request.method == "OPTIONS":
        return user
    allowed = ("online_tests.manage", "offline_exams.manage") if request.method == "GET" else ("online_tests.manage",)
    if any(user_has_permission(user, key) for key in allowed):
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have access to the Question Bank")


router = APIRouter(prefix="/api/question-bank", tags=["Question Bank"], dependencies=[Depends(require_question_bank_access)])


def _school_id(tenant: TenantContext) -> str:
    return tenant.school_id


def _ensure_unique_question_prompt(school_id: str, prompt_text: str, *, exclude_question_id: str | None = None) -> None:
    duplicate = qb_service.find_duplicate_question(school_id, prompt_text, exclude_question_id=exclude_question_id)
    if duplicate:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "message": "A matching question already exists in the Question Bank",
                "existing_question_id": duplicate.get("id"),
            },
        )


# ─── Exam Types ──────────────────────────────────────────────

@router.get("/exam-types")
def api_list_exam_types(tenant: TenantContext = Depends(get_tenant_context)):
    return qb_service.list_exam_types(_school_id(tenant))


class ExamTypeCreate(BaseModel):
    name: str
    slug: str
    display_order: int = 0

@router.post("/exam-types")
def api_create_exam_type(body: ExamTypeCreate, tenant: TenantContext = Depends(get_tenant_context)):
    return qb_service.create_exam_type(_school_id(tenant), body.name, body.slug, body.display_order)


# ─── Taxonomy Nodes ──────────────────────────────────────────

@router.get("/taxonomy")
def api_list_taxonomy(tenant: TenantContext = Depends(get_tenant_context), exam_type_slug: str | None = None, node_type: str | None = None, parent_id: str | None = None):
    return qb_service.list_taxonomy_nodes(_school_id(tenant), exam_type_slug, node_type, parent_id)


class TaxonomyNodeCreate(BaseModel):
    name: str
    node_type: str
    exam_type_slug: str = "custom"
    parent_id: str | None = None
    display_order: int = 0

@router.post("/taxonomy")
def api_create_taxonomy_node(body: TaxonomyNodeCreate, tenant: TenantContext = Depends(get_tenant_context)):
    return qb_service.create_taxonomy_node(
        _school_id(tenant), body.name, body.node_type, body.exam_type_slug, body.parent_id, body.display_order,
    )


@router.delete("/taxonomy/{node_id}")
def api_delete_taxonomy_node(node_id: str, tenant: TenantContext = Depends(get_tenant_context)):
    ok = qb_service.delete_taxonomy_node(node_id, _school_id(tenant))
    if not ok:
        raise HTTPException(status_code=404, detail="Taxonomy node not found.")
    return {"status": "deleted"}


# ─── Tags ────────────────────────────────────────────────────

@router.get("/tags")
def api_list_tags(tenant: TenantContext = Depends(get_tenant_context)):
    return qb_service.list_tags(_school_id(tenant))


class TagCreate(BaseModel):
    name: str
    slug: str
    color: str = "#6b7280"
    icon: str | None = None

@router.post("/tags")
def api_create_tag(body: TagCreate, tenant: TenantContext = Depends(get_tenant_context)):
    return qb_service.create_tag(_school_id(tenant), body.name, body.slug, body.color, body.icon)


# ─── Sources ─────────────────────────────────────────────────

@router.get("/sources")
def api_list_sources(tenant: TenantContext = Depends(get_tenant_context)):
    return qb_service.list_sources(_school_id(tenant))


class SourceCreate(BaseModel):
    name: str
    source_type: str = "self"

@router.post("/sources")
def api_create_source(body: SourceCreate, tenant: TenantContext = Depends(get_tenant_context)):
    return qb_service.create_source(_school_id(tenant), body.name, body.source_type)


# ─── Questions ───────────────────────────────────────────────

@router.get("/questions")
def api_list_questions(
    tenant: TenantContext = Depends(get_tenant_context),
    exam_type_slug: str | None = None,
    subject: str | None = None,
    chapter: str | None = None,
    topic: str | None = None,
    difficulty_level: str | None = None,
    question_type: str | None = None,
    status: str | None = None,
    search: str | None = None,
    skip: int = 0,
    limit: int = 50,
):
    filters = {k: v for k, v in {
        "exam_type_slug": exam_type_slug, "subject": subject, "chapter": chapter,
        "topic": topic, "difficulty_level": difficulty_level, "question_type": question_type,
        "status": status, "search": search,
    }.items() if v}
    return qb_service.list_questions(_school_id(tenant), filters, skip, limit)


@router.post("/questions/import")
async def api_import_questions(file: UploadFile = File(...), tenant: TenantContext = Depends(get_tenant_context)):
    if not file.filename or not file.filename.lower().endswith(".xlsx"):
        raise HTTPException(status_code=400, detail="Only .xlsx files can be imported")
    content = await file.read()
    return qb_service.import_questions_workbook(_school_id(tenant), content)


@router.get("/questions/{question_id}")
def api_get_question(question_id: str, tenant: TenantContext = Depends(get_tenant_context)):
    q = qb_service.get_question(question_id, _school_id(tenant))
    if not q:
        raise HTTPException(status_code=404, detail="Question not found.")
    return q


class QuestionCreate(BaseModel):
    question_code: str | None = None
    exam_type_slug: str = "custom"
    subject: str | None = None
    chapter: str | None = None
    topic: str | None = None
    sub_topic: str | None = None
    subject_id: str | None = None
    chapter_id: str | None = None
    topic_id: str | None = None
    sub_topic_id: str | None = None
    question_type: str = "single_choice"
    difficulty_level: str = "medium"
    prompt_text: str = ""
    prompt_html: str | None = None
    option_items: list[dict[str, Any]] = []
    answer_key: dict[str, Any] = {}
    explanation: str | None = None
    explanation_html: str | None = None
    teacher_notes: str | None = None
    student_notes: str | None = None
    hints: str | None = None
    solution: str | None = None
    solution_html: str | None = None
    marks: float = 1
    negative_marks: float = 0
    estimated_time_seconds: int = 120
    source_id: str | None = None
    source_name: str | None = None
    language: str = "en"
    visibility: str = "private"
    question_owner: str | None = None
    question_image_url: str | None = None
    tags: list[str] = []
    status: str = "draft"
    display_order: int = 0
    metadata: dict[str, Any] = {}

@router.post("/questions")
def api_create_question(body: QuestionCreate, tenant: TenantContext = Depends(get_tenant_context)):
    sid = _school_id(tenant)
    payload = body.model_dump(exclude_unset=True)
    _ensure_unique_question_prompt(sid, str(payload.get("prompt_text") or ""))
    return qb_service.create_question(sid, payload)


class QuestionUpdate(BaseModel):
    question_code: str | None = None
    exam_type_slug: str | None = None
    subject: str | None = None
    chapter: str | None = None
    topic: str | None = None
    sub_topic: str | None = None
    subject_id: str | None = None
    chapter_id: str | None = None
    topic_id: str | None = None
    sub_topic_id: str | None = None
    question_type: str | None = None
    difficulty_level: str | None = None
    prompt_text: str | None = None
    prompt_html: str | None = None
    option_items: list[dict[str, Any]] | None = None
    answer_key: dict[str, Any] | None = None
    explanation: str | None = None
    explanation_html: str | None = None
    teacher_notes: str | None = None
    student_notes: str | None = None
    hints: str | None = None
    solution: str | None = None
    solution_html: str | None = None
    marks: float | None = None
    negative_marks: float | None = None
    estimated_time_seconds: int | None = None
    source_id: str | None = None
    source_name: str | None = None
    language: str | None = None
    visibility: str | None = None
    question_owner: str | None = None
    question_image_url: str | None = None
    tags: list[str] | None = None
    status: str | None = None
    display_order: int | None = None
    metadata: dict[str, Any] | None = None

@router.put("/questions/{question_id}")
def api_update_question(question_id: str, body: QuestionUpdate, tenant: TenantContext = Depends(get_tenant_context)):
    sid = _school_id(tenant)
    existing = qb_service.get_question(question_id, sid)
    if not existing:
        raise HTTPException(status_code=404, detail="Question not found.")

    update_data = body.model_dump(exclude_unset=True)
    if not update_data:
        return existing
    if "prompt_text" in update_data:
        _ensure_unique_question_prompt(sid, str(update_data.get("prompt_text") or ""), exclude_question_id=question_id)

    # Create version snapshot before update
    new_version = (existing.get("version") or 1) + 1
    qb_service.create_version(question_id, sid, existing, new_version, change_summary=f"Auto-saved v{new_version}")
    qb_service.log_history(question_id, sid, "update", performed_by=sid)

    update_data["version"] = new_version
    return qb_service.update_question(question_id, sid, update_data)


@router.delete("/questions/{question_id}")
def api_delete_question(question_id: str, tenant: TenantContext = Depends(get_tenant_context)):
    sid = _school_id(tenant)
    existing = qb_service.get_question(question_id, sid)
    if not existing:
        raise HTTPException(status_code=404, detail="Question not found.")
    qb_service.log_history(question_id, sid, "delete")
    qb_service.soft_delete_question(question_id, sid)
    return {"status": "deleted"}


# ─── Version History ─────────────────────────────────────────

@router.get("/questions/{question_id}/versions")
def api_list_versions(question_id: str, tenant: TenantContext = Depends(get_tenant_context), limit: int = 20):
    return qb_service.list_versions(question_id, _school_id(tenant), limit)


@router.post("/questions/{question_id}/versions/{version_id}/restore")
def api_restore_version(question_id: str, version_id: str, tenant: TenantContext = Depends(get_tenant_context)):
    sid = _school_id(tenant)
    version = qb_service.get_version(version_id, question_id, sid)
    if not version:
        raise HTTPException(status_code=404, detail="Version not found.")
    snapshot = dict(version.get("snapshot") or {})
    # Keep the row's own identity and timestamps; restore only the content.
    for key in ("id", "school_id", "created_at", "updated_at", "created_by", "deleted_at", "is_active", "version"):
        snapshot.pop(key, None)
    current = qb_service.get_question(question_id, sid)
    if not current:
        raise HTTPException(status_code=404, detail="Question not found.")
    new_ver = (current.get("version") or 1) + 1
    qb_service.create_version(question_id, sid, current, new_ver, change_summary=f"Restored from v{version.get('version')}")
    restored = qb_service.update_question(question_id, sid, {**snapshot, "version": new_ver})
    qb_service.log_history(question_id, sid, "restore_version", performed_by=sid)
    return restored


# ─── Edit History ────────────────────────────────────────────

@router.get("/questions/{question_id}/history")
def api_list_history(question_id: str, tenant: TenantContext = Depends(get_tenant_context), limit: int = 50):
    return qb_service.list_history(question_id, _school_id(tenant), limit)


# ─── Master Question Bank (only while the platform admin has switched it on) ──

@router.get("/master/status")
def api_master_status(tenant: TenantContext = Depends(get_tenant_context)):
    return master_question_bank.status(_school_id(tenant))


@router.get("/master/taxonomy")
def api_master_taxonomy(tenant: TenantContext = Depends(get_tenant_context)):
    return master_question_bank.taxonomy(_school_id(tenant))


@router.get("/master/questions")
def api_master_questions(
    subject: str | None = Query(default=None, max_length=120),
    chapter: str | None = Query(default=None, max_length=120),
    topic: str | None = Query(default=None, max_length=120),
    difficulty: str | None = Query(default=None, max_length=20),
    question_type: str | None = Query(default=None, max_length=40),
    search: str | None = Query(default=None, max_length=200),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    tenant: TenantContext = Depends(get_tenant_context),
):
    return master_question_bank.search(
        _school_id(tenant),
        {
            "subject": subject, "chapter": chapter, "topic": topic, "difficulty": difficulty,
            "question_type": question_type, "search": search, "page": page, "page_size": page_size,
        },
    )


@router.get("/master/questions/{master_id}")
def api_master_question(master_id: int, tenant: TenantContext = Depends(get_tenant_context)):
    return master_question_bank.preview(_school_id(tenant), master_id)


@router.get("/master/picture")
def api_master_picture(path: str = Query(..., max_length=500), tenant: TenantContext = Depends(get_tenant_context)):
    body, content_type = master_question_bank.picture(_school_id(tenant), path)
    return Response(content=body, media_type=content_type, headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"})


class MasterPrepareRequest(BaseModel):
    ids: list[int]
    target: str  # "offline" (exam paper) or "online" (test)


# Master questions are never copied into the school's own Question Bank: they are made ready
# here and the page adds them to one offline exam paper or online test, through that module's
# own routes and permissions.
@router.post("/master/prepare")
def api_master_prepare(body: MasterPrepareRequest, tenant: TenantContext = Depends(get_tenant_context)):
    return master_question_bank.prepare_questions(_school_id(tenant), body.ids, body.target)
