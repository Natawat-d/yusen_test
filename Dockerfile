# --- 1. Build the React app ---------------------------------------------------
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
ARG BASE_PATH=/yusen
ENV VITE_BASE_PATH=${BASE_PATH}
RUN npm run build

# --- 2. FastAPI runtime serving the API and the built app ---------------------
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install -r requirements.txt
COPY backend/app ./app
COPY --from=web /web/dist ./static

ARG BASE_PATH=/yusen
ENV BASE_PATH=${BASE_PATH} DATA_DIR=/data STATIC_DIR=/app/static
RUN groupadd --system --gid 10001 appuser \
 && useradd --system --uid 10001 --gid 10001 --home /app appuser \
 && mkdir -p /data && chown 10001:10001 /data && chmod 700 /data
USER appuser
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:8000'+os.environ['BASE_PATH']+'/api/health', timeout=4)"
# --proxy-headers: Caddy overwrites X-Forwarded-For with the real client IP (used by the login limits).
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*", "--no-server-header"]
