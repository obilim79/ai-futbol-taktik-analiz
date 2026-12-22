# Stage 1: Build Turkish iPhone-compatible React frontend
FROM node:22-slim AS frontend-builder

WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_BASE_PATH=/
ENV VITE_API_BASE_URL=
RUN npm run build

# Stage 2: Python + YOLO + ByteTrack + OpenCV + FFmpeg + FastAPI runtime (HF Spaces Port 7860)
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=7860 \
    CORS_ORIGINS=* \
    STORAGE_DIR=/tmp/futbol_taktik_jobs \
    YOLO_CONFIG_DIR=/tmp/ultralytics \
    YOLO_MODEL=/app/models/yolov8n.pt \
    MAX_UPLOAD_MB=250

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
    libgl1 \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install CPU-only PyTorch first to keep image compact and fast on free 16GB HF Spaces CPU
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir -r backend/requirements.txt

# Copy backend code and compiled frontend bundle
COPY backend ./backend
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

# Pre-download open-source YOLOv8n weights if network permits (graceful runtime fallback)
RUN mkdir -p /app/models /tmp/futbol_taktik_jobs /tmp/ultralytics && \
    (python -c "from ultralytics import YOLO; import shutil; YOLO('yolov8n.pt'); shutil.move('yolov8n.pt', '/app/models/yolov8n.pt')" || true)

# Create non-root user UID 1000 as required by Hugging Face Spaces
RUN useradd -m -u 1000 user && \
    chown -R user:user /app /tmp/futbol_taktik_jobs /tmp/ultralytics

USER user
ENV HOME=/home/user

EXPOSE 7860

CMD ["python", "-m", "backend.run_server"]
