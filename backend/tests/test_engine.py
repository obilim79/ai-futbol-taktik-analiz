"""AI Futbol Taktik Analiz motoru birim ve uctan uca gercek video testleri."""

from __future__ import annotations

from pathlib import Path
import subprocess

import cv2
import numpy as np
import pytest

from backend.analyzer import AnalysisConfig, AnalysisProgress, FootballTacticalAnalyzer
from backend.analyzer.renderer import TacticalRenderer
from backend.analyzer.tracker_state import TrackerStateManager
from backend.analyzer.video_io import probe_has_audio


def test_tracker_state_assigns_unique_colors_and_direction_vectors() -> None:
    config = AnalysisConfig(smoothing_alpha=0.8, trail_length=10)
    mgr = TrackerStateManager(config)

    # Oyuncu 1 saga, Oyuncu 2 sola hareket etsin
    for frame_idx in range(8):
        p1_x = 100.0 + frame_idx * 12.0
        p2_x = 500.0 - frame_idx * 10.0
        active = mgr.update(
            frame_idx,
            [
                (1, (p1_x - 15, 200.0, p1_x + 15, 280.0), 0.9),
                (2, (p2_x - 15, 220.0, p2_x + 15, 300.0), 0.85),
            ],
        )

    assert mgr.unique_player_count == 2
    assert len(active) == 2

    p1 = mgr.players[1]
    p2 = mgr.players[2]
    assert p1.color_bgr != p2.color_bgr
    assert p1.velocity[0] > 5.0  # saga dogru pozitif x hizi
    assert p2.velocity[0] < -5.0  # sola dogru negatif x hizi
    assert p1.total_distance_px > 40.0
    assert len(p1.trail) == 8


def test_renderer_draws_tactical_markings() -> None:
    config = AnalysisConfig(min_arrow_speed_px=1.0)
    mgr = TrackerStateManager(config)
    renderer = TacticalRenderer(config)

    for i in range(6):
        active = mgr.update(i, [(7, (120 + i * 15, 100, 170 + i * 15, 240), 0.92)])

    blank = np.full((360, 640, 3), (45, 115, 45), dtype=np.uint8)
    out = renderer.render_frame(
        frame=blank,
        players=active,
        balls=[((300.0, 200.0, 316.0, 216.0), 0.8)],
        frame_idx=5,
        fps=25.0,
        unique_total=1,
    )
    assert out.shape == blank.shape
    diff_pixels = int(np.count_nonzero(np.any(out != blank, axis=-1)))
    assert diff_pixels > 1500


def _create_video_with_real_person_and_audio(
    target_mp4: Path, duration_sec: float = 2.0, fps: int = 12
) -> Path:
    """Ultralytics dahili zidane.jpg futbolcu fotografini hareketli sahaya yerlestirip sesli MP4 uretir."""
    import ultralytics

    sample_img_path = Path(ultralytics.__file__).resolve().parent / "assets" / "zidane.jpg"
    assert sample_img_path.exists(), f"Ornek gorsel bulunamadi: {sample_img_path}"

    src = cv2.imread(str(sample_img_path))
    assert src is not None
    # Kucultulmus futbolcu goruntusunu yesil saha uzerinde kaydirarak gercekci test videosu olustur
    h_src, w_src = src.shape[:2]
    crop_w, crop_h = 360, 220
    resized = cv2.resize(src, (crop_w, crop_h))

    canvas_w, canvas_h = 640, 360
    raw_mp4 = target_mp4.with_name("raw_test_input.mp4")
    writer = cv2.VideoWriter(
        str(raw_mp4), cv2.VideoWriter_fourcc(*"mp4v"), fps, (canvas_w, canvas_h)
    )
    total_frames = int(duration_sec * fps)

    for i in range(total_frames):
        frame = np.full((canvas_h, canvas_w, 3), (42, 128, 52), dtype=np.uint8)
        # Saha cizgileri
        cv2.line(frame, (canvas_w // 2, 0), (canvas_w // 2, canvas_h), (225, 240, 225), 2)
        cv2.circle(frame, (canvas_w // 2, canvas_h // 2), 55, (225, 240, 225), 2)

        # Futbolcularin goruntusunu yatay olarak hareket ettir (ByteTrack hareketi izlesin)
        offset_x = int(40 + (i / max(1, total_frames - 1)) * 200)
        offset_y = 65 + int(10 * np.sin(i * 0.35))
        frame[offset_y : offset_y + crop_h, offset_x : offset_x + crop_w] = resized
        writer.write(frame)
    writer.release()

    # FFmpeg ile sentetik ses kanali ekleyerek ses koruma ozelligini test et
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(raw_mp4),
        "-f",
        "lavfi",
        "-i",
        f"sine=frequency=440:duration={duration_sec}",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        str(target_mp4),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    assert res.returncode == 0
    raw_mp4.unlink(missing_ok=True)
    return target_mp4


def test_end_to_end_yolo_bytetrack_pipeline_with_audio(tmp_path: Path) -> None:
    input_video = _create_video_with_real_person_and_audio(tmp_path / "sample_match.mp4")
    output_video = tmp_path / "sample_match_taktik.mp4"

    assert probe_has_audio(input_video) is True

    progress_events: list[AnalysisProgress] = []
    config = AnalysisConfig(
        model_name="yolov8n.pt",
        conf_threshold=0.25,
        imgsz=640,
        preserve_audio=True,
    )
    analyzer = FootballTacticalAnalyzer(config)
    result = analyzer.analyze_video(
        input_path=input_video,
        output_path=output_video,
        on_progress=progress_events.append,
    )

    assert output_video.exists()
    assert output_video.stat().st_size > 10_000
    assert result.total_frames_processed >= 20
    assert result.unique_players_tracked >= 1
    assert result.max_simultaneous_players >= 1
    assert result.audio_preserved is True
    assert probe_has_audio(output_video) is True
    assert progress_events[-1].stage == "completed"
    assert progress_events[-1].progress_percent == 100.0

    # Cikti videosunun H.264 (iPhone uyumlu) oldugunu ffprobe ile dogrula
    codec_check = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name,pix_fmt",
            "-of",
            "csv=p=0",
            str(output_video),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    assert "h264" in codec_check.stdout
    assert "yuv420p" in codec_check.stdout


def test_end_to_end_pitch_3d_shorts_mode(tmp_path: Path) -> None:
    input_video = _create_video_with_real_person_and_audio(tmp_path / "shorts_in.mp4")
    output_video = tmp_path / "shorts_3d_out.mp4"

    config = AnalysisConfig(
        render_mode="pitch_3d",
        tactical_title="Savunma arkasına ara pası",
        conf_threshold=0.25,
        preserve_audio=True,
    )
    analyzer = FootballTacticalAnalyzer(config)
    result = analyzer.analyze_video(input_video, output_video)

    assert output_video.exists()
    assert output_video.stat().st_size > 20_000
    assert result.width == 720
    assert result.height == 1280
    assert result.unique_players_tracked >= 1
    assert result.audio_preserved is True

