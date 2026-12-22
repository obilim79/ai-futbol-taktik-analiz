"""Pozisyon 360 tarzi dikey (9:16 Shorts) temsili 3D/2.5D futbol sahasi cizim motoru."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Sequence

import cv2
import numpy as np

from .config import AnalysisConfig
from .team_classifier import TeamAssignment, TeamClassifier
from .tracker_state import TrackedPlayerState

try:
    from PIL import Image, ImageDraw, ImageFont

    HAS_PIL = True
except ImportError:
    HAS_PIL = False

ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets"
FONT_BOLD_PATH = ASSETS_DIR / "DejaVuSans-Bold.ttf"
FONT_REG_PATH = ASSETS_DIR / "DejaVuSans.ttf"

# Pozisyon 360 imza renkleri (BGR)
YELLOW_ACCENT_BGR = (21, 204, 250)  # #facc15 canli sari
YELLOW_GLOW_BGR = (90, 232, 255)
DARK_PILL_BGR = (18, 24, 32)


def _shade_bgr(bgr: tuple[int, int, int], factor: float) -> tuple[int, int, int]:
    return (
        int(max(0, min(255, bgr[0] * factor))),
        int(max(0, min(255, bgr[1] * factor))),
        int(max(0, min(255, bgr[2] * factor))),
    )


def _bgr_to_rgb(bgr: tuple[int, int, int]) -> tuple[int, int, int]:
    return (int(bgr[2]), int(bgr[1]), int(bgr[0]))


class Pitch3DRenderer:
    """Gercek mac takibini dikey 9:16 (720x1280) 3D/2.5D temsili stadyum sahasina donusturur."""

    def __init__(
        self,
        config: AnalysisConfig,
        width: int = 720,
        height: int = 1280,
    ) -> None:
        self.config = config
        self.width = width
        self.height = height

        # Gercek saha (metre: 68m genislik x 105m uzunluk) -> 9:16 perspektif ekran donusumu
        # Ust kisim dar (uzak kale), alt kisim genis (kameraya yakin saha)
        self.pitch_top_y = int(height * 0.21)
        self.pitch_bottom_y = int(height * 0.87)

        src_pts = np.float32(
            [
                [0.0, 0.0],       # Sol-ust (uzak kale cizgisi)
                [68.0, 0.0],      # Sag-ust
                [68.0, 105.0],    # Sag-alt (yakin kale cizgisi)
                [0.0, 105.0],     # Sol-alt
            ]
        )
        dst_pts = np.float32(
            [
                [width * 0.14, self.pitch_top_y],
                [width * 0.86, self.pitch_top_y],
                [width * 1.18, self.pitch_bottom_y],
                [-width * 0.18, self.pitch_bottom_y],
            ]
        )
        self.H = cv2.getPerspectiveTransform(src_pts, dst_pts)

        self._base_stadium = self._build_stadium_base()
        self._fonts = self._load_fonts()

    def _load_fonts(self) -> dict[str, object]:
        if not HAS_PIL:
            return {}
        bold_p = str(FONT_BOLD_PATH) if FONT_BOLD_PATH.exists() else None
        reg_p = str(FONT_REG_PATH) if FONT_REG_PATH.exists() else bold_p
        if not bold_p:
            return {}
        return {
            "hud": ImageFont.truetype(bold_p, 21),
            "hud_sm": ImageFont.truetype(reg_p, 17),
            "badge": ImageFont.truetype(bold_p, 16),
            "pill": ImageFont.truetype(bold_p, 16),
            "title": ImageFont.truetype(bold_p, 26),
            "sub": ImageFont.truetype(reg_p, 19),
        }

    def _project_pt(self, x_m: float, y_m: float) -> tuple[float, float]:
        pt = np.array([[[x_m, y_m]]], dtype=np.float32)
        out = cv2.perspectiveTransform(pt, self.H)[0, 0]
        return float(out[0]), float(out[1])

    def _project_poly(self, pts_m: Sequence[tuple[float, float]]) -> np.ndarray:
        arr = np.array([[list(p) for p in pts_m]], dtype=np.float32)
        out = cv2.perspectiveTransform(arr, self.H)[0]
        return np.round(out).astype(np.int32)

    def _depth_scale(self, screen_y: float) -> float:
        span = max(1.0, float(self.pitch_bottom_y - self.pitch_top_y))
        t = max(0.0, min(1.0, (screen_y - self.pitch_top_y) / span))
        return 0.62 + 0.56 * t

    def _build_stadium_base(self) -> np.ndarray:
        """Stadyum gece arka plani, 3D perspektif cim seritleri, saha cizgileri ve 3D kale cizer."""
        w, h = self.width, self.height
        canvas = np.zeros((h, w, 3), dtype=np.uint8)

        # 1. Gece stadyum gokyuzu ve koyu tribun gradyani
        y_grid = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
        sky_b = (22 + 16 * (1.0 - y_grid)).astype(np.uint8)
        sky_g = (17 + 12 * (1.0 - y_grid)).astype(np.uint8)
        sky_r = (11 + 8 * (1.0 - y_grid)).astype(np.uint8)
        canvas[:, :, 0] = sky_b
        canvas[:, :, 1] = sky_g
        canvas[:, :, 2] = sky_r

        # Ust kose stadyum projektor parlakligi
        for fx in (int(w * 0.16), int(w * 0.84)):
            glow = np.zeros((h, w, 3), dtype=np.uint8)
            cv2.circle(glow, (fx, int(h * 0.08)), int(w * 0.38), (65, 58, 42), -1)
            glow = cv2.GaussianBlur(glow, (0, 0), 75)
            canvas = cv2.add(canvas, glow)

        # Uzak tribun silueti
        stand_y = self.pitch_top_y - 42
        cv2.rectangle(canvas, (0, stand_y), (w, self.pitch_top_y + 10), (26, 22, 18), -1)
        cv2.line(canvas, (0, stand_y), (w, stand_y), (58, 72, 62), 2, cv2.LINE_AA)
        # Reklam panosu seridi (koyu stadyum kenari)
        board_poly = self._project_poly([(-4.0, -3.0), (72.0, -3.0), (72.0, 0.0), (-4.0, 0.0)])
        cv2.fillPoly(canvas, [board_poly], (34, 42, 36), cv2.LINE_AA)

        # 2. Saha disi koyu cim cercevesi
        apron_poly = self._project_poly(
            [(-6.0, -2.5), (74.0, -2.5), (74.0, 108.0), (-6.0, 108.0)]
        )
        cv2.fillPoly(canvas, [apron_poly], (34, 88, 40), cv2.LINE_AA)

        # 3. 12 adet bicilmis perspektif cim seridi
        num_stripes = 12
        stripe_len = 105.0 / num_stripes
        for i in range(num_stripes):
            y0 = i * stripe_len
            y1 = (i + 1) * stripe_len
            # Derinlige gore hafif isik degisimi
            depth_tint = 0.90 + 0.16 * (i / num_stripes)
            base_col = (56, 134, 48) if i % 2 == 0 else (46, 118, 40)
            col = _shade_bgr(base_col, depth_tint)
            poly = self._project_poly([(0.0, y0), (68.0, y0), (68.0, y1), (0.0, y1)])
            cv2.fillPoly(canvas, [poly], col, cv2.LINE_AA)

        # 4. Keskin beyaz saha cizgileri
        line_col = (232, 242, 234)
        # Dis cizgiler
        outer = self._project_poly([(0.0, 0.0), (68.0, 0.0), (68.0, 105.0), (0.0, 105.0)])
        cv2.polylines(canvas, [outer], True, line_col, 2, cv2.LINE_AA)

        # Orta saha cizgisi ve orta daire
        mid = self._project_poly([(0.0, 52.5), (68.0, 52.5)])
        cv2.polylines(canvas, [mid], False, line_col, 2, cv2.LINE_AA)

        circle_pts = [
            (34.0 + 9.15 * math.cos(a), 52.5 + 9.15 * math.sin(a))
            for a in np.linspace(0, 2 * math.pi, 64)
        ]
        cv2.polylines(canvas, [self._project_poly(circle_pts)], True, line_col, 2, cv2.LINE_AA)
        cx, cy = self._project_pt(34.0, 52.5)
        cv2.circle(canvas, (int(cx), int(cy)), 4, line_col, -1, cv2.LINE_AA)

        # Ust ve alt ceza sahalari (40.32m genislik x 16.5m derinlik) ve altipas (18.32m x 5.5m)
        for is_top in (True, False):
            y_goal = 0.0 if is_top else 105.0
            y_pen = 16.5 if is_top else 105.0 - 16.5
            y_six = 5.5 if is_top else 105.0 - 5.5
            y_spot = 11.0 if is_top else 105.0 - 11.0

            pen_box = self._project_poly(
                [(13.84, y_goal), (54.16, y_goal), (54.16, y_pen), (13.84, y_pen)]
            )
            cv2.polylines(canvas, [pen_box], True, line_col, 2, cv2.LINE_AA)

            six_box = self._project_poly(
                [(24.84, y_goal), (43.16, y_goal), (43.16, y_six), (24.84, y_six)]
            )
            cv2.polylines(canvas, [six_box], True, line_col, 2, cv2.LINE_AA)

            sx, sy = self._project_pt(34.0, y_spot)
            cv2.circle(canvas, (int(sx), int(sy)), 3, line_col, -1, cv2.LINE_AA)

            # Ceza yayi
            arc_angles = (
                np.linspace(0.65, math.pi - 0.65, 24)
                if is_top
                else np.linspace(-math.pi + 0.65, -0.65, 24)
            )
            arc_pts = [
                (34.0 + 9.15 * math.cos(a), y_spot + 9.15 * math.sin(a))
                for a in arc_angles
            ]
            cv2.polylines(canvas, [self._project_poly(arc_pts)], False, line_col, 2, cv2.LINE_AA)

        # 5. Ust tarafta 3D kale direkleri ve yari seffaf kale agi
        self._draw_3d_goal(canvas)

        # 6. Alt kisimda alt yazi/kart icin yumusak koyu vinyet gradyani
        fade_start = int(h * 0.74)
        fade_h = h - fade_start
        alpha = np.linspace(0.0, 0.88, fade_h, dtype=np.float32)[:, None, None]
        dark_bg = np.full((fade_h, w, 3), (12, 16, 22), dtype=np.float32)
        roi = canvas[fade_start:, :, :].astype(np.float32)
        canvas[fade_start:, :, :] = (roi * (1.0 - alpha) + dark_bg * alpha).astype(np.uint8)

        return canvas

    def _draw_3d_goal(self, canvas: np.ndarray) -> None:
        """Uzak kale cizgisinde 3D direkler, ust direk ve seffaf ag cizer."""
        lx, ly = self._project_pt(30.34, 0.0)
        rx, ry = self._project_pt(37.66, 0.0)
        blx, bly = self._project_pt(30.34, -2.4)
        brx, bry = self._project_pt(37.66, -2.4)

        post_h = 26.0
        back_h = 22.0

        p_fl_bot = (int(lx), int(ly))
        p_fr_bot = (int(rx), int(ry))
        p_fl_top = (int(lx), int(ly - post_h))
        p_fr_top = (int(rx), int(ry - post_h))
        p_bl_bot = (int(blx), int(bly))
        p_br_bot = (int(brx), int(bry))
        p_bl_top = (int(blx), int(bly - back_h))
        p_br_top = (int(brx), int(bry - back_h))

        # Yari seffaf ag dolgu ve izgara
        net_overlay = canvas.copy()
        back_quad = np.array([p_bl_top, p_br_top, p_br_bot, p_bl_bot], dtype=np.int32)
        roof_quad = np.array([p_fl_top, p_fr_top, p_br_top, p_bl_top], dtype=np.int32)
        cv2.fillPoly(net_overlay, [back_quad, roof_quad], (210, 220, 225), cv2.LINE_AA)
        cv2.addWeighted(net_overlay, 0.20, canvas, 0.80, 0, canvas)

        # Ince ag cizgileri
        for t in np.linspace(0.15, 0.85, 7):
            x_t = int(p_bl_top[0] + t * (p_br_top[0] - p_bl_top[0]))
            cv2.line(canvas, (x_t, p_bl_top[1]), (x_t, p_bl_bot[1]), (175, 190, 195), 1, cv2.LINE_AA)
        for t in np.linspace(0.25, 0.75, 3):
            y_t = int(p_bl_top[1] + t * (p_bl_bot[1] - p_bl_top[1]))
            cv2.line(canvas, (p_bl_top[0], y_t), (p_br_top[0], y_t), (175, 190, 195), 1, cv2.LINE_AA)

        # Arka destekler
        cv2.line(canvas, p_fl_top, p_bl_top, (190, 200, 208), 1, cv2.LINE_AA)
        cv2.line(canvas, p_fr_top, p_br_top, (190, 200, 208), 1, cv2.LINE_AA)
        cv2.line(canvas, p_bl_top, p_bl_bot, (170, 182, 190), 1, cv2.LINE_AA)
        cv2.line(canvas, p_br_top, p_br_bot, (170, 182, 190), 1, cv2.LINE_AA)

        # Ana beyaz kale direkleri ve ust direk
        cv2.line(canvas, p_fl_bot, p_fl_top, (250, 252, 255), 3, cv2.LINE_AA)
        cv2.line(canvas, p_fr_bot, p_fr_top, (250, 252, 255), 3, cv2.LINE_AA)
        cv2.line(canvas, p_fl_top, p_fr_top, (250, 252, 255), 3, cv2.LINE_AA)

    def _map_video_to_pitch_m(
        self,
        fx: float,
        fy: float,
        src_w: int,
        src_h: int,
    ) -> tuple[float, float]:
        """Kaynak video piksel koordinatini 3D saha (metre) koordinatina cevirir."""
        nx = max(0.0, min(1.0, fx / max(1.0, float(src_w))))
        ny = max(0.0, min(1.0, fy / max(1.0, float(src_h))))
        # Oyuncularin saha kenarlarina tasmadan sahada okunakli dagilmasini sagla
        x_m = 4.5 + nx * 59.0
        y_m = 8.0 + ny * 86.0
        return x_m, y_m

    def render_frame(
        self,
        src_width: int,
        src_height: int,
        players: list[TrackedPlayerState],
        balls: list[tuple[tuple[float, float, float, float], float]],
        team_classifier: TeamClassifier,
        frame_idx: int,
        total_frames: int,
        fps: float,
    ) -> np.ndarray:
        """Tek bir 9:16 3D temsili saha karesini cizer."""
        canvas = self._base_stadium.copy()
        overlay = canvas.copy()

        projected_players: list[
            tuple[TrackedPlayerState, TeamAssignment, float, float, float, float, float]
        ] = []
        team_a_count = 0
        team_b_count = 0

        for player in players:
            if player.smoothed_pos is None:
                continue
            fx, fy = player.smoothed_pos
            x_m, y_m = self._map_video_to_pitch_m(fx, fy, src_width, src_height)
            sx, sy = self._project_pt(x_m, y_m)
            scale = self._depth_scale(sy)
            assignment = team_classifier.get_assignment(player.track_id)
            if assignment.team_id == 0:
                team_a_count += 1
            else:
                team_b_count += 1
            projected_players.append((player, assignment, x_m, y_m, sx, sy, scale))

        # 1. Katman: Zemin hareket izleri ve takim halkalari (seffaf)
        for player, assignment, _, _, sx, sy, scale in projected_players:
            if self.config.draw_trails and len(player.trail) >= 2:
                pts_screen: list[tuple[int, int]] = []
                for tx, ty in player.trail:
                    xm, ym = self._map_video_to_pitch_m(tx, ty, src_width, src_height)
                    px, py = self._project_pt(xm, ym)
                    pts_screen.append((int(px), int(py)))
                for i in range(1, len(pts_screen)):
                    thickness = max(1, int((1 + 2.5 * (i / len(pts_screen))) * scale))
                    cv2.line(
                        overlay,
                        pts_screen[i - 1],
                        pts_screen[i],
                        YELLOW_ACCENT_BGR,
                        thickness,
                        cv2.LINE_AA,
                    )

            if self.config.draw_circles:
                rx = int(max(12, 22 * scale))
                ry = int(max(5, rx * 0.42))
                cv2.ellipse(
                    overlay,
                    (int(sx), int(sy)),
                    (rx, ry),
                    0,
                    0,
                    360,
                    assignment.kit_bgr,
                    -1,
                    cv2.LINE_AA,
                )

        cv2.addWeighted(overlay, 0.34, canvas, 0.66, 0, canvas)

        # 2. Katman: Top tespiti ve taktik pas kanali cizgisi
        ball_screen: tuple[float, float, float] | None = None
        if balls:
            bx1, by1, bx2, by2 = balls[0][0]
            bx_m, by_m = self._map_video_to_pitch_m(
                0.5 * (bx1 + bx2), by2, src_width, src_height
            )
            bsx, bsy = self._project_pt(bx_m, by_m)
            ball_screen = (bsx, bsy, self._depth_scale(bsy))

        # Pozisyon 360 sari taktik hareket / pas oklari (zemin duzleminde)
        if self.config.draw_arrows:
            self._draw_tactical_arrows(
                canvas, projected_players, src_width, src_height, ball_screen
            )

        # 3. Katman: Uzaktan yakina (painter's algorithm) 3D oyuncular
        projected_players.sort(key=lambda item: item[5])
        badge_items: list[tuple[int, int, str, tuple[int, int, int]]] = []

        for player, assignment, _, _, sx, sy, scale in projected_players:
            head_top_y = self._draw_3d_player(
                canvas=canvas,
                sx=sx,
                sy=sy,
                scale=scale,
                assignment=assignment,
                speed_px=player.speed_px,
                frame_idx=frame_idx,
                track_id=player.track_id,
            )
            if self.config.draw_ids:
                badge_items.append(
                    (int(sx), int(head_top_y - 10), f"#{player.track_id}", assignment.kit_bgr)
                )

        # 3D Top cizimi
        if ball_screen is not None:
            bsx, bsy, bscale = ball_screen
            self._draw_3d_ball(canvas, bsx, bsy, bscale)

        # 4. Katman: Oyuncu ustu koyu yari seffaf rozetler + Ust HUD + Pozisyon Karti + Segment Bar
        canvas = self._draw_overlays_and_typography(
            canvas=canvas,
            badges=badge_items,
            team_a_bgr=team_classifier.team_a_bgr,
            team_b_bgr=team_classifier.team_b_bgr,
            team_a_count=team_a_count,
            team_b_count=team_b_count,
            frame_idx=frame_idx,
            total_frames=total_frames,
            fps=fps,
        )

        return canvas

    def _draw_tactical_arrows(
        self,
        canvas: np.ndarray,
        projected_players: list[
            tuple[TrackedPlayerState, TeamAssignment, float, float, float, float, float]
        ],
        src_w: int,
        src_h: int,
        ball_screen: tuple[float, float, float] | None,
    ) -> None:
        # 1) Hareket eden oyuncular icin parlak sari yon oklari
        for player, _, x_m, y_m, sx, sy, scale in projected_players:
            if player.speed_px < max(1.6, self.config.min_arrow_speed_px * 0.8):
                continue
            vx, vy = player.velocity
            mag = math.hypot(vx, vy)
            if mag < 1e-6:
                continue

            # Hiz vektorunu saha metre koordinatlarina yansit -> gercek 3D perspektif ok!
            dx_m = (vx / max(1.0, float(src_w))) * 59.0 * 9.0
            dy_m = (vy / max(1.0, float(src_h))) * 86.0 * 9.0
            vec_m = math.hypot(dx_m, dy_m)
            target_len_m = max(4.5, min(14.0, vec_m * 1.4))
            ux_m = dx_m / max(vec_m, 1e-6)
            uy_m = dy_m / max(vec_m, 1e-6)

            end_sx, end_sy = self._project_pt(
                max(2.0, min(66.0, x_m + ux_m * target_len_m)),
                max(2.0, min(103.0, y_m + uy_m * target_len_m)),
            )

            p1 = (int(sx), int(sy))
            p2 = (int(end_sx), int(end_sy))
            if math.hypot(p2[0] - p1[0], p2[1] - p1[1]) < 14:
                continue

            # Koyu golge + canli sari ok
            cv2.arrowedLine(
                canvas,
                p1,
                p2,
                (14, 18, 22),
                max(4, int(6 * scale)),
                cv2.LINE_AA,
                tipLength=0.30,
            )
            cv2.arrowedLine(
                canvas,
                p1,
                p2,
                YELLOW_ACCENT_BGR,
                max(2, int(3.2 * scale)),
                cv2.LINE_AA,
                tipLength=0.30,
            )

        # 2) Top varsa en yakin oyuncudan ileri kosan takim arkadasina kesikli sari pas kanali
        if ball_screen is not None and len(projected_players) >= 2:
            bsx, bsy, _ = ball_screen
            carrier = min(
                projected_players,
                key=lambda item: math.hypot(item[4] - bsx, item[5] - bsy),
            )
            teammates = [
                p
                for p in projected_players
                if p[0].track_id != carrier[0].track_id
                and p[1].team_id == carrier[1].team_id
            ]
            if teammates:
                target = min(
                    teammates,
                    key=lambda item: math.hypot(item[4] - carrier[4], item[5] - carrier[5]),
                )
                self._draw_dashed_line(
                    canvas,
                    (int(carrier[4]), int(carrier[5])),
                    (int(target[4]), int(target[5])),
                    YELLOW_GLOW_BGR,
                    thickness=2,
                    dash_len=10,
                )

    @staticmethod
    def _draw_dashed_line(
        canvas: np.ndarray,
        p1: tuple[int, int],
        p2: tuple[int, int],
        color: tuple[int, int, int],
        thickness: int = 2,
        dash_len: int = 10,
    ) -> None:
        dist = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
        if dist < 24:
            return
        steps = max(2, int(dist // dash_len))
        for i in range(0, steps, 2):
            t0 = i / steps
            t1 = min(1.0, (i + 1) / steps)
            a = (int(p1[0] + t0 * (p2[0] - p1[0])), int(p1[1] + t0 * (p2[1] - p1[1])))
            b = (int(p1[0] + t1 * (p2[0] - p1[0])), int(p1[1] + t1 * (p2[1] - p1[1])))
            cv2.line(canvas, a, b, color, thickness, cv2.LINE_AA)

    def _draw_3d_player(
        self,
        canvas: np.ndarray,
        sx: float,
        sy: float,
        scale: float,
        assignment: TeamAssignment,
        speed_px: float,
        frame_idx: int,
        track_id: int,
    ) -> float:
        """Stilize 3D futbolcu figurunu (golge, halka, bacak, sort, 3D forma, kafa) cizer."""
        cx, cy = int(sx), int(sy)

        # 1. Zemin golgesi
        sh_rx = int(max(10, 16 * scale))
        sh_ry = int(max(4, 6 * scale))
        shadow_roi_y1 = max(0, cy - sh_ry - 2)
        shadow_roi_y2 = min(self.height, cy + sh_ry + 3)
        shadow_roi_x1 = max(0, cx - sh_rx - 2)
        shadow_roi_x2 = min(self.width, cx + sh_rx + 3)
        if shadow_roi_y2 > shadow_roi_y1 and shadow_roi_x2 > shadow_roi_x1:
            sub = canvas[shadow_roi_y1:shadow_roi_y2, shadow_roi_x1:shadow_roi_x2]
            sub_copy = sub.copy()
            cv2.ellipse(
                sub_copy,
                (cx - shadow_roi_x1, cy - shadow_roi_y1),
                (sh_rx, sh_ry),
                0,
                0,
                360,
                (10, 18, 12),
                -1,
                cv2.LINE_AA,
            )
            cv2.addWeighted(sub_copy, 0.55, sub, 0.45, 0, sub)

        # 2. Ayak alti keskin takim halkasi
        if self.config.draw_circles:
            ring_rx = int(max(12, 22 * scale))
            ring_ry = int(max(5, ring_rx * 0.42))
            cv2.ellipse(
                canvas,
                (cx, cy),
                (ring_rx, ring_ry),
                0,
                0,
                360,
                assignment.kit_bgr,
                2,
                cv2.LINE_AA,
            )

        # 3. 3D oyuncu oranlari
        leg_h = int(max(12, 20 * scale))
        torso_h = int(max(14, 24 * scale))
        torso_w = int(max(11, 18 * scale))
        head_r = int(max(5, 8 * scale))

        # Kosu adimi animasyonu
        stride = (
            int(math.sin(frame_idx * 0.55 + track_id) * 4.0 * scale)
            if speed_px >= 1.5
            else 0
        )

        hip_y = cy - leg_h
        shoulder_y = hip_y - torso_h
        head_y = shoulder_y - head_r - 1

        # Bacaklar ve kramponlar
        leg_sep = max(3, int(4.5 * scale))
        skin_bgr = (155, 186, 222)
        cv2.line(
            canvas,
            (cx - leg_sep, hip_y + 2),
            (cx - leg_sep - stride, cy - 1),
            skin_bgr,
            max(2, int(3.5 * scale)),
            cv2.LINE_AA,
        )
        cv2.line(
            canvas,
            (cx + leg_sep, hip_y + 2),
            (cx + leg_sep + stride, cy - 1),
            skin_bgr,
            max(2, int(3.5 * scale)),
            cv2.LINE_AA,
        )
        cv2.circle(canvas, (cx - leg_sep - stride, cy - 1), max(2, int(2.5 * scale)), (28, 32, 36), -1)
        cv2.circle(canvas, (cx + leg_sep + stride, cy - 1), max(2, int(2.5 * scale)), (28, 32, 36), -1)

        # Sort
        shorts_h = max(6, int(9 * scale))
        shorts_pts = np.array(
            [
                [cx - torso_w // 2, hip_y - 2],
                [cx + torso_w // 2, hip_y - 2],
                [cx + torso_w // 2 + 1, hip_y + shorts_h],
                [cx - torso_w // 2 - 1, hip_y + shorts_h],
            ],
            dtype=np.int32,
        )
        cv2.fillPoly(canvas, [shorts_pts], assignment.shorts_bgr, cv2.LINE_AA)
        cv2.polylines(canvas, [shorts_pts], True, (22, 26, 32), 1, cv2.LINE_AA)

        # 3D Govde / Forma (sol yarida aydinlik, sag yarida hafif golge -> hacim hissi)
        kit_light = _shade_bgr(assignment.kit_bgr, 1.06)
        kit_dark = _shade_bgr(assignment.kit_bgr, 0.78)
        left_torso = np.array(
            [
                [cx - torso_w // 2 - 2, shoulder_y],
                [cx, shoulder_y - 1],
                [cx, hip_y],
                [cx - torso_w // 2, hip_y],
            ],
            dtype=np.int32,
        )
        right_torso = np.array(
            [
                [cx, shoulder_y - 1],
                [cx + torso_w // 2 + 2, shoulder_y],
                [cx + torso_w // 2, hip_y],
                [cx, hip_y],
            ],
            dtype=np.int32,
        )
        cv2.fillPoly(canvas, [left_torso], kit_light, cv2.LINE_AA)
        cv2.fillPoly(canvas, [right_torso], kit_dark, cv2.LINE_AA)

        full_torso = np.array(
            [
                [cx - torso_w // 2 - 2, shoulder_y],
                [cx + torso_w // 2 + 2, shoulder_y],
                [cx + torso_w // 2, hip_y],
                [cx - torso_w // 2, hip_y],
            ],
            dtype=np.int32,
        )
        cv2.polylines(canvas, [full_torso], True, (24, 28, 34), 1, cv2.LINE_AA)

        # Kafa + sac golgesi
        cv2.circle(canvas, (cx, head_y), head_r, skin_bgr, -1, cv2.LINE_AA)
        cv2.ellipse(
            canvas,
            (cx, head_y - 1),
            (head_r, max(3, int(head_r * 0.72))),
            0,
            180,
            360,
            (46, 38, 34),
            -1,
            cv2.LINE_AA,
        )
        cv2.circle(canvas, (cx, head_y), head_r, (24, 28, 34), 1, cv2.LINE_AA)

        return float(head_y - head_r)

    def _draw_3d_ball(
        self, canvas: np.ndarray, bsx: float, bsy: float, scale: float
    ) -> None:
        cx, cy = int(bsx), int(bsy)
        r = max(5, int(7.5 * scale))
        # Golge
        cv2.ellipse(
            canvas,
            (cx, cy + 2),
            (r + 2, max(2, r // 2)),
            0,
            0,
            360,
            (12, 20, 14),
            -1,
            cv2.LINE_AA,
        )
        # Parlak top
        cv2.circle(canvas, (cx, cy - r + 2), r, (248, 250, 255), -1, cv2.LINE_AA)
        cv2.circle(canvas, (cx, cy - r + 2), max(2, r // 3), (30, 34, 42), -1, cv2.LINE_AA)
        cv2.circle(canvas, (cx, cy - r + 2), r, YELLOW_ACCENT_BGR, 2, cv2.LINE_AA)

    def _draw_overlays_and_typography(
        self,
        canvas: np.ndarray,
        badges: list[tuple[int, int, str, tuple[int, int, int]]],
        team_a_bgr: tuple[int, int, int],
        team_b_bgr: tuple[int, int, int],
        team_a_count: int,
        team_b_count: int,
        frame_idx: int,
        total_frames: int,
        fps: float,
    ) -> np.ndarray:
        """Oyuncu ustu koyu rozetler, ust HUD, alt pozisyon karti ve 6 segmentli ilerleme cubugu cizer."""
        w, h = self.width, self.height
        sec = frame_idx / fps if fps > 0 else 0.0
        mm = int(sec // 60)
        ss = int(sec % 60)
        progress_ratio = (
            min(1.0, (frame_idx + 1) / max(1, total_frames))
            if total_frames > 0
            else 0.5
        )

        # Pillow varsa keskin Turkce UTF-8 tipografi kullan
        if HAS_PIL and self._fonts:
            img = Image.fromarray(cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)).convert("RGBA")
            draw = ImageDraw.Draw(img, "RGBA")

            # 1) Oyuncu ustu koyu yari seffaf rozetler (Pozisyon 360 stili)
            font_badge = self._fonts["badge"]
            for bx, by, label, kit_bgr in badges:
                bbox = draw.textbbox((0, 0), label, font=font_badge)
                tw = bbox[2] - bbox[0]
                th = bbox[3] - bbox[1]
                pw = tw + 26
                ph = th + 10
                x1 = max(8, min(w - pw - 8, bx - pw // 2))
                y1 = max(72, min(h - 210, by - ph))
                draw.rounded_rectangle(
                    [x1, y1, x1 + pw, y1 + ph],
                    radius=ph // 2,
                    fill=(14, 20, 28, 210),
                    outline=(255, 255, 255, 48),
                    width=1,
                )
                dot_r = 4
                dot_cx = x1 + 10
                dot_cy = y1 + ph // 2
                draw.ellipse(
                    [dot_cx - dot_r, dot_cy - dot_r, dot_cx + dot_r, dot_cy + dot_r],
                    fill=_bgr_to_rgb(kit_bgr) + (255,),
                )
                draw.text(
                    (x1 + 19, y1 + 3),
                    label,
                    font=font_badge,
                    fill=(248, 250, 252, 255),
                )

            # 2) Ust stadyum HUD cubugu
            if self.config.draw_hud:
                draw.rounded_rectangle(
                    [20, 24, w - 20, 82],
                    radius=16,
                    fill=(14, 20, 28, 205),
                    outline=(255, 255, 255, 36),
                    width=1,
                )
                draw.rounded_rectangle(
                    [32, 37, 40, 69],
                    radius=4,
                    fill=(34, 197, 94, 255),
                )
                draw.text(
                    (52, 40),
                    "3D TAKTİK ANALİZ",
                    font=self._fonts["hud"],
                    fill=(245, 248, 252, 255),
                )

                # Takim A vs Takim B nokta ve oyuncu sayilari
                tx_a = w - 228
                draw.ellipse([tx_a, 46, tx_a + 14, 60], fill=_bgr_to_rgb(team_a_bgr) + (255,))
                draw.text((tx_a + 20, 42), f"{team_a_count}", font=self._fonts["hud_sm"], fill=(230, 238, 246, 255))

                tx_b = w - 166
                draw.ellipse([tx_b, 46, tx_b + 14, 60], fill=_bgr_to_rgb(team_b_bgr) + (255,))
                draw.text((tx_b + 20, 42), f"{team_b_count}", font=self._fonts["hud_sm"], fill=(230, 238, 246, 255))

                draw.text(
                    (w - 102, 41),
                    f"{mm:02d}:{ss:02d}",
                    font=self._fonts["hud"],
                    fill=(250, 204, 21, 255),
                )

            # 3) Alt Pozisyon 360 baslik ve aciklama karti
            title_text = (self.config.tactical_title or "").strip() or "Pozisyon ve Koşu Analizi"
            if len(title_text) > 38:
                title_text = title_text[:37] + "…"
            sub_text = (
                f"Sahada {team_a_count + team_b_count} oyuncu takip ediliyor  •  "
                f"2 takım otomatik ayrıldı"
            )

            card_y1 = h - 188
            card_y2 = h - 46
            draw.rounded_rectangle(
                [24, card_y1, w - 24, card_y2],
                radius=18,
                fill=(12, 18, 26, 222),
                outline=(255, 255, 255, 34),
                width=1,
            )
            # Sari "POZİSYON" rozeti
            draw.rounded_rectangle(
                [42, card_y1 + 16, 162, card_y1 + 44],
                radius=14,
                fill=(250, 204, 21, 255),
            )
            draw.text(
                (55, card_y1 + 20),
                "POZİSYON",
                font=self._fonts["pill"],
                fill=(14, 20, 28, 255),
            )
            draw.text(
                (42, card_y1 + 54),
                title_text,
                font=self._fonts["title"],
                fill=(248, 250, 252, 255),
            )
            draw.text(
                (42, card_y1 + 94),
                sub_text,
                font=self._fonts["sub"],
                fill=(165, 180, 198, 255),
            )

            # 4) En altta 6 parcali sari/gri segment ilerleme cubugu
            self._draw_segment_progress_pil(draw, w, h, progress_ratio)

            return cv2.cvtColor(np.array(img.convert("RGB")), cv2.COLOR_RGB2BGR)

        # Pillow yoksa OpenCV fallback
        for bx, by, label, kit_bgr in badges:
            cv2.rectangle(canvas, (bx - 22, by - 22), (bx + 22, by), DARK_PILL_BGR, -1)
            cv2.rectangle(canvas, (bx - 22, by - 22), (bx + 22, by), kit_bgr, 1)
            cv2.putText(canvas, label, (bx - 16, by - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1, cv2.LINE_AA)
        return canvas

    @staticmethod
    def _draw_segment_progress_pil(
        draw: object, w: int, h: int, progress_ratio: float, segments: int = 6
    ) -> None:
        margin_x = 24
        gap = 8
        bar_h = 6
        y1 = h - 22
        total_w = w - margin_x * 2 - gap * (segments - 1)
        seg_w = total_w / segments

        filled_total = progress_ratio * segments
        for i in range(segments):
            x1 = margin_x + i * (seg_w + gap)
            x2 = x1 + seg_w
            draw.rounded_rectangle(
                [x1, y1, x2, y1 + bar_h],
                radius=3,
                fill=(255, 255, 255, 58),
            )
            seg_fill = max(0.0, min(1.0, filled_total - i))
            if seg_fill > 0.0:
                draw.rounded_rectangle(
                    [x1, y1, x1 + seg_w * seg_fill, y1 + bar_h],
                    radius=3,
                    fill=(250, 204, 21, 255),
                )
