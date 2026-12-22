"""Yapilandirma ve sonuc veri modelleri."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any


DEFAULT_TRACKER_YAML = str(
    Path(__file__).resolve().parent / "bytetrack_football.yaml"
)


@dataclass
class AnalysisConfig:
    """Futbol taktik analiz motoru icin ayarlar."""

    # Model & tracking
    model_name: str = "yolov8n.pt"
    tracker_config: str = DEFAULT_TRACKER_YAML
    conf_threshold: float = 0.25
    iou_threshold: float = 0.50
    imgsz: int = 640
    device: str = "auto"
    detect_ball: bool = True

    # Video limits & performance
    max_width: int = 1280
    max_duration_sec: float = 0.0  # 0 = sinirsiz, testlerde 10-30sn onerilir
    preserve_audio: bool = True

    # Visual tactical overlays
    render_mode: str = "real"  # "real" veya "pitch_3d" (9:16 Shorts 3D saha)
    tactical_title: str = ""
    draw_circles: bool = True
    draw_ids: bool = True
    draw_arrows: bool = True
    draw_trails: bool = True
    draw_hud: bool = True
    trail_length: int = 18
    smoothing_alpha: float = 0.45
    min_arrow_speed_px: float = 2.0
    arrow_scale: float = 3.5
    max_missing_frames: int = 35

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class AnalysisProgress:
    """Anlik islem ilerleme bilgisi."""

    stage: str
    message: str
    progress_percent: float
    current_frame: int = 0
    total_frames: int = 0
    active_players: int = 0
    unique_players: int = 0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class PlayerSummary:
    """Tek bir takip edilen oyuncunun ozet metrikleri."""

    track_id: int
    frames_visible: int
    distance_px: float
    avg_speed_px_per_sec: float
    color_hex: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class AnalysisResult:
    """Analiz tamamlandiginda donen sonuc ozeti."""

    input_path: str
    output_path: str
    width: int
    height: int
    fps: float
    total_frames_processed: int
    duration_sec: float
    processing_time_sec: float
    unique_players_tracked: int
    max_simultaneous_players: int
    avg_players_per_frame: float
    audio_preserved: bool
    device_used: str
    model_used: str
    top_players: list[PlayerSummary] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["top_players"] = [p.to_dict() for p in self.top_players]
        return data
