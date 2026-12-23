import pytest

from smart_attendance.qr import (QRTokenError, issue_qr, qr_key_from_env, verify_qr)
from tests.conftest import QR_KEY


def test_valid_token_round_trips_student_and_version():
    claim = verify_qr(issue_qr(7, 3, QR_KEY), QR_KEY)
    assert (claim.student_id, claim.qr_version) == (7, 3)


def test_token_signed_with_another_key_is_rejected():
    forged = issue_qr(7, 3, b"attacker-key-that-is-long-enough-0000000")
    with pytest.raises(QRTokenError):
        verify_qr(forged, QR_KEY)


def test_altered_payload_with_original_signature_is_rejected():
    original = issue_qr(7, 3, QR_KEY)
    _, signature = original.split(".")
    other_payload, _ = issue_qr(99, 3, QR_KEY).split(".")
    with pytest.raises(QRTokenError):
        verify_qr(f"{other_payload}.{signature}", QR_KEY)


@pytest.mark.parametrize("junk", ["", "no-dot", "a.b.c", "!!!.???"])
def test_malformed_tokens_are_rejected(junk):
    with pytest.raises(QRTokenError):
        verify_qr(junk, QR_KEY)


def test_token_does_not_contain_registration_number():
    assert "NWU" not in issue_qr(7, 3, QR_KEY)


def test_signing_key_must_be_set_and_long_enough():
    with pytest.raises(RuntimeError):
        qr_key_from_env(None)
    with pytest.raises(RuntimeError):
        qr_key_from_env("short")
    assert qr_key_from_env("x" * 32) == b"x" * 32
