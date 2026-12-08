import errno
import os
from time import monotonic
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import StreamingResponse

from backend.app.api.bundles import _parse_csd_export_request
from backend.app.services.render_jobs import formats

router = APIRouter(prefix="/render-jobs", tags=["audio"])


def manager(request: Request):
    return request.app.state.render_jobs


@router.get("/capabilities")
def capabilities(jobs=Depends(manager)):
    return {"formats": formats(), "maxDuration": jobs.settings.render_max_duration,
            "clientLimit": jobs.settings.render_client_limit, "workers": jobs.settings.render_workers,
            "queueSize": jobs.settings.render_queue_size, "retentionSeconds": jobs.settings.render_retention}


@router.post("", status_code=202)
def create(
    format: Literal["wav", "aiff", "flac", "mp3"],
    sampleRate: Literal["44100", "48000"],
    bits: Literal["16", "24", "32"],
    bitrate: Literal["128", "192", "256", "320"],
    normalize: bool,
    x_render_client: str = Header(min_length=16, max_length=128),
    payload=Depends(_parse_csd_export_request),
    jobs=Depends(manager),
):
    if bits == "32" and format in ("aiff", "flac"):
        raise HTTPException(422, "Unsupported bit depth")
    try:
        return jobs.submit(
            payload,
            dict(format=format, sampleRate=int(sampleRate), bits=int(bits), bitrate=int(bitrate), normalize=normalize),
            x_render_client,
        )
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(422, str(exc)) from exc
    except OSError as exc:
        if exc.errno in (errno.ENOSPC, errno.EDQUOT):
            raise HTTPException(507, "Insufficient render space") from exc
        raise


@router.get("/{key}")
def status(key: str, x_render_token: str = Header(), jobs=Depends(manager)):
    with jobs.lock:
        job = jobs.get(key, x_render_token)
        return {**job.state, "elapsedSeconds": (job.finished or monotonic()) - job.started if job.started else 0,
                "expiresIn": max(0, jobs.settings.render_retention - (monotonic() - job.finished)) if job.finished else None}


@router.delete("/{key}")
def cancel(key: str, x_render_token: str = Header(), jobs=Depends(manager)):
    with jobs.lock:
        job = jobs.get(key, x_render_token)
        job.cancel()
        return job.state


@router.post("/{key}/continue")
def decide(key: str, normalize: bool, x_render_token: str = Header(), jobs=Depends(manager)):
    with jobs.lock:
        job = jobs.get(key, x_render_token)
        if job.state["status"] != "awaiting_confirmation":
            raise HTTPException(409, "No pending decision")
        temp = job.directory / "decision.tmp"
        temp.write_text("normalize" if normalize else "continue")
        os.replace(temp, job.directory / "decision")


@router.get("/{key}/download")
def download(key: str, x_render_token: str = Header(), jobs=Depends(manager)):
    with jobs.lock:
        job = jobs.get(key, x_render_token)
        if job.state["status"] != "completed":
            raise HTTPException(409, "Audio unavailable")
        audio = job.result.open("rb")

    def chunks():
        with audio:
            while data := audio.read(128 * 1024):
                yield data

    return StreamingResponse(
        chunks(),
        media_type="audio/" + ("mpeg" if job.fmt == "mp3" else job.fmt),
        headers={"Content-Length": str(os.fstat(audio.fileno()).st_size), "Cache-Control": "no-store"},
    )
