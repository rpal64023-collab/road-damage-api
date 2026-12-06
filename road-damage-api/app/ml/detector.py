"""ONNX Runtime inference for the YOLO26n road damage model (800x800, 4 classes).

The exported model is not end-to-end, so raw output [1, 8, 13125] is decoded here:
4 box values (cx, cy, w, h in letterboxed pixels) + 4 class scores per candidate,
followed by class-aware non-maximum suppression.
"""
import time
from dataclasses import dataclass
from threading import Lock

import cv2
import numpy as np
import onnxruntime as ort

from app.config import CONF_THRESHOLD, IOU_THRESHOLD, MODEL_PATH

CLASS_NAMES = ["Longitudinal", "Transverse", "Alligator", "Pothole"]
COLORS = {  # BGR
    "Longitudinal": (255, 160, 0),
    "Transverse": (0, 200, 255),
    "Alligator": (0, 0, 255),
    "Pothole": (0, 200, 0),
}
INPUT_SIZE = 800


@dataclass
class Box:
    damage_class: str
    confidence: float
    x1: float
    y1: float
    x2: float
    y2: float


class RoadDamageDetector:
    def __init__(self, model_path=MODEL_PATH):
        self.session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name
        self._lock = Lock()

    @staticmethod
    def _letterbox(img: np.ndarray):
        h, w = img.shape[:2]
        ratio = min(INPUT_SIZE / h, INPUT_SIZE / w)
        new_w, new_h = int(round(w * ratio)), int(round(h * ratio))
        resized = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
        left, top = (INPUT_SIZE - new_w) // 2, (INPUT_SIZE - new_h) // 2
        canvas = np.full((INPUT_SIZE, INPUT_SIZE, 3), 114, dtype=np.uint8)
        canvas[top : top + new_h, left : left + new_w] = resized
        return canvas, ratio, left, top

    def predict(self, img_bgr: np.ndarray, conf=CONF_THRESHOLD, iou=IOU_THRESHOLD):
        h, w = img_bgr.shape[:2]
        canvas, ratio, left, top = self._letterbox(img_bgr)
        blob = canvas[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32) / 255.0

        start = time.perf_counter()
        with self._lock:
            raw = self.session.run(None, {self.input_name: blob})[0]
        elapsed_ms = (time.perf_counter() - start) * 1000

        preds = raw[0].T  # (13125, 8)
        scores = preds[:, 4:]
        cls_ids = scores.argmax(1)
        confs = scores.max(1)
        keep = confs >= conf
        preds, cls_ids, confs = preds[keep], cls_ids[keep], confs[keep]
        if len(preds) == 0:
            return [], elapsed_ms

        cx, cy, bw, bh = preds[:, 0], preds[:, 1], preds[:, 2], preds[:, 3]
        # map back to original image coordinates
        x1 = np.clip((cx - bw / 2 - left) / ratio, 0, w)
        y1 = np.clip((cy - bh / 2 - top) / ratio, 0, h)
        x2 = np.clip((cx + bw / 2 - left) / ratio, 0, w)
        y2 = np.clip((cy + bh / 2 - top) / ratio, 0, h)

        boxes_xywh = np.stack([x1, y1, x2 - x1, y2 - y1], 1)
        indices = cv2.dnn.NMSBoxesBatched(
            boxes_xywh.tolist(), confs.tolist(), cls_ids.tolist(), conf, iou
        )
        detections = [
            Box(CLASS_NAMES[int(cls_ids[i])], float(confs[i]),
                float(x1[i]), float(y1[i]), float(x2[i]), float(y2[i]))
            for i in np.array(indices).flatten()
        ]
        detections.sort(key=lambda d: d.confidence, reverse=True)
        return detections, elapsed_ms


def draw_detections(img_bgr: np.ndarray, detections: list[Box]) -> np.ndarray:
    out = img_bgr.copy()
    thickness = max(2, round(max(out.shape[:2]) / 400))
    for d in detections:
        color = COLORS.get(d.damage_class, (255, 255, 255))
        p1, p2 = (int(d.x1), int(d.y1)), (int(d.x2), int(d.y2))
        cv2.rectangle(out, p1, p2, color, thickness)
        label = f"{d.damage_class} {d.confidence:.2f}"
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.6, 1)
        # keep the label inside the image when the box touches the top edge
        top = p1[1] - th - 8 if p1[1] - th - 8 >= 0 else p1[1]
        cv2.rectangle(out, (p1[0], top), (p1[0] + tw + 6, top + th + 8), color, -1)
        cv2.putText(out, label, (p1[0] + 3, top + th + 3), cv2.FONT_HERSHEY_SIMPLEX, 0.6,
                    (255, 255, 255), 1, cv2.LINE_AA)
    return out


_detector: RoadDamageDetector | None = None


def get_detector() -> RoadDamageDetector:
    """Load the model once, on first use."""
    global _detector
    if _detector is None:
        _detector = RoadDamageDetector()
    return _detector
