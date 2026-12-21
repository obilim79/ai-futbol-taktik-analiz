"""Oyuncu takip durumu, hareket gecmisi ve yon vektoru hesaplayicisi."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
import math

from .config import AnalysisConfig, PlayerSummary

# Saha yesiline karsi yuksek kontrastli BGR renk paleti
TACTICAL_PALETTE_BGR: tuple[tuple[int, int, int], ...] = (
    (255, 212, 0),    # Elektrik Camgobegi (Cyan)
    (60, 180, 255),   # Parlak Turuncu-Altin
    (114, 94, 255),   # Mercan Kirmizi
    (255, 110, 199),  # Neon Pembe-Magenta
    (80, 245, 255),   # Canli Sari
    (255, 155, 70),   # Gok Mavisi
    (140, 255, 180),  # Nane Acik Yesil
    (230, 120, 255),  # Lavanta Mor
    (70, 225, 255),   # Amber
    (255, 235, 130),  # Buz Mavisi
    (120, 140, 255),  # Somon
    (200, 255, 90),   # Turkuaz-Limon
)


def bgr_to_hex(bgr: tuple[int, int, int]) -> str:
    b, g, r = bgr
    return f"#{r:02x}{g:02x}{b:02x}"


@dataclass
class TrackedPlayerState:
    """Tek bir benzersiz oyuncunun tum kareler boyunca takip durumu."""

    track_id: int
    color_bgr: tuple[int, int, int]
    trail: deque[tuple[float, float]] = field(default_factory=deque)
    smoothed_pos: tuple[float, float] | None = None
    velocity: tuple[float, float] = (0.0, 0.0)
    speed_px: float = 0.0
    last_bbox: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    last_confidence: float = 0.0
    last_seen_frame: int = -1
    frames_visible: int = 0
    total_distance_px: float = 0.0


class TrackerStateManager:
    """Tum oyuncularin konum gecmisi, hiz ve hareket yonlerini yonetir."""

    def __init__(self, config: AnalysisConfig) -> None:
        self.config = config
        self.players: dict[int, TrackedPlayerState] = {}
        self._color_map: dict[int, tuple[int, int, int]] = {}
        self._next_color_idx = 0

    def _get_color(self, track_id: int) -> tuple[int, int, int]:
        if track_id not in self._color_map:
            color = TACTICAL_PALETTE_BGR[
                self._next_color_idx % len(TACTICAL_PALETTE_BGR)
            ]
            self._color_map[track_id] = color
            self._next_color_idx += 1
        return self._color_map[track_id]

    def update(
        self,
        frame_idx: int,
        detections: list[tuple[int, tuple[float, float, float, float], float]],
    ) -> list[TrackedPlayerState]:
        """Guncel karedeki tespitlerle oyuncu hareket gecmisini gunceller.

        Args:
            frame_idx: 0-tabanli kare numarasi.
            detections: (track_id, (x1, y1, x2, y2), confidence) listesi.

        Returns:
            Bu karede gorunur olan TrackedPlayerState listesi.
        """
        active_states: list[TrackedPlayerState] = []
        alpha = self.config.smoothing_alpha

        for track_id, bbox, conf in detections:
            x1, y1, x2, y2 = bbox
            # Ayak / zemin temas noktasi: kutunun alt ortasi
            foot_x = (x1 + x2) * 0.5
            foot_y = y2

            state = self.players.get(track_id)
            if state is None:
                state = TrackedPlayerState(
                    track_id=track_id,
                    color_bgr=self._get_color(track_id),
                    trail=deque(maxlen=max(2, self.config.trail_length)),
                )
                self.players[track_id] = state

            # Uzun sure gorunmeyen bir ID yeniden ortaya ciktiysa izi sifirla
            gap = frame_idx - state.last_seen_frame if state.last_seen_frame >= 0 else 1
            if gap > self.config.max_missing_frames:
                state.trail.clear()
                state.smoothed_pos = None
                state.velocity = (0.0, 0.0)
                state.speed_px = 0.0

            if state.smoothed_pos is None:
                sx, sy = foot_x, foot_y
            else:
                px, py = state.smoothed_pos
                sx = alpha * foot_x + (1.0 - alpha) * px
                sy = alpha * foot_y + (1.0 - alpha) * py
                step_dist = math.hypot(sx - px, sy - py)
                # Asiri ani sicramalari (ID atlama/kamera kesmesi) mesafeye ekleme
                if step_dist < 120.0:
                    state.total_distance_px += step_dist

            state.smoothed_pos = (sx, sy)
            state.trail.append((sx, sy))
            state.last_bbox = bbox
            state.last_confidence = conf
            state.last_seen_frame = frame_idx
            state.frames_visible += 1

            # Hareket yonu vektorunu son birkaç kare uzerinden yumusatarak hesapla
            if len(state.trail) >= 3:
                lookback = min(len(state.trail) - 1, 6)
                old_x, old_y = state.trail[-1 - lookback]
                vx = (sx - old_x) / lookback
                vy = (sy - old_y) / lookback
                speed = math.hypot(vx, vy)
                state.velocity = (vx, vy)
                state.speed_px = speed
            else:
                state.velocity = (0.0, 0.0)
                state.speed_px = 0.0

            active_states.append(state)

        return active_states

    @property
    def unique_player_count(self) -> int:
        return len(self.players)

    def build_summaries(self, fps: float, top_n: int = 12) -> list[PlayerSummary]:
        """En uzun sure takip edilen oyuncularin ozet istatistiklerini doner."""
        safe_fps = fps if fps > 0 else 25.0
        ordered = sorted(
            self.players.values(),
            key=lambda p: (p.frames_visible, p.total_distance_px),
            reverse=True,
        )[:top_n]

        summaries: list[PlayerSummary] = []
        for p in ordered:
            sec = max(p.frames_visible / safe_fps, 1e-6)
            summaries.append(
                PlayerSummary(
                    track_id=p.track_id,
                    frames_visible=p.frames_visible,
                    distance_px=round(p.total_distance_px, 1),
                    avg_speed_px_per_sec=round(p.total_distance_px / sec, 1),
                    color_hex=bgr_to_hex(p.color_bgr),
                )
            )
        return summaries
