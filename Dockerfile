FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    WORKC_DATA_DIR=/tmp/workc_data

WORKDIR /app

COPY pyproject.toml ./
COPY workcompiler ./workcompiler
COPY fixtures ./fixtures

RUN apt-get update \
    && apt-get install -y --no-install-recommends libatomic1 ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir . \
    && playwright install --with-deps chromium

EXPOSE 8000

CMD ["sh", "-c", "uvicorn workcompiler.api:app --host 0.0.0.0 --port ${PORT:-8000}"]
