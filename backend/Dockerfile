FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 YOLO_CONFIG_DIR=/tmp/ultralytics HF_HOME=/tmp/hf
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 libexpat1 && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY backend/requirements.txt backend/requirements.txt
# CPU builds of PyTorch. For an NVIDIA server change the index to https://download.pytorch.org/whl/cu126 and set INFERENCE_DEVICE=cuda:0.
RUN pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
RUN pip install -r backend/requirements.txt
COPY backend/agrovision_core backend/agrovision_core
COPY backend/app backend/app
COPY taxonomy/canonical_taxonomy.json taxonomy/canonical_taxonomy.json
COPY knowledge/diseases.json knowledge/diseases.hi.json knowledge/diseases.kn.json knowledge/
COPY database/migrations database/migrations
RUN useradd --create-home --uid 10001 app && mkdir -p storage models && chown app storage
USER app
WORKDIR /srv/backend
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=4)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
