"""API tests: auth, roles, CSRF, attendance flow, and server-side face attempt limits."""
import io
import json

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import func, select

from smart_attendance.face import MockFaceEngine, encrypt_embedding
from smart_attendance.models import AttendanceRecord, AuditLog, FaceTemplate, User
from smart_attendance.qr import issue_qr
from smart_attendance.seed import seed_demo
from smart_attendance.web import create_app

PW = "demo-password-123456"
FERNET_KEY = Fernet.generate_key()


class TestEngine(MockFaceEngine):
    """Accepts test images: a JPEG magic prefix followed by the JSON mock payload."""

    def analyse(self, image: bytes) -> list[float]:
        return super().analyse(image[image.index(b"{"):])


def jpeg(vec, kind="face") -> bytes:
    return b"\xff\xd8\xff" + json.dumps({"kind": kind, "embedding": vec}).encode()


@pytest.fixture
def app():
    app = create_app({"DATABASE_URL": "sqlite://", "SECRET_KEY": "s" * 40,
                      "QR_SIGNING_KEY": "q" * 40, "FACE_TEMPLATE_KEY": FERNET_KEY.decode(),
                      "COOKIE_SECURE": False, "FACE_ENGINE": TestEngine(),
                      "RATELIMIT_ENABLED": False})
    app.config["DEMO"] = seed_demo(app.config["SESSION_FACTORY"](), password=PW)
    return app


def login(app, login_name, password=PW):
    client = app.test_client()
    resp = client.post("/api/v1/auth/login", json={"login_name": login_name, "password": password})
    assert resp.status_code == 200, resp.get_json()
    return client


def call(client, method, path, **kwargs):
    headers = kwargs.pop("headers", {})
    if method != "GET":
        headers["X-CSRF-Token"] = client.get_cookie("csrf_token").value
    return client.open(path, method=method, headers=headers, **kwargs)


def add_template(app, student_id, vec):
    with app.config["SESSION_FACTORY"]() as db:
        db.add(FaceTemplate(student_id=student_id,
                            embedding_encrypted=encrypt_embedding(vec, Fernet(FERNET_KEY))))
        db.commit()


def db_count(app, model, *clauses):
    with app.config["SESSION_FACTORY"]() as db:
        return db.scalar(select(func.count()).select_from(model).where(*clauses))


# ---------- authentication ----------

def test_login_sets_httponly_samesite_cookie_and_returns_profile(app):
    client = app.test_client()
    resp = client.post("/api/v1/auth/login", json={"login_name": "LEC-001", "password": PW})
    assert resp.status_code == 200
    assert resp.get_json()["role"] == "lecturer"
    cookie = resp.headers["Set-Cookie"]
    assert "access_token=" in cookie and "HttpOnly" in cookie and "SameSite=Strict" in cookie


def test_wrong_password_is_generic_and_logged(app):
    client = app.test_client()
    resp = client.post("/api/v1/auth/login", json={"login_name": "LEC-001", "password": "nope"})
    assert resp.status_code == 401
    assert resp.get_json()["error"]["code"] == "invalid_credentials"
    assert db_count(app, AuditLog, AuditLog.action == "login.failure") == 1


def test_five_failures_lock_the_account_even_for_the_right_password(app):
    client = app.test_client()
    for _ in range(5):
        client.post("/api/v1/auth/login", json={"login_name": "LEC-001", "password": "bad"})
    resp = client.post("/api/v1/auth/login", json={"login_name": "LEC-001", "password": PW})
    assert resp.status_code == 423
    assert resp.get_json()["error"]["code"] == "account_locked"


def test_requests_without_a_session_are_unauthenticated(app):
    assert app.test_client().get("/api/v1/auth/me").status_code == 401


def test_state_changing_request_without_csrf_token_is_refused(app):
    lec = login(app, "LEC-001")
    resp = lec.post("/api/v1/courses/1/sessions", json={"mode": "verified"})
    assert resp.status_code == 403
    assert resp.get_json()["error"]["code"] == "csrf_failed"


def test_new_account_must_change_password_before_anything_else(app):
    admin = login(app, "admin")
    created = call(admin, "POST", "/api/v1/admin/users", json={
        "role": "lecturer", "login_name": "LEC-NEW", "full_name": "New Lecturer",
        "department": "Computer Science"}).get_json()
    temp = created["temporary_password"]
    new_lec = login(app, "LEC-NEW", temp)
    assert new_lec.get("/api/v1/lecturer/courses").status_code == 403
    assert call(new_lec, "POST", "/api/v1/auth/change-password",
                json={"current_password": temp, "new_password": "a-brand-new-passphrase"}
                ).status_code == 200
    assert new_lec.get("/api/v1/lecturer/courses").status_code == 200


# ---------- roles and ownership ----------

def test_student_cannot_reach_lecturer_endpoint_and_it_is_audited(app):
    student = login(app, "NWU/CS/2024/001")
    assert student.get("/api/v1/lecturer/courses").status_code == 403
    assert db_count(app, AuditLog, AuditLog.action == "access.denied") == 1


def test_lecturer_cannot_open_a_session_for_another_lecturers_course(app):
    lec2 = login(app, "LEC-002")
    course_1 = app.config["DEMO"]["course_ids"]["CSC401"]
    resp = call(lec2, "POST", f"/api/v1/courses/{course_1}/sessions", json={"mode": "verified"})
    assert resp.status_code == 403


# ---------- attendance flow ----------

def scan(client, session_id, token):
    return call(client, "POST", f"/api/v1/sessions/{session_id}/scan", json={"token": token})


def test_valid_scan_then_matching_face_is_verified_and_recorded(app):
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    student_id = demo["student_ids"][0]
    add_template(app, student_id, [1.0, 0.0, 0.0])
    token = issue_qr(student_id, 1, app.config["QR_KEY"])
    assert scan(lec, demo["open_session_id"], token).get_json()["status"] == "proceed"
    resp = call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-check",
                data={"student_id": str(student_id),
                      "image": (io.BytesIO(jpeg([1.0, 0.0, 0.0])), "face.jpg")})
    assert resp.get_json()["status"] == "verified"
    assert db_count(app, AttendanceRecord, AttendanceRecord.status == "verified") == 1


def test_forged_token_and_unenrolled_student_are_rejected(app):
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    forged = issue_qr(demo["student_ids"][0], 1, b"x" * 40)
    assert scan(lec, demo["open_session_id"], forged).status_code == 422
    unenrolled = issue_qr(demo["unenrolled_student_id"], 1, app.config["QR_KEY"])
    assert scan(lec, demo["open_session_id"], unenrolled).get_json()["error"]["code"] == "not_enrolled"


def test_rescan_after_attendance_is_recorded_is_a_duplicate(app):
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    student_id = demo["student_ids"][0]
    add_template(app, student_id, [1.0, 0.0, 0.0])
    token = issue_qr(student_id, 1, app.config["QR_KEY"])
    assert scan(lec, demo["open_session_id"], token).status_code == 200
    call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-check",
         data={"student_id": str(student_id), "image": (io.BytesIO(jpeg([1.0, 0.0, 0.0])), "f.jpg")})
    assert scan(lec, demo["open_session_id"], token).status_code == 409


def test_face_check_requires_a_passed_scan_first(app):
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    resp = call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-check",
                data={"student_id": str(demo["student_ids"][0]),
                      "image": (io.BytesIO(jpeg([1.0, 0.0, 0.0])), "face.jpg")})
    assert resp.get_json()["error"]["code"] == "scan_required"


def test_client_cannot_reset_face_attempts_by_sending_its_own_count(app):
    """Regression test for the retry vulnerability: attempts are counted on the server."""
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    student_id = demo["student_ids"][0]
    add_template(app, student_id, [0.0, 0.0, 1.0])  # somebody else's face
    token = issue_qr(student_id, 1, app.config["QR_KEY"])
    scan(lec, demo["open_session_id"], token)
    statuses = []
    for _ in range(3):
        resp = call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-check",
                    data={"student_id": str(student_id), "attempt": "1",
                          "image": (io.BytesIO(jpeg([1.0, 0.0, 0.0])), "face.jpg")})
        statuses.append(resp.get_json()["status"])
    assert statuses == ["retry", "retry", "flagged"]
    fourth = call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-check",
                  data={"student_id": str(student_id), "attempt": "1",
                        "image": (io.BytesIO(jpeg([0.0, 0.0, 1.0])), "face.jpg")})
    assert fourth.status_code == 409  # a flagged record already exists -> duplicate or exhausted
    assert db_count(app, AttendanceRecord, AttendanceRecord.status == "flagged") == 1


def test_rejected_image_types_are_refused(app):
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    student_id = demo["student_ids"][0]
    scan(lec, demo["open_session_id"], issue_qr(student_id, 1, app.config["QR_KEY"]))
    resp = call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-check",
                data={"student_id": str(student_id), "image": (io.BytesIO(b"GIF89a..."), "x.gif")})
    assert resp.status_code == 415


def test_reissued_qr_invalidates_the_old_code(app):
    demo = app.config["DEMO"]
    admin = login(app, "admin")
    lec = login(app, "LEC-001")
    student_id = demo["student_ids"][0]
    old = issue_qr(student_id, 1, app.config["QR_KEY"])
    assert call(admin, "POST", f"/api/v1/admin/students/{student_id}/reissue-qr").status_code == 200
    resp = scan(lec, demo["open_session_id"], old)
    assert resp.get_json()["error"]["code"] == "qr_revoked"


def test_lecturer_can_accept_a_flagged_record_after_review(app):
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    student_id = demo["student_ids"][0]
    scan(lec, demo["open_session_id"], issue_qr(student_id, 1, app.config["QR_KEY"]))
    call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-check",
         data={"student_id": str(student_id), "image": (io.BytesIO(jpeg([1.0], "photo")), "p.jpg")})
    with app.config["SESSION_FACTORY"]() as db:
        record_id = db.scalar(select(AttendanceRecord.id))
    resp = call(lec, "POST", f"/api/v1/attendance/{record_id}/review",
                json={"action": "accept", "note": "checked manually"})
    assert resp.get_json()["status"] == "verified"


# ---------- student self-service and admin ----------

def test_student_summary_warns_and_alerts_against_the_threshold(app):
    student = login(app, "NWU/CS/2024/001")
    body = student.get("/api/v1/student/me/summary").get_json()
    row = next(c for c in body["courses"] if c["code"] == "CSC401")
    assert row["held"] == 1 and row["attended"] == 0
    assert row["percentage"] == 0.0 and row["level"] == "alert"


def test_student_gets_their_own_qr_token(app):
    student = login(app, "NWU/CS/2024/001")
    token = student.get("/api/v1/student/me/qr").get_json()["token"]
    assert "NWU" not in token


def test_admin_creates_user_and_the_action_is_audited(app):
    admin = login(app, "admin")
    resp = call(admin, "POST", "/api/v1/admin/users", json={
        "role": "student", "login_name": "NWU/CS/2024/099", "full_name": "New Student"})
    assert resp.status_code == 201
    assert resp.get_json()["temporary_password"]
    assert db_count(app, User, User.login_name == "NWU/CS/2024/099") == 1
    assert db_count(app, AuditLog, AuditLog.action == "user.created") == 1


def test_threshold_is_admin_only_and_validated(app):
    lec = login(app, "LEC-001")
    assert call(lec, "PATCH", "/api/v1/admin/settings/threshold",
                json={"threshold": 60}).status_code == 403
    admin = login(app, "admin")
    assert call(admin, "PATCH", "/api/v1/admin/settings/threshold",
                json={"threshold": 150}).status_code == 422
    resp = call(admin, "PATCH", "/api/v1/admin/settings/threshold", json={"threshold": 80})
    assert resp.get_json()["threshold"] == 80


def test_audit_log_is_readable_by_admin_only(app):
    assert login(app, "LEC-001").get("/api/v1/admin/audit-log").status_code == 403
    assert login(app, "admin").get("/api/v1/admin/audit-log").status_code == 200
