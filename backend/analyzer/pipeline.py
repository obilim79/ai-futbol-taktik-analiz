"""Uctan uca futbol video taktik analiz hatti (pipeline)."""

from __future__ import annotations

from pathlib import Path
import gc
import json
import tempfile
import time
from typing import Callable

import cv2

from .config import AnalysisConfig, AnalysisProgress, AnalysisResult
from .detector import PlayerDetectorTracker
from .pitch_3d_renderer import Pitch3DRenderer
from .pitch_detector import GreenPitchDetector
from .renderer import TacticalRenderer
from .team_classifier import TeamClassifier
from .tracker_state import TrackerStateManager, bgr_to_hex
from .video_io import (
    compute_output_dimensions,
    ensure_opencv_readable_video,
    finalize_mp4_with_ffmpeg,
    read_video_metadata,
)

ProgressCallback = Callable[[AnalysisProgress], None]
CancelCheck = Callable[[], bool]


class AnalysisCancelledError(Exception):
    """Analiz kullanici veya yeni yukleme tarafindan iptal edildiginde firlatilir."""


class FootballTacticalAnalyzer:
    """YOLO + ByteTrack + OpenCV + FFmpeg tabanli moduler futbol analiz motoru."""

    def __init__(self, config: AnalysisConfig | None = None) -> None:
        self.config = config or AnalysisConfig()
        self.detector = PlayerDetectorTracker(self.config)

    def analyze_video(
        self,
        input_path: str | Path,
        output_path: str | Path,
        on_progress: ProgressCallback | None = None,
        should_cancel: CancelCheck | None = None,
        tracking_output_path: str | Path | None = None,
    ) -> AnalysisResult:
        """Girilen futbol videosunu analiz eder, taktik MP4 ve 3D tracking.json uretir."""
        start_time = time.perf_counter()
        in_path = Path(input_path)
        out_path = Path(output_path)

        if not in_path.exists():
            raise FileNotFoundError(f"Girdi videosu bulunamadi: {in_path}")

        if should_cancel and should_cancel():
            raise AnalysisCancelledError("Analiz iptal edildi.")

        self._emit(
            on_progress,
            AnalysisProgress(
                stage="preparing",
                message="Video inceleniyor ve yapay zeka modeli hazirlaniyor...",
                progress_percent=2.0,
            ),
        )

        # Modeli yukle ve her video icin ByteTrack durumunu temiz baslat
        self.detector.load()
        self.detector.reset_tracker()

        state_manager = TrackerStateManager(self.config)
        is_3d_mode = self.config.render_mode == "pitch_3d"
        renderer = TacticalRenderer(self.config)
        pitch_3d = Pitch3DRenderer(self.config, width=720, height=1280) if is_3d_mode else None
        team_classifier = TeamClassifier()
        pitch_detector = GreenPitchDetector()

        frames_processed = 0
        max_simultaneous = 0
        total_player_instances = 0
        tracking_frames: list[dict] = []

        with tempfile.TemporaryDirectory(prefix="futbol_analiz_") as tmp_dir:
            readable_path = ensure_opencv_readable_video(
                in_path, tmp_dir, max_duration_sec=self.config.max_duration_sec
            )
            meta = read_video_metadata(readable_path)
            effective_max_dim = (
                min(self.config.max_width, 720)
                if self.detector.use_onnx
                else self.config.max_width
            )
            proc_w, proc_h = compute_output_dimensions(
                meta.width, meta.height, effective_max_dim
            )
            out_w, out_h = (720, 1280) if is_3d_mode else (proc_w, proc_h)

            max_frames = meta.frame_count
            if self.config.max_duration_sec > 0:
                limit_frames = int(round(self.config.max_duration_sec * meta.fps))
                if max_frames > 0:
                    max_frames = min(max_frames, limit_frames)
                else:
                    max_frames = limit_frames

            cap = cv2.VideoCapture(str(readable_path))
            if not cap.isOpened():
                raise ValueError(f"Video akisi acilamadi: {in_path}")

            # CPU uzerinde yuksek FPS icin ses senkronunu koruyarak kare atla
            frame_stride = 1
            target_cpu_fps = 10.0 if self.detector.use_onnx else 15.0
            if self.detector.device == "cpu" and meta.fps > target_cpu_fps + 4.0:
                frame_stride = max(1, int(round(meta.fps / target_cpu_fps)))
            out_fps = meta.fps / frame_stride
            expected_out_frames = (
                max(1, (max_frames + frame_stride - 1) // frame_stride)
                if max_frames > 0
                else 0
            )

            raw_mp4 = Path(tmp_dir) / "raw_annotated.mp4"
            fourcc = cv2.VideoWriter_fourcc(*"mp4v")
            writer = cv2.VideoWriter(str(raw_mp4), fourcc, out_fps, (out_w, out_h))
            if not writer.isOpened():
                cap.release()
                raise RuntimeError("OpenCV VideoWriter baslatilamadi.")

            raw_frame_idx = 0
            try:
                while True:
                    if should_cancel and should_cancel():
                        raise AnalysisCancelledError("Analiz iptal edildi.")
                    if max_frames > 0 and raw_frame_idx >= max_frames:
                        break
                    ret, frame = cap.read()
                    if not ret:
                        break

                    should_process = raw_frame_idx % frame_stride == 0
                    raw_frame_idx += 1
                    if not should_process:
                        continue

                    if frame.shape[1] != proc_w or frame.shape[0] != proc_h:
                        frame = cv2.resize(
                            frame, (proc_w, proc_h), interpolation=cv2.INTER_AREA
                        )

                    pitch_region = pitch_detector.update(frame)
                    # iPhone dikey ekran kayitlarindaki siyah/UI bantlari kirpip YOLO cozunurlugunu 2-3x artir
                    crop_x1, crop_y1, crop_x2, crop_y2 = pitch_region.get_crop_box(
                        proc_w, proc_h
                    )
                    if crop_x1 > 0 or crop_y1 > 0 or crop_x2 < proc_w or crop_y2 < proc_h:
                        det_input = frame[crop_y1:crop_y2, crop_x1:crop_x2]
                        raw_dets = self.detector.track_frame(det_input)
                        from .detector import FrameDetections

                        detections = FrameDetections(
                            players=[
                                (
                                    tid,
                                    (
                                        bx1 + crop_x1,
                                        by1 + crop_y1,
                                        bx2 + crop_x1,
                                        by2 + crop_y1,
                                    ),
                                    conf,
                                )
                                for tid, (bx1, by1, bx2, by2), conf in raw_dets.players
                            ],
                            balls=[
                                (
                                    (
                                        bx1 + crop_x1,
                                        by1 + crop_y1,
                                        bx2 + crop_x1,
                                        by2 + crop_y1,
                                    ),
                                    conf,
                                )
                                for (bx1, by1, bx2, by2), conf in raw_dets.balls
                            ],
                        )
                    else:
                        detections = self.detector.track_frame(frame)

                    # Gercek yesil saha net tespit edildiyse saha disi (tribun/ekran kaydi UI) tespitlerini ele
                    if pitch_region.confidence >= 0.10:
                        on_pitch_players = [
                            det
                            for det in detections.players
                            if pitch_region.contains_foot(
                                (det[1][0] + det[1][2]) * 0.5, det[1][3]
                            )
                        ]
                        filtered_players = (
                            on_pitch_players if on_pitch_players else detections.players
                        )
                    else:
                        filtered_players = detections.players

                    pitch_x_by_id = {
                        tid: pitch_region.to_pitch_meters((b[0] + b[2]) * 0.5, b[3])[0]
                        for tid, b, _ in filtered_players
                    }
                    team_classifier.observe(
                        frame, filtered_players, pitch_x_by_id=pitch_x_by_id
                    )
                    active_players = state_manager.update(
                        frames_processed, filtered_players
                    )

                    # 3D Stadyum (Three.js + Unity) icin gercek metre koordinatlarini kaydet
                    frame_players_3d: list[dict] = []
                    for p in active_players:
                        if p.smoothed_pos is None:
                            continue
                        xm, zm = pitch_region.to_pitch_meters(
                            p.smoothed_pos[0], p.smoothed_pos[1]
                        )
                        vx_m = round(
                            (p.velocity[0] / pitch_region.width)
                            * pitch_region.meters_span_x,
                            3,
                        )
                        vz_m = round(
                            (p.velocity[1] / pitch_region.height)
                            * pitch_region.meters_span_z,
                            3,
                        )
                        assign = team_classifier.get_assignment(p.track_id)
                        frame_players_3d.append(
                            {
                                "id": p.track_id,
                                "team": assign.team_id,
                                "x": xm,
                                "z": zm,
                                "vx": vx_m,
                                "vz": vz_m,
                            }
                        )

                    ball_3d = None
                    if detections.balls:
                        bx1, _, bx2, by2 = detections.balls[0][0]
                        bcx, bcy = (bx1 + bx2) * 0.5, by2
                        if pitch_region.confidence < 0.10 or pitch_region.contains_foot(
                            bcx, bcy, margin_ratio=0.10
                        ):
                            bxm, bzm = pitch_region.to_pitch_meters(bcx, bcy)
                            ball_3d = {"x": bxm, "z": bzm}

                    tracking_frames.append(
                        {
                            "t": round(frames_processed / max(out_fps, 1e-3), 3),
                            "players": frame_players_3d,
                            "ball": ball_3d,
                        }
                    )

                    if is_3d_mode and pitch_3d is not None:
                        annotated = pitch_3d.render_frame(
                            src_width=proc_w,
                            src_height=proc_h,
                            players=active_players,
                            balls=detections.balls,
                            team_classifier=team_classifier,
                            frame_idx=frames_processed,
                            total_frames=expected_out_frames,
                            fps=out_fps,
                        )
                    else:
                        annotated = renderer.render_frame(
                            frame=frame,
                            players=active_players,
                            balls=detections.balls,
                            frame_idx=frames_processed,
                            fps=out_fps,
                            unique_total=state_manager.unique_player_count,
                        )
                    writer.write(annotated)

                    frames_processed += 1
                    active_n = len(active_players)
                    total_player_instances += active_n
                    if active_n > max_simultaneous:
                        max_simultaneous = active_n

                    # Ilerleme bilgisini duzenli raporla (%5 - %88 arasi kare isleme)
                    if frames_processed == 1 or frames_processed % 2 == 0:
                        if expected_out_frames > 0:
                            ratio = min(1.0, frames_processed / expected_out_frames)
                            pct = 5.0 + ratio * 83.0
                        else:
                            pct = 50.0
                        self._emit(
                            on_progress,
                            AnalysisProgress(
                                stage="analyzing",
                                message=(
                                    f"3D saha ve oyuncular isleniyor ({frames_processed}/{expected_out_frames or '?'} kare)..."
                                    if is_3d_mode
                                    else f"Oyuncular tespit ve takip ediliyor ({frames_processed}/{expected_out_frames or '?'} kare)..."
                                ),
                                progress_percent=round(pct, 1),
                                current_frame=frames_processed,
                                total_frames=expected_out_frames,
                                active_players=active_n,
                                unique_players=state_manager.unique_player_count,
                            ),
                        )
            finally:
                cap.release()
                writer.release()

            if should_cancel and should_cancel():
                raise AnalysisCancelledError("Analiz iptal edildi.")

            if frames_processed == 0:
                raise ValueError("Videodan hicbir kare okunamadi.")

            self._emit(
                on_progress,
                AnalysisProgress(
                    stage="encoding",
                    message="iPhone uyumlu MP4 ve 3D sahne verisi hazirlaniyor...",
                    progress_percent=91.0,
                    current_frame=frames_processed,
                    total_frames=frames_processed,
                    active_players=0,
                    unique_players=state_manager.unique_player_count,
                ),
            )

            actual_duration = frames_processed / out_fps if out_fps > 0 else 0.0

            # Cloud Run 512MB bellek siniri: FFmpeg baslamadan once ONNX modeli ve kare tamponlarini bosalt
            self.detector.unload()
            pitch_3d = None
            renderer = None
            gc.collect()

            audio_preserved = finalize_mp4_with_ffmpeg(
                raw_video_path=raw_mp4,
                source_video_path=in_path,
                final_output_path=out_path,
                preserve_audio=self.config.preserve_audio,
                max_duration_sec=actual_duration if self.config.max_duration_sec > 0 else 0.0,
            )

        if tracking_output_path is not None:
            from .tactical_narrator import (
                generate_tactical_commentary,
                interpolate_ball_frames,
            )

            t_path = Path(tracking_output_path)
            t_path.parent.mkdir(parents=True, exist_ok=True)
            dominant_zone = pitch_detector.dominant_zone
            goal_side = (
                "left"
                if dominant_zone == "penalty_left"
                else "right"
                if dominant_zone == "penalty_right"
                else None
            )
            interpolate_ball_frames(tracking_frames)
            commentary = generate_tactical_commentary(
                frames=tracking_frames,
                duration_sec=actual_duration,
                custom_title=(self.config.tactical_title or "").strip(),
                pitch_zone=dominant_zone,
            )
            tracking_payload = {
                "version": 3,
                "pitch": {"length_m": 105.0, "width_m": 68.0},
                "pitch_zone": dominant_zone,
                "goal_side": goal_side,
                "fps": round(out_fps, 2),
                "duration_sec": round(actual_duration, 2),
                "title": commentary["headline"],
                "teams": {
                    "0": {"name": "Takım A", "color": bgr_to_hex(team_classifier.team_a_bgr)},
                    "1": {"name": "Takım B", "color": bgr_to_hex(team_classifier.team_b_bgr)},
                    "2": {"name": "Kaleci", "color": "#f97316"},
                },
                "events": commentary.get("events", []),
                "commentary": commentary,
                "frames": tracking_frames,
            }
            t_path.write_text(
                json.dumps(tracking_payload, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )

        elapsed = time.perf_counter() - start_time
        avg_players = (
            total_player_instances / frames_processed if frames_processed > 0 else 0.0
        )

        self._emit(
            on_progress,
            AnalysisProgress(
                stage="completed",
                message="Analiz tamamlandi! 3D stadyum ve MP4 hazir.",
                progress_percent=100.0,
                current_frame=frames_processed,
                total_frames=frames_processed,
                active_players=0,
                unique_players=state_manager.unique_player_count,
            ),
        )

        return AnalysisResult(
            input_path=str(in_path),
            output_path=str(out_path),
            width=out_w,
            height=out_h,
            fps=round(out_fps, 2),
            total_frames_processed=frames_processed,
            duration_sec=round(actual_duration, 2),
            processing_time_sec=round(elapsed, 2),
            unique_players_tracked=state_manager.unique_player_count,
            max_simultaneous_players=max_simultaneous,
            avg_players_per_frame=round(avg_players, 2),
            audio_preserved=audio_preserved,
            device_used=self.detector.device,
            model_used=self.config.model_name,
            top_players=state_manager.build_summaries(out_fps),
        )

    @staticmethod
    def _emit(
        callback: ProgressCallback | None, progress: AnalysisProgress
    ) -> None:
        if callback is not None:
            callback(progress)
