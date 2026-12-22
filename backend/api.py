"""FastAPI tabanli AI Futbol Taktik Analiz arka ucu (iPhone Safari ve uzak hosting uyumlu)."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import shutil
import threading
import time
import uuid
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend.analyzer import AnalysisConfig, AnalysisProgress, FootballTacticalAnalyzer
from backend.analyzer.detector import resolve_device
from backend.analyzer.pipeline import AnalysisCancelledError
from backend.analyzer.video_io import get_ffmpeg_bin

BASE_DIR = Path(__file__).resolve().parent.parent
STORAGE_DIR = Path(
    os.getenv("STORAGE_DIR", str(BASE_DIR / "backend" / "storage" / "jobs"))
)
FRONTEND_DIST_DIR = BASE_DIR / "frontend" / "dist"
STORAGE_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_EXTENSIONS = {".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm"}
MIME_TO_EXTENSION = {
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/x-m4v": ".m4v",
    "video/webm": ".webm",
    "video/x-msvideo": ".avi",
    "video/x-matroska": ".mkv",
}
MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "250"))
MAX_STORED_JOBS = int(os.getenv("MAX_STORED_JOBS", "12"))
JOB_TTL_SECONDS = int(os.getenv("JOB_TTL_SECONDS", "7200"))


def _parse_cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "*").strip()
    if not raw or raw == "*":
        return ["*"]
    origins = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    return origins or ["*"]


@dataclass
class JobRecord:
    job_id: str
    filename: str
    input_path: Path
    output_path: Path
    config: AnalysisConfig
    tracking_path: Path | None = None
    status: str = "queued"
    stage: str = "queued"
    message: str = "Video siraya alindi..."
    progress_percent: float = 0.0
    current_frame: int = 0
    total_frames: int = 0
    active_players: int = 0
    unique_players: int = 0
    created_ts: float = field(default_factory=time.time)
    created_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    result: dict[str, Any] | None = None
    error: str | None = None
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)

    def to_response(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "status": self.status,
            "stage": self.stage,
            "message": self.message,
            "progress_percent": self.progress_percent,
            "current_frame": self.current_frame,
            "total_frames": self.total_frames,
            "active_players": self.active_players,
            "unique_players": self.unique_players,
            "filename": self.filename,
            "created_at": self.created_at,
            "result": self.result,
            "error": self.error,
            "video_url": (
                f"/api/jobs/{self.job_id}/video"
                if self.status == "completed"
                else None
            ),
            "download_url": (
                f"/api/jobs/{self.job_id}/download"
                if self.status == "completed"
                else None
            ),
            "tracking_url": (
                f"/api/jobs/{self.job_id}/tracking"
                if self.status == "completed" and self.tracking_path and self.tracking_path.exists()
                else None
            ),
        }


jobs_lock = threading.Lock()
jobs_store: dict[str, JobRecord] = {}
upload_sessions: dict[str, dict[str, Any]] = {}
executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="taktik-worker")


def _cancel_older_jobs(except_job_id: str | None = None) -> None:
    """Yeni video yuklendiginde yarim kalan eski isleri aninda iptal eder."""
    with jobs_lock:
        for jid, existing in jobs_store.items():
            if jid == except_job_id:
                continue
            if existing.status in ("queued", "processing"):
                existing.cancel_event.set()
                if existing.status == "queued":
                    existing.status = "cancelled"
                    existing.stage = "cancelled"
                    existing.message = "Yeni video yuklendigi icin iptal edildi."


def _sanitize_filename(raw_name: str) -> str:
    stem = Path(raw_name).stem or "futbol_video"
    clean = re.sub(r"[^a-zA-Z0-9_-]+", "_", stem).strip("_")
    return (clean or "futbol_video")[:48]


def _resolve_upload_extension(filename: str | None, content_type: str | None) -> str:
    """iPhone Safari .MOV / video/quicktime dahil uzantiyi guvenli bicimde belirler."""
    ext = Path(filename or "").suffix.lower()
    if ext in ALLOWED_EXTENSIONS:
        return ext

    ctype = (content_type or "").split(";")[0].strip().lower()
    if ctype in MIME_TO_EXTENSION:
        return MIME_TO_EXTENSION[ctype]

    if not ext and ctype.startswith("video/"):
        return ".mp4"

    raise HTTPException(
        status_code=400,
        detail=(
            f"Desteklenmeyen dosya formati ({ext or ctype or 'bilinmiyor'}). "
            "Lutfen MP4 veya MOV (iPhone) videosu yukleyin."
        ),
    )


def _cleanup_old_jobs() -> None:
    """Ucretsiz sunucu disk alanini korumak icin eski tamamlanmis isleri temizler."""
    now = time.time()
    removable_dirs: list[Path] = []
    with jobs_lock:
        finished = [
            job
            for job in jobs_store.values()
            if job.status in ("completed", "failed", "cancelled")
        ]
        finished.sort(key=lambda j: j.created_ts)

        to_remove: set[str] = set()
        for job in finished:
            if now - job.created_ts > JOB_TTL_SECONDS:
                to_remove.add(job.job_id)

        excess = len(finished) - MAX_STORED_JOBS
        if excess > 0:
            for job in finished[:excess]:
                to_remove.add(job.job_id)

        for jid in to_remove:
            removed = jobs_store.pop(jid, None)
            if removed is not None:
                removable_dirs.append(removed.input_path.parent)

    for folder in removable_dirs:
        shutil.rmtree(folder, ignore_errors=True)


def _run_analysis_job(job_id: str) -> None:
    with jobs_lock:
        job = jobs_store.get(job_id)
        if job is None or job.cancel_event.is_set():
            if job is not None:
                job.status = "cancelled"
                job.stage = "cancelled"
                job.message = "Analiz iptal edildi."
            return
        job.status = "processing"
        job.stage = "preparing"
        job.message = "Analiz motoru baslatiliyor..."
        job.progress_percent = 1.0

    def on_progress(p: AnalysisProgress) -> None:
        with jobs_lock:
            current = jobs_store.get(job_id)
            if current is None:
                return
            current.stage = p.stage
            current.message = p.message
            current.progress_percent = p.progress_percent
            current.current_frame = p.current_frame
            current.total_frames = p.total_frames
            current.active_players = p.active_players
            current.unique_players = p.unique_players

    try:
        analyzer = FootballTacticalAnalyzer(job.config)
        result = analyzer.analyze_video(
            input_path=job.input_path,
            output_path=job.output_path,
            on_progress=on_progress,
            should_cancel=job.cancel_event.is_set,
            tracking_output_path=job.tracking_path,
        )
        with jobs_lock:
            current = jobs_store[job_id]
            current.status = "completed"
            current.stage = "completed"
            current.message = "Analiz tamamlandi! Video izlemeye ve indirmeye hazir."
            current.progress_percent = 100.0
            current.result = result.to_dict()
    except AnalysisCancelledError:
        with jobs_lock:
            current = jobs_store.get(job_id)
            if current is not None:
                current.status = "cancelled"
                current.stage = "cancelled"
                current.message = "Analiz iptal edildi."
    except Exception as exc:
        with jobs_lock:
            current = jobs_store[job_id]
            current.status = "failed"
            current.stage = "failed"
            current.error = str(exc)
            current.message = f"Analiz sirasinda hata olustu: {exc}"
    finally:
        _cleanup_old_jobs()


app = FastAPI(
    title="AI Futbol Taktik Analiz API",
    description="Acik kaynak YOLO + ByteTrack + OpenCV futbol video analiz servisi",
    version="1.1.0",
)

cors_origins = _parse_cors_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "HEAD", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=[
        "Content-Disposition",
        "Content-Range",
        "Accept-Ranges",
        "Content-Length",
    ],
    max_age=3600,
)


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    return {
        "status": "ok",
        "device": resolve_device("auto"),
        "ffmpeg": bool(get_ffmpeg_bin()),
        "model": os.getenv("YOLO_MODEL", "yolov8n.onnx" if os.getenv("USE_ONNX") == "1" else "yolov8n.pt"),
        "max_upload_mb": MAX_UPLOAD_MB,
    }


@app.post("/api/analyze", status_code=202)
async def create_analysis_job(
    file: UploadFile = File(...),
    render_mode: str = Form("real"),
    tactical_title: str = Form(""),
    draw_circles: bool = Form(True),
    draw_ids: bool = Form(True),
    draw_arrows: bool = Form(True),
    draw_trails: bool = Form(True),
    draw_hud: bool = Form(True),
    preserve_audio: bool = Form(True),
    conf_threshold: float = Form(0.25),
    max_duration_sec: float = Form(30.0),
) -> dict[str, Any]:
    _cleanup_old_jobs()

    raw_filename = file.filename or "iphone_video.mov"
    ext = _resolve_upload_extension(raw_filename, file.content_type)

    conf_clamped = max(0.10, min(0.85, float(conf_threshold)))
    dur_clamped = max(0.0, min(120.0, float(max_duration_sec)))
    safe_mode = "pitch_3d" if render_mode == "pitch_3d" else "real"

    job_id = uuid.uuid4().hex[:12]
    job_dir = STORAGE_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    safe_stem = _sanitize_filename(raw_filename)
    input_path = job_dir / f"input_{safe_stem}{ext}"
    output_path = job_dir / f"taktik_{safe_stem}.mp4"

    total_bytes = 0
    max_bytes = MAX_UPLOAD_MB * 1024 * 1024
    try:
        with input_path.open("wb") as out_file:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail=f"Video boyutu cok buyuk (maksimum {MAX_UPLOAD_MB} MB).",
                    )
                out_file.write(chunk)
    except HTTPException:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise
    finally:
        await file.close()

    if total_bytes == 0:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail="Yuklenen video dosyasi bos.")

    config = AnalysisConfig(
        model_name=os.getenv("YOLO_MODEL", "yolov8n.pt"),
        render_mode=safe_mode,
        tactical_title=tactical_title.strip()[:60],
        conf_threshold=conf_clamped,
        max_duration_sec=dur_clamped,
        draw_circles=draw_circles,
        draw_ids=draw_ids,
        draw_arrows=draw_arrows,
        draw_trails=draw_trails,
        draw_hud=draw_hud,
        preserve_audio=preserve_audio,
    )

    job = JobRecord(
        job_id=job_id,
        filename=raw_filename,
        input_path=input_path,
        output_path=output_path,
        tracking_path=job_dir / f"tracking_{safe_stem}.json",
        config=config,
    )
    _cancel_older_jobs(except_job_id=job_id)
    with jobs_lock:
        jobs_store[job_id] = job

    executor.submit(_run_analysis_job, job_id)
    return job.to_response()


@app.post("/api/uploads/init")
def init_chunked_upload(payload: dict[str, Any]) -> dict[str, Any]:
    """Buyuk iPhone videolari icin parcali yukleme oturumu baslatir."""
    _cancel_older_jobs()
    _cleanup_old_jobs()

    raw_filename = str(payload.get("filename") or "iphone_video.mov")
    content_type = str(payload.get("content_type") or "")
    total_size = int(payload.get("total_size") or 0)

    ext = _resolve_upload_extension(raw_filename, content_type)
    max_bytes = MAX_UPLOAD_MB * 1024 * 1024
    if total_size > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Video boyutu cok buyuk (maksimum {MAX_UPLOAD_MB} MB).",
        )

    upload_id = uuid.uuid4().hex[:12]
    job_dir = STORAGE_DIR / upload_id
    job_dir.mkdir(parents=True, exist_ok=True)

    safe_stem = _sanitize_filename(raw_filename)
    input_path = job_dir / f"input_{safe_stem}{ext}"
    output_path = job_dir / f"taktik_{safe_stem}.mp4"
    tracking_path = job_dir / f"tracking_{safe_stem}.json"
    input_path.write_bytes(b"")

    with jobs_lock:
        upload_sessions[upload_id] = {
            "filename": raw_filename,
            "input_path": input_path,
            "output_path": output_path,
            "tracking_path": tracking_path,
            "received_bytes": 0,
            "next_index": 0,
            "created_ts": time.time(),
        }

    return {
        "upload_id": upload_id,
        "chunk_size": 768_000,
    }


@app.post("/api/uploads/{upload_id}/chunk")
async def append_upload_chunk(
    upload_id: str,
    request: Request,
    index: int = Query(0, ge=0),
) -> dict[str, Any]:
    """Tek bir kucuk video parcasini (<= 2 MB) diskteki dosyaya ekler."""
    with jobs_lock:
        session = upload_sessions.get(upload_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Yukleme oturumu bulunamadi.")

    chunk = await request.body()
    if not chunk:
        raise HTTPException(status_code=400, detail="Bos veri parcasi alindi.")

    max_bytes = MAX_UPLOAD_MB * 1024 * 1024
    with jobs_lock:
        session = upload_sessions.get(upload_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Yukleme oturumu bulunamadi.")

        # Ayni parca yeniden denendiyse (retry) cift yazma
        if index < session["next_index"]:
            return {
                "upload_id": upload_id,
                "index": index,
                "received_bytes": session["received_bytes"],
            }
        if index != session["next_index"]:
            raise HTTPException(
                status_code=409,
                detail=f"Beklenen parca sirasi {session['next_index']}, gelen {index}.",
            )

        new_total = session["received_bytes"] + len(chunk)
        if new_total > max_bytes:
            shutil.rmtree(session["input_path"].parent, ignore_errors=True)
            upload_sessions.pop(upload_id, None)
            raise HTTPException(
                status_code=413,
                detail=f"Video boyutu cok buyuk (maksimum {MAX_UPLOAD_MB} MB).",
            )

        with session["input_path"].open("ab") as f:
            f.write(chunk)

        session["received_bytes"] = new_total
        session["next_index"] = index + 1

    return {
        "upload_id": upload_id,
        "index": index,
        "received_bytes": new_total,
    }


class CompleteUploadPayload(BaseModel):
    render_mode: str = "real"
    tactical_title: str = ""
    draw_circles: bool = True
    draw_ids: bool = True
    draw_arrows: bool = True
    draw_trails: bool = True
    draw_hud: bool = True
    preserve_audio: bool = True
    conf_threshold: float = 0.25
    max_duration_sec: float = 30.0


@app.post("/api/uploads/{upload_id}/complete", status_code=202)
def complete_chunked_upload(
    upload_id: str, payload: CompleteUploadPayload
) -> dict[str, Any]:
    """Parcali yuklemeyi tamamlar ve gercek YOLO+ByteTrack analizini baslatir."""
    with jobs_lock:
        session = upload_sessions.pop(upload_id, None)
    if session is None:
        raise HTTPException(status_code=404, detail="Yukleme oturumu bulunamadi.")

    if session["received_bytes"] <= 0 or not session["input_path"].exists():
        shutil.rmtree(session["input_path"].parent, ignore_errors=True)
        raise HTTPException(status_code=400, detail="Yuklenen video dosyasi bos.")

    conf_clamped = max(0.10, min(0.85, float(payload.conf_threshold)))
    dur_clamped = max(0.0, min(120.0, float(payload.max_duration_sec)))
    safe_mode = "pitch_3d" if payload.render_mode == "pitch_3d" else "real"

    config = AnalysisConfig(
        model_name=os.getenv("YOLO_MODEL", "yolov8n.pt"),
        render_mode=safe_mode,
        tactical_title=payload.tactical_title.strip()[:60],
        conf_threshold=conf_clamped,
        max_duration_sec=dur_clamped,
        draw_circles=payload.draw_circles,
        draw_ids=payload.draw_ids,
        draw_arrows=payload.draw_arrows,
        draw_trails=payload.draw_trails,
        draw_hud=payload.draw_hud,
        preserve_audio=payload.preserve_audio,
    )

    job = JobRecord(
        job_id=upload_id,
        filename=session["filename"],
        input_path=session["input_path"],
        output_path=session["output_path"],
        tracking_path=session["tracking_path"],
        config=config,
    )
    _cancel_older_jobs(except_job_id=upload_id)
    with jobs_lock:
        jobs_store[upload_id] = job

    executor.submit(_run_analysis_job, upload_id)
    return job.to_response()


@app.get("/api/jobs/{job_id}/tracking")
def get_tracking_json(job_id: str) -> FileResponse:
    """Three.js 3D stadyum ve Unity icin kare-kare 3D saha takip verisini doner."""
    with jobs_lock:
        job = jobs_store.get(job_id)
    if (
        job is None
        or job.status != "completed"
        or job.tracking_path is None
        or not job.tracking_path.exists()
    ):
        raise HTTPException(status_code=404, detail="3D takip verisi henuz hazir degil.")

    return FileResponse(
        path=job.tracking_path,
        media_type="application/json",
        filename=f"tracking_{_sanitize_filename(job.filename)}.json",
        headers={
            "Cache-Control": "no-store",
            "Cross-Origin-Resource-Policy": "cross-origin",
        },
    )


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> dict[str, Any]:
    """Devam eden veya siradaki analizi aninda iptal eder."""
    with jobs_lock:
        job = jobs_store.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Analiz gorevi bulunamadi.")
        if job.status in ("queued", "processing"):
            job.cancel_event.set()
            if job.status == "queued":
                job.status = "cancelled"
                job.stage = "cancelled"
                job.message = "Analiz iptal edildi."
        return job.to_response()


@app.get("/api/jobs/{job_id}")
async def get_job_status(
    job_id: str,
    wait: float = Query(0.0, ge=0.0, le=5.0),
) -> dict[str, Any]:
    """Is durumunu doner; wait > 0 ise ilerleme degisene kadar bekleyerek Cloud Run CPU'sunu aktif tutar."""
    with jobs_lock:
        job = jobs_store.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Analiz gorevi bulunamadi.")
        initial_sig = (job.status, job.current_frame, job.progress_percent)
        if wait <= 0 or job.status not in ("queued", "processing"):
            return job.to_response()

    deadline = time.monotonic() + wait
    while time.monotonic() < deadline:
        await asyncio.sleep(0.15)
        with jobs_lock:
            job = jobs_store.get(job_id)
            if job is None:
                raise HTTPException(status_code=404, detail="Analiz gorevi bulunamadi.")
            sig = (job.status, job.current_frame, job.progress_percent)
            if sig != initial_sig or job.status not in ("queued", "processing"):
                return job.to_response()

    with jobs_lock:
        job = jobs_store.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Analiz gorevi bulunamadi.")
        return job.to_response()


@app.get("/api/jobs/{job_id}/video")
@app.head("/api/jobs/{job_id}/video")
def stream_processed_video(job_id: str) -> FileResponse:
    with jobs_lock:
        job = jobs_store.get(job_id)
    if job is None or job.status != "completed" or not job.output_path.exists():
        raise HTTPException(status_code=404, detail="Islenmis video henuz hazir degil.")

    return FileResponse(
        path=job.output_path,
        media_type="video/mp4",
        headers={
            "Cache-Control": "no-store",
            "Accept-Ranges": "bytes",
            "Cross-Origin-Resource-Policy": "cross-origin",
        },
    )


@app.get("/api/jobs/{job_id}/download")
def download_processed_video(job_id: str) -> FileResponse:
    with jobs_lock:
        job = jobs_store.get(job_id)
    if job is None or job.status != "completed" or not job.output_path.exists():
        raise HTTPException(status_code=404, detail="Indirilecek video bulunamadi.")

    download_name = f"taktik_analiz_{_sanitize_filename(job.filename)}.mp4"
    return FileResponse(
        path=job.output_path,
        media_type="video/mp4",
        filename=download_name,
        headers={
            "Cache-Control": "no-store",
            "Cross-Origin-Resource-Policy": "cross-origin",
        },
    )


if FRONTEND_DIST_DIR.exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.api_route("/{full_path:path}", methods=["GET", "HEAD"])
    def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Uc nokta bulunamadi.")
        candidate = FRONTEND_DIST_DIR / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(
            FRONTEND_DIST_DIR / "index.html",
            headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
        )
