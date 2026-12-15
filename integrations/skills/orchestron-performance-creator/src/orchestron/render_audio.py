"""Portable client for a bounded Orchestron audio render, shared by both skills."""

from contextlib import suppress
from hashlib import sha256
import math
from pathlib import Path
import struct
import time
from urllib import parse, request

from .transfers import json_body, save_download

FORMATS = ("wav", "aiff", "flac", "mp3")
TERMINAL = {"completed", "failed", "cancelled"}


class RenderError(ValueError):
    def __init__(self, message, *, code, **details):
        super().__init__(message)
        self.code = code
        self.details = details


class RenderClient:
    """Uses the calling CLI's URL, timeout, error and receipt handling."""

    def submit_render(self, payload, options, owner):
        url = self._url("/render-jobs?" + parse.urlencode(options))
        with json_body(payload) as (data, headers):
            req = request.Request(url, data=data, method="POST", headers={**headers, "X-Render-Client": owner})
            return self._open(req, operation="submit render")

    def render_request(self, handle, method="GET", suffix="", output=None):
        path = "/render-jobs/" + parse.quote(handle["id"], safe="") + suffix
        req = request.Request(self._url(path), method=method, headers={"X-Render-Token": handle["token"]})
        return self._open(req, operation=f"{method} {path}", output=output)


def submit(client, payload, options):
    owner = sha256(f"orchestron-cli:{Path.home()}:{client.api_url}".encode()).hexdigest()
    receipt = client.submit_render(payload, options, owner)
    return {"schema": "orchestron.render.v1", "api": client.api_url, "options": options,
            "id": receipt["id"], "token": receipt["token"]}


def inspect_audio(path, options, state):
    """The server verifies codecs with ffprobe. Check the received container and WAV frame count here."""
    duration, peak = state["durationSeconds"], state["peak"]
    if not (math.isfinite(duration) and duration > 0 and math.isfinite(peak) and peak >= 0):
        raise RenderError("Renderer returned invalid audio measurements.", code="invalid_audio")
    fmt, rate, bits = options["format"], options["sampleRate"], options["bits"]
    info = {"format": fmt, "sampleRate": rate, "channels": 2, "durationSeconds": duration, "sourcePeak": peak}
    if fmt == "mp3":
        info["bitrate"] = options["bitrate"]
    else:
        info["bits"] = bits
    size = path.stat().st_size
    with path.open("rb") as audio:
        header = audio.read(12)
        if size < 32 or not header.startswith({"wav": b"RIFF", "flac": b"fLaC", "aiff": b"FORM", "mp3": b"ID3"}[fmt]):
            raise RenderError("Unexpected audio container.", code="invalid_audio")
        if fmt != "wav":
            return info
        if header[8:] != b"WAVE" or int.from_bytes(header[4:8], "little") + 8 != size:
            raise RenderError("Incomplete WAV file.", code="invalid_audio")
        frames = round(duration * rate)
        valid_format = valid_data = False
        while len(block := audio.read(8)) == 8:
            kind, length = struct.unpack("<4sI", block)
            end = audio.tell() + length
            if end > size:
                raise RenderError("Incomplete WAV chunk.", code="invalid_audio")
            if kind == b"fmt " and length >= 16:
                encoding, channels, frequency, _, alignment, depth = struct.unpack("<HHIIHH", audio.read(16))
                if encoding == 0xFFFE and length >= 40:  # WAVE_FORMAT_EXTENSIBLE
                    audio.read(8)
                    encoding = int.from_bytes(audio.read(2), "little")
                valid_format = (encoding, channels, frequency, alignment, depth) == (
                    3 if bits == 32 else 1, 2, rate, bits // 4, bits)
            if kind == b"data":
                valid_data = length == frames * (bits // 4)
            audio.seek(end + length % 2)
    if not valid_format or not valid_data:
        raise RenderError("WAV format or frame count differs from the render request.", code="invalid_audio")
    return {**info, "frames": frames}


def decide(client, handle, normalize):
    client.render_request(handle, "POST", "/continue?normalize=" + str(normalize).lower())


def wait_for_render(client, handle, on_peak):
    decided = False
    while True:
        state = client.render_request(handle)
        if state["status"] in TERMINAL:
            return state
        if state["status"] == "awaiting_confirmation" and not decided:
            if on_peak == "ask":
                return state
            if on_peak == "cancel":
                raise RenderError("The measured peak exceeds full scale. Choose --on-peak normalize or continue explicitly.",
                     code="peak_confirmation", peak=state.get("peak"))
            decide(client, handle, on_peak == "normalize")
            decided = True
        time.sleep(.25)


def download(client, handle, state, path):
    if state["status"] != "completed":
        raise RenderError("Audio is not ready to download.", code="render_not_ready", status=state["status"])
    return save_download(
        path, lambda output: client.render_request(handle, suffix="/download", output=output),
        validate_audio=lambda temp: inspect_audio(temp, handle["options"], state),
    )


def render_once(client, payload, options, output, on_peak="cancel"):
    handle = submit(client, payload, options)
    try:
        state = wait_for_render(client, handle, on_peak)
        if state["status"] != "completed":
            raise RenderError(state.get("error", "Renderer cancelled."), code="render_failed", status=state["status"])
        return {**state, **download(client, handle, state, output)}
    except BaseException:
        # No usable handle was handed off. Best effort cancellation also covers Ctrl-C.
        with suppress(Exception):
            client.render_request(handle, "DELETE")
        raise
