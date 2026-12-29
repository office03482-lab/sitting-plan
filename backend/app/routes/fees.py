"""Fee Management routes: dashboard, fee plans, students' dues, payments and receipts.

The logic is in app/services/fee_desk.py. Each part keeps its EduPay permission
(edupay.dashboard / edupay.fees / edupay.students / edupay.payments).
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.middleware.auth import get_authenticated_actor_context, require_permissions
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User
from app.services import fee_desk

router = APIRouter(prefix="/api/fees", tags=["Fee Management"])


class InstallmentIn(BaseModel):
    label: Optional[str] = None
    due_date: str
    amount: float


class SchedulePreviewIn(BaseModel):
    total_amount: float
    discount_amount: float = 0
    count: int = Field(default=1, ge=1, le=24)
    first_due_date: str
    gap_months: int = 1


class PlanCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    fee_type: str = "tuition"
    batch_id: Optional[str] = None
    total_amount: float
    discount_amount: float = 0
    installments: List[InstallmentIn]
    gap_months: Optional[int] = None
    description: Optional[str] = None
    assign_now: bool = True


class PlanUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    is_active: Optional[bool] = None


class AssignIn(BaseModel):
    batch: bool = False
    student_ids: List[str] = Field(default_factory=list)
    discount: float = 0


class PaymentIn(BaseModel):
    student_id: str
    amount: float
    method: str = "cash"
    due_id: Optional[str] = None
    payment_date: Optional[str] = None
    reference: Optional[str] = None
    note: Optional[str] = None


class CancelIn(BaseModel):
    reason: str = Field(min_length=1, max_length=200)


def _profile(actor: Dict[str, Any]) -> Optional[str]:
    return str(actor.get("profile_id") or "").strip() or None


@router.get("/dashboard")
def api_dashboard(
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.dashboard")),
):
    return fee_desk.dashboard(tenant.school_id)


@router.get("/plans")
def api_plans(
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.fees")),
):
    return fee_desk.list_plans(tenant.school_id)


@router.post("/plans/preview")
def api_preview(payload: SchedulePreviewIn, _: User = Depends(require_permissions("edupay.fees"))):
    return fee_desk.build_schedule(
        payload.total_amount, payload.discount_amount, payload.count, payload.first_due_date, payload.gap_months
    )


@router.post("/plans")
def api_create_plan(
    payload: PlanCreate,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: Dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_permissions("edupay.fees")),
):
    return fee_desk.create_plan(tenant.school_id, payload.model_dump(), profile_id=_profile(actor))


@router.patch("/plans/{plan_id}")
def api_update_plan(
    plan_id: str,
    payload: PlanUpdate,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.fees")),
):
    return fee_desk.update_plan(tenant.school_id, plan_id, payload.model_dump(exclude_none=True))


@router.delete("/plans/{plan_id}")
def api_delete_plan(
    plan_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.fees")),
):
    return fee_desk.delete_plan(tenant.school_id, plan_id)


@router.post("/plans/{plan_id}/assign")
def api_assign_plan(
    plan_id: str,
    payload: AssignIn,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.fees")),
):
    return fee_desk.assign_plan(tenant.school_id, plan_id, payload.model_dump())


@router.delete("/plans/{plan_id}/students/{student_id}")
def api_remove_plan(
    plan_id: str,
    student_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.fees")),
):
    return fee_desk.remove_plan_from_student(tenant.school_id, plan_id, student_id)


@router.get("/students")
def api_students(
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.students")),
):
    return fee_desk.list_students_with_dues(tenant.school_id)


@router.get("/students/{student_id}")
def api_student(
    student_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.students")),
):
    return fee_desk.student_ledger(tenant.school_id, student_id)


@router.get("/payments")
def api_payments(
    date_from: Optional[str] = Query(None),
    date_to: Optional[str] = Query(None),
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.payments")),
):
    return fee_desk.list_payments(tenant.school_id, date_from, date_to)


@router.post("/payments")
def api_collect(
    payload: PaymentIn,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: Dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_permissions("edupay.payments")),
):
    return fee_desk.collect_payment(tenant.school_id, payload.model_dump(), profile_id=_profile(actor))


@router.get("/receipts/{receipt_number}")
def api_receipt(
    receipt_number: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.payments")),
):
    return fee_desk.receipt(tenant.school_id, receipt_number)


@router.post("/receipts/{receipt_number}/cancel")
def api_cancel_receipt(
    receipt_number: str,
    payload: CancelIn,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_permissions("edupay.payments")),
):
    return fee_desk.cancel_receipt(tenant.school_id, receipt_number, payload.reason)
