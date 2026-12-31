FROM python:3.12.16-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS renderer
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp \
    OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
WORKDIR /opt/renderer
COPY singer/requirements.lock .
RUN pip install --only-binary=:all: --no-cache-dir --require-hashes -r requirements.lock && \
    python -c 'import numpy, onnxruntime, soxr; assert "CPUExecutionProvider" in onnxruntime.get_available_providers()'
RUN install -d -m 0750 -o 10001 -g 10001 /run/orchestron-singer /models
COPY backend/app/models/singer.py backend/app/models/
COPY singer/__init__.py singer/install.py singer/protocol.py singer/ufr.py singer/*.json singer/
USER 10001:10001
CMD ["python", "-m", "singer.server"]

# Local only. Never publish this stage or export its build cache.
FROM renderer AS private
USER root
RUN install -d -m 0750 -o 10001 -g 10001 /opt/ufr
USER 10001:10001
RUN python -m singer.ufr
COPY singer/*.py singer/

# The default target used by release builds carries no voicebanks.
FROM renderer AS public
COPY singer/*.py singer/
