"""YOLO oyuncu tespiti ve ByteTrack coklu nesne takibi modulu."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from .config import AnalysisConfig

PERSON_CLASS_ID = 0
SPORTS_BALL_CLASS_ID = 32


@dataclass
class FrameDetections:
    """Tek bir video karesindeki oyuncu ve top tespitleri."""

    players: list[tuple[int, tuple[float, float, float, float], float]]
    balls: list[tuple[tuple[float, float, float, float], float]]


def resolve_device(requested: str = "auto") -> str:
    """Uygun calisma cihazini (cuda / mps / cpu) otomatik belirler."""
    if requested != "auto":
        return requested
    try:
        import torch

        if torch.cuda.is_available():
            return "cuda"
        if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            return "mps"
    except Exception:
        pass
    return "cpu"


class PlayerDetectorTracker:
    """Ultralytics YOLO + ByteTrack tabanli acik kaynak oyuncu tespit ve takip motoru."""

    def __init__(self, config: AnalysisConfig) -> None:
        self.config = config
        self.device = resolve_device(config.device)
        self._model: Any = None
        self._fallback_id_counter = 10000

    def load(self) -> None:
        """YOLO modelini yukler (ilk calismada acik kaynak agirlik dosyasini indirir)."""
        if self._model is not None:
            return
        from pathlib import Path
        from ultralytics import YOLO

        model_ref = self.config.model_name
        model_path = Path(model_ref)
        if model_path.is_absolute() and not model_path.exists():
            # On-indirme yapilmadiysa yazilabilir /tmp altina indir
            fallback_dir = Path("/tmp/ultralytics")
            fallback_dir.mkdir(parents=True, exist_ok=True)
            model_ref = str(fallback_dir / model_path.name)

        self._model = YOLO(model_ref)

    def reset_tracker(self) -> None:
        """Yeni bir video icin ByteTrack dahili takip durumunu sifirlar."""
        if self._model is not None and getattr(self._model, "predictor", None) is not None:
            self._model.predictor = None

    def track_frame(self, frame: np.ndarray) -> FrameDetections:
        """Bir karede futbolculari (ve istege bagli topu) tespit edip takip eder."""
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

            # Asiri kucuk gurultu veya tam ekran kaplayan hatali kutulari ele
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
