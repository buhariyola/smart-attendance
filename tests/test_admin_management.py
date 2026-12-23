"""Walkthrough login, demo seed safety, admin course/enrolment endpoints and the API root."""
import io

import pytest
from argon2 import PasswordHasher
from cryptography.fernet import Fernet
from sqlalchemy import select

from smart_attendance.models import Enrolment, Student, User
from smart_attendance.seed import DEMO_PASSWORD, LOGIN_STUDENT, ensure_login_student, seed_demo
from smart_attendance.web import create_app
from tests.test_api import FERNET_KEY, PW, call, login


@pytest.fixture
def app():
    app = create_app({"DATABASE_URL": "sqlite://", "SECRET_KEY": "s" * 40, "QR_SIGNING_KEY": "q" * 40,
                      "FACE_TEMPLATE_KEY": FERNET_KEY.decode(), "COOKIE_SECURE": False,
                      "FACE_ENGINE": None, "RATELIMIT_ENABLED": False})
    app.config["DEMO"] = seed_demo(app.config["SESSION_FACTORY"](), password=PW)
    return app


def test_walkthrough_student_signs_in_with_registration_number(app):
    client = app.test_client()
    resp = client.post("/api/v1/auth/login", json={"login_name": LOGIN_STUDENT, "password": PW})
    assert resp.status_code == 200
    assert resp.get_json()["role"] == "student"


def test_default_demo_password_is_the_documented_one():
    assert DEMO_PASSWORD == "12345678"
    assert LOGIN_STUDENT == "UG22CSC1043"


def test_walkthrough_student_is_enrolled_in_both_courses(app):
    with app.config["SESSION_FACTORY"]() as db:
        student = db.scalar(select(Student).where(Student.registration_number == LOGIN_STUDENT))
        courses = db.scalars(select(Enrolment.course_id).where(Enrolment.student_id == student.id)).all()
        assert len(courses) == 2


def test_ensure_login_student_resets_an_existing_account(app):
    db = app.config["SESSION_FACTORY"]()
    user = db.scalar(select(User).where(User.login_name == LOGIN_STUDENT))
    user.password_hash = PasswordHasher().hash("something-else")
    user.is_active = False
    db.commit()
    ensure_login_student(db, password=DEMO_PASSWORD)
    db.refresh(user)
    assert user.is_active is True
    assert PasswordHasher().verify(user.password_hash, DEMO_PASSWORD)
    db.close()


def test_api_root_points_browsers_to_the_app(app):
    resp = app.test_client().get("/")
    assert resp.status_code == 200
    assert "5173" in resp.get_json()["app"]


def test_admin_overview_counts_roles_and_courses(app):
    admin = login(app, "admin")
    body = admin.get("/api/v1/admin/overview").get_json()
    assert body["users"]["student"] == 12
    assert body["courses"] == 2
    assert body["open_sessions"] == 1


def test_admin_creates_course_for_a_lecturer(app):
    admin = login(app, "admin")
    resp = call(admin, "POST", "/api/v1/admin/courses",
                json={"code": "csc403", "title": "Databases", "lecturer_login_name": "LEC-001"})
    assert resp.status_code == 201
    assert resp.get_json()["code"] == "CSC403"
    dup = call(admin, "POST", "/api/v1/admin/courses",
               json={"code": "CSC403", "title": "Again", "lecturer_login_name": "LEC-001"})
    assert dup.status_code == 409


def test_course_creation_rejects_a_non_lecturer(app):
    admin = login(app, "admin")
    resp = call(admin, "POST", "/api/v1/admin/courses",
                json={"code": "X1", "title": "Bad", "lecturer_login_name": "admin"})
    assert resp.status_code == 422


def test_admin_enrols_a_student_and_refuses_duplicates(app):
    admin = login(app, "admin")
    course_id = app.config["DEMO"]["course_ids"]["CSC402"]
    url = f"/api/v1/admin/courses/{course_id}/enrolments"
    assert call(admin, "POST", url, json={"registration_number": "NWU/CS/2024/011"}).status_code == 201
    assert call(admin, "POST", url, json={"registration_number": "NWU/CS/2024/011"}).status_code == 409
    assert call(admin, "POST", url, json={"registration_number": "NOPE"}).status_code == 404


def test_csv_import_reports_counts_and_skips_header(app):
    admin = login(app, "admin")
    course_id = app.config["DEMO"]["course_ids"]["CSC402"]
    csv_bytes = b"registration_number\nNWU/CS/2024/011\nNWU/CS/2024/011\nMISSING/1\n"
    resp = call(admin, "POST", f"/api/v1/admin/courses/{course_id}/enrolments/import",
                data={"file": (io.BytesIO(csv_bytes), "list.csv")}, content_type="multipart/form-data")
    body = resp.get_json()
    assert resp.status_code == 200
    assert body == {"enrolled": 1, "already_enrolled": 1, "not_found": 1, "rows": 3,
                    "not_found_sample": ["MISSING/1"]}


def test_csv_import_rejects_binary_files(app):
    admin = login(app, "admin")
    course_id = app.config["DEMO"]["course_ids"]["CSC402"]
    resp = call(admin, "POST", f"/api/v1/admin/courses/{course_id}/enrolments/import",
                data={"file": (io.BytesIO(b"\xff\xfe\x00bad"), "x.csv")}, content_type="multipart/form-data")
    assert resp.status_code == 415


def test_lecturer_cannot_use_admin_course_endpoints(app):
    lec = login(app, "LEC-001")
    assert lec.get("/api/v1/admin/courses").status_code == 403
    assert lec.get("/api/v1/admin/overview").status_code == 403
