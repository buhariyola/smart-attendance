"""Face matching behind an interface. Production uses InsightFace; tests use MockFaceEngine."""
from __future__ import annotations

import json
import math
from typing import Protocol, Sequence

from cryptography.fernet import Fernet

DEFAULT_THRESHOLD = 0.38


class FaceError(Exception):
    """A capture problem. `code` is machine readable, e.g. no_face, multiple_faces, liveness_failed."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class FaceEngine(Protocol):
    def analyse(self, image: bytes) -> list[float]:
        """Return one embedding for exactly one live face, or raise FaceError."""


def cosine_similarity(a: Sequence[float], b: Sequence[float]) -> float:
    if len(a) != len(b) or not a:
        raise ValueError("embeddings must be non-empty and of equal length")
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0 or norm_b == 0:
        raise ValueError("zero-length embedding")
    return sum(x * y for x, y in zip(a, b)) / (norm_a * norm_b)


def is_match(similarity: float, threshold: float = DEFAULT_THRESHOLD) -> bool:
    return similarity >= threshold


def best_match(probe: Sequence[float], candidates: Sequence[tuple[int, Sequence[float]]],
               threshold: float = DEFAULT_THRESHOLD) -> int | None:
    """Return the student id with the highest similarity, if it clears the threshold."""
    best_id: int | None = None
    best_score = -2.0
    for student_id, vector in candidates:
        score = cosine_similarity(probe, vector)
        if score > best_score:
            best_id, best_score = student_id, score
    return best_id if best_id is not None and is_match(best_score, threshold) else None


def encrypt_embedding(vector: Sequence[float], fernet: Fernet) -> bytes:
    return fernet.encrypt(json.dumps([float(x) for x in vector]).encode("utf-8"))


def decrypt_embedding(token: bytes, fernet: Fernet) -> list[float]:
    return [float(x) for x in json.loads(fernet.decrypt(token))]


class MockFaceEngine:
    """Test double. Image bytes are JSON: {"kind": face|photo|none|many|dark, "embedding": [...]}."""

    def analyse(self, image: bytes) -> list[float]:
        try:
            doc = json.loads(image)
        except ValueError as exc:
            raise FaceError("invalid_image", "image could not be decoded") from exc
        kind = doc.get("kind", "face")
        if kind == "none":
            raise FaceError("no_face", "no face found")
        if kind == "many":
            raise FaceError("multiple_faces", "more than one face in frame")
        if kind == "photo":
            raise FaceError("liveness_failed", "capture looks like a photograph")
        if kind == "dark":
            raise FaceError("poor_lighting", "image too dark to analyse")
        return [float(x) for x in doc["embedding"]]
