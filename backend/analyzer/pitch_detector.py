"""Videodaki gercek yesil futbol sahasi bolgesini otomatik tespit edip perspektif koordinatlara cevirir."""

from __future__ import annotations

from dataclasses import dataclass
import cv2
import numpy as np


@dataclass
class PitchRegion:
    """Kare icindeki tespit edilmis yesil saha sinirlari ve perspektif daralma orani."""

    x1: float
    y1: float
    x2: float
    y2: float
    top_inset_ratio: float = 0.10  # TV yayin kamerasinda uzak kenarin perspektif daralmasi
    confidence: float = 0.0

    @property
    def width(self) -> float:
        return max(1.0, self.x2 - self.x1)

    @property
    def height(self) -> float:
        return max(1.0, self.y2 - self.y1)

    def contains_foot(self, fx: float, fy: float, margin_ratio: float = 0.06) -> bool:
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
        """Kare piksel ayak noktasini perspektif duzeltmeli saha metrelerine (x: 0..105, z: 0..68) cevirir."""
        # ny: 0 (uzak tac cizgisi / ust) -> 1 (yakin tac cizgisi / alt)
        ny = max(0.0, min(1.0, (fy - self.y1) / self.height))
        # Yayin kamerasinda ust kenar perspektiften daha dardir; yatay olcegi duzelt
        inset = self.top_inset_ratio * (1.0 - ny)
        row_x1 = self.x1 + self.width * inset
        row_x2 = self.x2 - self.width * inset
        row_w = max(1.0, row_x2 - row_x1)
        nx = max(0.0, min(1.0, (fx - row_x1) / row_w))

        # Yayin goruntusunun aktif saha bolumunu gercekci metre araligina esle
        # Genis TV kamerasi genelde sahanin ~%75 uzunlugunu ve ~%85 genisligini gorur
        x_m = 10.0 + nx * (pitch_len_m - 20.0)
        z_m = 5.0 + ny * (pitch_wid_m - 10.0)
        return round(x_m, 3), round(z_m, 3)


class GreenPitchDetector:
    """iPhone ekran kaydi kenarlari, skor tabelasi ve tribunu eleyerek yesil sahayi bulur."""

    def __init__(self) -> None:
        self._smoothed_region: PitchRegion | None = None
        self._sample_count = 0

    def update(self, frame: np.ndarray) -> PitchRegion:
        """Karedeki baskin yesil futbol sahasi bolgesini bulur ve yumusatarak gunceller."""
        h, w = frame.shape[:2]
        # Her karede agir hesaplama yapma; ilk 5 kare ve ardindan her 6 karede bir guncelle
        if self._smoothed_region is not None and self._sample_count >= 5 and self._sample_count % 6 != 0:
            self._sample_count += 1
            return self._smoothed_region
        self._sample_count += 1

        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        # Cim yesili araligi (acik/koyu stadyum isiklandirmalarina uyumlu)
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
            if area >= frame_area * 0.14:
                x, y, bw, bh = cv2.boundingRect(largest)
                # Cok ince yatay/dikey gurultu degilse kabul et
                if bw >= w * 0.35 and bh >= h * 0.18:
                    best_region = PitchRegion(
                        x1=float(x),
                        y1=float(y),
                        x2=float(x + bw),
                        y2=float(y + bh),
                        top_inset_ratio=0.10,
                        confidence=min(1.0, area / frame_area),
                    )

        if self._smoothed_region is None or best_region.confidence == 0.0:
            if self._smoothed_region is None:
                self._smoothed_region = best_region
            return self._smoothed_region

        # Yumusak EMA gecisi -> kamera titremesi saha sinirini zıplatmasin
        a = 0.25
        prev = self._smoothed_region
        self._smoothed_region = PitchRegion(
            x1=prev.x1 * (1 - a) + best_region.x1 * a,
            y1=prev.y1 * (1 - a) + best_region.y1 * a,
            x2=prev.x2 * (1 - a) + best_region.x2 * a,
            y2=prev.y2 * (1 - a) + best_region.y2 * a,
            top_inset_ratio=0.10,
            confidence=best_region.confidence,
        )
        return self._smoothed_region
