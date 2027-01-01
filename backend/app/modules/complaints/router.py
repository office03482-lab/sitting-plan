"""Complaint & Suggestion API: ``/api/complaints``.

Not mounted automatically: mount it in ``backend/app/main.py`` only after approval
(``from app.modules.complaints.router import router as complaints_router``;
``app.include_router(complaints_router)``).
"""

from __future__ import annotations

from typing import Any, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from app.middleware.auth import get_authenticated_actor_context, get_authenticated_user
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User
from app.modules.complaints import authz, service
from app.modules.complaints.schemas import (
    AssignRequest,
    MessageCreate,
    PermissionUpdate,
    StatusUpdate,
    TicketCreate,
)

router = APIRouter(prefix="/api/complaints", tags=["Complaints & Suggestions"])


def _context(
    tenant: TenantContext = Depends(get_tenant_context),
    user: User = Depends(get_authenticated_user),
    actor: dict = Depends(get_authenticated_actor_context),
) -> dict[str, Any]:
    school_id = str(tenant.school_id or "").strip()
    if not school_id:
        raise HTTPException(status_code=400, detail="Choose a school first")
    return {
        "school_id": school_id,
        "actor": actor,
        "user": user,
    }


def _admin(ctx: dict[str, Any] = Depends(_context)) -> dict[str, Any]:
    authz.require_admin(ctx["user"], ctx["actor"])
    return ctx


@router.get("/meta")
def api_complaints_meta(ctx: dict[str, Any] = Depends(_context)):
    return service.get_meta(
        ctx["school_id"],
        actor=ctx["actor"],
        user=ctx["user"],
    )


# ── tickets ───────────────────────────────────────────────────────────────────

@router.post("/tickets")
def api_create_ticket(
    payload: TicketCreate,
    ctx: dict[str, Any] = Depends(_context),
):
    return service.create_ticket(
        ctx["school_id"],
        payload.model_dump(),
        actor=ctx["actor"],
        user=ctx["user"],
    )


@router.get("/tickets/mine")
def api_my_tickets(
    ticket_type: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    ctx: dict[str, Any] = Depends(_context),
):
    profile_id = authz.require_profile(ctx["user"], ctx["actor"])
    return service.list_my_tickets(
        ctx["school_id"],
        profile_id,
        ticket_type=ticket_type,
        status=status,
        search=search,
        limit=limit,
        offset=offset,
    )


@router.get("/tickets/assigned")
def api_assigned_tickets(
    ticket_type: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    ctx: dict[str, Any] = Depends(_context),
):
    profile_id = authz.require_profile(ctx["user"], ctx["actor"])
    return service.list_assigned_tickets(
        ctx["school_id"],
        profile_id,
        ticket_type=ticket_type,
        status=status,
    )


@router.get("/tickets/admin")
def api_admin_tickets(
    ticket_type: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    category: Optional[str] = Query(None),
    priority: Optional[str] = Query(None),
    role: Optional[str] = Query(None),
    assigned_to: Optional[str] = Query(None),
    unassigned: bool = Query(False),
    overdue: bool = Query(False),
    search: Optional[str] = Query(None),
    date_from: Optional[str] = Query(None),
    date_to: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    ctx: dict[str, Any] = Depends(_admin),
):
    return service.list_admin_tickets(
        ctx["school_id"],
        ticket_type=ticket_type,
        status=status,
        category=category,
        priority=priority,
        role=role,
        assigned_to=assigned_to,
        unassigned=unassigned,
        overdue=overdue,
        search=search,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        offset=offset,
    )


@router.get("/tickets/{ticket_id}")
def api_ticket_detail(ticket_id: str, ctx: dict[str, Any] = Depends(_context)):
    return service.get_ticket_detail(
        ctx["school_id"],
        ticket_id,
        actor=ctx["actor"],
        user=ctx["user"],
    )


@router.post("/tickets/{ticket_id}/messages")
def api_add_message(
    ticket_id: str,
    payload: MessageCreate,
    ctx: dict[str, Any] = Depends(_context),
):
    return service.add_message(
        ctx["school_id"],
        ticket_id,
        payload.model_dump(),
        actor=ctx["actor"],
        user=ctx["user"],
    )


@router.post("/tickets/{ticket_id}/status")
def api_update_status(
    ticket_id: str,
    payload: StatusUpdate,
    ctx: dict[str, Any] = Depends(_admin),
):
    return service.update_status(
        ctx["school_id"],
        ticket_id,
        payload.status,
        actor=ctx["actor"],
        user=ctx["user"],
    )


@router.post("/tickets/{ticket_id}/assign")
def api_assign_ticket(
    ticket_id: str,
    payload: AssignRequest,
    ctx: dict[str, Any] = Depends(_admin),
):
    return service.assign_ticket(
        ctx["school_id"],
        ticket_id,
        payload.staff_profile_id,
        actor=ctx["actor"],
        user=ctx["user"],
    )


@router.post("/tickets/{ticket_id}/unassign")
def api_unassign_ticket(ticket_id: str, ctx: dict[str, Any] = Depends(_admin)):
    return service.unassign_ticket(
        ctx["school_id"],
        ticket_id,
        actor=ctx["actor"],
        user=ctx["user"],
    )


@router.post("/tickets/{ticket_id}/take-over")
def api_take_over_ticket(ticket_id: str, ctx: dict[str, Any] = Depends(_admin)):
    return service.take_over_ticket(
        ctx["school_id"],
        ticket_id,
        actor=ctx["actor"],
        user=ctx["user"],
    )


# ── attachments ───────────────────────────────────────────────────────────────

@router.get("/attachments/{attachment_id}")
def api_download_attachment(attachment_id: str, ctx: dict[str, Any] = Depends(_context)):
    file = service.get_attachment_file(
        ctx["school_id"],
        attachment_id,
        actor=ctx["actor"],
        user=ctx["user"],
    )
    file_name = str(file.get("file_name") or "attachment")
    encoded = quote(file_name, safe="")
    headers = {
        "Content-Disposition": f"attachment; filename=\"attachment\"; filename*=UTF-8''{encoded}",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
    }
    return Response(
        content=file.get("content") or b"",
        media_type=str(file.get("mime_type") or "application/octet-stream"),
        headers=headers,
    )


# ── staff permissions ─────────────────────────────────────────────────────────

@router.get("/admin/staff")
def api_list_staff(ctx: dict[str, Any] = Depends(_admin)):
    return service.list_staff(ctx["school_id"])


@router.post("/admin/staff/{profile_id}/permission")
def api_set_staff_permission(
    profile_id: str,
    payload: PermissionUpdate,
    ctx: dict[str, Any] = Depends(_admin),
):
    return service.set_staff_permission(
        ctx["school_id"],
        profile_id,
        payload.can_handle,
        actor=ctx["actor"],
        user=ctx["user"],
    )
