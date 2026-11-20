# Boost in one container: the website and the API, served by the same Python server.
# Google Cloud Build builds this (see deploy/README.md). It also runs on any computer with Docker:
#   docker build -t boost .
#   docker run -p 8080:8080 --env-file boost.env boost

# ---------- 1. Build the website ----------
FROM node:22-slim AS website
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
# The Firebase project is read from the server when the page opens (/api/web-config.js),
# so the same build works for any project.
ENV VITE_USE_EMULATORS=false
RUN npm run build

# ---------- 2. The server ----------
FROM python:3.12-slim

# WITH_SPEECH=false makes a smaller image without speech to text.
# SPEECH_MODEL is the Whisper model baked into the image: tiny | base | small | medium | large-v3 | turbo
ARG WITH_SPEECH=true
ARG SPEECH_MODEL=medium

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    SPEECH_MODEL=${SPEECH_MODEL} \
    SPEECH_MODEL_DIR=/models

WORKDIR /app/api

COPY api/requirements.txt api/requirements-speech.txt api/constraints.txt ./
RUN pip install -c constraints.txt -r requirements.txt \
 && if [ "$WITH_SPEECH" = "true" ]; then pip install -c constraints.txt -r requirements-speech.txt; fi

# Download the Whisper model now, so the server never has to fetch it while someone waits.
RUN if [ "$WITH_SPEECH" = "true" ]; then \
      python -c "import os; from faster_whisper.utils import download_model; download_model(os.environ['SPEECH_MODEL'], cache_dir=os.environ['SPEECH_MODEL_DIR'])"; \
    else mkdir -p /models; fi

COPY api/boost ./boost
COPY --from=website /web/dist /app/web

# Settings for a hosted server. Everything else comes from the Cloud Run settings
# (see deploy/README.md), and any of these can be changed there too.
ENV APP_ENV=production \
    USE_EMULATORS=false \
    WEB_DIR=/app/web \
    UPLOAD_DIR=/tmp/boost/uploads \
    FILES_DIR=/tmp/boost/files \
    JOBS_IN_PROCESS=false \
    HF_HUB_OFFLINE=1 \
    PORT=8080

RUN if [ "$WITH_SPEECH" != "true" ]; then echo "SPEECH_ENGINE=off" > /app/api/.env; fi \
 && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin boost \
 && mkdir -p /tmp/boost && chown boost /tmp/boost
USER boost

EXPOSE 8080
# The same image also runs the background worker: python -m boost.worker ...
CMD ["sh", "-c", "exec uvicorn boost.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*' --timeout-graceful-shutdown 8"]
