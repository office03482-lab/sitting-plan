"""Exam Test connection: staff send students, assign tests and bring results; students open tests."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.config import settings
from app.middleware.auth import get_authenticated_actor_context, get_authenticated_user, require_permissions
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User
from app.routes.online_tests import _is_school_admin_user, _is_student_user, _is_teacher_user
from app.services import exam_test_connection as exam_test
from app.services.bulk_action_requests import is_platform_admin_user

router = APIRouter(prefix="/api/exam-test", tags=["Exam Test"])


def require_exam_staff(
    _: User = Depends(require_permissions("online_tests.manage", "offline_exams.manage")),
    user: User = Depends(get_authenticated_user),
) -> User:
    if _is_teacher_user(user) or _is_school_admin_user(user) or is_platform_admin_user(user):
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only teachers and the school office can manage Exam Test")


def require_student(user: User = Depends(get_authenticated_user)) -> User:
    if _is_student_user(user):
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only students open their Exam Test tests here")


def _profile_id(actor: dict) -> str:
    profile_id = str(actor.get("profile_id") or "").strip()
    if not profile_id:
        raise HTTPException(status_code=403, detail="Student profile context is missing")
    return profile_id


@router.get("/status")
def api_status(tenant: TenantContext = Depends(get_tenant_context), _: User = Depends(get_authenticated_user)) -> dict[str, Any]:
    return exam_test.status(tenant.school_id)


@router.get("/batches")
def api_batches(tenant: TenantContext = Depends(get_tenant_context), _: User = Depends(require_exam_staff)):
    return exam_test.list_batches(tenant.school_id)


class BatchChoice(BaseModel):
    batch_ids: list[str] = Field(min_length=1, max_length=200)


@router.post("/sync")
def api_sync(body: BatchChoice, tenant: TenantContext = Depends(get_tenant_context), _: User = Depends(require_exam_staff)):
    return exam_test.sync_students(tenant.school_id, body.batch_ids)


@router.get("/tests")
def api_tests(tenant: TenantContext = Depends(get_tenant_context), _: User = Depends(require_exam_staff)):
    return exam_test.list_tests(tenant.school_id)


@router.post("/tests/{test_id}/assign")
def api_assign(test_id: int, body: BatchChoice, tenant: TenantContext = Depends(get_tenant_context), _: User = Depends(require_exam_staff)):
    return exam_test.assign_test(tenant.school_id, test_id, body.batch_ids)


@router.post("/results/fetch")
def api_fetch_results(tenant: TenantContext = Depends(get_tenant_context), _: User = Depends(require_exam_staff)):
    return exam_test.fetch_results(tenant.school_id)


@router.get("/my-tests")
def api_my_tests(
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict = Depends(get_authenticated_actor_context),
    _: User = Depends(require_student),
):
    return exam_test.student_tests(tenant.school_id, _profile_id(actor))


@router.post("/my-tests/open")
def api_open(
    request: Request,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict = Depends(get_authenticated_actor_context),
    _: User = Depends(require_student),
):
    # Where Exam Test sends the student back (its "Back to Sitting Plan" and logout): this
    # app's own page, and only for an address this app is served from.
    allowed = {str(item).rstrip("/").lower() for item in settings.cors_origins_list}
    origin = (request.headers.get("origin") or "").rstrip("/").lower()
    if origin not in allowed:
        referer = (request.headers.get("referer") or "").rstrip("/").lower()
        if referer:
            parsed = urlsplit(referer)
            origin = f"{parsed.scheme}://{parsed.netloc}".rstrip("/").lower()
            if origin not in allowed:
                origin = ""
        else:
            origin = ""
    return_url = f"{origin}/online-tests" if origin else None
    return exam_test.login_link(tenant.school_id, _profile_id(actor), return_url=return_url)
