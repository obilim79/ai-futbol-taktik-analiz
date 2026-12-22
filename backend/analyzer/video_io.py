"""Video okuma, iPhone MOV/HEVC normalizasyonu ve dusuk bellekli H.264 MP4 + ses birlestirme yardimcilari."""

from __future__ import annotations

from dataclasses import dataclass
import gc
from pathlib import Path
import shutil
import subprocess

import cv2


# Cloud Run Starter Tier (512 MB RAM / 1 vCPU) uzerinde OOM olmadan hizli ve iPhone uyumlu H.264
LOW_MEM_X264_ARGS = [
    "-c:v",
    "libx264",
    "-profile:v",
    "baseline",
    "-level",
    "3.1",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    "ultrafast",
    "-tune",
    "zerolatency",
    "-threads",
    "1",
    "-x264-params",
    "rc-lookahead=0:ref=1:bframes=0:scenecut=0:sync-lookahead=0",
    "-crf",
    "25",
    "-movflags",
    "+faststart",
]


@dataclass
class VideoMetadata:
    """Kaynak video temel teknik bilgileri."""

    width: int
    height: int
    fps: float
    frame_count: int
    duration_sec: float
    has_audio: bool


def get_ffmpeg_bin() -> str | None:
    """Sistemdeki veya imageio-ffmpeg icindeki FFmpeg calistirilabilir dosyasini bulur."""
    sys_ffmpeg = shutil.which("ffmpeg")
    if sys_ffmpeg:
        return sys_ffmpeg
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        pass
    return None


def probe_has_audio(video_path: str | Path) -> bool:
    """ffprobe veya ffmpeg -i ile kaynak videoda ses kanali olup olmadigini kontrol eder."""
    ffprobe_bin = shutil.which("ffprobe")
    if ffprobe_bin:
        cmd = [
            ffprobe_bin,
            "-v",
            "error",
            "-select_streams",
            "a",
            "-show_entries",
            "stream=index",
            "-of",
            "csv=p=0",
            str(video_path),
        ]
        try:
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
            return res.returncode == 0 and bool(res.stdout.strip())
        except Exception:
            pass

    ffmpeg_bin = get_ffmpeg_bin()
    if not ffmpeg_bin:
        return False
    try:
        res = subprocess.run(
            [ffmpeg_bin, "-i", str(video_path)],
            capture_output=True,
            text=True,
            timeout=15,
        )
        return "Audio:" in (res.stderr or "")
    except Exception:
        return False


def _can_opencv_read_frame(video_path: str | Path) -> bool:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return False
    try:
        ok, frame = cap.read()
        return bool(ok and frame is not None and frame.size > 0)
    finally:
        cap.release()


def ensure_opencv_readable_video(
    video_path: str | Path,
    work_dir: str | Path,
    max_duration_sec: float = 0.0,
) -> Path:
    """iPhone HEVC/MOV gibi OpenCV'nin acamadigi videolari dusuk bellekli FFmpeg ile H.264 MP4'e normallestirir."""
    src = Path(video_path)
    if _can_opencv_read_frame(src):
        return src

    ffmpeg_bin = get_ffmpeg_bin()
    if not ffmpeg_bin:
        raise ValueError(
            "Video formati OpenCV tarafindan acilamadi ve donusturme icin FFmpeg bulunamadi."
        )

    normalized = Path(work_dir) / "normalized_input.mp4"
    cmd = [
        ffmpeg_bin,
        "-y",
        "-threads",
        "1",
        "-i",
        str(src),
        "-vf",
        "scale='min(720,iw)':-2",
        *LOW_MEM_X264_ARGS,
        "-an",
    ]
    if max_duration_sec > 0:
        cmd.extend(["-t", f"{max_duration_sec + 1.0:.3f}"])
    cmd.append(str(normalized))

    gc.collect()
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if res.returncode != 0 or not _can_opencv_read_frame(normalized):
        raise ValueError(
            "Yuklenen video dosyasi islenemedi. Lutfen gecerli bir MP4 veya MOV videosu yukleyin."
        )
    return normalized


def read_video_metadata(video_path: str | Path) -> VideoMetadata:
    """OpenCV ve FFmpeg kullanarak video meta verilerini okur."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError(f"Video dosyasi acilamadi: {video_path}")
    try:
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        fps = float(cap.get(cv2.CAP_PROP_FPS))
        if fps <= 0 or fps > 240:
            fps = 25.0
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if frame_count < 0:
            frame_count = 0
        duration_sec = frame_count / fps if frame_count > 0 else 0.0
    finally:
        cap.release()

    return VideoMetadata(
        width=width,
        height=height,
        fps=fps,
        frame_count=frame_count,
        duration_sec=duration_sec,
        has_audio=probe_has_audio(video_path),
    )


def compute_output_dimensions(
    width: int, height: int, max_width: int
) -> tuple[int, int]:
    """H.264 uyumlu (cift sayi) cikti boyutlarini dikey/yatay iPhone videolari icin hesaplar."""
    longest_side = max(width, height)
    if max_width > 0 and longest_side > max_width:
        scale = max_width / float(longest_side)
        out_w = int(round(width * scale))
        out_h = int(round(height * scale))
    else:
        out_w, out_h = width, height

    out_w = max(2, out_w - (out_w % 2))
    out_h = max(2, out_h - (out_h % 2))
    return out_w, out_h


def finalize_mp4_with_ffmpeg(
    raw_video_path: str | Path,
    source_video_path: str | Path,
    final_output_path: str | Path,
    preserve_audio: bool = True,
    max_duration_sec: float = 0.0,
) -> bool:
    """OpenCV ciktisini dusuk bellekli iPhone/Safari uyumlu H.264 MP4'e donusturur ve sesi korur."""
    raw_path = Path(raw_video_path)
    src_path = Path(source_video_path)
    out_path = Path(final_output_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    ffmpeg_bin = get_ffmpeg_bin()
    if not ffmpeg_bin:
        shutil.copy2(raw_path, out_path)
        return False

    source_has_audio = preserve_audio and probe_has_audio(src_path)

    cmd = [ffmpeg_bin, "-y", "-threads", "1", "-i", str(raw_path)]
    if source_has_audio:
        cmd.extend(["-threads", "1", "-i", str(src_path)])

    cmd.extend(["-map", "0:v:0"])
    if source_has_audio:
        cmd.extend(["-map", "1:a:0"])

    cmd.extend(LOW_MEM_X264_ARGS)

    if source_has_audio:
        cmd.extend(["-c:a", "aac", "-b:a", "96k", "-ac", "2", "-shortest"])

    if max_duration_sec > 0:
        cmd.extend(["-t", f"{max_duration_sec:.3f}"])

    cmd.append(str(out_path))

    gc.collect()
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    if res.returncode != 0:
        if source_has_audio:
            fallback_cmd = [
                ffmpeg_bin,
                "-y",
                "-threads",
                "1",
                "-i",
                str(raw_path),
                *LOW_MEM_X264_ARGS,
            ]
            if max_duration_sec > 0:
                fallback_cmd.extend(["-t", f"{max_duration_sec:.3f}"])
            fallback_cmd.append(str(out_path))
            gc.collect()
            res2 = subprocess.run(
                fallback_cmd, capture_output=True, text=True, timeout=600
            )
            if res2.returncode == 0:
                return False
        raise RuntimeError(f"FFmpeg donusturme hatasi: {res.stderr[-500:]}")

    return source_has_audio
