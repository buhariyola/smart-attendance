"""Audit writer. The log is append-only: updates and deletes raise at the ORM layer."""
from __future__ import annotations

from typing import Any

from sqlalchemy import event
from sqlalchemy.orm import Session

from .models import AuditLog


def write_audit(db: Session, *, action: str, user_id: int | None = None,
                target_type: str | None = None, target_id: str | int | None = None,
                ip_address: str | None = None, details: dict[str, Any] | None = None) -> AuditLog:
    entry = AuditLog(user_id=user_id, action=action, target_type=target_type,
                     target_id=None if target_id is None else str(target_id),
                     ip_address=ip_address, details=details)
    db.add(entry)
    return entry


def _append_only(mapper, connection, target) -> None:  # noqa: ARG001
    raise RuntimeError("audit records are append-only")


event.listen(AuditLog, "before_update", _append_only)
event.listen(AuditLog, "before_delete", _append_only)
