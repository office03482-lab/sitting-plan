"""Portal access, account security, and session management routes."""

from __future__ import annotations

import hmac
import logging
import time
from typing import Any

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Request, Response, status
import httpx
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.services.auth_security import assert_not_rate_limited, record_auth_event, register_failure, reset_failures
from app.services.school_self_service import resolve_public_school_id
from app.services import two_step

from app.middleware.auth import (
    _fetch_supabase_principal,
    get_authenticated_actor_context,
    get_authenticated_user,
    require_permissions,
    role_needs_two_step,
)
from app.services.supabase_admin import get_supabase_admin_client
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User
from app.services.supabase_account_security import (
    bulk_generate_student_accounts,
    bulk_generate_parent_accounts,
    bulk_generate_staff_accounts,
    complete_password_change,
    create_credentials_workbook,
    create_or_reset_parent_account,
    create_or_reset_staff_account,
    create_or_reset_student_account,
    force_logout_profile_sessions,
    get_role_template_permissions,
    get_user_permission_summary,
    get_generated_credential_details,
    get_permission_templates,
    get_parent_portal_access,
    get_portal_access_overview,
    get_recent_generated_credentials,
    get_student_portal_access,
    heartbeat_active_session,
    list_account_history,
    list_active_sessions,
    logout_session_by_id,
    logout_session,
    register_active_session,
    reset_user_permissions_to_template,
    find_login_email,
    set_account_enabled,
    update_user_permissions,
)
router = APIRouter(prefix="/api/account-security", tags=["Account Security"])


def _ensure_dict_payload(payload: dict[str, Any] | None) -> dict[str, Any]:
    return payload if isinstance(payload, dict) else {}


def _actor_profile_id(actor: dict[str, Any] | None) -> str | None:
    if not isinstance(actor, dict):
        return None
    value = str(actor.get("profile_id") or "").strip()
    return value or None


def require_access_control_user(
    _: User = Depends(require_permissions("admin_office.access_control")),
    user: User = Depends(get_authenticated_user),
) -> User:
    role_key = str(getattr(user, "role_key", "") or "").strip().lower()
    if getattr(user, "role", None) == "admin" or role_key in {"platform_admin", "school_admin"}:
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access control permission required")


WRONG_SIGN_IN = "That email/username or password is not right."


class SignInRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=1, max_length=200)
    portal_intent: str | None = Field(default=None, max_length=40)
    school_hint: str | None = Field(default=None, max_length=200)
    admin_key: str | None = Field(default=None, max_length=200)


def admin_key_is_right(value: str | None) -> bool:
    """The hidden admin login's key (ADMIN_LOGIN_KEY). Compared in constant time."""
    expected = (settings.admin_login_key or "").strip()
    return hmac.compare_digest((value or "").strip().encode("utf-8"), expected.encode("utf-8"))


class AdminGateRequest(BaseModel):
    key: str = Field(default="", max_length=200)


@router.post("/admin-gate")
def api_admin_gate(payload: AdminGateRequest, request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Whether a hidden admin login link is real. A wrong key looks like any missing page."""
    assert_not_rate_limited(db, action="admin_gate", email=None, request=request)
    if admin_key_is_right(payload.key):
        return {"ok": True}
    register_failure(db, action="admin_gate", email=None, request=request, email_max_attempts=settings.login_max_attempts, ip_max_attempts=settings.login_ip_max_attempts)
    db.commit()
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")


class SignInCodeRequest(BaseModel):
    ticket: str = Field(min_length=1, max_length=8000)
    code: str = Field(min_length=6, max_length=6, pattern=r"^[0-9]{6}$")


def _session_out(body: dict[str, Any]) -> dict[str, Any]:
    return {
        "access_token": body.get("access_token"),
        "refresh_token": body.get("refresh_token"),
        "expires_in": body.get("expires_in"),
        "token_type": body.get("token_type", "bearer"),
    }


NO_AUTHENTICATOR = "Your authenticator app is not set up yet. Choose \"First time or new phone\" and sign in with your password once."


def _login_email(identifier: str, *, school_id: str | None, portal_intent: str | None) -> str | None:
    """find_login_email, with a lookup failure treated as an unknown name (never shown to the person)."""
    try:
        return find_login_email(identifier, school_id=school_id, portal_intent=portal_intent)
    except Exception:  # noqa: BLE001 - PostgREST/network errors must not reach the login page
        logging.getLogger(__name__).exception("sign_in.lookup_failed")
        return None


def _account_role(body: dict[str, Any]) -> str | None:
    """The role of the account that just gave the right password (from its membership), or None."""
    account = body.get("user") or {}
    try:
        principal = _fetch_supabase_principal({"sub": account.get("id"), "email": account.get("email")})
    except HTTPException:
        principal = None
    if not principal:
        return None
    return str(principal.get("role_key") or "").strip().lower() or None


# Each login page admits only its own accounts, checked here on the server (never only in the page):
#   /admin-login  "platform_admin"  platform admins and school admins: mobile + password + app code
#   /login Staff  "school_erp"      every other staff role: mobile + app code
#   /login Student / Parent         students / parents: username + password from the school
ADMIN_ROLES = frozenset({"platform_admin", "school_admin"})
PORTAL_NAMES = {
    "school_erp": "Staff",
    "student_portal": "Student",
    "parent_portal": "Parent",
    "platform_admin": "Admin",
}


def portal_for_role(role: str | None) -> str | None:
    if not role:
        return None
    if role in ADMIN_ROLES:
        return "platform_admin"
    if role == "student":
        return "student_portal"
    if role == "parent":
        return "parent_portal"
    return "school_erp"


def app_portal_for_role(role: str | None) -> str:
    """The portal the app runs in after sign-in (a school admin works inside the school)."""
    if role == "platform_admin":
        return "platform_admin"
    if role == "school_admin":
        return "school_erp"
    return portal_for_role(role) or "school_erp"


def _wrong_portal(expected: str | None) -> HTTPException:
    if expected == "platform_admin":
        # Never point anyone to the hidden admin login: same answer as a wrong password.
        return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=WRONG_SIGN_IN)
    if expected in PORTAL_NAMES:
        hint = f"Use the {PORTAL_NAMES[expected]} login."
    else:
        hint = "This account has no active school access. Ask your school admin."
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"This account cannot sign in here. {hint}")


@router.post("/sign-in")
def api_sign_in(payload: SignInRequest, request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Sign-in on the server, so a username never has to be turned into an email in the browser.

    The same answer is given for an unknown name and a wrong password; failures are counted per
    account and per address (LOGIN_MAX_ATTEMPTS / LOGIN_IP_MAX_ATTEMPTS) and lock for a while.
    The session returned is Supabase's own: the browser hands it to supabase.auth.setSession.
    """
    identifier = payload.identifier.strip().lower()
    assert_not_rate_limited(db, action="sign_in", email=identifier, request=request)
    if payload.portal_intent == "platform_admin" and not admin_key_is_right(payload.admin_key):
        register_failure(db, action="sign_in", email=identifier, request=request, email_max_attempts=settings.login_max_attempts, ip_max_attempts=settings.login_ip_max_attempts)
        db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=WRONG_SIGN_IN)
    school_id = None
    if "@" not in identifier and payload.portal_intent not in ("platform_admin", "student_portal", "parent_portal"):
        school_id = resolve_public_school_id(school_hint=payload.school_hint, hostname=request.headers.get("x-forwarded-host") or request.headers.get("host")) or None
    email = _login_email(identifier, school_id=school_id, portal_intent=payload.portal_intent)

    def fail() -> HTTPException:
        register_failure(db, action="sign_in", email=identifier, request=request, email_max_attempts=settings.login_max_attempts, ip_max_attempts=settings.login_ip_max_attempts)
        record_auth_event(db, event_type="sign_in", outcome="failed", email=identifier, request=request)
        db.commit()
        return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=WRONG_SIGN_IN)

    if not email or not settings.supabase_url:
        raise fail()
    api_key = settings.supabase_anon_key or settings.supabase_service_role_key or ""
    try:
        response = httpx.post(
            f"{settings.supabase_url.rstrip('/')}/auth/v1/token?grant_type=password",
            headers={"apikey": api_key, "Content-Type": "application/json"},
            json={"email": email, "password": payload.password},
            timeout=15.0,
        )
    except httpx.HTTPError:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Sign-in is not reachable right now. Please try again.")
    if response.status_code != 200:
        raise fail()
    body = response.json()
    reset_failures(db, action="sign_in", email=identifier, request=request)
    role = _account_role(body)
    portal = payload.portal_intent if payload.portal_intent in PORTAL_NAMES else "school_erp"
    if portal_for_role(role) != portal:
        two_step.end_session(body.get("access_token") or "")
        record_auth_event(db, event_type="sign_in", outcome="wrong_portal", email=identifier, request=request)
        db.commit()
        raise _wrong_portal(portal_for_role(role))
    if role_needs_two_step(role):
        step = two_step.start(body.get("access_token") or "", account_label=email)
        record_auth_event(db, event_type="sign_in", outcome="password_ok", email=identifier, request=request)
        db.commit()
        return {
            "two_step": True,
            "ticket": two_step.make_ticket(
                {
                    "access_token": body.get("access_token"),
                    "factor_id": step["factor_id"],
                    "identifier": identifier,
                    "portal": app_portal_for_role(role),
                }
            ),
            "setup": step["setup"],
        }
    record_auth_event(db, event_type="sign_in", outcome="success", email=identifier, request=request)
    db.commit()
    return {**_session_out(body), "portal": app_portal_for_role(role)}


class StaffCodeSignInRequest(BaseModel):
    mobile: str = Field(min_length=10, max_length=20, pattern=r"^\+?[0-9][0-9 \-]{8,18}[0-9]$")
    code: str = Field(min_length=6, max_length=6, pattern=r"^[0-9]{6}$")
    school_hint: str | None = Field(default=None, max_length=200)


@router.post("/sign-in/staff-code")
def api_staff_sign_in_with_code(payload: StaffCodeSignInRequest, request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Staff sign-in: mobile number + the authenticator app's 6-digit code. Staff only (admins use
    /admin-login with their password too). The first time, or with a new phone, staff set up the app
    through the password sign-in. Wrong codes count towards the lockout."""
    identifier = "".join(ch for ch in payload.mobile if ch.isdigit())[-10:]
    assert_not_rate_limited(db, action="sign_in_code", email=identifier, request=request)

    def fail() -> HTTPException:
        register_failure(db, action="sign_in_code", email=identifier, request=request, email_max_attempts=settings.login_max_attempts, ip_max_attempts=settings.login_ip_max_attempts)
        record_auth_event(db, event_type="sign_in_code", outcome="failed", email=identifier, request=request)
        db.commit()
        return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="That mobile number or code is not right.")

    school_id = resolve_public_school_id(school_hint=payload.school_hint, hostname=request.headers.get("x-forwarded-host") or request.headers.get("host")) or None
    email = _login_email(payload.mobile, school_id=school_id, portal_intent="school_erp")
    if not email or not settings.supabase_url or not settings.supabase_service_role_key:
        raise fail()
    first = two_step.password_free_session(email)
    if not first:
        raise fail()
    access_token = first.get("access_token") or ""
    role = _account_role(first)
    if portal_for_role(role) != "school_erp":
        two_step.end_session(access_token)
        raise fail()  # admins, students and parents never sign in with a code alone
    verified = [f for f in two_step.totp_factors(access_token) if f.get("status") == "verified"]
    if not verified:
        two_step.end_session(access_token)
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=NO_AUTHENTICATOR)
    session = two_step.verify(access_token, verified[0]["id"], payload.code)
    if not session:
        two_step.end_session(access_token)
        raise fail()
    reset_failures(db, action="sign_in_code", email=identifier, request=request)
    record_auth_event(db, event_type="sign_in", outcome="success", email=identifier, request=request)
    db.commit()
    return {**_session_out(session), "portal": "school_erp"}


@router.post("/sign-in/verify-code")
def api_sign_in_verify_code(payload: SignInCodeRequest, request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Second step for staff and admins: the 6-digit code from the authenticator app.
    Wrong codes count towards the same lockout as wrong passwords."""
    ticket = two_step.read_ticket(payload.ticket)
    identifier = str(ticket.get("identifier") or "")
    assert_not_rate_limited(db, action="sign_in_code", email=identifier, request=request)
    session = two_step.verify(str(ticket.get("access_token") or ""), str(ticket.get("factor_id") or ""), payload.code)
    if not session:
        register_failure(db, action="sign_in_code", email=identifier, request=request, email_max_attempts=settings.login_max_attempts, ip_max_attempts=settings.login_ip_max_attempts)
        record_auth_event(db, event_type="sign_in_code", outcome="failed", email=identifier, request=request)
        db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="That code is not right. Use the latest 6-digit code from your authenticator app.")
    reset_failures(db, action="sign_in_code", email=identifier, request=request)
    record_auth_event(db, event_type="sign_in", outcome="success", email=identifier, request=request)
    db.commit()
    return {**_session_out(session), "portal": str(ticket.get("portal") or "school_erp")}


@router.post("/two-step/reset/{profile_id}")
def api_reset_two_step(
    profile_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
    actor: dict = Depends(get_authenticated_actor_context),
) -> dict[str, Any]:
    """For a staff member who lost their phone: removes their authenticator so that, at the next
    sign-in, they scan a new QR code. Only for members of the caller's own school."""
    admin = get_supabase_admin_client()
    member = (
        admin.table("school_memberships")
        .select("profile_id")
        .eq("school_id", tenant.school_id)
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
        .data
    )
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This person is not a member of your school")
    headers = {"apikey": settings.supabase_service_role_key or "", "Authorization": f"Bearer {settings.supabase_service_role_key or ''}"}
    base = f"{(settings.supabase_url or '').rstrip('/')}/auth/v1/admin/users/{profile_id}"
    try:
        factors = httpx.get(f"{base}/factors", headers=headers, timeout=15.0).json() or []
        for factor in factors if isinstance(factors, list) else []:
            httpx.delete(f"{base}/factors/{factor.get('id')}", headers=headers, timeout=15.0)
    except httpx.HTTPError:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Supabase is not reachable right now")
    force_logout_profile_sessions(tenant.school_id, profile_id, actor_profile_id=_actor_profile_id(actor), reason="two_step_reset")
    return {"ok": True, "removed": len(factors) if isinstance(factors, list) else 0}


@router.get("/templates")
async def api_get_portal_templates(_: User = Depends(require_access_control_user)):
    t0 = time.time()
    result = get_permission_templates()
    logging.getLogger("app.performance").info("portal_templates duration=%.3fs", time.time() - t0)
    return result


@router.get("/overview")
async def api_get_portal_overview(
    entity_type: str = Query(...),
    batch_id: str | None = Query(default=None),
    class_name: str | None = Query(default=None),
    staff_type: str | None = Query(default=None),
    department: str | None = Query(default=None),
    role_key: str | None = Query(default=None),
    student_ids: str | None = Query(default=None),
    guardian_ids: str | None = Query(default=None),
    search: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    t0 = time.time()
    result = get_portal_access_overview(
        school_id,
        entity_type=entity_type,
        batch_id=batch_id,
        class_name=class_name,
        staff_type=staff_type,
        department=department,
        role_key=role_key,
        student_ids=[item.strip() for item in (student_ids or "").split(",") if item.strip()],
        guardian_ids=[item.strip() for item in (guardian_ids or "").split(",") if item.strip()],
        search=search,
        limit=limit,
        offset=offset,
    )
    logging.getLogger("app.performance").info("portal_overview entity=%s duration=%.3fs records=%d", entity_type, time.time() - t0, len(result.get("records") or []))
    return result


@router.get("/students/{student_id}")
async def api_get_student_portal_access(
    student_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return get_student_portal_access(school_id, student_id)


@router.post("/students/{student_id}/create-login")
async def api_create_student_login(
    student_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return create_or_reset_student_account(school_id, student_id, actor_profile_id=actor.get("profile_id"))


@router.post("/students/{student_id}/reset-password")
async def api_reset_student_password(
    student_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return create_or_reset_student_account(school_id, student_id, actor_profile_id=actor.get("profile_id"))


@router.post("/students/{student_id}/disable")
async def api_disable_student_login(
    student_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    portal = get_student_portal_access(school_id, student_id)
    profile_id = str(portal.get("profile_id") or "").strip()
    if not profile_id:
        raise HTTPException(status_code=404, detail="Student portal account not found")
    return set_account_enabled(school_id, profile_id, actor_profile_id=actor.get("profile_id"), is_enabled=False)


@router.post("/students/{student_id}/enable")
async def api_enable_student_login(
    student_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    portal = get_student_portal_access(school_id, student_id)
    profile_id = str(portal.get("profile_id") or "").strip()
    if not profile_id:
        raise HTTPException(status_code=404, detail="Student portal account not found")
    return set_account_enabled(school_id, profile_id, actor_profile_id=actor.get("profile_id"), is_enabled=True)


@router.post("/students/{student_id}/force-logout")
async def api_force_logout_student(
    student_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    portal = get_student_portal_access(school_id, student_id)
    profile_id = str(portal.get("profile_id") or "").strip()
    if not profile_id:
        raise HTTPException(status_code=404, detail="Student portal account not found")
    return force_logout_profile_sessions(school_id, profile_id, actor_profile_id=actor.get("profile_id"))


@router.post("/students/bulk-generate")
async def api_bulk_generate_student_accounts(
    payload: dict[str, Any] = Body(default_factory=dict),
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    payload = _ensure_dict_payload(payload)
    school_id = tenant.school_id
    return bulk_generate_student_accounts(
        school_id,
        actor_profile_id=_actor_profile_id(actor),
        student_ids=[str(item) for item in list(payload.get("student_ids") or [])],
        batch_id=str(payload.get("batch_id") or "").strip() or None,
        class_name=str(payload.get("class_name") or "").strip() or None,
        permission_template=str(payload.get("permission_template") or "").strip() or None,
        permissions=[str(item) for item in list(payload.get("permissions") or [])],
    )


@router.post("/credentials/export")
async def api_export_credentials(payload: dict[str, Any] = Body(default_factory=dict), _: User = Depends(require_access_control_user)):
    payload = _ensure_dict_payload(payload)
    rows = list(payload.get("rows") or [])
    content = create_credentials_workbook(rows)
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="portal-credentials.xlsx"'},
    )


@router.get("/credentials/recent")
async def api_recent_generated_credentials(
    limit: int = Query(default=100, ge=1, le=250),
    created_by_me: bool = Query(default=False),
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return get_recent_generated_credentials(
        school_id,
        created_by=_actor_profile_id(actor) if created_by_me else None,
        limit=limit,
    )


@router.get("/credentials/profile/{profile_id}")
async def api_generated_credential_details(
    profile_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return get_generated_credential_details(school_id, profile_id)


@router.get("/history")
async def api_account_history(
    search: str | None = Query(default=None),
    profile_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return list_account_history(school_id, search=search, profile_id=profile_id, limit=limit, offset=offset)


@router.get("/audit-log")
async def api_account_audit_log(
    search: str | None = Query(default=None),
    profile_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return list_account_history(school_id, search=search, profile_id=profile_id, limit=limit, offset=offset)


@router.get("/users/{profile_id}/permissions")
async def api_user_permissions(
    profile_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return get_user_permission_summary(school_id, profile_id)


@router.get("/users/{profile_id}/permission-summary")
async def api_user_permission_summary(
    profile_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return get_user_permission_summary(school_id, profile_id)


@router.put("/users/{profile_id}/permissions")
async def api_update_user_permissions(
    profile_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    payload = _ensure_dict_payload(payload)
    school_id = tenant.school_id
    return update_user_permissions(
        school_id,
        profile_id,
        actor_profile_id=_actor_profile_id(actor),
        selected_role=str(payload.get("selected_role") or payload.get("role") or "").strip() or None,
        permission_template=str(payload.get("permission_template") or "").strip() or None,
        permissions=[str(item) for item in list(payload.get("permissions") or [])],
        scope_assignments=dict(payload.get("scope_assignments") or {}) if isinstance(payload.get("scope_assignments"), dict) else None,
    )


@router.post("/users/{profile_id}/reset-to-template")
async def api_reset_user_permissions_to_template(
    profile_id: str,
    payload: dict[str, Any] = Body(default_factory=dict),
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    payload = _ensure_dict_payload(payload)
    school_id = tenant.school_id
    return reset_user_permissions_to_template(
        school_id,
        profile_id,
        actor_profile_id=_actor_profile_id(actor),
        selected_role=str(payload.get("selected_role") or payload.get("role") or "").strip() or None,
        permission_template=str(payload.get("permission_template") or "").strip() or None,
    )


@router.get("/roles/{role}/permissions")
async def api_role_permissions(
    role: str,
    _: User = Depends(require_access_control_user),
):
    return get_role_template_permissions(role)


@router.get("/parents/{guardian_id}")
async def api_get_parent_portal_access(
    guardian_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return get_parent_portal_access(school_id, guardian_id)


@router.post("/parents/{guardian_id}/create-login")
async def api_create_parent_login(
    guardian_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return create_or_reset_parent_account(school_id, guardian_id, actor_profile_id=_actor_profile_id(actor))


@router.post("/parents/{guardian_id}/reset-password")
async def api_reset_parent_password(
    guardian_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return create_or_reset_parent_account(school_id, guardian_id, actor_profile_id=_actor_profile_id(actor))


@router.post("/parents/{guardian_id}/disable")
async def api_disable_parent_login(
    guardian_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    portal = get_parent_portal_access(school_id, guardian_id)
    profile_id = str(portal.get("profile_id") or "").strip()
    if not profile_id:
        raise HTTPException(status_code=404, detail="Parent portal account not found")
    return set_account_enabled(school_id, profile_id, actor_profile_id=actor.get("profile_id"), is_enabled=False)


@router.post("/parents/{guardian_id}/enable")
async def api_enable_parent_login(
    guardian_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    portal = get_parent_portal_access(school_id, guardian_id)
    profile_id = str(portal.get("profile_id") or "").strip()
    if not profile_id:
        raise HTTPException(status_code=404, detail="Parent portal account not found")
    return set_account_enabled(school_id, profile_id, actor_profile_id=actor.get("profile_id"), is_enabled=True)


@router.post("/parents/{guardian_id}/force-logout")
async def api_force_logout_parent(
    guardian_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    portal = get_parent_portal_access(school_id, guardian_id)
    profile_id = str(portal.get("profile_id") or "").strip()
    if not profile_id:
        raise HTTPException(status_code=404, detail="Parent portal account not found")
    return force_logout_profile_sessions(school_id, profile_id, actor_profile_id=actor.get("profile_id"))


@router.post("/parents/bulk-generate")
async def api_bulk_generate_parent_accounts(
    payload: dict[str, Any] = Body(default_factory=dict),
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    payload = _ensure_dict_payload(payload)
    school_id = tenant.school_id
    return bulk_generate_parent_accounts(
        school_id,
        actor_profile_id=_actor_profile_id(actor),
        guardian_ids=[str(item) for item in list(payload.get("guardian_ids") or [])],
        student_ids=[str(item) for item in list(payload.get("student_ids") or [])],
        batch_id=str(payload.get("batch_id") or "").strip() or None,
        class_name=str(payload.get("class_name") or "").strip() or None,
        permission_template=str(payload.get("permission_template") or "").strip() or None,
        permissions=[str(item) for item in list(payload.get("permissions") or [])],
    )


@router.post("/staff/{staff_member_id}/reset-password")
async def api_reset_staff_password(
    staff_member_id: str,
    role_key: str = Query(default="teacher"),
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return create_or_reset_staff_account(
        school_id,
        staff_member_id,
        actor_profile_id=_actor_profile_id(actor),
        selected_role=role_key,
    )


@router.post("/staff/bulk-generate")
async def api_bulk_generate_staff_accounts(
    payload: dict[str, Any] = Body(default_factory=dict),
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    payload = _ensure_dict_payload(payload)
    school_id = tenant.school_id
    return bulk_generate_staff_accounts(
        school_id,
        actor_profile_id=_actor_profile_id(actor),
        staff_member_ids=[str(item) for item in list(payload.get("staff_member_ids") or [])],
        staff_type=str(payload.get("staff_type") or "").strip() or None,
        permission_template=str(payload.get("permission_template") or "").strip() or None,
        selected_role=str(payload.get("selected_role") or "").strip() or None,
        permissions=[str(item) for item in list(payload.get("permissions") or [])],
    )


@router.get("/sessions")
async def api_list_sessions(
    tenant: TenantContext = Depends(get_tenant_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return list_active_sessions(school_id)


@router.post("/sessions/register")
async def api_register_session(
    payload: dict[str, Any] = Body(default_factory=dict),
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    user: User = Depends(get_authenticated_user),
    user_agent: str | None = Header(default=None, alias="User-Agent"),
    x_forwarded_for: str | None = Header(default=None, alias="X-Forwarded-For"),
):
    payload = _ensure_dict_payload(payload)
    school_id = tenant.school_id
    session_key = str(payload.get("session_key") or "").strip()
    if not session_key:
        raise HTTPException(status_code=400, detail="session_key is required")
    profile_id = str(_actor_profile_id(actor) or getattr(user, "id", "")).strip()
    membership_id = str((actor or {}).get("membership_id") or "").strip() or None if isinstance(actor, dict) else None
    return register_active_session(
        school_id=school_id,
        profile_id=profile_id,
        membership_id=membership_id,
        role_key=str(getattr(user, "role_key", "") or ((actor or {}).get("role") if isinstance(actor, dict) else "") or "").strip(),
        session_key=session_key,
        device_id=str(payload.get("device_id") or "").strip() or "browser",
        device_name=str(payload.get("device_name") or "").strip() or None,
        browser=str(payload.get("browser") or "").strip() or None,
        ip_address=(x_forwarded_for or "").split(",")[0].strip() or None,
        user_agent=user_agent,
        force_takeover=bool(payload.get("force_takeover")),
    )


@router.post("/sessions/heartbeat")
async def api_session_heartbeat(
    payload: dict[str, Any] = Body(default_factory=dict),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(get_authenticated_user),
):
    payload = _ensure_dict_payload(payload)
    return heartbeat_active_session(str(_actor_profile_id(actor) or "").strip(), str(payload.get("session_key") or "").strip())


@router.post("/sessions/logout-current")
async def api_logout_current_session(
    payload: dict[str, Any] = Body(default_factory=dict),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(get_authenticated_user),
):
    payload = _ensure_dict_payload(payload)
    logout_session(str(_actor_profile_id(actor) or "").strip(), str(payload.get("session_key") or "").strip())
    return {"status": "ok"}


@router.post("/sessions/{profile_id}/logout-all")
async def api_logout_all_profile_sessions(
    profile_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return force_logout_profile_sessions(school_id, profile_id, actor_profile_id=actor.get("profile_id"), reason="logout_all_devices")


@router.post("/sessions/{session_id}/logout-device")
async def api_logout_device_session(
    session_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return logout_session_by_id(school_id, session_id, actor_profile_id=actor.get("profile_id"))


@router.post("/profiles/{profile_id}/disable")
async def api_disable_profile_account(
    profile_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return set_account_enabled(school_id, profile_id, actor_profile_id=actor.get("profile_id"), is_enabled=False)


@router.post("/profiles/{profile_id}/enable")
async def api_enable_profile_account(
    profile_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(require_access_control_user),
):
    school_id = tenant.school_id
    return set_account_enabled(school_id, profile_id, actor_profile_id=actor.get("profile_id"), is_enabled=True)


@router.post("/password/change-complete")
async def api_complete_password_change(
    actor: dict[str, Any] = Depends(get_authenticated_actor_context),
    _: User = Depends(get_authenticated_user),
):
    profile_id = str(_actor_profile_id(actor) or "").strip()
    if not profile_id:
        raise HTTPException(status_code=400, detail="Profile context missing")
    return complete_password_change(profile_id)
