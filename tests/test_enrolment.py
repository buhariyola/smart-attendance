"""Consent, facial enrolment, face-only marking and the lecturer session list."""
import io
import json

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import func, select

from smart_attendance.models import AttendanceRecord, FaceTemplate
from smart_attendance.qr import issue_qr
from smart_attendance.seed import seed_demo
from smart_attendance.web import create_app
from tests.test_api import FERNET_KEY, PW, TestEngine, call, jpeg, login


@pytest.fixture
def app():
    app = create_app({"DATABASE_URL": "sqlite://", "SECRET_KEY": "s" * 40,
                      "QR_SIGNING_KEY": "q" * 40, "FACE_TEMPLATE_KEY": FERNET_KEY.decode(),
                      "COOKIE_SECURE": False, "FACE_ENGINE": TestEngine(),
                      "RATELIMIT_ENABLED": False})
    app.config["DEMO"] = seed_demo(app.config["SESSION_FACTORY"](), password=PW)
    return app


def enrol(client, vectors, kind="face"):
    files = [(io.BytesIO(jpeg(v, kind)), f"f{i}.jpg") for i, v in enumerate(vectors)]
    return call(client, "POST", "/api/v1/student/me/face-enrolment", data={"images": files},
                content_type="multipart/form-data")


def count_templates(app):
    with app.config["SESSION_FACTORY"]() as db:
        return db.scalar(select(func.count(FaceTemplate.id)))


def test_enrolment_is_refused_without_consent(app):
    student = login(app, "NWU/CS/2024/001")
    assert enrol(student, [[1.0, 0, 0]] * 3).status_code == 403


def test_consent_then_enrolment_stores_encrypted_templates(app):
    student = login(app, "NWU/CS/2024/001")
    assert call(student, "POST", "/api/v1/student/me/consent", json={"agree": True}).status_code == 200
    resp = enrol(student, [[1.0, 0, 0], [0.9, 0.1, 0], [1.0, 0.1, 0]])
    assert resp.status_code == 201 and resp.get_json()["enrolled_templates"] == 3
    assert count_templates(app) == 3


def test_too_few_images_are_rejected(app):
    student = login(app, "NWU/CS/2024/001")
    call(student, "POST", "/api/v1/student/me/consent", json={"agree": True})
    assert enrol(student, [[1.0, 0, 0]] * 2).status_code == 422


def test_image_without_a_face_is_rejected(app):
    student = login(app, "NWU/CS/2024/001")
    call(student, "POST", "/api/v1/student/me/consent", json={"agree": True})
    resp = enrol(student, [[1.0, 0, 0]] * 3)
    assert resp.status_code == 201
    resp = enrol(student, [[0.0], [0.0], [0.0]], kind="none")
    assert resp.status_code == 422 and resp.get_json()["error"]["code"] == "no_face"


def test_withdrawing_consent_deletes_face_templates(app):
    student = login(app, "NWU/CS/2024/001")
    call(student, "POST", "/api/v1/student/me/consent", json={"agree": True})
    enrol(student, [[1.0, 0, 0]] * 3)
    call(student, "POST", "/api/v1/student/me/consent", json={"agree": False})
    assert count_templates(app) == 0
    assert student.get("/api/v1/student/me/consent").get_json()["consent_active"] is False


def test_enrolled_face_verifies_at_the_gate(app):
    demo = app.config["DEMO"]
    student = login(app, "NWU/CS/2024/001")
    call(student, "POST", "/api/v1/student/me/consent", json={"agree": True})
    enrol(student, [[0.0, 1.0, 0.0]] * 3)
    lec = login(app, "LEC-001")
    token = issue_qr(demo["student_ids"][0], 1, app.config["QR_KEY"])
    call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/scan", json={"token": token})
    resp = call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-check",
                data={"student_id": str(demo["student_ids"][0]),
                      "image": (io.BytesIO(jpeg([0.0, 1.0, 0.0])), "f.jpg")})
    assert resp.get_json()["status"] == "verified"


def test_face_only_session_marks_only_enrolled_course_students(app):
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    sess = call(lec, "POST", f"/api/v1/courses/{demo['course_ids']['CSC401']}/sessions",
                json={"mode": "face_only"}).get_json()
    student = login(app, "NWU/CS/2024/001")
    call(student, "POST", "/api/v1/student/me/consent", json={"agree": True})
    enrol(student, [[0.0, 0.0, 1.0]] * 3)
    ok = call(lec, "POST", f"/api/v1/sessions/{sess['id']}/face-only",
              data={"image": (io.BytesIO(jpeg([0.0, 0.0, 1.0])), "f.jpg")})
    assert ok.get_json()["status"] == "verified"
    stranger = call(lec, "POST", f"/api/v1/sessions/{sess['id']}/face-only",
                    data={"image": (io.BytesIO(jpeg([1.0, 0.0, 0.0])), "f.jpg")})
    assert stranger.get_json()["status"] == "no_match"


def test_face_only_endpoint_refuses_a_verified_mode_session(app):
    demo = app.config["DEMO"]
    lec = login(app, "LEC-001")
    resp = call(lec, "POST", f"/api/v1/sessions/{demo['open_session_id']}/face-only",
                data={"image": (io.BytesIO(jpeg([1.0, 0, 0])), "f.jpg")})
    assert resp.status_code == 409


def test_lecturer_sees_only_their_own_sessions(app):
    lec2 = login(app, "LEC-002")
    assert call(lec2, "GET", "/api/v1/lecturer/sessions").get_json() == []
    lec1 = login(app, "LEC-001")
    assert len(lec1.get("/api/v1/lecturer/sessions").get_json()) == 1
