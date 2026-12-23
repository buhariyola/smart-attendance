"""Production face engine: InsightFace (buffalo_l pack: SCRFD detector + ArcFace recognition).

Pipeline per image:
  1. OpenCV decode, reject undecodable or tiny images, downscale very large images.
  2. Image quality: brightness and overexposure limits, Laplacian sharpness.
  3. InsightFace detection: exactly one face, minimum face size, frontal pose (yaw limit).
  4. ArcFace 512-d embedding, L2-normalised by InsightFace. Matching is cosine similarity.

LIVENESS IS NOT IMPLEMENTED. Nothing in this engine distinguishes a live person from a
photograph or a video of a face. Do not rely on it as an anti-spoofing control.
"""
from __future__ import annotations

import os
from typing import Any

from .face import FaceError

MAX_SIDE = 1280
MIN_SIDE = 120
EMBEDDING_DIM = 512
DEFAULT_MODEL = "buffalo_l"


def decode_image(image: bytes, np: Any, cv2: Any) -> Any:
    img = cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise FaceError("invalid_image", "image could not be decoded")
    h, w = img.shape[:2]
    if min(h, w) < MIN_SIDE:
        raise FaceError("image_too_small", "image is too small to analyse")
    scale = MAX_SIDE / max(h, w)
    if scale < 1.0:
        img = cv2.resize(img, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
    return img


def check_quality(img: Any, cv2: Any, min_brightness: float, max_brightness: float,
                  min_sharpness: float) -> None:
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    mean = float(gray.mean())
    if mean < min_brightness:
        raise FaceError("poor_lighting", "image is too dark")
    if mean > max_brightness:
        raise FaceError("poor_lighting", "image is overexposed")
    if float(cv2.Laplacian(gray, cv2.CV_64F).var()) < min_sharpness:
        raise FaceError("too_blurry", "hold the camera steady")


class InsightFaceEngine:
    def __init__(self, model_name: str | None = None, min_face_px: int = 80, max_yaw: float = 35.0,
                 min_sharpness: float = 60.0, min_brightness: float = 40.0,
                 max_brightness: float = 230.0) -> None:
        import cv2
        import numpy as np
        from insightface.app import FaceAnalysis

        self._cv2, self._np = cv2, np
        self._app = FaceAnalysis(name=model_name or os.environ.get("FACE_MODEL_NAME", DEFAULT_MODEL),
                                 providers=["CPUExecutionProvider"])
        self._app.prepare(ctx_id=-1, det_size=(640, 640))
        self._min_face_px = min_face_px
        self._max_yaw = max_yaw
        self._min_sharpness = min_sharpness
        self._min_brightness = min_brightness
        self._max_brightness = max_brightness

    def analyse(self, image: bytes) -> list[float]:
        img = decode_image(image, self._np, self._cv2)
        check_quality(img, self._cv2, self._min_brightness, self._max_brightness, self._min_sharpness)
        faces = self._app.get(img)
        if not faces:
            raise FaceError("no_face", "no face found")
        if len(faces) > 1:
            raise FaceError("multiple_faces", "more than one face in frame")
        face = faces[0]
        x1, y1, x2, y2 = (int(v) for v in face.bbox)
        if min(x2 - x1, y2 - y1) < self._min_face_px:
            raise FaceError("face_too_small", "move closer to the camera")
        pose = getattr(face, "pose", None)  # (pitch, yaw, roll) when the 3D landmark model is loaded
        if pose is not None and abs(float(pose[1])) > self._max_yaw:
            raise FaceError("pose_not_frontal", "face the camera directly")
        embedding = getattr(face, "normed_embedding", None)
        if embedding is None or len(embedding) != EMBEDDING_DIM:
            raise FaceError("embedding_failed", "face could not be encoded")
        return [float(v) for v in embedding]
