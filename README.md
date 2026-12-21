# ⚽ AI Futbol Taktik Analiz

Ücretsiz ve açık kaynak teknolojilerle çalışan, iPhone Safari uyumlu futbol video taktik analiz uygulaması.

- **Canlı Mobil Web Arayüzü (Ücretsiz GitHub Pages):** https://obilim79.github.io/ai-futbol-taktik-analiz/
- **Ücretsiz T4 GPU Analiz Sunucusu (Google Colab — Tek Tıkla Başlat):** [![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/obilim79/ai-futbol-taktik-analiz/blob/main/colab/AI_Futbol_Taktik_Analiz_Colab.ipynb)

Kullanıcı bir futbol maç videosu (MP4 veya iPhone `.MOV`) yüklediğinde sistem videoyu gerçek zamanlı olarak **YOLO + ByteTrack + OpenCV + FFmpeg** ile işler; oyuncuların çevresine renkli daireler, benzersiz takip numaraları (`#ID`), hareket izleri ve hareket yönü okları ekleyerek orijinal sesini koruyan iPhone uyumlu H.264 MP4 çıktısı üretir.

## iPhone'dan 2 Adımda Kullanım (Ücretsiz)

1. Yukarıdaki **Open in Colab** bağlantısını açın, **Çalışma Zamanı > Çalışma zamanı türünü değiştir > T4 GPU** seçin ve ilk 3 hücreyi çalıştırın.
2. 3. hücre size ücretsiz bir `https://....trycloudflare.com` sunucusu ve tek dokunuşla açılacak **Mobil Uygulamayı Aç** bağlantısını (`https://obilim79.github.io/ai-futbol-taktik-analiz/?api=https://...`) verecektir. Bu bağlantıyı iPhone Safari'de açıp 10-30 saniyelik maç videonuzu yükleyebilirsiniz.

## Alternatif Ücretsiz Hosting Seçenekleri

### Frontend (GitHub Pages / Vercel / Cloudflare Pages)
- **GitHub Pages:** `.github/workflows/deploy-pages.yml` her `main` güncellemesinde otomatik yayınlar.
- **Vercel / Cloudflare Pages:** `Root Directory: frontend`, `Build Command: npm run build`, `Output Directory: dist`, ortam değişkeni `VITE_API_BASE_URL`.

### Python Backend (7/24 Ücretsiz CPU — Render)
- Depoyu [Render](https://render.com/) üzerinde Blueprint olarak bağlayın (`render.yaml` hazırdır).
- Ardından GitHub depo ayarlarına (`Settings > Secrets and variables > Actions > Variables`) `VITE_API_BASE_URL` olarak Render adresinizi ekleyebilirsiniz.

## Yerel Geliştirme ve Komut Satırı

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt

# Birim + CORS + iPhone MOV + gerçek YOLO testleri
.venv/bin/python -m pytest -v

# Komut satırından doğrudan video analizi
.venv/bin/python -m backend.cli mac_klibi.mp4 -o mac_klibi_taktik.mp4 --max-duration 30

# Arayüzü derle ve arka ucu başlat
cd frontend && npm install && npm run build && cd ..
.venv/bin/python -m backend.run_server
```
