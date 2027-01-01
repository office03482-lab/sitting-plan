"""Notifications: Web Push encryption (RFC 8291/8188) and VAPID (RFC 8292) round trips."""

import base64
import json
import os
from urllib.parse import urlparse

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.modules.notifications import push, rules


def _subscriber():
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_raw = private_key.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    auth = os.urandom(16)
    return private_key, public_raw, rules.b64url_encode(public_raw), auth, rules.b64url_encode(auth)


def _decrypt(body: bytes, subscriber_private, subscriber_public_raw: bytes, auth: bytes) -> bytes:
    salt = body[:16]
    record_size = int.from_bytes(body[16:20], "big")
    assert record_size == 4096
    id_len = body[20]
    assert id_len == 65
    ephemeral_public_raw = body[21 : 21 + id_len]
    ciphertext = body[21 + id_len :]
    ephemeral_public = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ephemeral_public_raw)
    shared = subscriber_private.exchange(ec.ECDH(), ephemeral_public)
    key_info = b"WebPush: info\x00" + subscriber_public_raw + ephemeral_public_raw
    ikm = push._hkdf_expand(push._hkdf_extract(auth, shared), key_info, 32)
    prk = push._hkdf_extract(salt, ikm)
    content_key = push._hkdf_expand(prk, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = push._hkdf_expand(prk, b"Content-Encoding: nonce\x00", 12)
    return AESGCM(content_key).decrypt(nonce, ciphertext, None)


def test_encrypt_payload_round_trip():
    private_key, public_raw, p256dh, auth, auth_b64 = _subscriber()
    plaintext = json.dumps({"title": "Fee due", "body": "Pay by Friday"}).encode("utf-8")
    encrypted = push.encrypt_payload(plaintext, p256dh, auth_b64)
    assert encrypted != plaintext
    decrypted = _decrypt(encrypted, private_key, public_raw, auth)
    assert decrypted.endswith(b"\x02")
    assert decrypted[:-1] == plaintext
    # Salt and ephemeral key are fresh for every message.
    second = push.encrypt_payload(plaintext, p256dh, auth_b64)
    assert second != encrypted


def test_encrypt_payload_rejects_bad_keys_and_oversized_payload():
    _, _, p256dh, _, auth_b64 = _subscriber()
    with pytest.raises(ValueError):
        push.encrypt_payload(b"hi", rules.b64url_encode(b"\x04" + b"\x00" * 63), auth_b64)
    with pytest.raises(ValueError):
        push.encrypt_payload(b"hi", p256dh, rules.b64url_encode(b"\x00" * 15))
    with pytest.raises(ValueError):
        push.encrypt_payload(b"x" * 5000, p256dh, auth_b64)


def test_generate_vapid_keys_and_authorization_header():
    public_key, private_pem = push.generate_vapid_keys()
    assert len(rules.b64url_decode(public_key)) == 65
    assert "BEGIN PRIVATE KEY" in private_pem
    keys = push.VapidKeys(public_key=public_key, private_key=private_pem, subject="mailto:ops@example.com")
    endpoint = "https://fcm.googleapis.com/fcm/send/abc123"
    now = 1_800_000_000
    header = push.build_vapid_authorization(endpoint, keys=keys, now=now)
    assert header.startswith("vapid t=")
    token_part, key_part = header[len("vapid ") :].split(", k=")
    token = token_part[len("t=") :]
    assert key_part == public_key

    header_part, claims_part, signature_part = token.split(".")
    jwt_header = json.loads(base64.urlsafe_b64decode(header_part + "=" * (-len(header_part) % 4)))
    claims = json.loads(base64.urlsafe_b64decode(claims_part + "=" * (-len(claims_part) % 4)))
    assert jwt_header == {"typ": "JWT", "alg": "ES256"}
    parsed = urlparse(endpoint)
    assert claims["aud"] == f"{parsed.scheme}://{parsed.netloc}"
    assert claims["sub"] == "mailto:ops@example.com"
    assert claims["exp"] == now + 12 * 3600

    raw_signature = base64.urlsafe_b64decode(signature_part + "=" * (-len(signature_part) % 4))
    assert len(raw_signature) == 64
    r_value = int.from_bytes(raw_signature[:32], "big")
    s_value = int.from_bytes(raw_signature[32:], "big")
    der_signature = encode_dss_signature(r_value, s_value)
    public_obj = ec.EllipticCurvePublicKey.from_encoded_point(
        ec.SECP256R1(),
        rules.b64url_decode(public_key),
    )
    public_obj.verify(der_signature, f"{header_part}.{claims_part}".encode("ascii"), ec.ECDSA(hashes.SHA256()))


def test_vapid_subject_and_endpoint_validation():
    public_key, private_pem = push.generate_vapid_keys()
    keys = push.VapidKeys(public_key=public_key, private_key=private_pem, subject="not-a-mailto")
    with pytest.raises(ValueError):
        push.build_vapid_authorization("https://fcm.googleapis.com/fcm/send/abc", keys=keys)
    good = push.VapidKeys(public_key=public_key, private_key=private_pem, subject="mailto:ops@example.com")
    with pytest.raises(ValueError):
        push.build_vapid_authorization("http://fcm.googleapis.com/fcm/send/abc", keys=good)


def test_push_gateway_uses_subscription_and_status_mapping(monkeypatch):
    public_key, private_pem = push.generate_vapid_keys()
    keys = push.VapidKeys(public_key=public_key, private_key=private_pem, subject="mailto:ops@example.com")
    _, _, p256dh, _, auth_b64 = _subscriber()
    subscription = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/abc",
        "p256dh": p256dh,
        "auth": auth_b64,
    }

    captured = {}

    class _Response:
        def __init__(self, status_code):
            self.status_code = status_code

    class _FakeHttpClient:
        def __init__(self, *args, **kwargs):
            captured["client_kwargs"] = kwargs

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, content=None, headers=None):
            captured["url"] = url
            captured["content"] = content
            captured["headers"] = headers
            return _Response(captured.get("status", 201))

    monkeypatch.setattr(push.httpx, "Client", _FakeHttpClient)
    gateway = push.PushGateway()
    result = gateway.send(subscription, {"title": "Hi", "body": "There"}, urgency="high", ttl=60, keys=keys)
    assert result.ok and result.status_code == 201 and not result.gone
    assert captured["url"] == subscription["endpoint"]
    assert captured["headers"]["Content-Encoding"] == "aes128gcm"
    assert captured["headers"]["Urgency"] == "high"
    assert captured["headers"]["TTL"] == "60"
    assert captured["headers"]["Authorization"].startswith("vapid t=")
    assert captured["content"] is not None

    captured["status"] = 410
    gone = gateway.send(subscription, {"title": "Hi"}, keys=keys)
    assert not gone.ok and gone.gone and gone.status_code == 410

    captured["status"] = 500
    failed = gateway.send(subscription, {"title": "Hi"}, keys=keys)
    assert not failed.ok and not failed.gone and failed.status_code == 500
