"""Shared fixtures: an in-memory database and a small, realistic course world."""
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from smart_attendance.models import (Base, ClassSession, Course, Enrolment,
                                     Lecturer, Student, User)

QR_KEY = b"test-qr-signing-key-0123456789-abcdef"


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, expire_on_commit=False)
    with Session() as session:
        yield session
    engine.dispose()


@pytest.fixture
def world(db):
    lecturer_user = User(role="lecturer", login_name="LEC-1", full_name="Dr Lecturer",
                         password_hash="x")
    db.add(lecturer_user)
    db.flush()
    db.add(Lecturer(user_id=lecturer_user.id, department="Computer Science"))
    course = Course(code="CSC401", title="Project", lecturer_id=lecturer_user.id)
    db.add(course)
    db.flush()

    def make_student(reg: str, enrol: bool) -> Student:
        user = User(role="student", login_name=reg, full_name=reg, password_hash="x")
        db.add(user)
        db.flush()
        student = Student(user_id=user.id, registration_number=reg)
        db.add(student)
        db.flush()
        if enrol:
            db.add(Enrolment(student_id=student.id, course_id=course.id))
        return student

    enrolled = make_student("NWU/CS/0001", True)
    outsider = make_student("NWU/CS/0002", False)
    session_row = ClassSession(course_id=course.id, status="open", mode="verified")
    db.add(session_row)
    db.commit()
    return SimpleNamespace(course=course, enrolled=enrolled, outsider=outsider,
                           session=session_row, make_student=make_student)
