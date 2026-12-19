"""Internal transport. The deployment selects one local socket, never a project or a URL."""

from contextlib import contextmanager
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import socket
import struct
import tempfile
from time import monotonic

import numpy as np

from backend.app.models.singer import digest, require, neural_count

MAX_REQUEST = 1 << 20
MAX_FRAMES = 960000


class RendererError(RuntimeError):
    def __init__(self, code, *, index=None):
        self.code = code
        self.index = index
        super().__init__(code)


class LocalConnection(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("localhost", timeout=5)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.path)


class SingerClient:
    def __init__(self, path=None):
        # Release readers can resolve stored PCM without reaching a synthesis worker.
        enabled = os.environ.get("ORCHESTRON_SINGER_AUTHORING", "1") == "1"
        self.path = (path or os.environ.get("ORCHESTRON_SINGER_SOCKET")) if enabled else None

    @contextmanager
    def _open(self, method, path, data=None):
        if not self.path:
            raise RendererError("disabled")
        conn = LocalConnection(self.path)
        try:
            payload = (
                None
                if data is None
                else json.dumps(
                    data, allow_nan=False, sort_keys=True, separators=(",", ":"), ensure_ascii=False
                ).encode()
            )
            if payload and len(payload) > MAX_REQUEST:
                raise RendererError("request_limit")
            conn.request(method, "/v1/" + path, payload, {"Content-Type": "application/json"})
            with conn.getresponse() as response:
                if response.status not in (200, 202):
                    error = self._json(response)
                    raise RendererError(error.get("code", "invalid_response"), index=error.get("index"))
                yield response
        except (http.client.HTTPException, OSError) as exc:
            raise RendererError("unavailable") from exc
        except (ValueError, KeyError, TypeError, OverflowError, RecursionError) as exc:
            raise RendererError("invalid_response") from exc
        finally:
            conn.close()

    @staticmethod
    def _json(response):
        require(
            response.getheader("Content-Type") == "application/json"
            and response.length is not None
            and 0 < response.length <= MAX_REQUEST
        )
        obj = json.loads(response.read())
        require(isinstance(obj, dict))
        return obj

    def _request(self, method, path, body=None):
        with self._open(method, path, body) as response:
            return self._json(response)

    def health(self):
        data = self._request("GET", "health")
        if data.get("protocol") != 1:
            raise RendererError("protocol_mismatch")
        if not isinstance(data.get("epoch"), str) or not re.fullmatch("[0-9a-f]{32}", data["epoch"]):
            raise RendererError("invalid_response")
        return data

    def voices(self):
        catalog = self._request("GET", "voices")
        if catalog.get("protocol") != 1:
            raise RendererError("protocol_mismatch")
        return catalog

    def pronounce(self, words):
        return self._request("POST", "pronounce", dict(words, protocol=1))

    def submit(self, body):
        return self._request("POST", "jobs", body)

    def job(self, key, *, release=False):
        return self._request("DELETE" if release else "GET", "jobs/" + key)

    def download(self, key, metadata, folder, deadline):
        with self._open("GET", "jobs/" + key + "/audio") as response:
            require(response.getheader("Content-Type") == "audio/wav" and response.length == metadata["bytes"])
            return stage(response, metadata, folder, deadline)


def validate_result(record, body):
    plan = body["plan"]
    data = record["result"]
    frames = plan["frames"]
    require(data["voice"] == plan["voice"] and data["lexicon"] == plan["lexicon"] and data["recipe"] == plan["recipe"])
    group = plan.get("ensemble")
    require(type(data["members"]) is int and data["members"] == (group["count"] if group else 1))
    require(data["channels"] == 2 and data["sampleRate"] == 48000)
    if group:
        require(data["profiles"] == [v["digest"] for v in group["voices"]])
        require(data["neural"] == neural_count(plan) == len(data["sourceDigests"]))
        for identity in data["sourceDigests"]:
            digest(identity)
        require(len(data["alignments"]) == len(group["voices"]) and data["alignments"][0] == data["alignment"])
    require(
        data["frames"] == frames and data["bytes"] == 44 + frames * 8 and data["anchor"] == plan["notes"][0]["start"]
    )
    digest(data["digest"])
    digest(data["wavDigest"])
    for rows in data["alignments"] if group else [data["alignment"]]:
        validate_alignment(rows, frames)
    return data


def validate_alignment(rows, frames):
    previous = 0
    require(isinstance(rows, list) and 0 < len(rows) <= 1024)
    for token, start, end in rows:
        require(
            isinstance(token, str) and token and type(start) is type(end) is int and previous <= start <= end <= frames
        )
        previous = end


def stage(source, metadata, folder, deadline):
    """Verify the fixed v1 IEEE float WAV, including the PCM digest used by take manifests."""
    frames = metadata["frames"]
    require(type(frames) is int and 0 < frames <= MAX_FRAMES)
    size = 8 * frames
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + size, b"WAVE", b"fmt ", 16, 3, 2, 48000, 384000, 8, 32, b"data", size
    )
    require(source.read(44) == header)
    wav = hashlib.sha256(header)
    pcm = hashlib.sha256()
    temp = tempfile.NamedTemporaryFile(dir=folder, delete=False, suffix=".part")
    try:
        with temp:
            temp.write(header)
            remaining = size
            while remaining:
                if monotonic() >= deadline:
                    raise RendererError("deadline")
                block = source.read(min(65536, remaining))
                require(block and len(block) % 8 == 0 and np.isfinite(np.frombuffer(block, dtype="<f4")).all())
                pcm.update(block)
                wav.update(block)
                temp.write(block)
                remaining -= len(block)
            require(
                not source.read(1)
                and pcm.hexdigest() == metadata["digest"]
                and wav.hexdigest() == metadata["wavDigest"]
            )
        return Path(temp.name)
    except BaseException:
        Path(temp.name).unlink(missing_ok=True)
        raise
