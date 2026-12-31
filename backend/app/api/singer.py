"""Score authoring endpoints. Service jobs, owners, paths and the socket stay private."""

import asyncio
from contextlib import contextmanager
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore, Event
from types import SimpleNamespace
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from backend.app.models.session import (
    SessionScorePadConfig,
    SessionScoreSequencerTrackConfig,
    SessionSequencerConfigRequest,
    SessionSequencerTrackConfig,
)
from backend.app.models.singer import singer_config, take_manifest
from backend.app.services.compiler_singer import has_singer
from backend.app.services.sequencer_preparation import SupersededConfigurationError, _prepare
from backend.app.services.singer_client import RendererError
from backend.app.services.singer_harmony import HarmonyRangeError
from backend.app.services.singer_phrases import compatibility
from backend.app.services.singer_playback import SingerWordError, SoloPlayback
from backend.app.services.singer_voicing import SingerReferenceError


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


_slots = BoundedSemaphore(2)
# Only counters are exposed. Tokens live for the duration of one browser request.
_progress: dict[str, tuple[int, int]] = {}


@router.get("/progress/{token}")
async def progress(token: str):
    completed, total = _progress.get(token, (0, 0))
    return dict(completed=completed, total=total)


@contextmanager
def authoring():
    try:
        yield
    except RendererError as error:
        raise HTTPException(422, dict(code=error.code, index=error.index)) from error
    except HarmonyRangeError as error:
        raise HTTPException(422, dict(code=str(error), note=error.note, part=error.part, target=error.target)) from error
    except SingerWordError as error:
        raise HTTPException(422, dict(code=str(error), note=error.note)) from error
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except OSError as error:
        raise HTTPException(507, "Singer storage unavailable") from error


@router.get("/voices")
def voices(request: Request):
    with authoring():
        return {"voices": request.app.state.singer.client.voices()["voices"]}


class Pronunciation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    language: Literal["en", "de"]
    voice: str = Field(pattern="^[a-f0-9]{64}$")
    lexicon: str = Field(pattern="^[a-f0-9]{64}$")
    words: list[str] = Field(min_length=1, max_length=256)
    overrides: list[dict] = Field(default_factory=list, max_length=256)


@router.post("/pronounce")
def pronounce(request: Request, body: Pronunciation):
    with authoring():
        return request.app.state.singer.client.pronounce(body.model_dump())


class Review(BaseModel):
    pad: SessionScorePadConfig
    voice: str = Field(pattern="^[a-f0-9]{64}$")


@router.post("/review")
def review(request: Request, body: Review):
    with authoring():
        for profile in voices(request)["voices"]:
            if profile["digest"] == body.voice and body.pad.vocals:
                return {"choices": compatibility(body.pad.vocals, profile)}
        raise HTTPException(422, "Missing Singer profile or lyrics")


class Prepare(BaseModel):
    model_config = ConfigDict(extra="forbid")
    track: SessionScoreSequencerTrackConfig
    reference_score: SessionScoreSequencerTrackConfig | None = None
    reference_track: SessionSequencerTrackConfig | None = None
    tempo: int = Field(ge=30, le=300)
    patch: str = Field(min_length=1, max_length=128)
    singer: dict | None = None
    takes: dict | None = None
    saved_only: bool = False
    progress_token: str | None = Field(default=None, pattern="^[a-f0-9]{32}$")


def _check_guide(body):
    track = body.track
    if body.singer is not None:
        singer_config(body.singer)
    guides = [t for t in (body.reference_track, body.reference_score) if t is not None]
    if guides:
        ref = (body.singer or {}).get("harmony", {}).get("reference")
        guide = guides[0]
        if (
            not ref or len(guides) != 1 or guide.track_id != ref["trackId"]
            or (body.reference_score is not None) != (ref["kind"] == "score")
            or guide.track_id == track.track_id or guide.instrument_id or len(guide.pads) != 1
            or guide.clip_schedule or guide.audition_schedule or guide.sync_to_track_id
        ):
            raise ValueError("Invalid Singer reference. Choose another track and one pattern.")


class HarmonyPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    track: SessionScoreSequencerTrackConfig
    reference_score: SessionScoreSequencerTrackConfig | None = None
    reference_track: SessionSequencerTrackConfig | None = None
    tempo: int = Field(ge=30, le=300)
    singer: dict
    revision: int = Field(ge=0, default=0)
    transpose: tuple[int, int] = (0, 0)


@router.post("/harmony/preview")
def harmony_preview(body: HarmonyPreview):
    from backend.app.services.singer_preview import preview

    with authoring():
        if len(body.track.pads) != 1 or not body.track.instrument_id or max(map(abs, body.transpose)) > 1024:
            raise ValueError("invalid_harmony_preview")
        _check_guide(body)
        wire = SessionSequencerConfigRequest(
            timing=dict(tempo_bpm=body.tempo), tracks=[body.reference_track] if body.reference_track else [],
            score_tracks=[body.track, body.reference_score] if body.reference_score else [body.track],
        )
        try:
            return preview(wire, _prepare(wire, (body.track.midi_channel,)), body.singer, body.transpose, body.revision)
        except SingerReferenceError as error:
            ref = body.singer["harmony"].get("reference", {})
            raise HTTPException(422, dict(code=error.code, trackId=ref.get("trackId"),
                                         patternId=ref.get("patternId"), padIndex=ref.get("padIndex"))) from error


@router.post("/prepare")
async def prepare(request: Request, body: Prepare):
    token = body.progress_token
    if token:
        if token in _progress:
            raise HTTPException(409, "Singer preparation in progress")
        _progress[token] = (0, 0)
    cancelled = Event()
    task = asyncio.create_task(asyncio.to_thread(_prepare_pad, request, body, cancelled))
    try:
        while not task.done():
            await asyncio.wait([task], timeout=0.2)
            if await request.is_disconnected():
                cancelled.set()
        return await task
    except SupersededConfigurationError as exc:
        raise HTTPException(409, "Cancelled") from exc
    finally:
        cancelled.set()
        _progress.pop(token, None)


def _prepare_pad(request, body, cancelled):
    track = body.track
    container = request.app.state.container
    if (
        len(track.pads) != 1
        or not track.pads[0].vocals
        or not track.instrument_id
        or not has_singer(container.patch_service.get_patch_document(body.patch))
    ):
        raise HTTPException(422, "Choose one Score pad and a Singer instrument")
    with authoring():
        _check_guide(body)
        if body.takes is not None:
            take_manifest(body.takes)
        if not _slots.acquire(blocking=False):
            raise HTTPException(429, "Singer busy")
        try:
            wire = SessionSequencerConfigRequest(
                timing=dict(tempo_bpm=body.tempo), singer_takes=body.takes,
                tracks=[body.reference_track] if body.reference_track else [],
                score_tracks=[track, body.reference_score] if body.reference_score else [track],
            )
            config = _prepare(wire, (track.midi_channel,))
            binding = SimpleNamespace(id=track.instrument_id, midi_channel=track.midi_channel, singer=body.singer)
            bus = SimpleNamespace(rate=48000, refs={track.midi_channel})
            player = SoloPlayback(
                uuid4().hex, bus, assets=container.session_service.singer_assets, saved_only=body.saved_only
            )
            if body.progress_token:

                def report(done, total):
                    if not cancelled.is_set():
                        _progress[body.progress_token] = (done, total)

                player.notify = report
            try:
                try:
                    player.prepare(config, wire, [binding], lambda: not cancelled.is_set())
                except ValueError:
                    if body.saved_only:
                        return {"phrases": []}
                    raise
                clips = config.tracks[track.track_id].pads[track.pads[0].pad_index].phrases
                return {
                    "phrases": [
                        dict(
                            selection=player.manifest[c.take.key],
                            alignment=c.take.metadata["alignment"],
                            members=c.take.metadata.get("members", 1),
                            neural=c.take.metadata.get("neural", 1),
                            warnings=c.take.metadata.get("warnings", []),
                        )
                        for c in clips
                    ]
                }
            finally:
                player.close()
        finally:
            _slots.release()


@router.get("/takes/{key}/{identity}")
def audition(request: Request, key: str, identity: str):
    store = request.app.state.container.session_service.singer_assets
    with authoring(), TemporaryDirectory() as folder:
        take = store.restore(key, folder, identity=identity)
        if not take:
            raise HTTPException(404, "Missing Singer audio")
        return Response(take.path.read_bytes(), media_type="audio/wav")
