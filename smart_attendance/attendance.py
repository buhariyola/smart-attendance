"""Attendance rules. Scan checks run in the order the specification requires."""
from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Sequence

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .audit import write_audit
from .face import DEFAULT_THRESHOLD, FaceEngine, FaceError, best_match, cosine_similarity, is_match
from .models import AttendanceRecord, ClassSession, Enrolment, Student, utcnow
from .qr import QRTokenError, verify_qr

MAX_FACE_ATTEMPTS = 3


class Check(str, Enum):
    PROCEED = "proceed"
    REJECTED = "rejected"
    DUPLICATE = "duplicate"


@dataclass(frozen=True)
class ScanResult:
    check: Check
    reason: str | None = None
    student_id: int | None = None


def _reject(db: Session, session_row: ClassSession, reason: str, actor_id: int | None,
            ip: str | None, student_id: int | None = None) -> ScanResult:
    write_audit(db, action="attendance.scan_rejected", user_id=actor_id,
                target_type="class_session", target_id=session_row.id, ip_address=ip,
                details={"reason": reason, "student_id": student_id})
    db.commit()
    return ScanResult(Check.REJECTED, reason, student_id)


def check_scan(db: Session, session_row: ClassSession, token: str, qr_key: bytes, *,
               actor_id: int | None = None, ip: str | None = None) -> ScanResult:
    """Check 1: signature and active student. Check 2: enrolment. Check 3: no duplicate."""
    if session_row.status != "open":
        return _reject(db, session_row, "session_closed", actor_id, ip)

    try:
        claim = verify_qr(token, qr_key)
    except QRTokenError:
        return _reject(db, session_row, "invalid_qr", actor_id, ip)
    student = db.get(Student, claim.student_id)
    if student is None or not student.user.is_active:
        return _reject(db, session_row, "invalid_qr", actor_id, ip)
    if student.qr_version != claim.qr_version:
        return _reject(db, session_row, "qr_revoked", actor_id, ip, student.id)

    enrolled = db.scalar(select(Enrolment.id).where(
        Enrolment.student_id == student.id, Enrolment.course_id == session_row.course_id))
    if enrolled is None:
        return _reject(db, session_row, "not_enrolled", actor_id, ip, student.id)

    existing = db.scalar(select(AttendanceRecord.id).where(
        AttendanceRecord.session_id == session_row.id,
        AttendanceRecord.student_id == student.id))
    if existing is not None:
        return ScanResult(Check.DUPLICATE, "duplicate", student.id)
    return ScanResult(Check.PROCEED, None, student.id)


def _save(db: Session, session_row: ClassSession, student_id: int, *, method: str,
          status: str, note: str | None, actor_id: int | None, ip: str | None) -> str:
    """Persist one record. The unique constraint is the final guard against double marking."""
    record = AttendanceRecord(session_id=session_row.id, student_id=student_id,
                              marked_at=utcnow(), method=method, status=status,
                              review_note=note)
    db.add(record)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        return "duplicate"
    write_audit(db, action="attendance.recorded", user_id=actor_id,
                target_type="attendance", target_id=record.id, ip_address=ip,
                details={"status": status, "method": method, "student_id": student_id,
                         "session_id": session_row.id})
    db.commit()
    return status


def mark_qr_only(db: Session, session_row: ClassSession, student_id: int, *,
                 actor_id: int | None = None, ip: str | None = None) -> str:
    """QR-only mode: the code alone is accepted, but the record is always flagged for review."""
    return _save(db, session_row, student_id, method="qr", status="flagged",
                 note="recorded in QR-only mode; face not verified",
                 actor_id=actor_id, ip=ip)


def face_attempt(db: Session, session_row: ClassSession, student_id: int, image: bytes, *,
                 engine: FaceEngine, templates: Sequence[Sequence[float]], attempt_no: int,
                 threshold: float = DEFAULT_THRESHOLD, actor_id: int | None = None,
                 ip: str | None = None) -> str:
    """Verified mode, after a passed scan. Returns verified, retry, flagged, or duplicate."""
    if not 1 <= attempt_no <= MAX_FACE_ATTEMPTS:
        raise ValueError("attempt_no must be between 1 and MAX_FACE_ATTEMPTS")

    def finish(status: str, note: str | None) -> str:
        return _save(db, session_row, student_id, method="both", status=status,
                     note=note, actor_id=actor_id, ip=ip)

    try:
        probe = engine.analyse(image)
    except FaceError as err:
        if err.code == "liveness_failed":
            return finish("flagged", "failed liveness check")
        if attempt_no < MAX_FACE_ATTEMPTS:
            return "retry"
        return finish("flagged", f"face capture failed: {err.code}")

    score = max((cosine_similarity(probe, t) for t in templates), default=0.0)
    if is_match(score, threshold):
        return finish("verified", None)
    if attempt_no < MAX_FACE_ATTEMPTS:
        return "retry"
    return finish("flagged", f"face did not match after {MAX_FACE_ATTEMPTS} attempts")


def face_only_attempt(db: Session, session_row: ClassSession, image: bytes, *,
                      engine: FaceEngine, candidates: Sequence[tuple[int, Sequence[float]]],
                      threshold: float = DEFAULT_THRESHOLD, actor_id: int | None = None,
                      ip: str | None = None) -> str:
    """Face-only mode. `candidates` must be the enrolled students of this course only."""
    try:
        probe = engine.analyse(image)
    except FaceError:
        return "no_match"
    student_id = best_match(probe, candidates, threshold)
    if student_id is None:
        return "no_match"
    if db.scalar(select(AttendanceRecord.id).where(
            AttendanceRecord.session_id == session_row.id,
            AttendanceRecord.student_id == student_id)) is not None:
        return "duplicate"
    return _save(db, session_row, student_id, method="face", status="verified",
                 note=None, actor_id=actor_id, ip=ip)
