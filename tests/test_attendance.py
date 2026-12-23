import json

from sqlalchemy import func, select

from smart_attendance import attendance
from smart_attendance.attendance import Check
from smart_attendance.models import AttendanceRecord, AuditLog, Student
from smart_attendance.qr import issue_qr
from smart_attendance.face import MockFaceEngine
from tests.conftest import QR_KEY

ENGINE = MockFaceEngine()


def token_for(student: Student) -> str:
    return issue_qr(student.id, student.qr_version, QR_KEY)


def image(embedding, kind="face") -> bytes:
    return json.dumps({"kind": kind, "embedding": embedding}).encode()


def only_record(db) -> AttendanceRecord:
    return db.scalars(select(AttendanceRecord)).one()


def test_valid_code_with_matching_face_is_verified(db, world):
    scan = attendance.check_scan(db, world.session, token_for(world.enrolled), QR_KEY)
    assert scan.check is Check.PROCEED
    outcome = attendance.face_attempt(
        db, world.session, scan.student_id, image([1.0, 0.1, 0.0]), engine=ENGINE,
        templates=[[1.0, 0.1, 0.0]], attempt_no=1)
    assert outcome == "verified"
    record = only_record(db)
    assert (record.status, record.method) == ("verified", "both")


def test_valid_code_with_another_persons_face_is_flagged_after_three_attempts(db, world):
    student_id = world.enrolled.id
    probe = image([1.0, 0.0, 0.0])
    other_person = [[0.0, 0.0, 1.0]]
    results = [attendance.face_attempt(db, world.session, student_id, probe, engine=ENGINE,
                                       templates=other_person, attempt_no=n)
               for n in (1, 2, 3)]
    assert results == ["retry", "retry", "flagged"]
    assert only_record(db).status == "flagged"


def test_photograph_fails_liveness_and_is_flagged_immediately(db, world):
    outcome = attendance.face_attempt(
        db, world.session, world.enrolled.id, image([1.0, 0.0, 0.0], kind="photo"),
        engine=ENGINE, templates=[[1.0, 0.0, 0.0]], attempt_no=1)
    assert outcome == "flagged"
    assert only_record(db).review_note == "failed liveness check"


def test_forged_token_is_rejected_and_logged(db, world):
    forged = issue_qr(world.enrolled.id, 1, b"attacker-key-that-is-long-enough-0000000")
    scan = attendance.check_scan(db, world.session, forged, QR_KEY)
    assert (scan.check, scan.reason) == (Check.REJECTED, "invalid_qr")
    assert db.scalar(select(func.count(AuditLog.id)).where(
        AuditLog.action == "attendance.scan_rejected")) == 1


def test_altered_token_is_rejected(db, world):
    genuine = token_for(world.enrolled)
    _, signature = genuine.split(".")
    other_payload, _ = token_for(world.outsider).split(".")
    scan = attendance.check_scan(db, world.session, f"{other_payload}.{signature}", QR_KEY)
    assert scan.check is Check.REJECTED


def test_student_not_enrolled_in_course_is_rejected(db, world):
    scan = attendance.check_scan(db, world.session, token_for(world.outsider), QR_KEY)
    assert (scan.check, scan.reason) == (Check.REJECTED, "not_enrolled")


def test_second_scan_in_same_session_is_duplicate_and_record_unchanged(db, world):
    attendance.mark_qr_only(db, world.session, world.enrolled.id)
    scan = attendance.check_scan(db, world.session, token_for(world.enrolled), QR_KEY)
    assert scan.check is Check.DUPLICATE
    record = only_record(db)
    assert (record.method, record.status) == ("qr", "flagged")


def test_qr_only_mode_with_poor_lighting_is_saved_as_flagged(db, world):
    outcome = attendance.mark_qr_only(db, world.session, world.enrolled.id)
    assert outcome == "flagged"
    assert only_record(db).method == "qr"


def test_reissued_qr_invalidates_the_old_code(db, world):
    old_token = token_for(world.enrolled)
    world.enrolled.qr_version += 1
    db.commit()
    scan = attendance.check_scan(db, world.session, old_token, QR_KEY)
    assert (scan.check, scan.reason) == (Check.REJECTED, "qr_revoked")


def test_scan_into_closed_session_is_rejected(db, world):
    world.session.status = "closed"
    db.commit()
    scan = attendance.check_scan(db, world.session, token_for(world.enrolled), QR_KEY)
    assert scan.reason == "session_closed"


def test_face_only_mode_matches_only_within_course_candidates(db, world):
    probe = image([0.0, 1.0, 0.0])
    outcome = attendance.face_only_attempt(
        db, world.session, probe, engine=ENGINE,
        candidates=[(world.enrolled.id, [0.0, 1.0, 0.0])])
    assert outcome == "verified"
    assert only_record(db).method == "face"


def test_face_only_mode_without_a_match_writes_no_record(db, world):
    outcome = attendance.face_only_attempt(
        db, world.session, image([1.0, 0.0, 0.0]), engine=ENGINE,
        candidates=[(world.enrolled.id, [0.0, 1.0, 0.0])])
    assert outcome == "no_match"
    assert db.scalar(select(func.count(AttendanceRecord.id))) == 0
