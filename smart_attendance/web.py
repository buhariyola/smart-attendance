"""Flask REST API under /api/v1. Identity and role are checked on the server; deny by default."""
from __future__ import annotations

import csv
import io
import os
import secrets
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from functools import wraps
from typing import Any, Callable

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from cryptography.fernet import Fernet
from flask import Blueprint, Flask, Response, current_app, g, jsonify, request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from sqlalchemy import create_engine, delete, func, select, update
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from werkzeug.exceptions import HTTPException

from . import attendance, audit
from .attendance import Check
from .face import FaceError, decrypt_embedding, encrypt_embedding
from .models import (AttendanceRecord, AuditLog, Base, ClassSession, Course, Enrolment,
                     FaceAttempt, FaceTemplate, Lecturer, Setting, Student, User, utcnow)
from .qr import issue_qr, qr_key_from_env
from .seed import DEMO_PASSWORD, ensure_login_student, seed_demo

API = "/api/v1"
ROLES = ("student", "lecturer", "administrator")
SESSION_MODES = ("verified", "qr_only", "face_only")
THRESHOLD_KEY = "attendance_threshold_percent"
DEFAULT_ATTENDANCE_THRESHOLD = 75
LOCK_THRESHOLD = 5
LOCK_WINDOW = timedelta(minutes=15)
LOCK_DURATION = timedelta(minutes=15)
IDLE_TIMEOUT = timedelta(minutes=30)
MAX_IMAGE_BYTES = 2 * 1024 * 1024
MIN_PASSWORD_LENGTH = 12
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
SCAN_REASONS = {
    "invalid_qr": "The QR code is not valid.",
    "qr_revoked": "This QR code was replaced. Ask the student for the new one.",
    "not_enrolled": "The student is not enrolled in this course.",
    "session_closed": "This session is closed.",
}

bp = Blueprint("api", __name__, url_prefix=API)
limiter = Limiter(key_func=get_remote_address)  # limits are set per route; storage set in create_app
_hasher = PasswordHasher()


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def fail(status: int, code: str, message: str) -> None:
    raise ApiError(status, code, message)


def _aware(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)  # SQLite drops tzinfo


def _iso(moment: datetime | None) -> str | None:
    return moment.isoformat() if moment else None


def _json() -> dict[str, Any]:
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        fail(400, "validation_error", "A JSON object body is required")
    return data


def _audit(action: str, target_type: str | None = None, target_id: Any = None,
           details: dict[str, Any] | None = None) -> None:
    audit.write_audit(g.db, action=action, user_id=g.user.id if g.user else None,
                      target_type=target_type, target_id=target_id,
                      ip_address=request.remote_addr, details=details)


def _deny(target_type: str, target_id: Any) -> None:
    _audit("access.denied", target_type, target_id, {"method": request.method, "path": request.path})
    g.db.commit()
    fail(403, "forbidden", "You do not have access to this resource")


def authorize(*roles: str, allow_pending_password: bool = False) -> Callable:
    """Deny by default: authenticated, correct role, and not blocked by a temporary password."""
    def decorator(view: Callable) -> Callable:
        @wraps(view)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            if g.user is None:
                fail(401, "unauthenticated", "Sign in required")
            if roles and g.user.role not in roles:
                _deny("endpoint", request.path)
            if g.user.must_change_password and not allow_pending_password:
                fail(403, "password_change_required", "Change your temporary password first")
            return view(*args, **kwargs)
        return wrapper
    return decorator


def _verify(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def get_threshold(db) -> int:
    row = db.get(Setting, THRESHOLD_KEY)
    return int(row.value) if row else DEFAULT_ATTENDANCE_THRESHOLD


def _user_dict(user: User) -> dict[str, Any]:
    return {"id": user.id, "role": user.role, "login_name": user.login_name,
            "full_name": user.full_name, "is_active": user.is_active,
            "must_change_password": user.must_change_password}


def _session_dict(sess: ClassSession) -> dict[str, Any]:
    return {"id": sess.id, "course_id": sess.course_id, "status": sess.status, "mode": sess.mode,
            "start_time": _iso(sess.start_time), "end_time": _iso(sess.end_time)}


def _owned_course(course_id: int) -> Course:
    course = g.db.get(Course, course_id)
    if course is None:
        fail(404, "not_found", "Course not found")
    if course.lecturer_id != g.user.id:
        _deny("course", course_id)
    return course


def _owned_session(session_id: int) -> ClassSession:
    sess = g.db.get(ClassSession, session_id)
    if sess is None:
        fail(404, "not_found", "Session not found")
    if g.db.get(Course, sess.course_id).lecturer_id != g.user.id:
        _deny("class_session", session_id)
    return sess


def _my_student() -> Student:
    student = g.db.scalar(select(Student).where(Student.user_id == g.user.id))
    if student is None:
        fail(404, "not_found", "No student record for this account")
    return student


def _set_access_cookie(resp, user: User) -> None:
    now = utcnow()
    token = jwt.encode({"sub": str(user.id), "role": user.role, "iat": now,
                        "exp": now + IDLE_TIMEOUT}, current_app.config["SECRET_KEY"], algorithm="HS256")
    resp.set_cookie("access_token", token, httponly=True, secure=current_app.config["COOKIE_SECURE"],
                    samesite="Strict", path="/")


# ---------- authentication ----------

@bp.post("/auth/login")
@limiter.limit("10 per minute")
def login():
    data = _json()
    login_name = str(data.get("login_name", "")).strip()
    password = str(data.get("password", ""))
    if not login_name or not password:
        fail(400, "validation_error", "login_name and password are required")
    user = g.db.scalar(select(User).where(User.login_name == login_name))
    now = utcnow()
    if user is not None and user.locked_until and _aware(user.locked_until) > now:
        g.user = user
        _audit("login.locked", "user", user.id)
        g.db.commit()
        fail(423, "account_locked", "Too many failed attempts. Try again later.")
    if user is None or not user.is_active or not _verify(user.password_hash, password):
        if user is not None:
            if user.last_failed_at and _aware(user.last_failed_at) < now - LOCK_WINDOW:
                user.failed_login_count = 0
            user.failed_login_count += 1
            user.last_failed_at = now
            if user.failed_login_count >= LOCK_THRESHOLD:
                user.locked_until = now + LOCK_DURATION
                user.failed_login_count = 0
        g.user = None
        audit.write_audit(g.db, action="login.failure", target_type="login",
                          ip_address=request.remote_addr, details={"login_name": login_name})
        g.db.commit()
        fail(401, "invalid_credentials", "Incorrect login name or password")

    user.failed_login_count, user.locked_until, user.last_failed_at = 0, None, None
    g.user = user
    _audit("login.success", "user", user.id)
    g.db.commit()
    from flask import make_response
    resp = make_response(jsonify(_user_dict(user)))
    _set_access_cookie(resp, user)
    resp.set_cookie("csrf_token", secrets.token_urlsafe(32), httponly=False,
                    secure=current_app.config["COOKIE_SECURE"], samesite="Strict", path="/")
    return resp


@bp.post("/auth/logout")
def logout():
    from flask import make_response
    if g.user is not None:
        _audit("logout", "user", g.user.id)
        g.db.commit()
    g.user = None
    resp = make_response(jsonify({"status": "signed_out"}))
    resp.delete_cookie("access_token", path="/")
    resp.delete_cookie("csrf_token", path="/")
    return resp


@bp.get("/auth/me")
@authorize(allow_pending_password=True)
def me():
    return jsonify(_user_dict(g.user))


@bp.post("/auth/change-password")
@authorize(allow_pending_password=True)
def change_password():
    data = _json()
    new_password = str(data.get("new_password", ""))
    if len(new_password) < MIN_PASSWORD_LENGTH:
        fail(422, "validation_error", f"Password must be at least {MIN_PASSWORD_LENGTH} characters")
    if not _verify(g.user.password_hash, str(data.get("current_password", ""))):
        _audit("password.change_failed", "user", g.user.id)
        g.db.commit()
        fail(401, "invalid_credentials", "Current password is incorrect")
    g.user.password_hash = _hasher.hash(new_password)
    g.user.must_change_password = False
    _audit("password.changed", "user", g.user.id)
    g.db.commit()
    return jsonify(_user_dict(g.user))


# ---------- student self-service ----------

@bp.get("/student/me/qr")
@authorize("student")
def student_qr():
    student = _my_student()
    token = issue_qr(student.id, student.qr_version, current_app.config["QR_KEY"])
    return jsonify({"token": token, "qr_version": student.qr_version})


@bp.get("/student/me/summary")
@authorize("student")
def student_summary():
    student = _my_student()
    threshold = get_threshold(g.db)
    courses = g.db.scalars(select(Course).join(Enrolment, Enrolment.course_id == Course.id)
                           .where(Enrolment.student_id == student.id).order_by(Course.code))
    rows = []
    for course in courses:
        held = g.db.scalar(select(func.count(ClassSession.id)).where(
            ClassSession.course_id == course.id, ClassSession.status.in_(["open", "closed"])))
        attended = g.db.scalar(select(func.count(AttendanceRecord.id)).join(
            ClassSession, AttendanceRecord.session_id == ClassSession.id).where(
            ClassSession.course_id == course.id, AttendanceRecord.student_id == student.id,
            AttendanceRecord.status == "verified"))
        pct = round(attended * 100 / held, 1) if held else None
        if pct is None:
            level = "none"
        elif pct < threshold:
            level = "alert"
        elif pct <= threshold + 5:
            level = "warning"
        else:
            level = "ok"
        rows.append({"course_id": course.id, "code": course.code, "title": course.title,
                     "held": held, "attended": attended, "percentage": pct, "level": level})
    return jsonify({"threshold": threshold, "courses": rows})


# ---------- lecturer: sessions and marking ----------

@bp.get("/lecturer/courses")
@authorize("lecturer")
def lecturer_courses():
    courses = g.db.scalars(select(Course).where(Course.lecturer_id == g.user.id).order_by(Course.code))
    return jsonify([{"id": c.id, "code": c.code, "title": c.title} for c in courses])


@bp.post("/courses/<int:course_id>/sessions")
@authorize("lecturer")
def open_session(course_id: int):
    _owned_course(course_id)
    mode = _json().get("mode", "verified")
    if mode not in SESSION_MODES:
        fail(422, "validation_error", "mode must be verified, qr_only or face_only")
    sess = ClassSession(course_id=course_id, status="open", mode=mode)
    g.db.add(sess)
    g.db.flush()
    _audit("session.opened", "class_session", sess.id, {"course_id": course_id, "mode": mode})
    g.db.commit()
    return jsonify(_session_dict(sess)), 201


@bp.post("/sessions/<int:session_id>/close")
@authorize("lecturer")
def close_session(session_id: int):
    sess = _owned_session(session_id)
    sess.status, sess.end_time = "closed", utcnow()
    _audit("session.closed", "class_session", sess.id)
    g.db.commit()
    return jsonify(_session_dict(sess))


@bp.get("/sessions/<int:session_id>/attendance")
@authorize("lecturer")
def live_attendance(session_id: int):
    _owned_session(session_id)
    rows = g.db.execute(select(AttendanceRecord, Student, User).join(
        Student, AttendanceRecord.student_id == Student.id).join(
        User, Student.user_id == User.id).where(AttendanceRecord.session_id == session_id)
        .order_by(AttendanceRecord.marked_at)).all()
    return jsonify([{"id": rec.id, "student_id": st.id, "name": user.full_name,
                     "registration_number": st.registration_number, "status": rec.status,
                     "method": rec.method, "marked_at": _iso(rec.marked_at),
                     "review_note": rec.review_note} for rec, st, user in rows])


def _student_brief(student_id: int) -> dict[str, Any]:
    student = g.db.get(Student, student_id)
    return {"student_id": student_id, "name": g.db.get(User, student.user_id).full_name}


@bp.post("/sessions/<int:session_id>/scan")
@authorize("lecturer")
def scan(session_id: int):
    sess = _owned_session(session_id)
    token = str(_json().get("token", ""))
    if sess.mode == "face_only":
        fail(409, "mode_mismatch", "This session uses face-only marking")
    result = attendance.check_scan(g.db, sess, token, current_app.config["QR_KEY"],
                                   actor_id=g.user.id, ip=request.remote_addr)
    if result.check is Check.REJECTED:
        fail(422, result.reason, SCAN_REASONS.get(result.reason, "Scan rejected"))
    if result.check is Check.DUPLICATE:
        fail(409, "duplicate", "This student is already recorded for this session")
    if g.db.scalar(select(FaceAttempt.id).where(FaceAttempt.session_id == sess.id,
                                                FaceAttempt.student_id == result.student_id)) is None:
        g.db.add(FaceAttempt(session_id=sess.id, student_id=result.student_id, attempts=0))
        g.db.commit()
    if sess.mode == "qr_only":
        outcome = attendance.mark_qr_only(g.db, sess, result.student_id,
                                          actor_id=g.user.id, ip=request.remote_addr)
        return jsonify({"status": outcome, "student": _student_brief(result.student_id)})
    return jsonify({"status": "proceed", "student": _student_brief(result.student_id)})


def _read_image() -> bytes:
    upload = request.files.get("image")
    if upload is None:
        fail(400, "validation_error", "An image file is required")
    data = upload.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        fail(413, "payload_too_large", "Image must be 2 MB or smaller")
    if not (data.startswith(b"\xff\xd8\xff") or data.startswith(b"\x89PNG\r\n\x1a\n")):
        fail(415, "unsupported_media_type", "Only JPEG or PNG images are accepted")
    return data


@bp.post("/sessions/<int:session_id>/face-check")
@authorize("lecturer")
@limiter.limit("30 per minute")
def face_check(session_id: int):
    sess = _owned_session(session_id)
    try:
        student_id = int(request.form.get("student_id", ""))
    except ValueError:
        fail(400, "validation_error", "student_id must be an integer")
    image = _read_image()  # any client-sent "attempt" field is ignored: counts live on the server
    engine = current_app.config["FACE_ENGINE"]
    if engine is None:
        fail(503, "face_engine_unavailable", "Face recognition is not configured on this server")
    if g.db.scalar(select(AttendanceRecord.id).where(AttendanceRecord.session_id == sess.id,
                                                     AttendanceRecord.student_id == student_id)) is not None:
        fail(409, "duplicate", "This student is already recorded for this session")
    counter = g.db.scalar(select(FaceAttempt).where(FaceAttempt.session_id == sess.id,
                                                    FaceAttempt.student_id == student_id))
    if counter is None:
        fail(409, "scan_required", "Scan the student's QR code first")
    # Atomic check-and-increment: concurrent requests cannot exceed the limit.
    updated = g.db.execute(update(FaceAttempt).where(
        FaceAttempt.id == counter.id, FaceAttempt.attempts < attendance.MAX_FACE_ATTEMPTS
    ).values(attempts=FaceAttempt.attempts + 1))
    if updated.rowcount != 1:
        g.db.rollback()
        fail(409, "attempts_exhausted", "No face attempts remain for this student")
    g.db.commit()
    g.db.refresh(counter)
    templates = [decrypt_embedding(t.embedding_encrypted, current_app.config["FERNET"])
                 for t in g.db.scalars(select(FaceTemplate).where(FaceTemplate.student_id == student_id))]
    outcome = attendance.face_attempt(g.db, sess, student_id, image, engine=engine,
                                      templates=templates, attempt_no=counter.attempts,
                                      actor_id=g.user.id, ip=request.remote_addr)
    return jsonify({"status": outcome, "attempts_used": counter.attempts,
                    "attempts_allowed": attendance.MAX_FACE_ATTEMPTS})


@bp.post("/attendance/<int:record_id>/review")
@authorize("lecturer")
def review_record(record_id: int):
    record = g.db.get(AttendanceRecord, record_id)
    if record is None:
        fail(404, "not_found", "Attendance record not found")
    _owned_session(record.session_id)
    data = _json()
    action = data.get("action")
    if action not in ("accept", "reject"):
        fail(422, "validation_error", "action must be accept or reject")
    if record.status != "flagged":
        fail(409, "not_flagged", "Only flagged records can be reviewed")
    record.status = "verified" if action == "accept" else "rejected"
    record.review_note = str(data.get("note", ""))[:500]
    record.reviewed_by = g.user.id
    _audit("attendance.reviewed", "attendance", record.id, {"action": action})
    g.db.commit()
    return jsonify({"id": record.id, "status": record.status, "review_note": record.review_note})


# ---------- administrator ----------

@bp.get("/admin/users")
@authorize("administrator")
def list_users():
    users = g.db.scalars(select(User).order_by(User.login_name))
    return jsonify([_user_dict(u) for u in users])


@bp.post("/admin/users")
@authorize("administrator")
def create_user():
    data = _json()
    role = data.get("role")
    login_name = str(data.get("login_name", "")).strip()
    full_name = str(data.get("full_name", "")).strip()
    if role not in ROLES or not login_name or not full_name:
        fail(422, "validation_error", "role, login_name and full_name are required")
    if g.db.scalar(select(User.id).where(User.login_name == login_name)) is not None:
        fail(409, "conflict", "That login name is already in use")
    temporary = secrets.token_urlsafe(12)
    user = User(role=role, login_name=login_name, full_name=full_name,
                email=data.get("email"), password_hash=_hasher.hash(temporary),
                must_change_password=True)
    g.db.add(user)
    g.db.flush()
    if role == "student":
        g.db.add(Student(user_id=user.id, registration_number=login_name))
    elif role == "lecturer":
        g.db.add(Lecturer(user_id=user.id, department=str(data.get("department", "Unassigned"))))
    _audit("user.created", "user", user.id, {"role": role})
    g.db.commit()
    return jsonify({"user": _user_dict(user), "temporary_password": temporary}), 201


@bp.post("/admin/users/<int:user_id>/deactivate")
@authorize("administrator")
def deactivate_user(user_id: int):
    user = g.db.get(User, user_id)
    if user is None:
        fail(404, "not_found", "User not found")
    user.is_active = False
    if user.role == "student":  # data retention: remove face templates for deactivated students
        student = g.db.scalar(select(Student).where(Student.user_id == user.id))
        if student is not None:
            for template in g.db.scalars(select(FaceTemplate).where(FaceTemplate.student_id == student.id)):
                g.db.delete(template)
    _audit("user.deactivated", "user", user.id)
    g.db.commit()
    return jsonify(_user_dict(user))


@bp.post("/admin/students/<int:student_id>/reissue-qr")
@authorize("administrator")
def reissue_qr(student_id: int):
    student = g.db.get(Student, student_id)
    if student is None:
        fail(404, "not_found", "Student not found")
    student.qr_version += 1  # invalidates every QR code issued before this
    _audit("qr.reissued", "student", student.id, {"qr_version": student.qr_version})
    g.db.commit()
    return jsonify({"student_id": student.id, "qr_version": student.qr_version})


@bp.get("/admin/settings/threshold")
@authorize("administrator")
def read_threshold():
    return jsonify({"threshold": get_threshold(g.db)})


@bp.patch("/admin/settings/threshold")
@authorize("administrator")
def write_threshold():
    value = _json().get("threshold")
    if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= 100:
        fail(422, "validation_error", "threshold must be a whole number from 1 to 100")
    row = g.db.get(Setting, THRESHOLD_KEY)
    if row is None:
        g.db.add(Setting(key=THRESHOLD_KEY, value=str(value)))
    else:
        row.value = str(value)
    _audit("settings.threshold_changed", "setting", THRESHOLD_KEY, {"value": value})
    g.db.commit()
    return jsonify({"threshold": value})


@bp.get("/admin/audit-log")
@authorize("administrator")
def audit_log():
    rows = g.db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(200))
    return jsonify([{"id": r.id, "user_id": r.user_id, "action": r.action,
                     "target_type": r.target_type, "target_id": r.target_id,
                     "ip_address": r.ip_address, "created_at": _iso(r.created_at),
                     "details": r.details} for r in rows])


# ---------- student consent and facial enrolment ----------

ENROL_MIN_IMAGES, ENROL_MAX_IMAGES = 3, 6


def _check_image(upload) -> bytes:
    if upload is None:
        fail(400, "validation_error", "An image file is required")
    data = upload.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        fail(413, "payload_too_large", "Image must be 2 MB or smaller")
    if not (data.startswith(b"\xff\xd8\xff") or data.startswith(b"\x89PNG\r\n\x1a\n")):
        fail(415, "unsupported_media_type", "Only JPEG or PNG images are accepted")
    return data


def _consent_active(student: Student) -> bool:
    return student.consent_given_at is not None and student.consent_withdrawn_at is None


@bp.get("/student/me/consent")
@authorize("student")
def consent_status():
    student = _my_student()
    return jsonify({"consent_active": _consent_active(student),
                    "consent_given_at": _iso(student.consent_given_at),
                    "consent_withdrawn_at": _iso(student.consent_withdrawn_at)})


@bp.post("/student/me/consent")
@authorize("student")
def set_consent():
    student = _my_student()
    agree = _json().get("agree")
    if not isinstance(agree, bool):
        fail(422, "validation_error", "agree must be true or false")
    if agree:
        student.consent_given_at, student.consent_withdrawn_at = utcnow(), None
        _audit("consent.given", "student", student.id)
    else:
        student.consent_withdrawn_at = utcnow()
        g.db.execute(delete(FaceTemplate).where(FaceTemplate.student_id == student.id))
        _audit("consent.withdrawn", "student", student.id)
    g.db.commit()
    return jsonify({"consent_active": _consent_active(student)})


@bp.post("/student/me/face-enrolment")
@authorize("student")
@limiter.limit("30 per minute")
def face_enrolment():
    student = _my_student()
    if not _consent_active(student):
        fail(403, "consent_required", "Give consent before enrolling your face")
    uploads = request.files.getlist("images")
    if not ENROL_MIN_IMAGES <= len(uploads) <= ENROL_MAX_IMAGES:
        fail(422, "validation_error", f"Capture between {ENROL_MIN_IMAGES} and {ENROL_MAX_IMAGES} images")
    engine = current_app.config["FACE_ENGINE"]
    if engine is None:
        fail(503, "face_engine_unavailable", "Face recognition is not configured on this server")
    vectors = []
    for upload in uploads:
        image = _check_image(upload)
        try:
            vectors.append(engine.analyse(image))
        except FaceError as err:
            fail(422, err.code, str(err))
    # Originals are never stored; only encrypted embeddings are kept, replacing any earlier set.
    g.db.execute(delete(FaceTemplate).where(FaceTemplate.student_id == student.id))
    for vector in vectors:
        g.db.add(FaceTemplate(student_id=student.id,
                              embedding_encrypted=encrypt_embedding(vector, current_app.config["FERNET"])))
    _audit("face.enrolled", "student", student.id, {"templates": len(vectors)})
    g.db.commit()
    return jsonify({"enrolled_templates": len(vectors)}), 201


@bp.get("/lecturer/sessions")
@authorize("lecturer")
def lecturer_sessions():
    rows = g.db.scalars(select(ClassSession).join(Course, ClassSession.course_id == Course.id)
                        .where(Course.lecturer_id == g.user.id)
                        .order_by(ClassSession.id.desc()).limit(50))
    return jsonify([_session_dict(s) for s in rows])


@bp.post("/sessions/<int:session_id>/face-only")
@authorize("lecturer")
@limiter.limit("30 per minute")
def face_only(session_id: int):
    sess = _owned_session(session_id)
    if sess.mode != "face_only":
        fail(409, "mode_mismatch", "This session does not use face-only marking")
    image = _check_image(request.files.get("image"))
    engine = current_app.config["FACE_ENGINE"]
    if engine is None:
        fail(503, "face_engine_unavailable", "Face recognition is not configured on this server")
    # Candidates are the enrolled students of THIS course only.
    rows = g.db.execute(select(Student.id, FaceTemplate.embedding_encrypted)
                        .join(Enrolment, Enrolment.student_id == Student.id)
                        .join(FaceTemplate, FaceTemplate.student_id == Student.id)
                        .where(Enrolment.course_id == sess.course_id)).all()
    candidates = [(sid, decrypt_embedding(blob, current_app.config["FERNET"])) for sid, blob in rows]
    outcome = attendance.face_only_attempt(g.db, sess, image, engine=engine, candidates=candidates,
                                           actor_id=g.user.id, ip=request.remote_addr)
    return jsonify({"status": outcome})


# ---------- administrator: account lifecycle and password reset ----------

@bp.post("/admin/users/<int:user_id>/reset-password")
@authorize("administrator")
def reset_password(user_id: int):
    user = g.db.get(User, user_id)
    if user is None:
        fail(404, "not_found", "User not found")
    temporary = secrets.token_urlsafe(12)
    user.password_hash = _hasher.hash(temporary)
    user.must_change_password = True
    user.failed_login_count, user.locked_until, user.last_failed_at = 0, None, None
    _audit("password.reset", "user", user.id)
    g.db.commit()
    return jsonify({"user": _user_dict(user), "temporary_password": temporary})


@bp.post("/admin/users/<int:user_id>/activate")
@authorize("administrator")
def activate_user(user_id: int):
    user = g.db.get(User, user_id)
    if user is None:
        fail(404, "not_found", "User not found")
    user.is_active = True
    _audit("user.activated", "user", user.id)
    g.db.commit()
    return jsonify(_user_dict(user))


# ---------- administrator: overview, courses and enrolments ----------

MAX_IMPORT_BYTES = 256 * 1024
MAX_IMPORT_ROWS = 2000


@bp.get("/admin/overview")
@authorize("administrator")
def admin_overview():
    by_role = dict(g.db.execute(select(User.role, func.count(User.id)).group_by(User.role)).all())
    return jsonify({
        "users": {"total": sum(by_role.values()), "student": by_role.get("student", 0),
                  "lecturer": by_role.get("lecturer", 0), "administrator": by_role.get("administrator", 0)},
        "courses": g.db.scalar(select(func.count(Course.id))),
        "open_sessions": g.db.scalar(select(func.count(ClassSession.id)).where(ClassSession.status == "open")),
    })


@bp.get("/admin/lecturers")
@authorize("administrator")
def list_lecturers():
    rows = g.db.scalars(select(User).join(Lecturer, Lecturer.user_id == User.id)
                        .where(User.is_active.is_(True)).order_by(User.full_name))
    return jsonify([{"id": u.id, "login_name": u.login_name, "full_name": u.full_name} for u in rows])


def _course_dict(course: Course, lecturer: User | None, enrolled: int) -> dict[str, Any]:
    return {"id": course.id, "code": course.code, "title": course.title, "lecturer_id": course.lecturer_id,
            "lecturer_name": lecturer.full_name if lecturer else None, "enrolled": enrolled}


@bp.get("/admin/courses")
@authorize("administrator")
def list_courses():
    rows = g.db.execute(select(Course, User).outerjoin(User, Course.lecturer_id == User.id)
                        .order_by(Course.code)).all()
    out = []
    for course, lecturer in rows:
        enrolled = g.db.scalar(select(func.count(Enrolment.id)).where(Enrolment.course_id == course.id))
        out.append(_course_dict(course, lecturer, enrolled))
    return jsonify(out)


@bp.post("/admin/courses")
@authorize("administrator")
def create_course():
    data = _json()
    code = str(data.get("code", "")).strip().upper()
    title = str(data.get("title", "")).strip()
    lecturer_login = str(data.get("lecturer_login_name", "")).strip()
    if not code or not title or not lecturer_login:
        fail(422, "validation_error", "code, title and lecturer_login_name are required")
    if len(code) > 20 or len(title) > 200:
        fail(422, "validation_error", "code must be 20 characters or fewer and title 200 or fewer")
    lecturer = g.db.scalar(select(User).join(Lecturer, Lecturer.user_id == User.id)
                           .where(User.login_name == lecturer_login))
    if lecturer is None:
        fail(422, "validation_error", "No lecturer has that login name")
    if g.db.scalar(select(Course.id).where(Course.code == code)) is not None:
        fail(409, "conflict", "A course with that code already exists")
    course = Course(code=code, title=title, lecturer_id=lecturer.id)
    g.db.add(course)
    g.db.flush()
    _audit("course.created", "course", course.id, {"code": code})
    g.db.commit()
    return jsonify(_course_dict(course, lecturer, 0)), 201


def _admin_course(course_id: int) -> Course:
    course = g.db.get(Course, course_id)
    if course is None:
        fail(404, "not_found", "Course not found")
    return course


def _enrol_student(course: Course, registration: str) -> str:
    """Returns enrolled, already_enrolled or not_found. Flushes so duplicates in one import are seen."""
    student = g.db.scalar(select(Student).where(Student.registration_number == registration))
    if student is None:
        return "not_found"
    existing = g.db.scalar(select(Enrolment.id).where(Enrolment.student_id == student.id,
                                                      Enrolment.course_id == course.id))
    if existing is not None:
        return "already_enrolled"
    g.db.add(Enrolment(student_id=student.id, course_id=course.id))
    g.db.flush()
    return "enrolled"


@bp.get("/admin/courses/<int:course_id>/enrolments")
@authorize("administrator")
def list_enrolments(course_id: int):
    course = _admin_course(course_id)
    rows = g.db.execute(select(Student, User).join(Enrolment, Enrolment.student_id == Student.id)
                        .join(User, Student.user_id == User.id).where(Enrolment.course_id == course.id)
                        .order_by(Student.registration_number)).all()
    return jsonify([{"student_id": st.id, "registration_number": st.registration_number,
                     "name": user.full_name} for st, user in rows])


@bp.post("/admin/courses/<int:course_id>/enrolments")
@authorize("administrator")
def enrol_student(course_id: int):
    course = _admin_course(course_id)
    registration = str(_json().get("registration_number", "")).strip()
    if not registration:
        fail(422, "validation_error", "registration_number is required")
    outcome = _enrol_student(course, registration)
    if outcome == "not_found":
        fail(404, "not_found", f"No student has registration number {registration}")
    if outcome == "already_enrolled":
        fail(409, "conflict", "That student is already enrolled in this course")
    _audit("enrolment.created", "course", course.id, {"registration_number": registration})
    g.db.commit()
    return jsonify({"status": outcome}), 201


@bp.post("/admin/courses/<int:course_id>/enrolments/import")
@authorize("administrator")
@limiter.limit("10 per hour")
def import_enrolments(course_id: int):
    course = _admin_course(course_id)
    upload = request.files.get("file")
    if upload is None:
        fail(400, "validation_error", "A CSV file is required")
    data = upload.read(MAX_IMPORT_BYTES + 1)
    if len(data) > MAX_IMPORT_BYTES:
        fail(413, "payload_too_large", "The CSV file must be 256 KB or smaller")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        fail(415, "unsupported_media_type", "The file must be UTF-8 encoded CSV")
    registrations: list[str] = []
    for row in csv.reader(io.StringIO(text)):
        cell = row[0].strip() if row else ""
        if cell and cell.lower() not in ("registration_number", "registration number", "reg_no"):
            registrations.append(cell)
    if len(registrations) > MAX_IMPORT_ROWS:
        fail(422, "validation_error", f"Import at most {MAX_IMPORT_ROWS} rows at a time")
    counts = {"enrolled": 0, "already_enrolled": 0, "not_found": 0}
    missing: list[str] = []
    for registration in registrations:
        outcome = _enrol_student(course, registration)
        counts[outcome] += 1
        if outcome == "not_found" and len(missing) < 50:
            missing.append(registration)
    _audit("enrolment.imported", "course", course.id, {"rows": len(registrations), **counts})
    g.db.commit()
    return jsonify({**counts, "rows": len(registrations), "not_found_sample": missing})


# ---------- reports and exports ----------

REPORT_ROLES = ("lecturer", "administrator")
SUMMARY_COLUMNS = ["course_code", "course_title", "registration_number", "student_name",
                   "sessions_held", "verified", "flagged", "rejected", "percentage"]
RECORD_COLUMNS = ["course_code", "course_title", "registration_number", "student_name", "session_id",
                  "session_start", "method", "status", "review_note", "marked_at"]


def _parse_date(name: str) -> datetime | None:
    text = request.args.get(name)
    if not text:
        return None
    try:
        return datetime.strptime(text, "%Y-%m-%d")
    except ValueError:
        fail(422, "validation_error", f"{name} must be a date in YYYY-MM-DD form")


def _report_filters() -> dict[str, Any]:
    f: dict[str, Any] = {
        "course_id": request.args.get("course_id", type=int),
        "student_id": request.args.get("student_id", type=int),
        "department": (request.args.get("department") or "").strip() or None,
        "from": _parse_date("from"),
        "to": None,
        "lecturer_id": None,
    }
    end = _parse_date("to")
    if end is not None:
        f["to"] = end + timedelta(days=1)  # the end date is inclusive
    if g.user.role == "lecturer":
        f["lecturer_id"] = g.user.id
        if f["course_id"] is not None:
            _owned_course(f["course_id"])  # denies and audits another lecturer's course
    return f


def _scope_sessions(stmt, f: dict[str, Any]):
    stmt = stmt.join(Course, ClassSession.course_id == Course.id).outerjoin(
        Lecturer, Lecturer.user_id == Course.lecturer_id)
    if f["lecturer_id"] is not None:
        stmt = stmt.where(Course.lecturer_id == f["lecturer_id"])
    if f["course_id"] is not None:
        stmt = stmt.where(Course.id == f["course_id"])
    if f["department"]:
        stmt = stmt.where(Lecturer.department == f["department"])
    if f["from"] is not None:
        stmt = stmt.where(ClassSession.start_time >= f["from"])
    if f["to"] is not None:
        stmt = stmt.where(ClassSession.start_time < f["to"])
    return stmt


def _build_report(f: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    held = dict(g.db.execute(_scope_sessions(
        select(ClassSession.course_id, func.count(ClassSession.id)).select_from(ClassSession), f)
        .where(ClassSession.status.in_(["open", "closed"])).group_by(ClassSession.course_id)).all())

    rec_stmt = _scope_sessions(select(AttendanceRecord, ClassSession, Course, Student, User)
                               .select_from(AttendanceRecord)
                               .join(ClassSession, AttendanceRecord.session_id == ClassSession.id), f)
    rec_stmt = rec_stmt.join(Student, AttendanceRecord.student_id == Student.id).join(
        User, Student.user_id == User.id)
    if f["student_id"] is not None:
        rec_stmt = rec_stmt.where(Student.id == f["student_id"])
    records, counts = [], defaultdict(int)
    for rec, sess, course, student, user in g.db.execute(rec_stmt.order_by(ClassSession.start_time)).all():
        counts[(student.id, course.id, rec.status)] += 1
        records.append({"student_key": (student.id, course.id), "course_code": course.code,
                        "course_title": course.title, "registration_number": student.registration_number,
                        "student_name": user.full_name, "session_id": sess.id,
                        "session_start": _iso(sess.start_time), "method": rec.method,
                        "status": rec.status, "review_note": rec.review_note,
                        "marked_at": _iso(rec.marked_at)})

    en_stmt = (select(Enrolment.student_id, Enrolment.course_id, Student.registration_number,
                      User.full_name, Course.code, Course.title)
               .select_from(Enrolment)
               .join(Student, Enrolment.student_id == Student.id)
               .join(User, Student.user_id == User.id)
               .join(Course, Enrolment.course_id == Course.id)
               .outerjoin(Lecturer, Lecturer.user_id == Course.lecturer_id))
    if f["lecturer_id"] is not None:
        en_stmt = en_stmt.where(Course.lecturer_id == f["lecturer_id"])
    if f["course_id"] is not None:
        en_stmt = en_stmt.where(Course.id == f["course_id"])
    if f["department"]:
        en_stmt = en_stmt.where(Lecturer.department == f["department"])
    if f["student_id"] is not None:
        en_stmt = en_stmt.where(Student.id == f["student_id"])
    summary = []
    for sid, cid, reg, name, code, title in g.db.execute(en_stmt.order_by(Course.code, User.full_name)).all():
        sessions_held = held.get(cid, 0)
        verified = counts[(sid, cid, "verified")]
        summary.append({"course_code": code, "course_title": title, "registration_number": reg,
                        "student_name": name, "sessions_held": sessions_held, "verified": verified,
                        "flagged": counts[(sid, cid, "flagged")], "rejected": counts[(sid, cid, "rejected")],
                        "percentage": round(verified * 100 / sessions_held, 1) if sessions_held else None})
    for row in records:
        row.pop("student_key")
    return summary, records


def _csv_safe(value: Any) -> Any:
    """Neutralise spreadsheet formula injection in text cells."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


def _filters_for_audit(f: dict[str, Any]) -> dict[str, Any]:
    return {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in f.items() if k != "lecturer_id"}


@bp.get("/reports")
@authorize(*REPORT_ROLES)
def reports():
    summary, records = _build_report(_report_filters())
    return jsonify({"summary": summary, "records": records})


@bp.get("/reports/export")
@authorize(*REPORT_ROLES)
@limiter.limit("20 per hour")
def export_report():
    fmt = request.args.get("format", "csv")
    kind = request.args.get("kind", "records")
    if fmt not in ("csv", "xlsx") or kind not in ("summary", "records"):
        fail(422, "validation_error", "format must be csv or xlsx, kind must be summary or records")
    f = _report_filters()
    summary, records = _build_report(f)
    _audit("report.exported", "report", kind, {"format": fmt, "filters": _filters_for_audit(f),
                                               "rows": len(summary) if kind == "summary" else len(records)})
    g.db.commit()
    stamp = utcnow().strftime("%Y%m%d-%H%M%S")
    if fmt == "csv":
        columns, rows = (SUMMARY_COLUMNS, summary) if kind == "summary" else (RECORD_COLUMNS, records)
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            writer.writerow({k: _csv_safe(v) for k, v in row.items()})
        return Response(buf.getvalue(), mimetype="text/csv", headers={
            "Content-Disposition": f'attachment; filename="attendance-{kind}-{stamp}.csv"'})
    from openpyxl import Workbook
    book = Workbook()
    book.remove(book.active)
    for title, columns, rows in (("Summary", SUMMARY_COLUMNS, summary), ("Records", RECORD_COLUMNS, records)):
        sheet = book.create_sheet(title)
        sheet.append(columns)
        for row in rows:
            sheet.append([_csv_safe(row.get(c)) for c in columns])
    out = io.BytesIO()
    book.save(out)
    return Response(out.getvalue(), mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="attendance-report-{stamp}.xlsx"'})


@bp.get("/health")
def health():
    return jsonify({"status": "ok"})


# ---------- application factory ----------

def create_app(overrides: dict[str, Any] | None = None) -> Flask:
    app = Flask(__name__)
    app.config.update({
        "SECRET_KEY": os.environ.get("SECRET_KEY", ""),
        "QR_SIGNING_KEY": os.environ.get("QR_SIGNING_KEY", ""),
        "FACE_TEMPLATE_KEY": os.environ.get("FACE_TEMPLATE_KEY", ""),
        "DATABASE_URL": os.environ.get("DATABASE_URL", "sqlite:///dev.db"),
        "COOKIE_SECURE": True,
        "FACE_ENGINE": None,
        "MAX_CONTENT_LENGTH": MAX_IMAGE_BYTES + 64 * 1024,
        "APP_ENV": os.environ.get("APP_ENV", "development"),
        "RATELIMIT_ENABLED": os.environ.get("RATELIMIT_ENABLED", "true").lower() == "true",
        "RATELIMIT_STORAGE_URI": os.environ.get("RATELIMIT_STORAGE_URI", "memory://"),
        "HSTS_ENABLED": os.environ.get("HSTS_ENABLED", "false").lower() == "true",
    })
    app.config.update(overrides or {})
    if app.config["APP_ENV"] == "production":
        if not app.config["DATABASE_URL"].startswith("mysql"):
            raise RuntimeError("production requires a MySQL DATABASE_URL")
        if not app.config["COOKIE_SECURE"]:
            raise RuntimeError("production requires COOKIE_SECURE=true")
        if app.config["FACE_ENGINE"] is not None and type(app.config["FACE_ENGINE"]).__name__ == "MockFaceEngine":
            raise RuntimeError("production must not use the mock face engine")
    if len(app.config["SECRET_KEY"]) < 32:
        raise RuntimeError("SECRET_KEY must be at least 32 characters")
    if not app.config["FACE_TEMPLATE_KEY"]:
        raise RuntimeError("FACE_TEMPLATE_KEY is not set")
    app.config["QR_KEY"] = qr_key_from_env(app.config["QR_SIGNING_KEY"])
    app.config["FERNET"] = Fernet(app.config["FACE_TEMPLATE_KEY"].encode())

    url = app.config["DATABASE_URL"]
    if url == "sqlite://":  # in-memory database shared across the request threads
        engine = create_engine(url, poolclass=StaticPool, connect_args={"check_same_thread": False})
    else:
        engine = create_engine(url)
    Base.metadata.create_all(engine)  # development and tests; production uses Alembic
    app.config["SESSION_FACTORY"] = sessionmaker(bind=engine, expire_on_commit=False)

    if app.config["FACE_ENGINE"] is None:
        try:
            from .insightface_engine import InsightFaceEngine
            app.config["FACE_ENGINE"] = InsightFaceEngine()
        except ImportError:
            app.config["FACE_ENGINE"] = None  # face endpoints then answer 503

    limiter.init_app(app)
    app.register_blueprint(bp)
    app.register_error_handler(ApiError, lambda e: (
        jsonify({"error": {"code": e.code, "message": e.message}}), e.status))
    app.register_error_handler(HTTPException, lambda e: (
        jsonify({"error": {"code": (e.name or "error").lower().replace(" ", "_"),
                           "message": e.description}}), e.code))

    @app.get("/")
    def root():
        """The API is not the user interface. Open the React app instead."""
        return jsonify({"service": "Smart Attendance API", "api": API,
                        "app": "Open the web app at http://localhost:5173 (npm run dev in frontend/)"})

    @app.before_request
    def _load_request_context():
        g.db = app.config["SESSION_FACTORY"]()
        g.user = None
        token = request.cookies.get("access_token")
        if token:
            try:
                claims = jwt.decode(token, app.config["SECRET_KEY"], algorithms=["HS256"])
                user = g.db.get(User, int(claims["sub"]))
            except (jwt.PyJWTError, KeyError, ValueError):
                user = None
            if user is not None and user.is_active:
                g.user = user
        if request.method not in SAFE_METHODS and request.path != f"{API}/auth/login":
            sent = request.headers.get("X-CSRF-Token", "")
            stored = request.cookies.get("csrf_token", "")
            if not stored or not secrets.compare_digest(sent, stored):
                fail(403, "csrf_failed", "Missing or invalid CSRF token")

    @app.after_request
    def _refresh_idle_session(resp):
        if g.get("user") is not None and request.cookies.get("access_token"):
            _set_access_cookie(resp, g.user)  # sliding 30-minute idle window
        return resp

    @app.after_request
    def _security_headers(resp):
        resp.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        if request.path.startswith(API):
            resp.headers["Cache-Control"] = "no-store"
        if app.config["HSTS_ENABLED"] or request.is_secure:
            resp.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        return resp

    @app.teardown_appcontext
    def _close_session(_exc):
        db = g.pop("db", None)
        if db is not None:
            db.close()

    @app.cli.command("seed-demo")
    def seed_command():
        """Create demo accounts for LOCAL USE ONLY (refused when APP_ENV=production)."""
        if app.config["APP_ENV"] == "production":
            raise SystemExit("seed-demo is refused when APP_ENV=production")
        db = app.config["SESSION_FACTORY"]()
        try:
            creds = seed_demo(db)
        except RuntimeError:
            # Demo data exists from an earlier run: make sure the walkthrough student is usable.
            ensure_login_student(db)
            print("Demo data already existed. Reset the UG22CSC1043 account to the demo password.")
            creds = {"password": DEMO_PASSWORD}
        finally:
            db.close()
        print("DEMO ACCOUNTS - LOCAL USE ONLY. Do not use in production.")
        print("  walkthrough student: UG22CSC1043 (enrolled in CSC401 and CSC402)")
        print("  administrator:       admin")
        print("  lecturers:           LEC-001, LEC-002")
        print("  students:            NWU/CS/2024/001 to NWU/CS/2024/011")
        print(f"  password for all demo accounts: {creds['password']}")

    return app
