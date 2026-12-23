import json

import pytest
from cryptography.fernet import Fernet

from smart_attendance.face import (DEFAULT_THRESHOLD, FaceError, MockFaceEngine,
                                   best_match, cosine_similarity, decrypt_embedding,
                                   encrypt_embedding, is_match)


def test_identical_vectors_have_similarity_one():
    assert cosine_similarity([1.0, 2.0, 3.0], [1.0, 2.0, 3.0]) == pytest.approx(1.0)


def test_orthogonal_vectors_have_similarity_zero():
    assert cosine_similarity([1.0, 0.0], [0.0, 1.0]) == pytest.approx(0.0)


def test_zero_vector_and_mismatched_dimensions_are_rejected():
    with pytest.raises(ValueError):
        cosine_similarity([0.0, 0.0], [1.0, 0.0])
    with pytest.raises(ValueError):
        cosine_similarity([1.0], [1.0, 0.0])


def test_default_threshold_is_038_and_is_inclusive():
    assert DEFAULT_THRESHOLD == 0.38
    assert is_match(0.38)
    assert not is_match(0.37)


def test_mock_engine_reports_no_face_and_multiple_faces():
    engine = MockFaceEngine()
    with pytest.raises(FaceError) as none:
        engine.analyse(json.dumps({"kind": "none"}).encode())
    assert none.value.code == "no_face"
    with pytest.raises(FaceError) as many:
        engine.analyse(json.dumps({"kind": "many"}).encode())
    assert many.value.code == "multiple_faces"


def test_mock_engine_rejects_undecodable_image():
    with pytest.raises(FaceError) as err:
        MockFaceEngine().analyse(b"\x00\x01 not json")
    assert err.value.code == "invalid_image"


def test_embedding_encryption_round_trips_and_hides_values():
    fernet = Fernet(Fernet.generate_key())
    vector = [0.123456, -0.654321, 0.5]
    token = encrypt_embedding(vector, fernet)
    assert b"0.123456" not in token
    assert decrypt_embedding(token, fernet) == pytest.approx(vector)


def test_best_match_returns_closest_candidate_only_above_threshold():
    candidates = [(1, [1.0, 0.0, 0.0]), (2, [0.0, 1.0, 0.0])]
    assert best_match([0.9, 0.1, 0.0], candidates, DEFAULT_THRESHOLD) == 1
    assert best_match([0.0, 0.0, 1.0], candidates, DEFAULT_THRESHOLD) is None
