"""YOLO oyuncu tespiti ve ByteTrack coklu nesne takibi modulu (ONNX + Ultralytics destekli)."""

from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import urllib.request
from typing import Any

import cv2
import numpy as np

from .bytetrack_lite import ByteTrackLite
from .config import AnalysisConfig

PERSON_CLASS_ID = 0
SPORTS_BALL_CLASS_ID = 32
DEFAULT_ONNX_URL = (
    "https://raw.githubusercontent.com/obilim79/ai-futbol-taktik-analiz/"
    "main/models/yolov8n.onnx"
)


@dataclass
class FrameDetections:
    """Tek bir video karesindeki oyuncu ve top tespitleri."""

    players: list[tuple[int, tuple[float, float, float, float], float]]
    balls: list[tuple[tuple[float, float, float, float], float]]


def resolve_device(requested: str = "auto") -> str:
    """Uygun calisma cihazini (cuda / mps / cpu) otomatik belirler."""
    if requested != "auto":
        return requested
    if os.getenv("USE_ONNX", "").lower() in ("1", "true", "yes"):
        return "cpu"
    try:
        import torch

        if torch.cuda.is_available():
            return "cuda"
        if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            return "mps"
    except Exception:
        pass
    return "cpu"


def _should_use_onnx() -> bool:
    flag = os.getenv("USE_ONNX", "").lower()
    if flag in ("1", "true", "yes"):
        return True
    if flag in ("0", "false", "no"):
        return False
    try:
        import ultralytics  # noqa: F401

        return False
    except ImportError:
        return True


def _letterbox(
    img: np.ndarray, new_size: int = 640
) -> tuple[np.ndarray, float, tuple[int, int]]:
    h, w = img.shape[:2]
    scale = min(new_size / h, new_size / w)
    nw, nh = int(round(w * scale)), int(round(h * scale))
    resized = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
    pad_w = (new_size - nw) // 2
    pad_h = (new_size - nh) // 2
    canvas = np.full((new_size, new_size, 3), 114, dtype=np.uint8)
    canvas[pad_h : pad_h + nh, pad_w : pad_w + nw] = resized
    return canvas, scale, (pad_w, pad_h)


def _ensure_onnx_model() -> Path:
    local_override = os.getenv("YOLO_ONNX_PATH", "").strip()
    if local_override and Path(local_override).exists():
        return Path(local_override)

    repo_root = Path(__file__).resolve().parent.parent.parent
    for candidate in (repo_root / "models" / "yolov8n.onnx", repo_root / "yolov8n.onnx"):
        if candidate.exists():
            return candidate

    cache_path = Path("/tmp/models/yolov8n.onnx")
    if cache_path.exists() and cache_path.stat().st_size > 1_000_000:
        return cache_path

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    url = os.getenv("YOLO_ONNX_URL", DEFAULT_ONNX_URL)
    tmp_path = cache_path.with_suffix(".onnx.tmp")
    req = urllib.request.Request(
        url, headers={"User-Agent": "AI-Futbol-Taktik-Analiz/1.0"}
    )
    with urllib.request.urlopen(req, timeout=60) as resp, tmp_path.open("wb") as out:
        while True:
            chunk = resp.read(1024 * 256)
            if not chunk:
                break
            out.write(chunk)
    tmp_path.replace(cache_path)
    return cache_path


class PlayerDetectorTracker:
    """Acik kaynak YOLOv8 + ByteTrack tespit ve takip motoru (ONNX Runtime / Ultralytics)."""

    def __init__(self, config: AnalysisConfig) -> None:
        self.config = config
        self.use_onnx = _should_use_onnx()
        self.device = "cpu" if self.use_onnx else resolve_device(config.device)
        self._model: Any = None
        self._ort_session: Any = None
        self._ort_input_name: str = ""
        self._byte_tracker = ByteTrackLite(
            track_high_thresh=max(0.25, config.conf_threshold),
            track_low_thresh=0.10,
            new_track_thresh=max(0.30, config.conf_threshold),
            track_buffer=45,
            match_iou_thresh=0.20,
        )
        self._fallback_id_counter = 10000

    def load(self) -> None:
        """YOLO modelini yukler (hafif ONNX veya Ultralytics PyTorch)."""
        if self.use_onnx:
            if self._ort_session is not None:
                return
            import onnxruntime as ort

            onnx_path = _ensure_onnx_model()
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = max(1, min(2, os.cpu_count() or 1))
            opts.inter_op_num_threads = 1
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            self._ort_session = ort.InferenceSession(
                str(onnx_path),
                sess_options=opts,
                providers=["CPUExecutionProvider"],
            )
            self._ort_input_name = self._ort_session.get_inputs()[0].name
            return

        if self._model is not None:
            return
        from ultralytics import YOLO

        model_ref = self.config.model_name
        model_path = Path(model_ref)
        if model_path.is_absolute() and not model_path.exists():
            fallback_dir = Path("/tmp/ultralytics")
            fallback_dir.mkdir(parents=True, exist_ok=True)
            model_ref = str(fallback_dir / model_path.name)

        self._model = YOLO(model_ref)

    def reset_tracker(self) -> None:
        """Yeni bir video icin ByteTrack dahili takip durumunu sifirlar."""
        self._byte_tracker.reset()
        if (
            self._model is not None
            and getattr(self._model, "predictor", None) is not None
        ):
            self._model.predictor = None

    def unload(self) -> None:
        """FFmpeg kodlama oncesi 512MB Cloud Run sinirini korumak icin model bellegini bosaltir."""
        self._ort_session = None
        self._ort_input_name = ""
        self._model = None

    def track_frame(self, frame: np.ndarray) -> FrameDetections:
        """Bir karede futbolculari (ve istege bagli topu) tespit edip takip eder."""
        if self.use_onnx:
            return self._track_frame_onnx(frame)
        return self._track_frame_ultralytics(frame)

    def _track_frame_onnx(self, frame: np.ndarray) -> FrameDetections:
        if self._ort_session is None:
            self.load()

        imgsz = 640
        frame_h, frame_w = frame.shape[:2]
        padded, scale, (pad_w, pad_h) = _letterbox(frame, imgsz)
        rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB)
        blob = np.transpose(rgb, (2, 0, 1)).astype(np.float32) / 255.0
        blob = np.expand_dims(blob, axis=0)

        outputs = self._ort_session.run(None, {self._ort_input_name: blob})
        # YOLOv8 cikti sekli: (1, 84, 8400) -> (8400, 84)
        preds = outputs[0][0].T

        boxes_cxcywh = preds[:, :4]
        class_scores = preds[:, 4:]

        person_scores = class_scores[:, PERSON_CLASS_ID]
        low_thresh = min(0.12, self.config.conf_threshold)

        # Oyuncu adaylari (ByteTrack iki asamali eslestirme icin dusuk esikle topla)
        p_mask = person_scores >= low_thresh
        p_boxes_raw = boxes_cxcywh[p_mask]
        p_confs = person_scores[p_mask]

        player_boxes_xyxy: list[list[float]] = []
        player_scores_kept: list[float] = []

        if len(p_boxes_raw) > 0:
            x1 = (p_boxes_raw[:, 0] - p_boxes_raw[:, 2] * 0.5 - pad_w) / scale
            y1 = (p_boxes_raw[:, 1] - p_boxes_raw[:, 3] * 0.5 - pad_h) / scale
            x2 = (p_boxes_raw[:, 0] + p_boxes_raw[:, 2] * 0.5 - pad_w) / scale
            y2 = (p_boxes_raw[:, 1] + p_boxes_raw[:, 3] * 0.5 - pad_h) / scale

            x1 = np.clip(x1, 0, frame_w)
            y1 = np.clip(y1, 0, frame_h)
            x2 = np.clip(x2, 0, frame_w)
            y2 = np.clip(y2, 0, frame_h)

            w = x2 - x1
            h = y2 - y1
            valid = (w >= 8) & (h >= 12) & ~((w > frame_w * 0.75) & (h > frame_h * 0.85))
            if np.any(valid):
                nms_boxes = np.stack([x1[valid], y1[valid], w[valid], h[valid]], axis=1).tolist()
                nms_scores = p_confs[valid].astype(float).tolist()
                keep = cv2.dnn.NMSBoxes(
                    nms_boxes, nms_scores, low_thresh, self.config.iou_threshold
                )
                if len(keep) > 0:
                    for idx in np.array(keep).reshape(-1):
                        bx, by, bw, bh = nms_boxes[int(idx)]
                        player_boxes_xyxy.append([bx, by, bx + bw, by + bh])
                        player_scores_kept.append(nms_scores[int(idx)])

        tracked_players = self._byte_tracker.update(
            np.array(player_boxes_xyxy, dtype=np.float32)
            if player_boxes_xyxy
            else np.zeros((0, 4), dtype=np.float32),
            np.array(player_scores_kept, dtype=np.float32)
            if player_scores_kept
            else np.zeros((0,), dtype=np.float32),
        )

        # Top tespiti (istege bagli)
        balls: list[tuple[tuple[float, float, float, float], float]] = []
        if self.config.detect_ball:
            ball_scores = class_scores[:, SPORTS_BALL_CLASS_ID]
            b_mask = ball_scores >= max(0.20, self.config.conf_threshold)
            if np.any(b_mask):
                b_raw = boxes_cxcywh[b_mask]
                b_confs = ball_scores[b_mask]
                best = int(np.argmax(b_confs))
                bx1 = float(np.clip((b_raw[best, 0] - b_raw[best, 2] * 0.5 - pad_w) / scale, 0, frame_w))
                by1 = float(np.clip((b_raw[best, 1] - b_raw[best, 3] * 0.5 - pad_h) / scale, 0, frame_h))
                bx2 = float(np.clip((b_raw[best, 0] + b_raw[best, 2] * 0.5 - pad_w) / scale, 0, frame_w))
                by2 = float(np.clip((b_raw[best, 1] + b_raw[best, 3] * 0.5 - pad_h) / scale, 0, frame_h))
                if (bx2 - bx1) >= 4 and (by2 - by1) >= 4 and (bx2 - bx1) < frame_w * 0.25:
                    balls.append(((bx1, by1, bx2, by2), float(b_confs[best])))

        return FrameDetections(players=tracked_players, balls=balls)

    def _track_frame_ultralytics(self, frame: np.ndarray) -> FrameDetections:
        if self._model is None:
            self.load()

        classes = [PERSON_CLASS_ID]
        if self.config.detect_ball:
            classes.append(SPORTS_BALL_CLASS_ID)

        results = self._model.track(
            source=frame,
            persist=True,
            tracker=self.config.tracker_config,
            classes=classes,
            conf=self.config.conf_threshold,
            iou=self.config.iou_threshold,
            imgsz=self.config.imgsz,
            device=self.device,
            verbose=False,
        )

        players: list[tuple[int, tuple[float, float, float, float], float]] = []
        balls: list[tuple[tuple[float, float, float, float], float]] = []

        if not results:
            return FrameDetections(players=players, balls=balls)

        boxes = results[0].boxes
        if boxes is None or len(boxes) == 0:
            return FrameDetections(players=players, balls=balls)

        frame_h, frame_w = frame.shape[:2]
        xyxy_list = boxes.xyxy.cpu().numpy()
        cls_list = boxes.cls.cpu().numpy().astype(int)
        conf_list = boxes.conf.cpu().numpy()
        ids = boxes.id.cpu().numpy().astype(int) if boxes.id is not None else None

        for idx, (xyxy, cls_id, conf) in enumerate(zip(xyxy_list, cls_list, conf_list)):
            x1, y1, x2, y2 = (
                float(xyxy[0]),
                float(xyxy[1]),
                float(xyxy[2]),
                float(xyxy[3]),
            )
            w = x2 - x1
            h = y2 - y1

            if cls_id == SPORTS_BALL_CLASS_ID:
                if w >= 4 and h >= 4 and w < frame_w * 0.25:
                    balls.append(((x1, y1, x2, y2), float(conf)))
                continue

            if cls_id != PERSON_CLASS_ID:
                continue

            if w < 8 or h < 12:
                continue
            if w > frame_w * 0.75 and h > frame_h * 0.85:
                continue

            if ids is not None:
                track_id = int(ids[idx])
            else:
                self._fallback_id_counter += 1
                track_id = self._fallback_id_counter

            players.append((track_id, (x1, y1, x2, y2), float(conf)))

        return FrameDetections(players=players, balls=balls)
