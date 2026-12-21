"""OpenCV tabanli taktik isaretleme (daire, takip no, iz, hareket oku) cizim motoru."""

from __future__ import annotations

import math

import cv2
import numpy as np

from .config import AnalysisConfig
from .tracker_state import TrackedPlayerState


class TacticalRenderer:
    """Video karelerinin uzerine yayin kalitesinde futbol taktik grafikleri cizer."""

    def __init__(self, config: AnalysisConfig) -> None:
        self.config = config

    def render_frame(
        self,
        frame: np.ndarray,
        players: list[TrackedPlayerState],
        balls: list[tuple[tuple[float, float, float, float], float]],
        frame_idx: int,
        fps: float,
        unique_total: int,
    ) -> np.ndarray:
        """Kare uzerine tum taktik katmanlari sirasiyla cizer."""
        canvas = frame.copy()
        overlay = frame.copy()

        # 1. Katman: Hareket izleri (yuzey alti seffaf cizgi)
        if self.config.draw_trails:
            for player in players:
                self._draw_trail(overlay, player)

        # 2. Katman: Oyuncu cevresi renkli taktik daire dolgulari (seffaf)
        if self.config.draw_circles:
            for player in players:
                self._draw_circle_fill(overlay, player)

        # Seffaf katmani ana kare ile harmanla
        cv2.addWeighted(overlay, 0.38, canvas, 0.62, 0, canvas)

        # 3. Katman: Keskin renkli daire halkalari, hareket oklari ve takip numaralari
        for player in players:
            if self.config.draw_circles:
                self._draw_circle_ring(canvas, player)
            if self.config.draw_arrows:
                self._draw_direction_arrow(canvas, player)
            if self.config.draw_ids:
                self._draw_id_badge(canvas, player)

        # 4. Katman: Top isareti (tespit edildiyse)
        for ball_bbox, _ in balls:
            self._draw_ball_marker(canvas, ball_bbox)

        # 5. Katman: Ust-sol taktik bilgi paneli (HUD)
        if self.config.draw_hud:
            self._draw_hud(
                canvas=canvas,
                active_count=len(players),
                unique_total=unique_total,
                frame_idx=frame_idx,
                fps=fps,
            )

        return canvas

    def _compute_ellipse_axes(
        self, bbox: tuple[float, float, float, float]
    ) -> tuple[int, int]:
        x1, y1, x2, y2 = bbox
        w = max(12.0, x2 - x1)
        h = max(20.0, y2 - y1)
        rx = int(max(14, min(65, max(w * 0.62, h * 0.24))))
        ry = int(max(6, rx * 0.36))
        return rx, ry

    def _draw_trail(self, overlay: np.ndarray, player: TrackedPlayerState) -> None:
        pts = list(player.trail)
        if len(pts) < 2:
            return
        n = len(pts)
        for i in range(1, n):
            p1 = (int(pts[i - 1][0]), int(pts[i - 1][1]))
            p2 = (int(pts[i][0]), int(pts[i][1]))
            thickness = max(1, int(1 + 3.0 * (i / n)))
            cv2.line(overlay, p1, p2, player.color_bgr, thickness, cv2.LINE_AA)

    def _draw_circle_fill(
        self, overlay: np.ndarray, player: TrackedPlayerState
    ) -> None:
        if player.smoothed_pos is None:
            return
        cx, cy = int(player.smoothed_pos[0]), int(player.smoothed_pos[1])
        rx, ry = self._compute_ellipse_axes(player.last_bbox)
        cv2.ellipse(
            overlay,
            (cx, cy),
            (rx, ry),
            0,
            0,
            360,
            player.color_bgr,
            -1,
            cv2.LINE_AA,
        )

    def _draw_circle_ring(
        self, canvas: np.ndarray, player: TrackedPlayerState
    ) -> None:
        if player.smoothed_pos is None:
            return
        cx, cy = int(player.smoothed_pos[0]), int(player.smoothed_pos[1])
        rx, ry = self._compute_ellipse_axes(player.last_bbox)

        # Kontrast icin koyu dis golge halkasi
        cv2.ellipse(
            canvas,
            (cx, cy),
            (rx + 1, ry + 1),
            0,
            -45,
            235,
            (15, 20, 25),
            4,
            cv2.LINE_AA,
        )
        # Ana yayin tarzi renkli acik halka
        cv2.ellipse(
            canvas,
            (cx, cy),
            (rx, ry),
            0,
            -45,
            235,
            player.color_bgr,
            2,
            cv2.LINE_AA,
        )
        # Ince tam cevre cizgisi
        cv2.ellipse(
            canvas,
            (cx, cy),
            (rx, ry),
            0,
            0,
            360,
            player.color_bgr,
            1,
            cv2.LINE_AA,
        )

    def _draw_direction_arrow(
        self, canvas: np.ndarray, player: TrackedPlayerState
    ) -> None:
        if player.smoothed_pos is None:
            return
        if player.speed_px < self.config.min_arrow_speed_px:
            return

        vx, vy = player.velocity
        mag = math.hypot(vx, vy)
        if mag < 1e-6:
            return

        ux, uy = vx / mag, vy / mag
        cx, cy = player.smoothed_pos
        rx, ry = self._compute_ellipse_axes(player.last_bbox)

        # Ok baslangicini daire kenarindan baslat
        start_x = int(cx + ux * (rx * 0.7))
        start_y = int(cy + uy * (ry * 0.9))

        arrow_len = max(24.0, min(88.0, player.speed_px * self.config.arrow_scale * 3.0))
        end_x = int(start_x + ux * arrow_len)
        end_y = int(start_y + uy * arrow_len)

        h, w = canvas.shape[:2]
        end_x = max(4, min(w - 5, end_x))
        end_y = max(4, min(h - 5, end_y))

        # Koyu cerceve ile ok gorunurlugunu artir
        cv2.arrowedLine(
            canvas,
            (start_x, start_y),
            (end_x, end_y),
            (15, 20, 25),
            5,
            cv2.LINE_AA,
            tipLength=0.35,
        )
        cv2.arrowedLine(
            canvas,
            (start_x, start_y),
            (end_x, end_y),
            player.color_bgr,
            2,
            cv2.LINE_AA,
            tipLength=0.35,
        )

    def _draw_id_badge(
        self, canvas: np.ndarray, player: TrackedPlayerState
    ) -> None:
        if player.smoothed_pos is None:
            return
        cx, cy = int(player.smoothed_pos[0]), int(player.smoothed_pos[1])
        _, ry = self._compute_ellipse_axes(player.last_bbox)

        label = f"#{player.track_id}"
        font = cv2.FONT_HERSHEY_SIMPLEX
        font_scale = 0.48
        thickness = 1
        (tw, th), baseline = cv2.getTextSize(label, font, font_scale, thickness)

        pad_x = 6
        pad_y = 4
        box_w = tw + pad_x * 2
        box_h = th + pad_y * 2

        h_img, w_img = canvas.shape[:2]
        bx1 = max(2, min(w_img - box_w - 2, cx - box_w // 2))
        by1 = max(2, min(h_img - box_h - 2, cy + ry + 5))
        bx2 = bx1 + box_w
        by2 = by1 + box_h

        # Yari seffaf koyu etiket arka plani
        roi = canvas[by1:by2, bx1:bx2]
        if roi.size > 0:
            dark = np.full_like(roi, (18, 22, 28))
            cv2.addWeighted(dark, 0.78, roi, 0.22, 0, roi)

        cv2.rectangle(canvas, (bx1, by1), (bx2, by2), player.color_bgr, 1, cv2.LINE_AA)
        cv2.putText(
            canvas,
            label,
            (bx1 + pad_x, by2 - pad_y - 1),
            font,
            font_scale,
            (255, 255, 255),
            thickness,
            cv2.LINE_AA,
        )

    def _draw_ball_marker(
        self, canvas: np.ndarray, bbox: tuple[float, float, float, float]
    ) -> None:
        x1, y1, x2, y2 = bbox
        cx = int((x1 + x2) * 0.5)
        top_y = max(14, int(y1) - 6)
        pts = np.array(
            [[cx, top_y], [cx - 7, top_y - 11], [cx + 7, top_y - 11]],
            dtype=np.int32,
        )
        cv2.fillPoly(canvas, [pts], (0, 230, 255), cv2.LINE_AA)
        cv2.polylines(canvas, [pts], True, (20, 20, 20), 1, cv2.LINE_AA)

    def _draw_hud(
        self,
        canvas: np.ndarray,
        active_count: int,
        unique_total: int,
        frame_idx: int,
        fps: float,
    ) -> None:
        h_img, w_img = canvas.shape[:2]
        if w_img < 240 or h_img < 120:
            return

        sec = frame_idx / fps if fps > 0 else 0.0
        mm = int(sec // 60)
        ss = int(sec % 60)
        text = f"TAKTIK ANALIZ  |  OYUNCU: {active_count}  |  TAKIP: {unique_total}  |  {mm:02d}:{ss:02d}"

        font = cv2.FONT_HERSHEY_SIMPLEX
        scale = 0.52 if w_img >= 640 else 0.40
        (tw, th), _ = cv2.getTextSize(text, font, scale, 1)
        x1, y1 = 14, 14
        x2, y2 = min(w_img - 14, x1 + tw + 24), y1 + th + 18

        roi = canvas[y1:y2, x1:x2]
        if roi.size > 0:
            dark = np.full_like(roi, (14, 20, 28))
            cv2.addWeighted(dark, 0.72, roi, 0.28, 0, roi)

        # Sol kenar yesil vurgu seridi
        cv2.rectangle(canvas, (x1, y1), (x1 + 4, y2), (110, 235, 95), -1)
        cv2.putText(
            canvas,
            text,
            (x1 + 12, y2 - 8),
            font,
            scale,
            (240, 248, 255),
            1,
            cv2.LINE_AA,
        )
