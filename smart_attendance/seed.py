"""Demo data for local use only. Never run against a production database."""
from __future__ import annotations

from argon2 import PasswordHasher
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import ClassSession, Course, Enrolment, Lecturer, Student, User

# Known demo password for LOCAL use. The seed command refuses to run when APP_ENV=production.
DEMO_PASSWORD = "12345678"
# The walkthrough account: registration number and login name are identical.
LOGIN_STUDENT = "UG22CSC1043"
DEMO_STUDENTS = [f"NWU/CS/2024/{n:03d}" for n in range(1, 12)]  # the 11th is not enrolled


def _add_login_student(db: Session, password_hash: str) -> Student:
    user = User(role="student", login_name=LOGIN_STUDENT, full_name=f"Student {LOGIN_STUDENT}",
                password_hash=password_hash)
    db.add(user)
    db.flush()
    student = Student(user_id=user.id, registration_number=LOGIN_STUDENT)
    db.add(student)
    db.flush()
    return student


def ensure_login_student(db: Session, password: str = DEMO_PASSWORD) -> str:
    """Create or reset the UG22CSC1043 account in an existing local database. Idempotent."""
    user = db.scalar(select(User).where(User.login_name == LOGIN_STUDENT))
    if user is None:
        student = _add_login_student(db, PasswordHasher().hash(password))
        for code in ("CSC401", "CSC402"):
            course = db.scalar(select(Course).where(Course.code == code))
            if course is not None:
                db.add(Enrolment(student_id=student.id, course_id=course.id))
    else:
        user.password_hash = PasswordHasher().hash(password)
        user.is_active = True
        user.must_change_password = False
        user.failed_login_count, user.locked_until, user.last_failed_at = 0, None, None
    db.commit()
    return LOGIN_STUDENT


def seed_demo(db: Session, password: str | None = None) -> dict:
    """Create one administrator, two lecturers, two courses, eleven students and an open session.

    The walkthrough student UG22CSC1043 is enrolled in both courses. Raises RuntimeError if
    demo data already exists.
    """
    if db.scalar(select(User.id).where(User.login_name == "admin")) is not None:
        raise RuntimeError("demo data already exists")
    password = password or DEMO_PASSWORD
    password_hash = PasswordHasher().hash(password)

    def add_user(role: str, login_name: str, full_name: str) -> User:
        user = User(role=role, login_name=login_name, full_name=full_name, password_hash=password_hash)
        db.add(user)
        db.flush()
        return user

    add_user("administrator", "admin", "Demo Administrator")
    lec1 = add_user("lecturer", "LEC-001", "Demo Lecturer One")
    lec2 = add_user("lecturer", "LEC-002", "Demo Lecturer Two")
    db.add_all([Lecturer(user_id=lec1.id, department="Computer Science"),
                Lecturer(user_id=lec2.id, department="Computer Science")])
    course1 = Course(code="CSC401", title="Final Year Project", lecturer_id=lec1.id)
    course2 = Course(code="CSC402", title="Software Engineering", lecturer_id=lec2.id)
    db.add_all([course1, course2])
    db.flush()

    students: list[Student] = []
    for reg in DEMO_STUDENTS:
        user = add_user("student", reg, f"Demo Student {reg[-3:]}")
        student = Student(user_id=user.id, registration_number=reg)
        db.add(student)
        db.flush()
        students.append(student)
    for student in students[:10]:
        db.add(Enrolment(student_id=student.id, course_id=course1.id))
    for student in students[5:10]:
        db.add(Enrolment(student_id=student.id, course_id=course2.id))

    login_student = _add_login_student(db, password_hash)  # appended last so earlier indices stay stable
    db.add_all([Enrolment(student_id=login_student.id, course_id=course1.id),
                Enrolment(student_id=login_student.id, course_id=course2.id)])

    open_session = ClassSession(course_id=course1.id, status="open", mode="verified")
    db.add(open_session)
    db.commit()
    return {
        "password": password,
        "login_student": LOGIN_STUDENT,
        "open_session_id": open_session.id,
        "student_ids": [s.id for s in students[:10]],
        "unenrolled_student_id": students[10].id,
        "course_ids": {"CSC401": course1.id, "CSC402": course2.id},
    }
