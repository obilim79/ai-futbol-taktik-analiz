"""Videodaki gercek yesil futbol sahasi bolgesini, ceza sahasi cizgilerini ve perspektif eslemeyi bulur."""

from __future__ import annotations

from dataclasses import dataclass
import cv2
import numpy as np


@dataclass
class PitchRegion:
    """Kare icindeki tespit edilmis yesil saha sinirlari ve ceza sahasi perspektif eslemesi."""

    x1: float
    y1: float
    x2: float
    y2: float
    top_inset_ratio: float = 0.10  # TV yayin kamerasinda uzak kenarin perspektif daralmasi
    confidence: float = 0.0
    zone_type: str = "midfield"  # "penalty_left" | "penalty_right" | "midfield"
    box_line_nx: float | None = None  # 18-yard ceza sahasi on cizgisinin normalize X konumu (0..1)

    @property
    def width(self) -> float:
        return max(1.0, self.x2 - self.x1)

    @property
    def height(self) -> float:
        return max(1.0, self.y2 - self.y1)

    def get_crop_box(
        self, frame_w: int, frame_h: int, top_pad_ratio: float = 0.18, bottom_pad_ratio: float = 0.05
    ) -> tuple[int, int, int, int]:
        """Letterbox/ekran kaydi siyah bantlarini kirpip YOLO icin yuksek cozunurluklu aktif alani dondurur."""
        if self.confidence < 0.08:
            return 0, 0, frame_w, frame_h
        pad_top = self.height * top_pad_ratio
        pad_bot = self.height * bottom_pad_ratio
        pad_side = self.width * 0.02
        cx1 = max(0, int(round(self.x1 - pad_side)))
        cy1 = max(0, int(round(self.y1 - pad_top)))
        cx2 = min(frame_w, int(round(self.x2 + pad_side)))
        cy2 = min(frame_h, int(round(self.y2 + pad_bot)))
        # Anlamli bir kirpma yoksa tum kareyi dondur
        if (cx2 - cx1) < 120 or (cy2 - cy1) < 100:
            return 0, 0, frame_w, frame_h
        if (cx2 - cx1) * (cy2 - cy1) >= frame_w * frame_h * 0.88:
            return 0, 0, frame_w, frame_h
        return cx1, cy1, cx2, cy2

    def contains_foot(self, fx: float, fy: float, margin_ratio: float = 0.08) -> bool:
        """Oyuncunun ayak noktasinin gercek yesil saha icinde olup olmadigini kontrol eder."""
        mx = self.width * margin_ratio
        my = self.height * margin_ratio
        return (self.x1 - mx <= fx <= self.x2 + mx) and (
            self.y1 - my <= fy <= self.y2 + my
        )

    def to_pitch_meters(
        self,
        fx: float,
        fy: float,
        pitch_len_m: float = 105.0,
        pitch_wid_m: float = 68.0,
    ) -> tuple[float, float]:
        """Kare piksel ayak noktasini gercek saha bolgesine ve metrelerine (x: 0..105, z: 0..68) cevirir."""
        ny = max(0.0, min(1.0, (fy - self.y1) / self.height))
        inset = self.top_inset_ratio * (1.0 - ny)
        row_x1 = self.x1 + self.width * inset
        row_x2 = self.x2 - self.width * inset
        row_w = max(1.0, row_x2 - row_x1)
        nx = (fx - row_x1) / row_w

        if self.zone_type == "penalty_left":
            # Sol ceza sahasi gorunumu: tespit edilen 18-yard cizgisi varsa x = 16.5m noktasina sabitle
            if self.box_line_nx is not None and 0.18 <= self.box_line_nx <= 0.88:
                # Kamerada ceza sahasi genisligi yaklasik 16.5m -> piksel olcegi
                anchor = self.box_line_nx
                # Sol kenardaki bosluk genelde kale cizgisi egiminden oturu ~2-5m iceriden baslar
                scale = 16.5 / max(0.28, anchor * 0.92)
                x_m = 16.5 + (nx - anchor) * scale
            else:
                x_m = nx * 38.0
            # Ceza sahasi gorunumunde dikey eksen kale merkezine (34m) odaklidir
            z_m = 7.0 + ny * 54.0
        elif self.zone_type == "penalty_right":
            if self.box_line_nx is not None and 0.12 <= self.box_line_nx <= 0.82:
                anchor = self.box_line_nx
                scale = 16.5 / max(0.28, (1.0 - anchor) * 0.92)
                x_m = (pitch_len_m - 16.5) + (nx - anchor) * scale
            else:
                x_m = (pitch_len_m - 38.0) + nx * 38.0
            z_m = 7.0 + ny * 54.0
        else:
            nx_clamped = max(0.0, min(1.0, nx))
            x_m = 10.0 + nx_clamped * (pitch_len_m - 20.0)
            z_m = 5.0 + ny * (pitch_wid_m - 10.0)

        x_m = max(0.6, min(pitch_len_m - 0.6, x_m))
        z_m = max(1.0, min(pitch_wid_m - 1.0, z_m))
        return round(x_m, 3), round(z_m, 3)

    @property
    def meters_span_x(self) -> float:
        if self.zone_type in ("penalty_left", "penalty_right"):
            return 34.0
        return 85.0

    @property
    def meters_span_z(self) -> float:
        if self.zone_type in ("penalty_left", "penalty_right"):
            return 54.0
        return 58.0


def _analyze_penalty_box_lines(
    frame: np.ndarray, x1: int, y1: int, x2: int, y2: int
) -> tuple[str, float | None, float, float]:
    """Yesil saha icindeki beyaz cizgilerden sol/sag ceza sahasi ve 18-yard cizgisini bulur."""
    pitch = frame[y1:y2, x1:x2]
    ph, pw = pitch.shape[:2]
    if pw < 80 or ph < 60:
        return "midfield", None, 0.0, 0.0

    phsv = cv2.cvtColor(pitch, cv2.COLOR_BGR2HSV)
    # Cim uzerindeki keskin beyaz saha cizgileri
    white = cv2.inRange(phsv, np.array([0, 0, 182]), np.array([180, 62, 255]))
    green = cv2.inRange(phsv, np.array([26, 32, 32]), np.array([92, 255, 255]))
    near_green = cv2.dilate(green, np.ones((7, 7), np.uint8))
    white = cv2.bitwise_and(white, near_green)

    lines = cv2.HoughLinesP(
        white,
        1,
        np.pi / 180,
        threshold=max(32, int(ph * 0.16)),
        minLineLength=max(36, int(ph * 0.20)),
        maxLineGap=18,
    )

    left_score = 0.0
    right_score = 0.0
    steep_candidates: list[tuple[float, float]] = []  # (nx, length)

    if lines is not None:
        for seg in lines.reshape(-1, 4):
            sx1, sy1, sx2, sy2 = [int(v) for v in seg]
            length = float(np.hypot(sx2 - sx1, sy2 - sy1))
            mx = (sx1 + sx2) * 0.5 / pw
            ang = abs(np.degrees(np.arctan2(sy2 - sy1, sx2 - sx1)))

            if mx < 0.48:
                left_score += length
            elif mx > 0.52:
                right_score += length

            # Ceza sahasi on cizgisi (yayin kamerasinda dikey/hafif egik en uzun cizgi)
            if 68.0 <= ang <= 112.0 and length >= ph * 0.26:
                steep_candidates.append((mx, length))

    # Ust kose beyaz kale agi yogunlugu (ek dogrulama)
    left_goal_d = float(white[: max(1, int(ph * 0.52)), : max(1, int(pw * 0.34))].mean())
    right_goal_d = float(white[: max(1, int(ph * 0.52)), min(pw - 1, int(pw * 0.66)) :].mean())

    left_vote = left_score + left_goal_d * pw * 0.22
    right_vote = right_score + right_goal_d * pw * 0.22

    anchor_nx: float | None = None
    if steep_candidates:
        # En uzun dikey beyaz cizgiyi agirlikli ortalama ile sabitle (kamera panini izler)
        steep_candidates.sort(key=lambda t: -t[1])
        best_nx = steep_candidates[0][0]
        cluster = [c for c in steep_candidates if abs(c[0] - best_nx) < 0.06]
        total_w = sum(c[1] for c in cluster)
        anchor_nx = sum(c[0] * c[1] for c in cluster) / max(1.0, total_w)

    zone = "midfield"
    if left_vote > right_vote * 1.32 and left_score > ph * 1.2:
        zone = "penalty_left"
    elif right_vote > left_vote * 1.32 and right_score > ph * 1.2:
        zone = "penalty_right"

    return zone, anchor_nx, left_vote, right_vote


class GreenPitchDetector:
    """iPhone ekran kaydi kenarlari, skor tabelasi ve tribunu eleyerek yesil sahayi ve ceza sahasini bulur."""

    def __init__(self) -> None:
        self._smoothed_region: PitchRegion | None = None
        self._sample_count = 0
        self._left_votes = 0.0
        self._right_votes = 0.0
        self._mid_votes = 0.0
        self._anchor_ema: float | None = None
        self._zone_locked: str = "midfield"

    def update(self, frame: np.ndarray) -> PitchRegion:
        """Karedeki baskin yesil futbol sahasi bolgesini ve ceza sahasi cizgisini bulur."""
        h, w = frame.shape[:2]
        if (
            self._smoothed_region is not None
            and self._sample_count >= 5
            and self._sample_count % 3 != 0
        ):
            self._sample_count += 1
            return self._smoothed_region
        self._sample_count += 1

        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        mask = cv2.inRange(hsv, np.array([26, 32, 32]), np.array([92, 255, 255]))

        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)

        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        frame_area = float(w * h)
        best_region = PitchRegion(x1=0.0, y1=0.0, x2=float(w), y2=float(h), confidence=0.0)

        if contours:
            largest = max(contours, key=cv2.contourArea)
            area = float(cv2.contourArea(largest))
            # Dikey iPhone ekran kayitlarinda yesil saha karenin %9-%20'sini kaplayabilir!
            if area >= frame_area * 0.08:
                x, y, bw, bh = cv2.boundingRect(largest)
                if bw >= w * 0.35 and bh >= h * 0.14:
                    zone_obs, anchor_obs, lv, rv = _analyze_penalty_box_lines(
                        frame, x, y, x + bw, y + bh
                    )
                    if zone_obs == "penalty_left":
                        self._left_votes += 1.5
                    elif zone_obs == "penalty_right":
                        self._right_votes += 1.5
                    else:
                        self._mid_votes += 1.0

                    if self._left_votes > max(self._right_votes, self._mid_votes) and self._left_votes >= 1.5:
                        self._zone_locked = "penalty_left"
                    elif self._right_votes > max(self._left_votes, self._mid_votes) and self._right_votes >= 1.5:
                        self._zone_locked = "penalty_right"
                    else:
                        self._zone_locked = "midfield"

                    if anchor_obs is not None:
                        if self._anchor_ema is None:
                            self._anchor_ema = anchor_obs
                        else:
                            # Kamera panini akici ama duyarli sekilde takip et
                            self._anchor_ema = self._anchor_ema * 0.55 + anchor_obs * 0.45

                    # Ceza sahasi gorunumunde uzak kenar daha belirgin daralir
                    top_inset = 0.13 if self._zone_locked != "midfield" else 0.10
                    best_region = PitchRegion(
                        x1=float(x),
                        y1=float(y),
                        x2=float(x + bw),
                        y2=float(y + bh),
                        top_inset_ratio=top_inset,
                        confidence=min(1.0, area / frame_area),
                        zone_type=self._zone_locked,
                        box_line_nx=self._anchor_ema,
                    )

        if self._smoothed_region is None or best_region.confidence == 0.0:
            if self._smoothed_region is None:
                self._smoothed_region = best_region
            return self._smoothed_region

        a = 0.35
        prev = self._smoothed_region
        self._smoothed_region = PitchRegion(
            x1=prev.x1 * (1 - a) + best_region.x1 * a,
            y1=prev.y1 * (1 - a) + best_region.y1 * a,
            x2=prev.x2 * (1 - a) + best_region.x2 * a,
            y2=prev.y2 * (1 - a) + best_region.y2 * a,
            top_inset_ratio=best_region.top_inset_ratio,
            confidence=best_region.confidence,
            zone_type=self._zone_locked,
            box_line_nx=self._anchor_ema,
        )
        return self._smoothed_region

    @property
    def dominant_zone(self) -> str:
        return self._zone_locked
