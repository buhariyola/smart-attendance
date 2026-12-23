import pytest

from smart_attendance import audit
from smart_attendance.models import AuditLog


def test_audit_entry_is_written_with_details(db):
    audit.write_audit(db, action="login.success", user_id=3, ip_address="10.0.0.1",
                      target_type="user", target_id=3, details={"via": "password"})
    db.commit()
    entry = db.query(AuditLog).one()
    assert entry.action == "login.success"
    assert entry.target_id == "3"
    assert entry.details == {"via": "password"}


def test_audit_entries_cannot_be_updated(db):
    audit.write_audit(db, action="login.failure")
    db.commit()
    entry = db.query(AuditLog).one()
    entry.action = "tampered"
    with pytest.raises(RuntimeError):
        db.commit()
    db.rollback()


def test_audit_entries_cannot_be_deleted(db):
    audit.write_audit(db, action="export.csv")
    db.commit()
    db.delete(db.query(AuditLog).one())
    with pytest.raises(RuntimeError):
        db.commit()
    db.rollback()
