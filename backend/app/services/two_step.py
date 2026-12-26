"""Two-step sign-in (TOTP) for school staff and platform admins, on Supabase Auth's own MFA.

Students and parents sign in with their username and password only. Everyone else, after the
password, enters the 6-digit code from an authenticator app (Google Authenticator, Microsoft
Authenticator, ...); the first time, they scan a QR code to add the account to the app.

The password step's session (aal1) never reaches the browser for these people: the server keeps
it inside a short-lived encrypted ticket and hands back only the code-verified session (aal2).
"""
from __future__ import annotations

import base64
import hashlib
import json
import time
from typing import Any

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, status

from app.config import settings

TICKET_SECONDS = 5 * 60
ISSUER = "School ERP"


def _fernet() -> Fernet:
    secret = (settings.jwt_secret or "").encode("utf-8")
    key = base64.urlsafe_b64encode(hashlib.sha256(b"two-step-ticket:" + secret).digest())
    return Fernet(key)


def make_ticket(data: dict[str, Any]) -> str:
    return _fernet().encrypt(json.dumps({**data, "issued": int(time.time())}).encode("utf-8")).decode("ascii")


def read_ticket(ticket: str) -> dict[str, Any]:
    try:
        raw = _fernet().decrypt((ticket or "").encode("ascii"), ttl=TICKET_SECONDS)
    except (InvalidToken, ValueError, UnicodeEncodeError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="This sign-in has expired. Please enter your password again.")
    return json.loads(raw)


def _auth_url(path: str) -> str:
    return f"{(settings.supabase_url or '').rstrip('/')}/auth/v1{path}"


def _headers(access_token: str) -> dict[str, str]:
    api_key = settings.supabase_anon_key or settings.supabase_service_role_key or ""
    return {"apikey": api_key, "Authorization": f"Bearer {access_token or api_key}", "Content-Type": "application/json"}


def _call(method: str, path: str, access_token: str, body: dict[str, Any] | None = None) -> httpx.Response:
    try:
        return httpx.request(method, _auth_url(path), headers=_headers(access_token), json=body, timeout=15.0)
    except httpx.HTTPError:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Sign-in is not reachable right now. Please try again.")


def _fail(response: httpx.Response, what: str) -> HTTPException:
    try:
        message = response.json().get("msg") or response.json().get("message") or ""
    except ValueError:
        message = ""
    detail = f"Two-step sign-in could not {what}."
    if "mfa" in message.lower() and "disabled" in message.lower():
        detail = "Two-step sign-in (TOTP) is turned off in Supabase Auth. Turn it on under Authentication > Multi-Factor."
    return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=detail)


def totp_factors(access_token: str) -> list[dict[str, Any]]:
    response = _call("GET", "/user", access_token)
    if response.status_code != 200:
        raise _fail(response, "read your account")
    return [f for f in (response.json().get("factors") or []) if f.get("factor_type") == "totp"]


def start(access_token: str, *, account_label: str) -> dict[str, Any]:
    """The next step for this person: a code from their app, or (first time) a QR code to scan."""
    factors = totp_factors(access_token)
    verified = [f for f in factors if f.get("status") == "verified"]
    if verified:
        return {"factor_id": verified[0]["id"], "setup": None}
    # A setup that was started but never finished is dropped and started again.
    for factor in factors:
        _call("DELETE", f"/factors/{factor['id']}", access_token)
    response = _call(
        "POST",
        "/factors",
        access_token,
        {"factor_type": "totp", "issuer": ISSUER, "friendly_name": f"{ISSUER} {int(time.time())}"},
    )
    if response.status_code not in (200, 201):
        raise _fail(response, "start the authenticator setup")
    body = response.json()
    totp = body.get("totp") or {}
    return {
        "factor_id": body.get("id"),
        "setup": {"qr_code": totp.get("qr_code"), "secret": totp.get("secret"), "account": account_label},
    }


def _admin_headers() -> dict[str, str]:
    key = settings.supabase_service_role_key or ""
    return {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}


def password_free_session(email: str) -> dict[str, Any] | None:
    """A first-step session (aal1) for the code-only sign-in, made on the server with the service key
    (a magic link that is never sent anywhere). It stays on the server: only the session that the
    authenticator code verifies goes to the browser."""
    try:
        link = httpx.post(
            _auth_url("/admin/generate_link"),
            headers=_admin_headers(),
            json={"type": "magiclink", "email": email},
            timeout=15.0,
        )
        if link.status_code not in (200, 201):
            return None
        body = link.json()
        token_hash = body.get("hashed_token") or (body.get("properties") or {}).get("hashed_token")
        if not token_hash:
            return None
        verified = httpx.post(
            _auth_url("/verify"),
            headers=_headers(""),
            json={"type": "magiclink", "token_hash": token_hash},
            timeout=15.0,
        )
    except httpx.HTTPError:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Sign-in is not reachable right now. Please try again.")
    if verified.status_code != 200:
        return None
    return verified.json()


def end_session(access_token: str) -> None:
    try:
        _call("POST", "/logout?scope=local", access_token, {})
    except HTTPException:
        pass


def verify(access_token: str, factor_id: str, code: str) -> dict[str, Any] | None:
    """The code-verified session, or None when the code is wrong."""
    challenge = _call("POST", f"/factors/{factor_id}/challenge", access_token, {})
    if challenge.status_code not in (200, 201):
        raise _fail(challenge, "check the code")
    response = _call(
        "POST",
        f"/factors/{factor_id}/verify",
        access_token,
        {"challenge_id": challenge.json().get("id"), "code": code},
    )
    if response.status_code != 200:
        return None
    return response.json()
