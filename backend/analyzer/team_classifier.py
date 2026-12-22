"""Forma renginden otomatik 2 takim (ve kaleci) siniflandirma modulu."""

from __future__ import annotations

from dataclasses import dataclass
import cv2
import numpy as np


# Sahaya yuksek kontrastli, yayin kalitesinde standart takim renkleri (BGR)
KIT_PRESETS_BGR: list[tuple[str, tuple[int, int, int]]] = [
    ("Beyaz", (245, 248, 252)),
    ("Mavi", (235, 115, 45)),
    ("Kirmizi", (65, 65, 235)),
    ("Sari", (40, 215, 250)),
    ("Siyah", (48, 54, 64)),
    ("Turuncu", (38, 145, 252)),
    ("Bordo", (70, 42, 160)),
    ("Turkuaz", (215, 210, 50)),
]

TEAM_A_FALLBACK_BGR = (245, 248, 252)  # Beyaz
TEAM_B_FALLBACK_BGR = (235, 115, 45)   # Mavi
GK_FALLBACK_BGR = (38, 152, 252)       # Turuncu kaleci


def _snap_to_clean_kit_bgr(mean_bgr: np.ndarray) -> tuple[int, int, int]:
    """Ham ortalama forma BGR rengini canli, kontrastli yayin forma rengine esler."""
    b, g, r = [float(x) for x in mean_bgr]
    lum = 0.114 * b + 0.587 * g + 0.299 * r
    max_c = max(r, g, b)
    min_c = min(r, g, b)
    sat = (max_c - min_c) / max(max_c, 1.0)

    if lum >= 175 and sat < 0.26:
        return (245, 248, 252)  # Temiz Beyaz
    if lum <= 68 and sat < 0.30:
        return (48, 54, 64)     # Koyu Antrasit / Siyah

    # Canli rengi Lab uzayinda en yakin yayin paletine esle
    pixel_lab = cv2.cvtColor(
        np.uint8([[[int(np.clip(b, 0, 255)), int(np.clip(g, 0, 255)), int(np.clip(r, 0, 255))]]]),
        cv2.COLOR_BGR2LAB,
    )[0, 0].astype(np.float32)

    best_bgr = TEAM_B_FALLBACK_BGR
    best_dist = float("inf")
    for _, preset in KIT_PRESETS_BGR:
        p_lab = cv2.cvtColor(np.uint8([[list(preset)]]), cv2.COLOR_BGR2LAB)[0, 0].astype(
            np.float32
        )
        d = float(np.linalg.norm(pixel_lab - p_lab))
        if d < best_dist:
            best_dist = d
            best_bgr = preset
    return best_bgr


def extract_jersey_bgr(
    frame: np.ndarray, bbox: tuple[float, float, float, float]
) -> np.ndarray | None:
    """Oyuncu kutusunun ust govde bolgesinden cim yesilini dislayarak forma rengini cikarir."""
    h_img, w_img = frame.shape[:2]
    x1, y1, x2, y2 = bbox
    w = x2 - x1
    h = y2 - y1
    if w < 8 or h < 14:
        return None

    # Ust govde (forma) bolgesi
    cx1 = max(0, int(x1 + w * 0.22))
    cx2 = min(w_img, int(x2 - w * 0.22))
    cy1 = max(0, int(y1 + h * 0.16))
    cy2 = min(h_img, int(y1 + h * 0.52))
    if cx2 <= cx1 + 2 or cy2 <= cy1 + 2:
        return None

    crop = frame[cy1:cy2, cx1:cx2]
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    # Cim yesili pikselleri maskele (Hue 32..92, orta-yuksek doygunluk)
    is_grass = (hsv[:, :, 0] >= 32) & (hsv[:, :, 0] <= 92) & (hsv[:, :, 1] >= 48) & (hsv[:, :, 2] >= 35)
    non_grass = crop[~is_grass]

    pixels = non_grass if len(non_grass) >= 12 else crop.reshape(-1, 3)
    if len(pixels) == 0:
        return None
    return np.median(pixels, axis=0).astype(np.float32)


@dataclass
class TeamAssignment:
    """Bir oyuncunun takim atamasi."""

    team_id: int  # 0 = Takim A, 1 = Takim B, 2 = Kaleci / Diger
    kit_bgr: tuple[int, int, int]
    shorts_bgr: tuple[int, int, int]


class TeamClassifier:
    """Kareler boyunca oyuncu forma renklerini toplayip 2 takima ayirir (saf NumPy)."""

    def __init__(self) -> None:
        self._samples_bgr: dict[int, list[np.ndarray]] = {}
        self._assignments: dict[int, int] = {}
        self._gk_votes: dict[int, int] = {}
        self._ref_votes: dict[int, int] = {}
        self.team_a_bgr: tuple[int, int, int] = TEAM_A_FALLBACK_BGR
        self.team_b_bgr: tuple[int, int, int] = TEAM_B_FALLBACK_BGR
        self._last_cluster_count: int = 0

    def observe(
        self,
        frame: np.ndarray,
        detections: list[tuple[int, tuple[float, float, float, float], float]],
        pitch_x_by_id: dict[int, float] | None = None,
    ) -> None:
        """Guncel karedeki her oyuncudan forma rengi ornegi toplar; kaleci ve hakemi ayirir."""
        updated = False
        for track_id, bbox, _ in detections:
            samples = self._samples_bgr.setdefault(track_id, [])
            if len(samples) < 12:
                bgr = extract_jersey_bgr(frame, bbox)
                if bgr is not None:
                    samples.append(bgr)
                    updated = True
                    # Parlak turuncu/sari/neon forma sinyali (kaleci veya hakem)
                    hsv_px = cv2.cvtColor(
                        np.uint8([[[int(np.clip(bgr[0], 0, 255)), int(np.clip(bgr[1], 0, 255)), int(np.clip(bgr[2], 0, 255))]]]),
                        cv2.COLOR_BGR2HSV,
                    )[0, 0]
                    hue, sat, val = int(hsv_px[0]), int(hsv_px[1]), int(hsv_px[2])
                    xm = pitch_x_by_id.get(track_id) if pitch_x_by_id else None
                    # Turuncu (hue 4..20) kale yakininda -> guclu kaleci sinyali
                    is_orange = 4 <= hue <= 21 and sat >= 115 and val >= 120
                    # Parlak sari/limon (hue 22..36) -> hakem veya kaleci
                    is_yellow = 22 <= hue <= 36 and sat >= 110 and val >= 135
                    if xm is not None and (xm <= 12.5 or xm >= 92.5):
                        if is_orange or is_yellow:
                            self._gk_votes[track_id] = self._gk_votes.get(track_id, 0) + 2
                    elif is_orange:
                        self._gk_votes[track_id] = self._gk_votes.get(track_id, 0) + 1
                    elif is_yellow:
                        self._ref_votes[track_id] = self._ref_votes.get(track_id, 0) + 1

        total_obs = sum(len(v) for v in self._samples_bgr.values())
        if updated and (
            len(self._assignments) < len(self._samples_bgr)
            or total_obs - self._last_cluster_count >= 12
        ):
            self._recluster()
            self._last_cluster_count = total_obs

    def is_referee(self, track_id: int) -> bool:
        return self._ref_votes.get(track_id, 0) >= 3 and self._gk_votes.get(track_id, 0) < 2

    def _recluster(self) -> None:
        ids: list[int] = []
        bgr_means: list[np.ndarray] = []
        lab_vecs: list[np.ndarray] = []

        # Kaleci ve hakem adaylarini 2 takim k-means merkezlerinden disla
        for tid, samples in self._samples_bgr.items():
            if not samples:
                continue
            if self._gk_votes.get(tid, 0) >= 2:
                self._assignments[tid] = 2  # Kaleci
                continue
            if self._ref_votes.get(tid, 0) >= 3:
                self._assignments[tid] = 3  # Hakem
                continue
            mean_bgr = np.mean(samples, axis=0).astype(np.float32)
            lab = cv2.cvtColor(
                np.uint8([[[int(np.clip(mean_bgr[0], 0, 255)), int(np.clip(mean_bgr[1], 0, 255)), int(np.clip(mean_bgr[2], 0, 255))]]]),
                cv2.COLOR_BGR2LAB,
            )[0, 0].astype(np.float32)
            ids.append(tid)
            bgr_means.append(mean_bgr)
            lab_vecs.append(lab)

        if not ids:
            return
        if len(ids) == 1:
            self._assignments[ids[0]] = 0
            self.team_a_bgr = _snap_to_clean_kit_bgr(bgr_means[0])
            return

        data = np.stack(lab_vecs, axis=0)
        # K-means++ benzeri deterministik baslangic: birbirine en uzak iki oyuncuyu merkez sec
        dists = np.linalg.norm(data[:, None, :] - data[None, :, :], axis=-1)
        i0, i1 = np.unravel_index(int(np.argmax(dists)), dists.shape)
        c0 = data[i0].copy()
        c1 = data[i1].copy()

        labels = np.zeros(len(ids), dtype=np.int32)
        for _ in range(10):
            d0 = np.linalg.norm(data - c0, axis=1)
            d1 = np.linalg.norm(data - c1, axis=1)
            new_labels = (d1 < d0).astype(np.int32)
            if np.array_equal(new_labels, labels):
                break
            labels = new_labels
            if np.any(labels == 0):
                c0 = data[labels == 0].mean(axis=0)
            if np.any(labels == 1):
                c1 = data[labels == 1].mean(axis=0)

        # Daha acik renkli (L yuksek) takimi her zaman Takim A (0) yap -> kareler arasi tutarlilik!
        if c0[0] < c1[0]:
            c0, c1 = c1, c0
            labels = 1 - labels

        bgr_arr = np.stack(bgr_means, axis=0)
        mean_a = bgr_arr[labels == 0].mean(axis=0) if np.any(labels == 0) else np.array(TEAM_A_FALLBACK_BGR)
        mean_b = bgr_arr[labels == 1].mean(axis=0) if np.any(labels == 1) else np.array(TEAM_B_FALLBACK_BGR)

        kit_a = _snap_to_clean_kit_bgr(mean_a)
        kit_b = _snap_to_clean_kit_bgr(mean_b)
        if kit_a == kit_b:
            kit_a = TEAM_A_FALLBACK_BGR
            kit_b = TEAM_B_FALLBACK_BGR

        self.team_a_bgr = kit_a
        self.team_b_bgr = kit_b

        for tid, lbl in zip(ids, labels):
            self._assignments[tid] = int(lbl)

    def get_assignment(self, track_id: int) -> TeamAssignment:
        team_id = self._assignments.get(track_id, track_id % 2)
        if team_id == 0:
            kit = self.team_a_bgr
            shorts = (38, 44, 54) if sum(kit) > 550 else (235, 240, 246)
        elif team_id == 1:
            kit = self.team_b_bgr
            shorts = (235, 240, 246) if sum(kit) < 420 else (38, 44, 54)
        elif team_id == 2:
            kit = GK_FALLBACK_BGR
            shorts = (36, 40, 48)
        else:
            kit = (40, 215, 250)  # Sari hakem
            shorts = (32, 36, 44)
        return TeamAssignment(team_id=team_id, kit_bgr=kit, shorts_bgr=shorts)
