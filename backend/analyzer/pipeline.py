"""Uctan uca futbol video taktik analiz hatti (pipeline)."""

from __future__ import annotations

from pathlib import Path
import tempfile
import time
from typing import Callable

import cv2

from .config import AnalysisConfig, AnalysisProgress, AnalysisResult
from .detector import PlayerDetectorTracker
from .pitch_3d_renderer import Pitch3DRenderer
from .renderer import TacticalRenderer
from .team_classifier import TeamClassifier
from .tracker_state import TrackerStateManager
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
    ) -> AnalysisResult:
        """Girilen futbol videosunu analiz eder ve taktik isaretli MP4 uretir."""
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
        team_classifier = TeamClassifier() if is_3d_mode else None

        frames_processed = 0
        max_simultaneous = 0
        total_player_instances = 0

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

                    detections = self.detector.track_frame(frame)
                    active_players = state_manager.update(
                        frames_processed, detections.players
                    )

                    if is_3d_mode and pitch_3d is not None and team_classifier is not None:
                        team_classifier.observe(frame, detections.players)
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
                    message="iPhone uyumlu MP4 olusturuluyor ve ses aktariliyor...",
                    progress_percent=91.0,
                    current_frame=frames_processed,
                    total_frames=frames_processed,
                    active_players=0,
                    unique_players=state_manager.unique_player_count,
                ),
            )

            actual_duration = frames_processed / out_fps if out_fps > 0 else 0.0
            audio_preserved = finalize_mp4_with_ffmpeg(
                raw_video_path=raw_mp4,
                source_video_path=in_path,
                final_output_path=out_path,
                preserve_audio=self.config.preserve_audio,
                max_duration_sec=actual_duration if self.config.max_duration_sec > 0 else 0.0,
            )

        elapsed = time.perf_counter() - start_time
        avg_players = (
            total_player_instances / frames_processed if frames_processed > 0 else 0.0
        )

        self._emit(
            on_progress,
            AnalysisProgress(
                stage="completed",
                message="Analiz tamamlandi! Video indirmeye hazir.",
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
