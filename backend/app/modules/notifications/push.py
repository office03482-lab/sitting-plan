"""Web Push delivery: VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291/8188).

Implemented with the ``cryptography`` and ``httpx`` packages that the backend already
depends on, so no new dependency is needed. Private keys never leave the backend and are
never logged.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import time
from dataclasses import dataclass
from typing import Any, Mapping
from urllib.parse import urlparse

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.modules.notifications import config as cfg
from app.modules.notifications import repository, rules

logger = logging.getLogger(__name__)

_VAPID_TOKEN_LIFETIME_SECONDS = 12 * 3600


@dataclass(frozen=True)
class VapidKeys:
    public_key: str
    private_key: str
    subject: str


@dataclass(frozen=True)
class PushResult:
    ok: bool
    status_code: int | None = None
    error: str = ""
    gone: bool = False


def _valid_subject(subject: str) -> bool:
    value = str(subject or "").strip()
    if not value or len(value) > 300:
        return False
    return value.startswith("mailto:") or value.startswith("https://")


def generate_vapid_keys() -> tuple[str, str]:
    """Return (public key base64url, private key PEM)."""
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_bytes = private_key.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    private_pem = private_key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode("ascii")
    return rules.b64url_encode(public_bytes), private_pem


def _load_private_key(stored: str) -> ec.EllipticCurvePrivateKey:
    raw = str(stored or "").strip()
    if "BEGIN" in raw:
        key = serialization.load_pem_private_key(raw.encode("utf-8"), password=None)
    else:
        scalar = int.from_bytes(rules.b64url_decode(raw), "big")
        key = ec.derive_private_key(scalar, ec.SECP256R1())
    if not isinstance(key, ec.EllipticCurvePrivateKey):
        raise ValueError("VAPID private key is not an EC key")
    return key


def env_vapid_keys() -> VapidKeys | None:
    """Optional environment override. Raises ValueError when only part of it is set or invalid."""
    public_key = cfg.read_env_value("NOTIFICATION_VAPID_PUBLIC_KEY")
    private_key = cfg.read_env_value("NOTIFICATION_VAPID_PRIVATE_KEY")
    if not public_key and not private_key:
        return None
    if not public_key or not private_key:
        raise ValueError("Both NOTIFICATION_VAPID_PUBLIC_KEY and NOTIFICATION_VAPID_PRIVATE_KEY are required")
    if len(rules.b64url_decode(public_key)) != 65:
        raise ValueError("Invalid NOTIFICATION_VAPID_PUBLIC_KEY")
    _load_private_key(private_key)
    subject = cfg.read_env_value("NOTIFICATION_VAPID_SUBJECT") or cfg.DEFAULT_VAPID_SUBJECT
    if not _valid_subject(subject):
        raise ValueError("Invalid NOTIFICATION_VAPID_SUBJECT")
    return VapidKeys(public_key=public_key, private_key=private_key, subject=subject)


def load_or_create_vapid(client: Any) -> VapidKeys:
    """Environment keys first, then the single database row (generated once)."""
    try:
        env_keys = env_vapid_keys()
    except ValueError:
        logger.warning("notifications.vapid_env_invalid")
        env_keys = None
    if env_keys:
        return env_keys

    row = repository.get_push_settings(client)
    if row and row.get("public_key") and row.get("private_key"):
        return VapidKeys(
            public_key=str(row["public_key"]),
            private_key=str(row["private_key"]),
            subject=str(row.get("subject") or cfg.DEFAULT_VAPID_SUBJECT),
        )

    public_key, private_pem = generate_vapid_keys()
    subject = cfg.read_env_value("NOTIFICATION_VAPID_SUBJECT") or cfg.DEFAULT_VAPID_SUBJECT
    if not _valid_subject(subject):
        subject = cfg.DEFAULT_VAPID_SUBJECT
    try:
        repository.insert_push_settings(
            client,
            {
                "id": "default",
                "public_key": public_key,
                "private_key": private_pem,
                "subject": subject,
            },
        )
    except Exception:
        row = repository.get_push_settings(client)
        if row and row.get("public_key") and row.get("private_key"):
            return VapidKeys(
                public_key=str(row["public_key"]),
                private_key=str(row["private_key"]),
                subject=str(row.get("subject") or cfg.DEFAULT_VAPID_SUBJECT),
            )
        raise
    return VapidKeys(public_key=public_key, private_key=private_pem, subject=subject)


def build_vapid_authorization(
    endpoint: str,
    *,
    keys: VapidKeys,
    now: float | None = None,
) -> str:
    if not _valid_subject(keys.subject):
        raise ValueError("Invalid VAPID subject")
    parsed = urlparse(endpoint)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError("Invalid push endpoint")
    audience = f"{parsed.scheme}://{parsed.netloc}"
    header = {"typ": "JWT", "alg": "ES256"}
    claims = {
        "aud": audience,
        "exp": int(now if now is not None else time.time()) + _VAPID_TOKEN_LIFETIME_SECONDS,
        "sub": keys.subject,
    }
    header_part = rules.b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    claims_part = rules.b64url_encode(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_part}.{claims_part}".encode("ascii")
    private_key = _load_private_key(keys.private_key)
    der_signature = private_key.sign(signing_input, ec.ECDSA(hashes.SHA256()))
    r_value, s_value = decode_dss_signature(der_signature)
    raw_signature = r_value.to_bytes(32, "big") + s_value.to_bytes(32, "big")
    token = f"{header_part}.{claims_part}.{rules.b64url_encode(raw_signature)}"
    return f"vapid t={token}, k={keys.public_key}"


def _hkdf_extract(salt: bytes, ikm: bytes) -> bytes:
    return hmac.new(salt, ikm, hashlib.sha256).digest()


def _hkdf_expand(prk: bytes, info: bytes, length: int) -> bytes:
    output = b""
    block = b""
    counter = 1
    while len(output) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        output += block
        counter += 1
    return output[:length]


def encrypt_payload(plaintext: bytes, p256dh: str, auth_secret: str) -> bytes:
    """Encrypt a push message body for one subscription (single aes128gcm record)."""
    ua_public_bytes = rules.b64url_decode(p256dh)
    auth_bytes = rules.b64url_decode(auth_secret)
    if len(ua_public_bytes) != 65 or ua_public_bytes[0] != 0x04:
        raise ValueError("Invalid subscriber public key")
    if len(auth_bytes) != 16:
        raise ValueError("Invalid subscriber auth secret")
    if len(plaintext) + 18 > cfg.PUSH_RECORD_SIZE:
        raise ValueError("Push payload is too large")

    ua_public_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public_bytes)
    ephemeral_private = ec.generate_private_key(ec.SECP256R1())
    ephemeral_public_bytes = ephemeral_private.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    shared_secret = ephemeral_private.exchange(ec.ECDH(), ua_public_key)
    key_info = b"WebPush: info\x00" + ua_public_bytes + ephemeral_public_bytes
    ikm = _hkdf_expand(_hkdf_extract(auth_bytes, shared_secret), key_info, 32)

    salt = os.urandom(16)
    prk = _hkdf_extract(salt, ikm)
    content_key = _hkdf_expand(prk, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf_expand(prk, b"Content-Encoding: nonce\x00", 12)

    ciphertext = AESGCM(content_key).encrypt(nonce, plaintext + b"\x02", None)
    record_size = cfg.PUSH_RECORD_SIZE
    header = (
        salt
        + record_size.to_bytes(4, "big")
        + bytes([len(ephemeral_public_bytes)])
        + ephemeral_public_bytes
    )
    return header + ciphertext


class PushGateway:
    """Sends one encrypted push message through the browser's push service."""

    def __init__(self, timeout: float = 10.0):
        self.timeout = timeout

    def send(
        self,
        subscription: Mapping[str, Any],
        payload: Mapping[str, Any],
        *,
        urgency: str = "normal",
        ttl: int = cfg.PUSH_TTL_SECONDS,
        keys: VapidKeys,
    ) -> PushResult:
        endpoint = str(subscription.get("endpoint") or "")
        body = json.dumps(dict(payload), separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        encrypted = encrypt_payload(
            body,
            str(subscription.get("p256dh") or ""),
            str(subscription.get("auth") or ""),
        )
        headers = {
            "Authorization": build_vapid_authorization(endpoint, keys=keys),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            "TTL": str(int(ttl)),
            "Urgency": urgency if urgency in ("very-low", "low", "normal", "high") else "normal",
        }
        try:
            with httpx.Client(timeout=self.timeout, follow_redirects=False) as client:
                response = client.post(endpoint, content=encrypted, headers=headers)
        except httpx.HTTPError as exc:
            return PushResult(ok=False, status_code=None, error=f"Push transport error: {type(exc).__name__}", gone=False)
        if 200 <= response.status_code < 300:
            return PushResult(ok=True, status_code=response.status_code)
        gone = response.status_code in (404, 410)
        return PushResult(
            ok=False,
            status_code=response.status_code,
            error=f"Push service returned HTTP {response.status_code}",
            gone=gone,
        )
