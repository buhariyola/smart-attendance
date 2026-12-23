"""Signed QR tokens. The payload holds only internal ids, never the registration number."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
from dataclasses import dataclass


class QRTokenError(ValueError):
    """Raised for any token that is malformed, altered, or signed with the wrong key."""


@dataclass(frozen=True)
class QRClaim:
    student_id: int
    qr_version: int


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def issue_qr(student_id: int, qr_version: int, key: bytes) -> str:
    payload = json.dumps({"s": student_id, "v": qr_version},
                         separators=(",", ":"), sort_keys=True).encode()
    signature = hmac.new(key, payload, hashlib.sha256).digest()
    return f"{_b64encode(payload)}.{_b64encode(signature)}"


def verify_qr(token: str, key: bytes) -> QRClaim:
    """Check the HMAC before trusting any field, then validate the payload shape."""
    parts = token.split(".")
    if len(parts) != 2:
        raise QRTokenError("malformed token")
    try:
        payload, signature = _b64decode(parts[0]), _b64decode(parts[1])
    except ValueError as exc:
        raise QRTokenError("malformed token") from exc
    expected = hmac.new(key, payload, hashlib.sha256).digest()
    if not hmac.compare_digest(expected, signature):
        raise QRTokenError("bad signature")
    try:
        data = json.loads(payload)
    except ValueError as exc:
        raise QRTokenError("malformed payload") from exc
    student_id, qr_version = data.get("s"), data.get("v")
    if not all(isinstance(x, int) and not isinstance(x, bool) for x in (student_id, qr_version)):
        raise QRTokenError("malformed payload")
    return QRClaim(student_id=student_id, qr_version=qr_version)


def qr_key_from_env(value: str | None) -> bytes:
    """Refuse to start with a missing or weak signing key."""
    if not value:
        raise RuntimeError("QR_SIGNING_KEY is not set")
    key = value.encode("utf-8")
    if len(key) < 32:
        raise RuntimeError("QR_SIGNING_KEY must be at least 32 bytes")
    return key
