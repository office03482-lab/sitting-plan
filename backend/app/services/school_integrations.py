"""External exam connections of a school (Question Bank, Exam Test).

Only the platform admin changes them. A connection works only when it is switched on here
AND the other app accepts the key (the other app has its own On/Off switch). The key is kept
encrypted; it is never sent back to any screen, only its last four characters.
"""

from __future__ import annotations

import base64
import hashlib
import ipaddress
import logging
import socket
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException

from app.config import settings
from app.services.supabase_admin import get_supabase_admin_client

logger = logging.getLogger(__name__)

TABLE = "school_integrations"
PROVIDERS: dict[str, dict[str, str]] = {
    "question_bank": {
        "name": "Master Question Bank",
        # A cheap call that needs a valid key with taxonomy:read.
        "check_path": "/api/v1/subjects",
        "key_header": "x-api-key",
    },
    "exam_test": {
        "name": "Exam Test",
        "check_path": "/integrations/sitting-plan/status",
        "key_header": "X-Integration-Key",
    },
}
# Render's free plan can take close to a minute to wake a sleeping app.
CHECK_TIMEOUT_SECONDS = 75.0


def _client():
    return get_supabase_admin_client()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _fernet() -> Fernet:
    secret = (settings.integration_secret_key or settings.jwt_secret or "").encode("utf-8")
    if not secret:
        raise HTTPException(status_code=500, detail="The server has no secret to protect app keys.")
    key = base64.urlsafe_b64encode(hashlib.sha256(b"school-integrations:" + secret).digest())
    return Fernet(key)


def encrypt_key(plain: str) -> str:
    return _fernet().encrypt(plain.encode("utf-8")).decode("ascii")


def decrypt_key(token: str | None) -> str | None:
    if not token:
        return None
    try:
        return _fernet().decrypt(token.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError):
        return None


def _check_provider(provider: str) -> str:
    key = str(provider or "").strip().lower()
    if key not in PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown connection.")
    return key


def _private_host(host: str) -> bool:
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(host, None)}
    except OSError:
        return True
    for address in addresses:
        ip = ipaddress.ip_address(address.split("%")[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return True
    return False


def clean_base_url(value: str | None) -> str | None:
    """https link of the other app; http only for a local copy on this computer."""
    text = str(value or "").strip().rstrip("/")
    if not text:
        return None
    if "://" not in text:
        text = f"https://{text}"
    parsed = urlparse(text)
    try:
        parsed.port  # "javascript:alert(1)" became host "javascript" with port "alert(1)"
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Enter the app link as https://...") from exc
    host = (parsed.hostname or "").lower()
    local = host in {"localhost", "127.0.0.1", "::1"}
    if parsed.scheme not in {"http", "https"} or not host:
        raise HTTPException(status_code=400, detail="Enter the app link as https://...")
    if parsed.scheme == "http" and not local:
        raise HTTPException(status_code=400, detail="The app link must start with https://")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise HTTPException(status_code=400, detail="Enter only the app link, without a login, ? or #.")
    # On the live server the other app must be on the internet, never this server's own
    # network (loopback, private, link-local, metadata addresses).
    if settings.is_production and _private_host(host):
        raise HTTPException(status_code=400, detail="The app link must be a public internet address.")
    path = parsed.path.rstrip("/")
    return f"{parsed.scheme}://{parsed.netloc}{path}"


def _ensure_school(school_id: str) -> None:
    rows = list(_client().table("schools").select("id").eq("id", school_id).limit(1).execute().data or [])
    if not rows:
        raise HTTPException(status_code=404, detail="School not found.")


def _rows_for_school(school_id: str) -> dict[str, dict[str, Any]]:
    rows = list(_client().table(TABLE).select("*").eq("school_id", school_id).execute().data or [])
    return {str(row.get("provider")): dict(row) for row in rows}


def _public_view(provider: str, row: dict[str, Any] | None) -> dict[str, Any]:
    row = row or {}
    return {
        "provider": provider,
        "name": PROVIDERS[provider]["name"],
        "enabled": bool(row.get("enabled")),
        "base_url": row.get("base_url") or None,
        "has_key": bool(row.get("api_key_encrypted")),
        "key_hint": row.get("api_key_hint") or None,
        "last_checked_at": row.get("last_checked_at"),
        "last_check_ok": row.get("last_check_ok"),
        "last_check_message": row.get("last_check_message"),
        "updated_at": row.get("updated_at"),
    }


def list_integrations(school_id: str) -> list[dict[str, Any]]:
    _ensure_school(school_id)
    rows = _rows_for_school(school_id)
    return [_public_view(provider, rows.get(provider)) for provider in PROVIDERS]


def _record_audit(school_id: str, actor_profile_id: str | None, action: str, payload: dict[str, Any]) -> None:
    try:
        _client().table("audit_logs").insert(
            {
                "school_id": school_id,
                "profile_id": actor_profile_id,
                "action": action,
                "module_key": "platform",
                "entity_table": TABLE,
                "payload": payload,
            }
        ).execute()
    except Exception:
        pass


def update_integration(
    school_id: str,
    provider: str,
    payload: dict[str, Any],
    actor_profile_id: str | None,
) -> dict[str, Any]:
    """payload: enabled?, base_url?, api_key? (new key), clear_key? Missing fields stay as saved."""
    provider = _check_provider(provider)
    _ensure_school(school_id)
    existing = _rows_for_school(school_id).get(provider)
    changes: dict[str, Any] = {}
    changed_fields: list[str] = []

    if "base_url" in payload and payload["base_url"] is not None:
        changes["base_url"] = clean_base_url(payload["base_url"])
        changed_fields.append("base_url")
    new_key = str(payload.get("api_key") or "").strip()
    if new_key:
        if len(new_key) < 12 or len(new_key) > 500 or any(ch.isspace() for ch in new_key):
            raise HTTPException(status_code=400, detail="This key does not look right. Copy it again from the other app.")
        changes["api_key_encrypted"] = encrypt_key(new_key)
        changes["api_key_hint"] = new_key[-4:]
        changed_fields.append("api_key")
    elif payload.get("clear_key"):
        changes["api_key_encrypted"] = None
        changes["api_key_hint"] = None
        changed_fields.append("api_key_removed")
    if any(field in changed_fields for field in ("base_url", "api_key", "api_key_removed")):
        # The old check said nothing about the new link or key.
        changes.update({"last_checked_at": None, "last_check_ok": None, "last_check_message": None})

    if payload.get("enabled") is not None:
        changes["enabled"] = bool(payload["enabled"])
        changed_fields.append("enabled")

    merged = {**(existing or {}), **changes}
    if merged.get("enabled") and not (merged.get("base_url") and merged.get("api_key_encrypted")):
        raise HTTPException(status_code=400, detail="Save the app link and key before switching the connection on.")
    if not changes:
        return _public_view(provider, existing)

    changes["updated_by"] = actor_profile_id
    changes["updated_at"] = _now()
    if existing:
        _client().table(TABLE).update(changes).eq("school_id", school_id).eq("provider", provider).execute()
    else:
        _client().table(TABLE).insert({"school_id": school_id, "provider": provider, **changes}).execute()
    # The key itself never goes into the audit log.
    _record_audit(
        school_id,
        actor_profile_id,
        "school.integration.updated",
        {"provider": provider, "fields": changed_fields, "enabled": bool(merged.get("enabled"))},
    )
    return _public_view(provider, _rows_for_school(school_id).get(provider))


def _check_message(provider: str, status_code: int) -> tuple[bool, str]:
    name = PROVIDERS[provider]["name"]
    if 200 <= status_code < 300:
        return True, f"Connected to {name}."
    if status_code == 401:
        return False, f"{name} did not accept the key. It may be wrong, or {name} has switched this connection off."
    if status_code == 403:
        return False, f"{name} has switched this connection off, or the key is not allowed to do this."
    if status_code == 404:
        if provider == "exam_test":
            return False, "Exam Test answered, but it does not have the Sitting Plan connection yet. Update the Exam Test app first."
        return False, f"{name} answered, but this link is not its API. Check the app link."
    if status_code == 429:
        return False, f"{name} says too many requests. Try again in a minute."
    return False, f"{name} answered with an error ({status_code}). Try again later."


def check_connection(school_id: str, provider: str) -> dict[str, Any]:
    """Call the other app with the saved link and key and remember the answer."""
    provider = _check_provider(provider)
    _ensure_school(school_id)
    row = _rows_for_school(school_id).get(provider)
    if not row or not row.get("base_url") or not row.get("api_key_encrypted"):
        raise HTTPException(status_code=400, detail="Save the app link and key first.")
    key = decrypt_key(row.get("api_key_encrypted"))
    if not key:
        ok, message = False, "The saved key can no longer be read (the server secret changed). Save the key again."
    else:
        spec = PROVIDERS[provider]
        try:
            response = httpx.get(
                f"{row['base_url']}{spec['check_path']}",
                headers={spec["key_header"]: key, "Accept": "application/json"},
                timeout=CHECK_TIMEOUT_SECONDS,
                follow_redirects=False,
            )
            ok, message = _check_message(provider, response.status_code)
            # A website answers every path with its page (200, HTML): that is not the API.
            if ok and "json" not in response.headers.get("content-type", "").lower():
                ok, message = False, (
                    f"This link opens the {spec['name']} website, not its server (API). "
                    "Use the backend link (the Render service that runs the server)."
                )
        except httpx.TimeoutException:
            ok, message = False, f"{spec['name']} did not answer in time. It may be waking up; try again."
        except httpx.HTTPError:
            ok, message = False, f"Could not reach {spec['name']}. Check the app link."
    _client().table(TABLE).update(
        {"last_checked_at": _now(), "last_check_ok": ok, "last_check_message": message}
    ).eq("school_id", school_id).eq("provider", provider).execute()
    return _public_view(provider, _rows_for_school(school_id).get(provider))


def active_connection(school_id: str, provider: str) -> dict[str, Any] | None:
    """Link and key of a switched-on connection, for the import and sync work (later phases)."""
    provider = _check_provider(provider)
    row = _rows_for_school(school_id).get(provider)
    if not row or not row.get("enabled") or not row.get("base_url"):
        return None
    key = decrypt_key(row.get("api_key_encrypted"))
    if not key:
        if row.get("api_key_encrypted"):
            # Saved on a server with another INTEGRATION_SECRET_KEY / JWT_SECRET: the
            # connection then works as switched off here. (The key itself is never logged.)
            logger.warning("integrations.key_unreadable school_id=%s provider=%s", school_id, provider)
        return None
    return {"base_url": row["base_url"], "api_key": key, "settings": row.get("settings") or {}}
