"""Read-only discovery. Job submission and audio transfer stay internal."""

from fastapi import APIRouter, Request
from backend.app.services.singer_client import RendererError

router = APIRouter(prefix="/singer", tags=["singer"])


@router.get("/status")
def status(request: Request):
    try:
        health = request.app.state.singer.client.health()
    except RendererError as error:
        code = error.code if error.code in ("disabled", "protocol_mismatch") else "unavailable"
        return {"status": code}
    catalog = health.get("catalog")
    if catalog not in ("ready", "missing_bank", "invalid_bank"):
        return {"status": "unavailable"}
    return {"status": catalog, "busy": health.get("state") in ("warming", "rendering", "mixing")}
