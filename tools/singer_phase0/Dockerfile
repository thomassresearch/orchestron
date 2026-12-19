FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 HOME=/tmp
WORKDIR /proof
COPY requirements.txt .
RUN pip install --only-binary=:all: --no-cache-dir -r requirements.txt && \
    python -c 'import numpy, onnxruntime, soxr; assert "CPUExecutionProvider" in onnxruntime.get_available_providers()'
USER 10001:10001
CMD ["python", "/proof/probe.py", "serve"]
