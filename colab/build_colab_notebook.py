"""Moduler Python motoru + FastAPI sunucusundan calistirilabilir Google Colab notebook (.ipynb) uretir."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
ANALYZER_DIR = BACKEND_DIR / "analyzer"
OUT_NOTEBOOK = ROOT / "colab" / "AI_Futbol_Taktik_Analiz_Colab.ipynb"


def _md_cell(source: str) -> dict:
    return {
        "cell_type": "markdown",
        "metadata": {},
        "source": [line + "\n" for line in source.strip().splitlines()],
    }


def _code_cell(source: str) -> dict:
    return {
        "cell_type": "code",
        "execution_count": None,
        "metadata": {},
        "outputs": [],
        "source": [line + "\n" for line in source.strip().splitlines()],
    }


def build_notebook() -> dict:
    backend_files = [
        ("backend/__init__.py", (BACKEND_DIR / "__init__.py").read_text(encoding="utf-8")),
        ("backend/api.py", (BACKEND_DIR / "api.py").read_text(encoding="utf-8")),
        ("backend/analyzer/__init__.py", (ANALYZER_DIR / "__init__.py").read_text(encoding="utf-8")),
        ("backend/analyzer/bytetrack_football.yaml", (ANALYZER_DIR / "bytetrack_football.yaml").read_text(encoding="utf-8")),
        ("backend/analyzer/config.py", (ANALYZER_DIR / "config.py").read_text(encoding="utf-8")),
        ("backend/analyzer/tracker_state.py", (ANALYZER_DIR / "tracker_state.py").read_text(encoding="utf-8")),
        ("backend/analyzer/detector.py", (ANALYZER_DIR / "detector.py").read_text(encoding="utf-8")),
        ("backend/analyzer/renderer.py", (ANALYZER_DIR / "renderer.py").read_text(encoding="utf-8")),
        ("backend/analyzer/video_io.py", (ANALYZER_DIR / "video_io.py").read_text(encoding="utf-8")),
        ("backend/analyzer/pipeline.py", (ANALYZER_DIR / "pipeline.py").read_text(encoding="utf-8")),
    ]

    write_modules_lines = [
        "from pathlib import Path",
        "import sys",
        "",
        "project_root = Path('/content/ai_futbol_taktik')",
        "FILES = {",
    ]
    for rel_path, content in backend_files:
        write_modules_lines.append(f"    {rel_path!r}: {content!r},")
    write_modules_lines.extend(
        [
            "}",
            "",
            "for rel, code in FILES.items():",
            "    target = project_root / rel",
            "    target.parent.mkdir(parents=True, exist_ok=True)",
            "    target.write_text(code, encoding='utf-8')",
            "",
            "if str(project_root) not in sys.path:",
            "    sys.path.insert(0, str(project_root))",
            "",
            "from backend.analyzer import AnalysisConfig, FootballTacticalAnalyzer",
            "print('Moduler analiz motoru ve FastAPI sunucusu hazir:', len(FILES), 'dosya')",
        ]
    )

    cells = [
        _md_cell(
            """
# ⚽ AI Futbol Taktik Analiz — Ücretsiz Google Colab (T4 GPU) Sunucu & Prototip

Bu defter iki şekilde kullanılabilir (ücretsiz, kredi kartı veya ücretli API gerektirmez):

1. **Mod A (Önerilen — iPhone & Web Arayüzü İçin Canlı HTTPS Sunucu):** FastAPI + YOLO + ByteTrack + OpenCV sunucusunu Colab'ın ücretsiz **T4 GPU**'sunda çalıştırır ve ücretsiz **Cloudflare Quick Tunnel** ile anında `https://....trycloudflare.com` adresi üretir. Vercel / Cloudflare Pages üzerindeki React mobil arayüzünüzü bu adrese bağlayıp iPhone'dan gerçek video yükleyebilirsiniz.
2. **Mod B (Doğrudan Colab İçi Analiz):** Arayüz olmadan doğrudan Colab'a video yükleyip işlenmiş MP4'ü indirirsiniz.

> **Önemli:** Üst menüden **Çalışma Zamanı > Çalışma zamanı türünü değiştir > T4 GPU** seçerseniz 15-30 saniyelik maç klipleri birkaç saniyede işlenir.
            """
        ),
        _code_cell(
            """
# 1. Acik kaynak kutuphaneleri kur ve donanimi kontrol et
!pip install -q ultralytics opencv-python-headless lap fastapi "uvicorn[standard]" python-multipart

import shutil
import torch

device = "cuda (T4 GPU)" if torch.cuda.is_available() else "cpu"
print(f"Calisma ortami: {device}")
print(f"FFmpeg hazir mi: {bool(shutil.which('ffmpeg'))}")
            """
        ),
        _md_cell("## 2. Modüler Python Analiz Motoru ve FastAPI Arka Ucunu Kur"),
        _code_cell("\n".join(write_modules_lines)),
        _md_cell(
            """
## 3. Mod A — İnternetten Erişilebilir Canlı HTTPS Sunucuyu Başlat (iPhone + React İçin)

Bu hücre:
- Gerçek `FastAPI + YOLO + ByteTrack + OpenCV + FFmpeg` sunucusunu başlatır.
- Ücretsiz ve hesapsız **Cloudflare Quick Tunnel** ile `https://...trycloudflare.com` adresini oluşturur.
- Üretilen HTTPS adresini Vercel / Cloudflare Pages üzerinde barındırdığınız React arayüzünün **Sunucu Ayarı** alanına yapıştırın (veya aşağıya `FRONTEND_URL` yazarsanız tek dokunuşla açılacak iPhone bağlantısını üretir).
            """
        ),
        _code_cell(
            """
#@title Canli HTTPS Analiz Sunucusu Ayarlari
FRONTEND_URL = "https://obilim79.github.io/ai-futbol-taktik-analiz" #@param {type:"string"}
CORS_ORIGINS = "*" #@param {type:"string"}
YOLO_MODEL = "yolov8n.pt" #@param ["yolov8n.pt", "yolov8s.pt", "yolo11n.pt"]

import os
import re
import subprocess
import time
import urllib.request
from IPython.display import HTML, display

os.environ["CORS_ORIGINS"] = CORS_ORIGINS
os.environ["YOLO_MODEL"] = YOLO_MODEL
os.environ["STORAGE_DIR"] = "/tmp/futbol_taktik_jobs"

# cloudflared indir (ucretsiz, hesap gerektirmez)
if not os.path.exists("/usr/local/bin/cloudflared"):
    !wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O /usr/local/bin/cloudflared
    !chmod +x /usr/local/bin/cloudflared

# Eski calisan surecleri temizle
!pkill -f "uvicorn backend.api:app" 2>/dev/null || true
!pkill -f "cloudflared tunnel" 2>/dev/null || true

# FastAPI sunucusunu baslat
api_log = open("/tmp/uvicorn_api.log", "w")
api_proc = subprocess.Popen(
    ["python3", "-m", "uvicorn", "backend.api:app", "--host", "0.0.0.0", "--port", "8000"],
    cwd="/content/ai_futbol_taktik",
    stdout=api_log,
    stderr=subprocess.STDOUT,
)

# Saglik kontrolu bekle
for _ in range(30):
    try:
        with urllib.request.urlopen("http://127.0.0.1:8000/api/health", timeout=2) as r:
            health_body = r.read().decode("utf-8")
            print("Yerel API hazir:", health_body)
            break
    except Exception:
        time.sleep(0.5)
else:
    raise RuntimeError("FastAPI sunucusu baslatilamadi. /tmp/uvicorn_api.log dosyasini kontrol edin.")

# Cloudflare HTTPS tunelini baslat
tunnel_proc = subprocess.Popen(
    ["cloudflared", "tunnel", "--url", "http://127.0.0.1:8000", "--no-autoupdate"],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
)

public_url = None
deadline = time.time() + 30
while time.time() < deadline:
    line = tunnel_proc.stdout.readline()
    if not line:
        time.sleep(0.2)
        continue
    match = re.search(r"https://[a-z0-9-]+\\.trycloudflare\\.com", line)
    if match:
        public_url = match.group(0)
        break

if not public_url:
    raise RuntimeError("Cloudflare HTTPS adresi alinamadi. Hucreyi tekrar calistirin.")

fe = FRONTEND_URL.strip().rstrip("/")
direct_app_url = f"{fe}/?api={public_url}" if fe else ""

print("\\n" + "=" * 64)
print("CANLI HTTPS ANALIZ SUNUCUSU HAZIR!")
print("API Adresi      :", public_url)
print("Saglik Kontrolu :", f"{public_url}/api/health")
if direct_app_url:
    print("iPhone Baglanti :", direct_app_url)
print("=" * 64)

if direct_app_url:
    display(HTML(f'''
    <div style="padding:16px;border-radius:12px;background:#121a22;color:#f1f5f9;font-family:sans-serif;max-width:640px">
      <div style="font-size:16px;font-weight:700;margin-bottom:8px">⚽ Canlı Analiz Sunucusu Hazır</div>
      <div style="font-size:13px;color:#9aa7b8;margin-bottom:12px">Aşağıdaki bağlantıyı iPhone Safari veya bilgisayarınızda açın; sunucu adresi otomatik bağlanacaktır:</div>
      <a href="{direct_app_url}" target="_blank" style="display:inline-block;padding:10px 16px;border-radius:10px;background:#22c55e;color:#06210f;font-weight:700;text-decoration:none">Mobil Uygulamayı Aç</a>
      <div style="margin-top:10px;font-size:12px;word-break:break-all;color:#cbd5e1">{direct_app_url}</div>
    </div>
    '''))
            """
        ),
        _md_cell(
            """
## 4. Mod B (İsteğe Bağlı) — Doğrudan Colab İçinde Tek Video Analizi
Arayüz kullanmadan doğrudan bir 10-30 saniyelik MP4/MOV dosyasını burada test etmek için aşağıdaki iki hücreyi çalıştırabilirsiniz.
            """
        ),
        _code_cell(
            """
from pathlib import Path
from google.colab import files

print("Lutfen analiz etmek istediginiz futbol videosunu secin (.mp4 veya .mov):")
uploaded = files.upload()

if not uploaded:
    raise RuntimeError("Hicbir video yuklenmedi.")

input_filename = next(iter(uploaded.keys()))
INPUT_VIDEO = Path('/content') / input_filename
print(f"Yuklenen video: {INPUT_VIDEO} ({INPUT_VIDEO.stat().st_size / (1024*1024):.2f} MB)")
            """
        ),
        _code_cell(
            """
#@title Dogrudan Colab Analiz Parametreleri
MODEL_ADI = "yolov8n.pt" #@param ["yolov8n.pt", "yolov8s.pt", "yolo11n.pt"]
GUVEN_ESIGI = 0.25 #@param {type:"slider", min:0.15, max:0.75, step:0.05}
MAKS_SURE_SANIYE = 30 #@param {type:"slider", min:0, max:60, step:5}
DAIRE_CIZ = True #@param {type:"boolean"}
TAKIP_NO_CIZ = True #@param {type:"boolean"}
HAREKET_OKU_CIZ = True #@param {type:"boolean"}
HAREKET_IZI_CIZ = True #@param {type:"boolean"}
SESI_KORU = True #@param {type:"boolean"}

import base64
import json
from IPython.display import HTML, display
from google.colab import files
from backend.analyzer import AnalysisConfig, AnalysisProgress, FootballTacticalAnalyzer

OUTPUT_VIDEO = INPUT_VIDEO.with_name(f"{INPUT_VIDEO.stem}_taktik_analiz.mp4")

config = AnalysisConfig(
    model_name=MODEL_ADI,
    conf_threshold=GUVEN_ESIGI,
    max_duration_sec=float(MAKS_SURE_SANIYE),
    draw_circles=DAIRE_CIZ,
    draw_ids=TAKIP_NO_CIZ,
    draw_arrows=HAREKET_OKU_CIZ,
    draw_trails=HAREKET_IZI_CIZ,
    preserve_audio=SESI_KORU,
)

last_shown = -5.0
def progress_cb(p: AnalysisProgress):
    global last_shown
    if p.progress_percent - last_shown >= 5.0 or p.progress_percent >= 100.0:
        last_shown = p.progress_percent
        print(f"[{p.progress_percent:5.1f}%] {p.message} | Aktif: {p.active_players} | Toplam ID: {p.unique_players}")

analyzer = FootballTacticalAnalyzer(config)
result = analyzer.analyze_video(INPUT_VIDEO, OUTPUT_VIDEO, on_progress=progress_cb)
print("\\n=== ANALIZ OZETI ===")
print(json.dumps(result.to_dict(), ensure_ascii=False, indent=2))

size_mb = OUTPUT_VIDEO.stat().st_size / (1024 * 1024)
if size_mb <= 35:
    mp4_b64 = base64.b64encode(OUTPUT_VIDEO.read_bytes()).decode("ascii")
    display(HTML(f'''
    <video width="100%" style="max-width:720px;border-radius:12px;background:#000" controls playsinline>
      <source src="data:video/mp4;base64,{mp4_b64}" type="video/mp4">
    </video>
    '''))

files.download(str(OUTPUT_VIDEO))
            """
        ),
    ]

    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {
                "display_name": "Python 3",
                "language": "python",
                "name": "python3",
            },
            "language_info": {"name": "python", "version": "3.12"},
            "colab": {
                "name": "AI_Futbol_Taktik_Analiz_Colab.ipynb",
                "provenance": [],
                "gpuType": "T4",
            },
            "accelerator": "GPU",
        },
        "cells": cells,
    }


if __name__ == "__main__":
    OUT_NOTEBOOK.parent.mkdir(parents=True, exist_ok=True)
    nb = build_notebook()
    OUT_NOTEBOOK.write_text(
        json.dumps(nb, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Colab notebook guncellendi: {OUT_NOTEBOOK}")
