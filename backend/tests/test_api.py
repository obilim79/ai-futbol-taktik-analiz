"""FastAPI arka uc CORS, iPhone MOV/MP4 yukleme, ilerleme ve video akisi testleri."""

from __future__ import annotations

from pathlib import Path
import subprocess
import time

from fastapi.testclient import TestClient

from backend.api import app
from backend.tests.test_engine import _create_video_with_real_person_and_audio


def test_health_endpoint() -> None:
    client = TestClient(app)
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["ffmpeg"] is True


def test_cors_preflight_and_exposed_headers() -> None:
    client = TestClient(app)
    res = client.options(
        "/api/analyze",
        headers={
            "Origin": "https://futbol-analiz.pages.dev",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") in (
        "*",
        "https://futbol-analiz.pages.dev",
    )

    health_res = client.get(
        "/api/health", headers={"Origin": "https://futbol-analiz.pages.dev"}
    )
    exposed = health_res.headers.get("access-control-expose-headers", "").lower()
    assert "content-range" in exposed
    assert "accept-ranges" in exposed
    assert "content-disposition" in exposed


def test_api_upload_analyze_stream_and_download(tmp_path: Path) -> None:
    sample_mp4 = _create_video_with_real_person_and_audio(
        tmp_path / "api_test_match.mp4", duration_sec=1.5, fps=10
    )

    client = TestClient(app)
    with sample_mp4.open("rb") as f:
        upload_res = client.post(
            "/api/analyze",
            files={"file": ("mac_klip.mp4", f, "video/mp4")},
            data={
                "draw_circles": "true",
                "draw_ids": "true",
                "draw_arrows": "true",
                "draw_trails": "true",
                "preserve_audio": "true",
                "conf_threshold": "0.25",
                "max_duration_sec": "10",
            },
        )
    assert upload_res.status_code == 202
    job_data = upload_res.json()
    job_id = job_data["job_id"]

    deadline = time.time() + 120
    final_status = None
    while time.time() < deadline:
        poll = client.get(f"/api/jobs/{job_id}")
        assert poll.status_code == 200
        final_status = poll.json()
        if final_status["status"] in ("completed", "failed"):
            break
        time.sleep(0.5)

    assert final_status is not None
    assert final_status["status"] == "completed", final_status
    assert final_status["progress_percent"] == 100.0
    assert final_status["result"]["unique_players_tracked"] >= 1
    assert final_status["result"]["audio_preserved"] is True

    # iPhone Safari HEAD ve Range istegi testi
    head_res = client.head(final_status["video_url"])
    assert head_res.status_code == 200
    assert head_res.headers.get("accept-ranges") == "bytes"
    assert head_res.headers.get("cross-origin-resource-policy") == "cross-origin"

    range_res = client.get(
        final_status["video_url"], headers={"Range": "bytes=0-1023"}
    )
    assert range_res.status_code in (200, 206)
    assert range_res.headers["content-type"].startswith("video/mp4")
    assert len(range_res.content) > 0

    # Indirme testi
    dl_res = client.get(final_status["download_url"])
    assert dl_res.status_code == 200
    assert "attachment" in dl_res.headers.get("content-disposition", "")
    assert len(dl_res.content) > 10_000


def test_iphone_mov_quicktime_upload_and_analysis(tmp_path: Path) -> None:
    sample_mp4 = _create_video_with_real_person_and_audio(
        tmp_path / "src_match.mp4", duration_sec=1.2, fps=10
    )
    sample_mov = tmp_path / "IMG_1024.MOV"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(sample_mp4),
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
            "-f",
            "mov",
            str(sample_mov),
        ],
        capture_output=True,
        check=True,
    )

    client = TestClient(app)
    with sample_mov.open("rb") as f:
        res = client.post(
            "/api/analyze",
            files={"file": ("IMG_1024.MOV", f, "video/quicktime")},
            data={"max_duration_sec": "10"},
        )
    assert res.status_code == 202, res.text
    job_id = res.json()["job_id"]

    deadline = time.time() + 120
    final_status = None
    while time.time() < deadline:
        poll = client.get(f"/api/jobs/{job_id}")
        final_status = poll.json()
        if final_status["status"] in ("completed", "failed"):
            break
        time.sleep(0.5)

    assert final_status is not None
    assert final_status["status"] == "completed", final_status
    assert final_status["result"]["audio_preserved"] is True


def test_chunked_upload_and_analysis(tmp_path: Path) -> None:
    sample_mp4 = _create_video_with_real_person_and_audio(
        tmp_path / "chunked_match.mp4", duration_sec=1.2, fps=10
    )
    raw_bytes = sample_mp4.read_bytes()
    assert len(raw_bytes) > 5_000

    client = TestClient(app)
    init_res = client.post(
        "/api/uploads/init",
        json={
            "filename": "IMG_4608.MOV",
            "content_type": "video/quicktime",
            "total_size": len(raw_bytes),
        },
    )
    assert init_res.status_code == 200, init_res.text
    upload_id = init_res.json()["upload_id"]

    # 3 parcaya bolerek gonder ve 1. parcada idempotent retry testi yap
    part = len(raw_bytes) // 3
    chunks = [raw_bytes[:part], raw_bytes[part : part * 2], raw_bytes[part * 2 :]]
    for idx, ch in enumerate(chunks):
        c_res = client.post(
            f"/api/uploads/{upload_id}/chunk?index={idx}",
            content=ch,
            headers={"Content-Type": "application/octet-stream"},
        )
        assert c_res.status_code == 200, c_res.text
        if idx == 0:
            # Ayni 0. parca yeniden gonderilse bile dosya bozulmamali
            dup_res = client.post(
                f"/api/uploads/{upload_id}/chunk?index=0",
                content=ch,
                headers={"Content-Type": "application/octet-stream"},
            )
            assert dup_res.status_code == 200

    comp_res = client.post(
        f"/api/uploads/{upload_id}/complete",
        json={"max_duration_sec": 10, "preserve_audio": True},
    )
    assert comp_res.status_code == 202, comp_res.text
    job_id = comp_res.json()["job_id"]

    deadline = time.time() + 120
    final_status = None
    while time.time() < deadline:
        final_status = client.get(f"/api/jobs/{job_id}").json()
        if final_status["status"] in ("completed", "failed"):
            break
        time.sleep(0.4)

    assert final_status is not None
    assert final_status["status"] == "completed", final_status
    assert final_status["result"]["unique_players_tracked"] >= 1
    assert final_status["result"]["audio_preserved"] is True
    assert final_status.get("tracking_url")

    tr_res = client.get(final_status["tracking_url"])
    assert tr_res.status_code == 200
    tr_data = tr_res.json()
    assert tr_data["pitch"]["length_m"] == 105.0
    assert len(tr_data["frames"]) >= 10


