"""Saf NumPy tabanli iki asamali ByteTrack coklu oyuncu takip algoritmasi."""

from __future__ import annotations

from dataclasses import dataclass
import numpy as np


def _iou_matrix(boxes_a: np.ndarray, boxes_b: np.ndarray) -> np.ndarray:
    """Iki (N,4) ve (M,4) xyxy kutu dizisi arasindaki IoU matrisini hesaplar."""
    if len(boxes_a) == 0 or len(boxes_b) == 0:
        return np.zeros((len(boxes_a), len(boxes_b)), dtype=np.float32)

    xa1 = np.maximum(boxes_a[:, None, 0], boxes_b[None, :, 0])
    ya1 = np.maximum(boxes_a[:, None, 1], boxes_b[None, :, 1])
    xa2 = np.minimum(boxes_a[:, None, 2], boxes_b[None, :, 2])
    ya2 = np.minimum(boxes_a[:, None, 3], boxes_b[None, :, 3])

    inter_w = np.maximum(0.0, xa2 - xa1)
    inter_h = np.maximum(0.0, ya2 - ya1)
    inter = inter_w * inter_h

    area_a = np.maximum(0.0, (boxes_a[:, 2] - boxes_a[:, 0]) * (boxes_a[:, 3] - boxes_a[:, 1]))
    area_b = np.maximum(0.0, (boxes_b[:, 2] - boxes_b[:, 0]) * (boxes_b[:, 3] - boxes_b[:, 1]))
    union = area_a[:, None] + area_b[None, :] - inter
    return np.where(union > 1e-6, inter / union, 0.0).astype(np.float32)


def _greedy_match(
    iou: np.ndarray, iou_threshold: float
) -> tuple[list[tuple[int, int]], list[int], list[int]]:
    """En yuksek IoU ciftlerinden baslayarak bire-bir eslestirme yapar."""
    n_tracks, n_dets = iou.shape
    if n_tracks == 0 or n_dets == 0:
        return [], list(range(n_tracks)), list(range(n_dets))

    matched: list[tuple[int, int]] = []
    used_t: set[int] = set()
    used_d: set[int] = set()

    flat_order = np.argsort(-iou, axis=None)
    for flat_idx in flat_order:
        t_idx = int(flat_idx // n_dets)
        d_idx = int(flat_idx % n_dets)
        if iou[t_idx, d_idx] < iou_threshold:
            break
        if t_idx in used_t or d_idx in used_d:
            continue
        used_t.add(t_idx)
        used_d.add(d_idx)
        matched.append((t_idx, d_idx))

    unmatched_t = [i for i in range(n_tracks) if i not in used_t]
    unmatched_d = [j for j in range(n_dets) if j not in used_d]
    return matched, unmatched_t, unmatched_d


@dataclass
class _Track:
    track_id: int
    bbox: np.ndarray  # [x1, y1, x2, y2]
    conf: float
    vel: np.ndarray  # [vx, vy]
    missed: int = 0

    def predict(self) -> np.ndarray:
        pred = self.bbox.copy()
        decay = 0.85 ** min(self.missed, 10)
        pred[0] += self.vel[0] * decay
        pred[2] += self.vel[0] * decay
        pred[1] += self.vel[1] * decay
        pred[3] += self.vel[1] * decay
        return pred

    def update(self, new_bbox: np.ndarray, conf: float) -> None:
        old_cx = 0.5 * (self.bbox[0] + self.bbox[2])
        old_cy = 0.5 * (self.bbox[1] + self.bbox[3])
        new_cx = 0.5 * (new_bbox[0] + new_bbox[2])
        new_cy = 0.5 * (new_bbox[1] + new_bbox[3])
        steps = max(1, self.missed + 1)
        inst_vx = (new_cx - old_cx) / steps
        inst_vy = (new_cy - old_cy) / steps
        self.vel[0] = 0.6 * inst_vx + 0.4 * self.vel[0]
        self.vel[1] = 0.6 * inst_vy + 0.4 * self.vel[1]
        self.bbox = new_bbox.astype(np.float32)
        self.conf = conf
        self.missed = 0


class ByteTrackLite:
    """Iki asamali (yuksek + dusuk guvenli) ByteTrack coklu nesne takip motoru."""

    def __init__(
        self,
        track_high_thresh: float = 0.35,
        track_low_thresh: float = 0.10,
        new_track_thresh: float = 0.40,
        track_buffer: int = 45,
        match_iou_thresh: float = 0.20,
    ) -> None:
        self.track_high_thresh = track_high_thresh
        self.track_low_thresh = track_low_thresh
        self.new_track_thresh = new_track_thresh
        self.track_buffer = track_buffer
        self.match_iou_thresh = match_iou_thresh
        self._next_id = 1
        self._active: list[_Track] = []
        self._lost: list[_Track] = []

    def reset(self) -> None:
        self._next_id = 1
        self._active.clear()
        self._lost.clear()

    def update(
        self, boxes_xyxy: np.ndarray, scores: np.ndarray
    ) -> list[tuple[int, tuple[float, float, float, float], float]]:
        """Kare tespitlerini (N,4) ve guven skorlarini (N,) alip takip ID'leri doner."""
        if len(boxes_xyxy) == 0:
            for t in self._active:
                t.missed += 1
            self._lost.extend(self._active)
            self._active = []
            self._lost = [t for t in self._lost if t.missed <= self.track_buffer]
            return []

        high_mask = scores >= self.track_high_thresh
        low_mask = (scores >= self.track_low_thresh) & (~high_mask)

        high_boxes = boxes_xyxy[high_mask]
        high_scores = scores[high_mask]
        low_boxes = boxes_xyxy[low_mask]
        low_scores = scores[low_mask]

        # 1. Asama: Aktif + kayip izleri yuksek guvenli tespitlerle eslestir
        pool = self._active + self._lost
        pool_preds = (
            np.stack([t.predict() for t in pool], axis=0)
            if pool
            else np.zeros((0, 4), dtype=np.float32)
        )
        iou1 = _iou_matrix(pool_preds, high_boxes)
        matched1, unmatched_pool_idx, unmatched_high_idx = _greedy_match(
            iou1, self.match_iou_thresh
        )

        next_active: list[_Track] = []
        for t_i, d_i in matched1:
            tr = pool[t_i]
            tr.update(high_boxes[d_i], float(high_scores[d_i]))
            next_active.append(tr)

        # 2. Asama (ByteTrack): Eslesmeyen aktif izleri dusuk guvenli tespitlerle kurtar
        rem_active = [pool[i] for i in unmatched_pool_idx if pool[i].missed == 0]
        rem_lost = [pool[i] for i in unmatched_pool_idx if pool[i].missed > 0]

        if rem_active and len(low_boxes) > 0:
            rem_preds = np.stack([t.predict() for t in rem_active], axis=0)
            iou2 = _iou_matrix(rem_preds, low_boxes)
            matched2, unmatched_rem_idx, _ = _greedy_match(iou2, 0.30)
            for t_i, d_i in matched2:
                tr = rem_active[t_i]
                tr.update(low_boxes[d_i], float(low_scores[d_i]))
                next_active.append(tr)
            for i in unmatched_rem_idx:
                tr = rem_active[i]
                tr.missed += 1
                rem_lost.append(tr)
        else:
            for tr in rem_active:
                tr.missed += 1
                rem_lost.append(tr)

        for tr in rem_lost:
            if tr.missed > 0:
                tr.missed += 1
        self._lost = [t for t in rem_lost if t.missed <= self.track_buffer]

        # 3. Asama: Eslesmeyen yuksek guvenli tespitlerden yeni oyuncu izi ac
        for d_i in unmatched_high_idx:
            sc = float(high_scores[d_i])
            if sc >= self.new_track_thresh:
                tr = _Track(
                    track_id=self._next_id,
                    bbox=high_boxes[d_i].astype(np.float32),
                    conf=sc,
                    vel=np.zeros(2, dtype=np.float32),
                    missed=0,
                )
                self._next_id += 1
                next_active.append(tr)

        self._active = next_active
        return [
            (
                t.track_id,
                (
                    float(t.bbox[0]),
                    float(t.bbox[1]),
                    float(t.bbox[2]),
                    float(t.bbox[3]),
                ),
                float(t.conf),
            )
            for t in self._active
        ]
