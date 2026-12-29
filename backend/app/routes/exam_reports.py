"""Exam Reports: online tests and offline exams of the school with their result numbers."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from app.middleware.auth import get_authenticated_actor_context, get_authenticated_user, require_permissions
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User
from app.routes.online_tests import _is_school_admin_user, _is_teacher_user, _test_in_scope
from app.services.bulk_action_requests import is_platform_admin_user
from app.services.exam_reports import list_exam_reports
from app.services.scope_engine import PermissionScopeContext, build_scope_context

router = APIRouter(prefix="/api/exam-reports", tags=["Exam Reports"])

REPORT_PERMISSIONS = ("online_tests.reports", "offline_exams.reports", "online_tests.manage", "offline_exams.manage")


def require_exam_reports_user(
    _: User = Depends(require_permissions(*REPORT_PERMISSIONS)),
    user: User = Depends(get_authenticated_user),
) -> User:
    # Students and parents never see other students' marks here.
    if _is_teacher_user(user) or _is_school_admin_user(user) or is_platform_admin_user(user):
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only teachers and the school office can see exam reports")


def _widest_scope(user: User, actor: dict, school_id: str) -> PermissionScopeContext:
    """The widest scope the viewer has on any report permission (school-wide wins)."""
    best: PermissionScopeContext | None = None
    for key in REPORT_PERMISSIONS:
        context = build_scope_context(
            user=user,
            actor=actor,
            school_id=school_id,
            permission_key=key,
            include_teacher_batches=True,
        )
        if context.is_school_wide:
            return context
        if best is None or (best.scope == "own" and context.scope != "own"):
            best = context
    assert best is not None
    return best


@router.get("")
def api_exam_reports(
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict = Depends(get_authenticated_actor_context),
    user: User = Depends(require_exam_reports_user),
) -> dict[str, Any]:
    school_id = tenant.school_id
    scope = _widest_scope(user, actor, school_id)
    return list_exam_reports(school_id, lambda row: _test_in_scope(row, scope), include_exam_test=scope.is_school_wide)
