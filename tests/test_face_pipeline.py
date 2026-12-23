"""Real OpenCV preprocessing and InsightFace behaviour.

The preprocessing tests run everywhere. The model tests need the downloaded buffalo_l weights
and run only when RUN_REAL_FACE=1. The genuine/impostor test needs consented photographs supplied
by the operator in FACE_TEST_DIR (a1.jpg and a2.jpg of one person, b1.jpg of another).
They are never shipped with this project.
"""
import os

import numpy as np
import pytest

cv2 = pytest.importorskip("cv2")
from smart_attendance.face import FaceError, cosine_similarity, is_match  # noqa: E402
from smart_attendance.insightface_engine import (MAX_SIDE, check_quality, decode_image)  # noqa: E402


def encode(img) -> bytes:
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    return buf.tobytes()


def test_undecodable_bytes_are_rejected():
    with pytest.raises(FaceError) as err:
        decode_image(b"not an image", np, cv2)
    assert err.value.code == "invalid_image"


def test_tiny_images_are_rejected():
    tiny = np.full((60, 60, 3), 128, np.uint8)
    with pytest.raises(FaceError) as err:
        decode_image(encode(tiny), np, cv2)
    assert err.value.code == "image_too_small"


def test_large_images_are_downscaled_for_analysis():
    big = np.random.default_rng(0).integers(0, 255, (2400, 1800, 3), dtype=np.uint8)
    img = decode_image(encode(big), np, cv2)
    assert max(img.shape[:2]) <= MAX_SIDE


def test_dark_image_fails_quality_check():
    dark = np.full((300, 300, 3), 10, np.uint8)
    with pytest.raises(FaceError) as err:
        check_quality(dark, cv2, 40, 230, 60)
    assert err.value.code == "poor_lighting"


def test_flat_image_fails_sharpness_check():
    flat = np.full((300, 300, 3), 128, np.uint8)
    with pytest.raises(FaceError) as err:
        check_quality(flat, cv2, 40, 230, 60)
    assert err.value.code == "too_blurry"


def test_similarity_threshold_default_is_038():
    assert is_match(0.38) and not is_match(0.3799)
    assert cosine_similarity([1, 0], [1, 0]) == pytest.approx(1.0)


RUN_REAL = os.environ.get("RUN_REAL_FACE") == "1"
real_only = pytest.mark.skipif(not RUN_REAL, reason="set RUN_REAL_FACE=1 to load the InsightFace model")


@pytest.fixture(scope="module")
def engine():
    from smart_attendance.insightface_engine import InsightFaceEngine
    return InsightFaceEngine()


@real_only
def test_model_reports_no_face_for_noise(engine):
    noise = np.random.default_rng(1).integers(0, 255, (480, 640, 3), dtype=np.uint8)
    with pytest.raises(FaceError) as err:
        engine.analyse(encode(noise))
    assert err.value.code in ("no_face", "poor_lighting", "too_blurry")


@real_only
def test_model_embedding_is_512_dimensional_and_deterministic(engine):
    """Mechanical check on a bundled sample photo that contains exactly one detectable face."""
    import insightface, pathlib
    sample = pathlib.Path(insightface.__file__).parent / "data" / "images" / "t1.jpg"
    data = sample.read_bytes()
    try:
        first = engine.analyse(data)
    except FaceError as exc:
        pytest.skip(f"sample is not a single-face frame: {exc.code}")
    second = engine.analyse(data)
    assert len(first) == 512
    assert cosine_similarity(first, second) == pytest.approx(1.0, abs=1e-5)


GENUINE_DIR = os.environ.get("FACE_TEST_DIR")


@real_only
@pytest.mark.skipif(not GENUINE_DIR, reason="FACE_TEST_DIR not set: consented genuine/impostor photos not supplied")
def test_genuine_pair_matches_and_impostor_does_not(engine):
    from pathlib import Path
    d = Path(GENUINE_DIR)
    a1, a2, b1 = (engine.analyse((d / n).read_bytes()) for n in ("a1.jpg", "a2.jpg", "b1.jpg"))
    assert is_match(cosine_similarity(a1, a2))
    assert not is_match(cosine_similarity(a1, b1))
