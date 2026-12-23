"""Reports and exports, account lifecycle, security headers, rate limiting and production guards."""
import io
import json

import pytest
from cryptography.fernet import Fernet
from openpyxl import load_workbook
from sqlalchemy import func, select

from smart_attendance.models import AttendanceRecord, AuditLog, Student, User
from smart_attendance.qr import issue_qr
from smart_attendance.seed import seed_demo
from smart_attendance.web import create_app
from tests.test_api import FERNET_KEY, PW, TestEngine, add_template, call, jpeg, login


def make_app(**extra):
    cfg = {"DATABASE_URL": "sqlite://", "SECRET_KEY": "s" * 40, "QR_SIGNING_KEY": "q" * 40,
           "FACE_TEMPLATE_KEY": FERNET_KEY.decode(), "COOKIE_SECURE": False,
           "FACE_ENGINE": TestEngine(), "RATELIMIT_ENABLED": False}
    cfg.update(extra)
    app = create_app(cfg)
    app.config["DEMO"] = seed_demo(app.config["SESSION_FACTORY"](), password=PW)
    return app


@pytest.fixture
def app():
    return make_app()


def audit_count(app, action):
    with app.config["SESSION_FACTORY"]() as db:
        return db.scalar(select(func.count(AuditLog.id)).where(AuditLog.action == action))


def verify_one_student(app, student_id):
    """Enrol a template for one student and mark them verified in the open session."""
    demo = app.config["DEMO"]
    add_template(app, student_id, [1.0, 0.0, 0.0])
    lec = login(app, "LEC-001")
    token = issue_qr(student_id, 1, app.config["QR_KEY"])
    call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/scan", json={"token": token})
    call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-check",
         data={"student_id": str(student_id), "image": (io.BytesIO(jpeg([1.0, 0.0, 0.0])), "f.jpg")})


# ---------- reports ----------

def test_lecturer_report_shows_verified_attendance_and_percentage(app):
    demo = app.config["DEMO"]
    verify_one_student(app, demo["student_ids"][0])
    lec = login(app, "LEC-001")
    body = lec.get("/api/v1/reports").get_json()
    row = next(r for r in body["summary"] if r["registration_number"] == "NWU/CS/2024/001")
    assert (row["verified"], row["sessions_held"], row["percentage"]) == (1, 1, 100.0)
    assert body["records"][0]["status"] == "verified"


def test_report_filters_by_student_and_rejects_bad_dates(app):
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    body = lec.get(f"/api/v1/reports?student_id={demo['student_ids'][1]}").get_json()
    assert {r["registration_number"] for r in body["summary"]} == {"NWU/CS/2024/002"}
    assert lec.get("/api/v1/reports?from=22-12-2026").status_code == 422


def test_lecturer_cannot_report_on_another_lecturers_course(app):
    demo = app.config["DEMO"]
    lec2 = login(app, "LEC-002")
    resp = lec2.get(f"/api/v1/reports?course_id={demo['course_ids']['CSC401']}")
    assert resp.status_code == 403
    assert audit_count(app, "access.denied") == 1


def test_students_cannot_access_reports(app):
    assert login(app, "NWU/CS/2024/001").get("/api/v1/reports").status_code == 403


def test_csv_export_is_audited_and_formatted(app):
    lec = login(app, "LEC-001")
    resp = lec.get("/api/v1/reports/export?format=csv&kind=summary")
    assert resp.status_code == 200 and resp.mimetype == "text/csv"
    assert "attachment" in resp.headers["Content-Disposition"]
    header = resp.get_data(as_text=True).splitlines()[0]
    assert header.split(",")[:4] == ["course_code", "course_title", "registration_number", "student_name"]
    assert audit_count(app, "report.exported") == 1


def test_xlsx_export_has_summary_and_records_sheets(app):
    lec = login(app, "LEC-001")
    resp = lec.get("/api/v1/reports/export?format=xlsx")
    assert resp.status_code == 200
    book = load_workbook(io.BytesIO(resp.data))
    assert book.sheetnames == ["Summary", "Records"]
    assert audit_count(app, "report.exported") == 1


def test_spreadsheet_formula_injection_is_neutralised(app):
    demo = app.config["DEMO"]
    with app.config["SESSION_FACTORY"]() as db:
        user = db.scalar(select(User).join(Student, Student.user_id == User.id)
                         .where(Student.id == demo["student_ids"][0]))
        user.full_name = "=HYPERLINK(\"http://x\")"
        db.commit()
    lec = login(app, "LEC-001")
    body = lec.get("/api/v1/reports/export?format=csv&kind=summary").get_data(as_text=True)
    assert "'=HYPERLINK" in body and ",=HYPERLINK" not in body


def test_lecturer_export_cannot_reach_another_lecturers_course(app):
    demo = app.config["DEMO"]
    lec2 = login(app, "LEC-002")
    resp = lec2.get(f"/api/v1/reports/export?format=csv&course_id={demo['course_ids']['CSC401']}")
    assert resp.status_code == 403
    assert audit_count(app, "report.exported") == 0


# ---------- account lifecycle ----------

def test_admin_password_reset_forces_change_and_invalidates_old_password(app):
    admin = login(app, "admin")
    users = admin.get("/api/v1/admin/users").get_json()
    target = next(u for u in users if u["login_name"] == "NWU/CS/2024/001")
    resp = call(admin, "POST", f"/api/v1/admin/users/{target['id']}/reset-password")
    temp = resp.get_json()["temporary_password"]
    assert login_fails(app, "NWU/CS/2024/001", PW)
    student = login(app, "NWU/CS/2024/001", temp)
    assert student.get("/api/v1/lecturer/courses").status_code == 403  # must change first


def login_fails(app, name, password):
    resp = app.test_client().post("/api/v1/auth/login", json={"login_name": name, "password": password})
    return resp.status_code == 401


def test_deactivated_account_cannot_sign_in_until_reactivated(app):
    admin = login(app, "admin")
    users = admin.get("/api/v1/admin/users").get_json()
    target = next(u for u in users if u["login_name"] == "LEC-002")
    call(admin, "POST", f"/api/v1/admin/users/{target['id']}/deactivate")
    assert login_fails(app, "LEC-002", PW)
    call(admin, "POST", f"/api/v1/admin/users/{target['id']}/activate")
    assert app.test_client().post("/api/v1/auth/login",
                                  json={"login_name": "LEC-002", "password": PW}).status_code == 200


# ---------- security headers, limits and production guards ----------

def test_security_headers_are_set_on_api_responses(app):
    resp = app.test_client().get("/api/v1/health")
    assert resp.headers["Content-Security-Policy"].startswith("default-src 'none'")
    assert resp.headers["X-Content-Type-Options"] == "nosniff"
    assert resp.headers["X-Frame-Options"] == "DENY"
    assert resp.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
    assert resp.headers["Cache-Control"] == "no-store"
    assert "Strict-Transport-Security" not in resp.headers  # plain HTTP in tests


def test_hsts_is_sent_over_https(app):
    resp = app.test_client().get("/api/v1/health", base_url="https://localhost")
    assert resp.headers["Strict-Transport-Security"].startswith("max-age=")


def test_login_is_rate_limited_and_returns_json():
    limited = make_app(RATELIMIT_ENABLED=True)
    client = limited.test_client()
    statuses = [client.post("/api/v1/auth/login", json={"login_name": f"ghost-{i}", "password": "x"}).status_code
                for i in range(12)]
    assert 429 in statuses
    resp = client.post("/api/v1/auth/login", json={"login_name": "ghost-x", "password": "x"})
    assert resp.status_code == 429 and resp.get_json()["error"]["code"] == "too_many_requests"


def test_production_refuses_sqlite_and_insecure_cookies():
    with pytest.raises(RuntimeError):
        make_app(APP_ENV="production", DATABASE_URL="sqlite:///x.db", COOKIE_SECURE=True)
    with pytest.raises(RuntimeError):
        make_app(APP_ENV="production", DATABASE_URL="mysql+pymysql://u:p@h/db", COOKIE_SECURE=False)
