---
title: AI Futbol Taktik Analiz
emoji: ⚽
colorFrom: green
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
short_description: Ücretsiz AI futbol oyuncu tespit ve taktik analiz
---

# ⚽ AI Futbol Taktik Analiz

Ücretsiz ve açık kaynak teknolojilerle çalışan, iPhone Safari uyumlu futbol video taktik analiz uygulaması (**YOLO + ByteTrack + OpenCV + FFmpeg + FastAPI + React**).

Kullanıcı bir futbol maç videosu (`MP4` veya iPhone `.MOV`) yüklediğinde sistem videoyu gerçek zamanlı olarak işler; oyuncuların çevresine renkli daireler, benzersiz takip numaraları (`#ID`), hareket izleri ve hareket yönü okları ekleyerek orijinal sesini koruyan iPhone uyumlu `H.264 MP4` çıktısı üretir.

## Hugging Face Spaces Kurulumu (Ücretsiz 16 GB RAM — Tek Kalıcı HTTPS Link)

Bu depo doğrudan **Hugging Face Spaces Docker SDK** (`app_port: 7860`) ile çalışacak şekilde hazırdır:

1. [huggingface.co/new-space](https://huggingface.co/new-space) adresini açın.
2. **Space name:** `ai-futbol-taktik-analiz`, **Space SDK:** `Docker` (`Blank`), **Hardware:** `CPU basic · 2 vCPU · 16 GB · FREE` seçip oluşturun.
3. GitHub deponuzda (`Settings > Secrets and variables > Actions`) iki değer ekleyin veya Space içine doğrudan bu depoyu push edin:
   - Secret: `HF_TOKEN` (Hugging Face Write Token)
   - Variable: `HF_SPACE_REPO` (örn. `kullaniciadiniz/ai-futbol-taktik-analiz`)
4. **Actions → Sync to Hugging Face Spaces → Run workflow** çalıştırıldığında tek bir kalıcı `https://<kullaniciadiniz>-ai-futbol-taktik-analiz.hf.space` linki yayına girer; iPhone Safari'den doğrudan açıp kullanabilirsiniz.

## Diğer Seçenekler

- **Google Colab (Ücretsiz T4 GPU):** [![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/obilim79/ai-futbol-taktik-analiz/blob/main/colab/AI_Futbol_Taktik_Analiz_Colab.ipynb)
- **GitHub Pages (Yalnızca Arayüz):** https://obilim79.github.io/ai-futbol-taktik-analiz/

## Yerel Geliştirme

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
.venv/bin/python -m pytest -v

cd frontend && npm install && npm run build && cd ..
.venv/bin/python -m backend.run_server
```
