"""Notifications API: ``/api/notifications``.

Not mounted automatically: mount it in ``backend/app/main.py`` only after approval
(``from app.modules.notifications.router import router as notifications_router``;
``app.include_router(notifications_router)``).
"""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from app.middleware.auth import get_authenticated_actor_context, get_authenticated_user
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User
from app.modules.notifications import authz
from app.modules.notifications import config as cfg
from app.modules.notifications import events, service
from app.modules.notifications.schemas import (
    CampaignCreate,
    CampaignUpdate,
    EventCreate,
    PreferencesUpdate,
    PushSubscriptionCreate,
    PushUnsubscribeRequest,
    TemplateCreate,
    TemplateUpdate,
)

router = APIRouter(prefix="/api/notifications", tags=["Notifications"])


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
        "profile_id": authz.actor_profile_id(actor),
        "actor": actor,
        "user": user,
    }


def _manager(ctx: dict[str, Any] = Depends(_context)) -> dict[str, Any]:
    authz.require_notification_manager(ctx["user"])
    return ctx


def _rate_key(ctx: dict[str, Any]) -> str:
    return ctx["profile_id"] or str(ctx["actor"].get("user_id") or "") or "anonymous"


def _lazy_tick() -> None:
    service.maybe_process_due()


# ── session capabilities ──────────────────────────────────────────────────────

@router.get("/me")
def api_notifications_me(ctx: dict[str, Any] = Depends(_context)):
    _lazy_tick()
    service.check_rate_limit("inbox", _rate_key(ctx))
    unread = 0
    if ctx["profile_id"]:
        unread = service.get_unread_count(ctx["school_id"], ctx["profile_id"])["unread_count"]
    return {
        "profile_id": ctx["profile_id"],
        "school_id": ctx["school_id"],
        "can_manage": authz.can_manage_notifications(ctx["user"]),
        "categories": list(cfg.CATEGORIES),
        "priorities": list(cfg.PRIORITIES),
        "roles": list(cfg.TARGET_ROLES),
        "unread_count": unread,
    }


# ── inbox ─────────────────────────────────────────────────────────────────────

@router.get("/inbox")
def api_inbox(
    limit: int = Query(20, ge=1, le=50),
    before: Optional[str] = Query(None),
    unread_only: bool = Query(False),
    ctx: dict[str, Any] = Depends(_context),
):
    _lazy_tick()
    service.check_rate_limit("inbox", _rate_key(ctx))
    return service.list_inbox(
        ctx["school_id"],
        ctx["profile_id"],
        limit=limit,
        before=before,
        unread_only=unread_only,
    )


@router.get("/inbox/unread-count")
def api_inbox_unread_count(ctx: dict[str, Any] = Depends(_context)):
    _lazy_tick()
    service.check_rate_limit("inbox", _rate_key(ctx))
    return service.get_unread_count(ctx["school_id"], ctx["profile_id"])


@router.post("/inbox/read-all")
def api_inbox_read_all(ctx: dict[str, Any] = Depends(_context)):
    service.check_rate_limit("inbox", _rate_key(ctx))
    return service.mark_all_read(ctx["school_id"], ctx["profile_id"])


@router.post("/inbox/{recipient_id}/read")
def api_inbox_mark_read(recipient_id: str, ctx: dict[str, Any] = Depends(_context)):
    service.check_rate_limit("inbox", _rate_key(ctx))
    return service.mark_read(ctx["school_id"], ctx["profile_id"], recipient_id)


# ── preferences ───────────────────────────────────────────────────────────────

@router.get("/preferences")
def api_preferences(ctx: dict[str, Any] = Depends(_context)):
    return service.get_preferences(ctx["school_id"], ctx["profile_id"])


@router.put("/preferences")
def api_update_preferences(
    payload: PreferencesUpdate,
    ctx: dict[str, Any] = Depends(_context),
):
    service.check_rate_limit("inbox", _rate_key(ctx))
    return service.update_preferences(
        ctx["school_id"],
        ctx["profile_id"],
        [item.model_dump() for item in payload.preferences],
    )


# ── web push ──────────────────────────────────────────────────────────────────

@router.get("/push/public-key")
def api_push_public_key(ctx: dict[str, Any] = Depends(_context)):
    service.check_rate_limit("subscription", _rate_key(ctx))
    return service.get_push_public_key()


@router.post("/push/subscriptions")
def api_save_push_subscription(
    payload: PushSubscriptionCreate,
    ctx: dict[str, Any] = Depends(_context),
):
    service.check_rate_limit("subscription", _rate_key(ctx))
    return service.save_push_subscription(
        ctx["school_id"],
        ctx["profile_id"],
        payload.model_dump(),
    )


@router.post("/push/subscriptions/unsubscribe")
def api_unsubscribe_push(
    payload: PushUnsubscribeRequest,
    ctx: dict[str, Any] = Depends(_context),
):
    service.check_rate_limit("subscription", _rate_key(ctx))
    return service.remove_push_subscription(
        ctx["school_id"],
        ctx["profile_id"],
        payload.endpoint,
    )


# ── manager: campaigns ────────────────────────────────────────────────────────

@router.get("/campaigns")
def api_list_campaigns(
    status: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    ctx: dict[str, Any] = Depends(_manager),
):
    _lazy_tick()
    service.check_rate_limit("manager_write", _rate_key(ctx))
    return service.list_campaigns(
        ctx["school_id"],
        status_filter=status,
        limit=limit,
        offset=offset,
    )


@router.post("/campaigns")
def api_create_campaign(
    payload: CampaignCreate,
    ctx: dict[str, Any] = Depends(_manager),
):
    service.check_rate_limit("manager_write", _rate_key(ctx))
    return service.create_campaign(
        ctx["school_id"],
        payload.model_dump(),
        actor=ctx["actor"],
    )


@router.get("/campaigns/{campaign_id}")
def api_get_campaign(campaign_id: str, ctx: dict[str, Any] = Depends(_manager)):
    return service.get_campaign(ctx["school_id"], campaign_id)


@router.patch("/campaigns/{campaign_id}")
def api_update_campaign(
    campaign_id: str,
    payload: CampaignUpdate,
    ctx: dict[str, Any] = Depends(_manager),
):
    service.check_rate_limit("manager_write", _rate_key(ctx))
    return service.update_campaign(
        ctx["school_id"],
        campaign_id,
        payload.model_dump(exclude_unset=True),
        actor=ctx["actor"],
    )


@router.post("/campaigns/{campaign_id}/publish")
def api_publish_campaign(campaign_id: str, ctx: dict[str, Any] = Depends(_manager)):
    service.check_rate_limit("manager_write", _rate_key(ctx))
    return service.publish_campaign(
        ctx["school_id"],
        campaign_id,
        actor=ctx["actor"],
    )


@router.post("/campaigns/{campaign_id}/cancel")
def api_cancel_campaign(campaign_id: str, ctx: dict[str, Any] = Depends(_manager)):
    service.check_rate_limit("manager_write", _rate_key(ctx))
    return service.cancel_campaign(
        ctx["school_id"],
        campaign_id,
        actor=ctx["actor"],
    )


@router.post("/campaigns/{campaign_id}/retry")
def api_retry_campaign(campaign_id: str, ctx: dict[str, Any] = Depends(_manager)):
    service.check_rate_limit("manager_write", _rate_key(ctx))
    return service.retry_campaign(
        ctx["school_id"],
        campaign_id,
        actor=ctx["actor"],
    )


# ── manager: audience options, templates, audit, events ───────────────────────

@router.get("/recipients/options")
def api_audience_options(ctx: dict[str, Any] = Depends(_manager)):
    return service.audience_options(ctx["school_id"])


@router.get("/templates")
def api_list_templates(ctx: dict[str, Any] = Depends(_manager)):
    return service.list_templates(ctx["school_id"])


@router.post("/templates")
def api_create_template(
    payload: TemplateCreate,
    ctx: dict[str, Any] = Depends(_manager),
):
    service.check_rate_limit("manager_write", _rate_key(ctx))
    return service.create_template(
        ctx["school_id"],
        payload.model_dump(),
        actor=ctx["actor"],
    )


@router.put("/templates/{template_id}")
def api_update_template(
    template_id: str,
    payload: TemplateUpdate,
    ctx: dict[str, Any] = Depends(_manager),
):
    service.check_rate_limit("manager_write", _rate_key(ctx))
    return service.update_template(
        ctx["school_id"],
        template_id,
        payload.model_dump(exclude_unset=True),
        actor=ctx["actor"],
    )


@router.get("/audit-logs")
def api_audit_logs(
    action: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    ctx: dict[str, Any] = Depends(_manager),
):
    return service.list_audit_logs(
        ctx["school_id"],
        action=action,
        limit=limit,
        offset=offset,
    )


@router.post("/events")
def api_ingest_event(
    payload: EventCreate,
    ctx: dict[str, Any] = Depends(_manager),
):
    service.check_rate_limit("event", _rate_key(ctx))
    return events.ingest_event(
        ctx["school_id"],
        payload.model_dump(),
        actor=ctx["actor"],
    )
