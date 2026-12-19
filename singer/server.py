"""Private HTTP/1.0 API on a Docker volume. Never bind a network interface."""

import fcntl
import hashlib
from http.server import BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import re
import shutil
import socket
from socketserver import ThreadingUnixStreamServer
import stat
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from time import monotonic

from .install import ROOT, VERSION, verify
from .jobs import Jobs
from . import ufr
from .protocol import resolve_adapter
from .protocol import (
    SOCKET,
    PROFILE,
    LIMITS,
    IDENTITY,
    OPTIONAL,
    threads,
    pronunciation,
    validate_request,
    obj,
    require,
)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, code, data):
        raw = json.dumps(data, allow_nan=False, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def dispatch(self):
        jobs = self.server.jobs
        method = self.command
        if method == "GET" and self.path == "/v1/health":
            return self.respond(
                200,
                dict(jobs.health(), catalog=self.server.catalog, threads=threads(), provider="CPUExecutionProvider"),
            )
        if method == "GET" and self.path == "/v1/voices":
            return self.respond(
                200,
                dict(
                    protocol=1,
                    catalog=self.server.catalog,
                    limits=LIMITS,
                    voices=[a.profile for a in self.server.adapters.values()],
                ),
            )
        if method == "POST" and self.path in ("/v1/jobs", "/v1/pronounce"):
            require(self.server.adapter is not None, self.server.catalog)
            require(
                not self.headers.get("Transfer-Encoding") and len(self.headers.get_all("Content-Length", [])) == 1,
                "invalid_length",
            )
            length = int(self.headers["Content-Length"])
            require(0 < length <= LIMITS["requestBytes"], "request_limit")
            raw = self.rfile.read(length)
            require(len(raw) == length, "invalid_length")
            body = json.loads(raw)
            start = monotonic()
            if self.path == "/v1/pronounce":
                obj(body, "protocol " + IDENTITY, OPTIONAL)
                require(body["protocol"] == 1 and type(body["protocol"]) is int, "protocol_mismatch")
                rows = pronunciation(body, resolve_adapter(self.server.adapters, body["voice"]))
                return self.respond(200, dict(protocol=1, lexicon=body["lexicon"], syllables=rows))
            syllables = validate_request(body, self.server.adapters)
            return self.respond(202, jobs.submit(body, hashlib.sha256(raw).digest(), syllables, monotonic() - start))
        match = re.fullmatch("/v1/jobs/([a-f0-9]{32})(/audio)?", self.path)
        if match and method in ("GET", "DELETE"):
            if match[2]:
                require(method == "GET", "invalid_operation")
                with jobs.access(match[1], method, True) as source:
                    self.send_response(200)
                    self.send_header("Content-Type", "audio/wav")
                    self.send_header("Content-Length", str(os.fstat(source.fileno()).st_size))
                    self.end_headers()
                    shutil.copyfileobj(source, self.wfile)
                return
            return self.respond(200, jobs.access(match[1], method))
        self.respond(404, {"code": "invalid_operation"})

    def handle_request(self):
        try:
            self.dispatch()
        except (ValueError, TypeError, KeyError, OverflowError, RecursionError) as error:
            code, index = "invalid_request", None
            if isinstance(error, ValueError) and re.fullmatch("[a-z_]+(:[0-9]+)?", str(error)):
                code, _, idx = str(error).partition(":")
                index = int(idx) if idx else None
            status = {
                "request_limit": 413,
                "unknown_job": 404,
                "queue_full": 429,
                "idempotency_conflict": 409,
                "not_ready": 409,
                "stale_catalog": 409,
                "missing_bank": 503,
                "invalid_bank": 503,
            }.get(code, 422)
            self.respond(
                status, dict(code=code, index=index, retryable=status in (429, 503), revision=PROFILE["digest"])
            )

    do_GET = do_POST = do_DELETE = handle_request


class Server(ThreadingUnixStreamServer):
    daemon_threads = True
    request_queue_size = 16

    def __init__(self, path, jobs, adapter, catalog):
        self.slots = BoundedSemaphore(12)
        self.jobs = jobs
        self.adapter = adapter
        self.adapters = (
            adapter if isinstance(adapter, dict) else ({adapter.profile["digest"]: adapter} if adapter else {})
        )
        self.catalog = catalog
        super().__init__(str(path), Handler)

    def process_request(self, request, client_address):
        if not self.slots.acquire(False):
            self.shutdown_request(request)
            return
        request.settimeout(5)
        super().process_request(request, client_address)

    def process_request_thread(self, *args):
        try:
            super().process_request_thread(*args)
        finally:
            self.slots.release()

    def handle_error(self, *args):
        # No request paths, lyrics, identities or dictionary contents in logs.
        pass


def clear_stale(path):
    if not os.path.lexists(path):
        return
    if not stat.S_ISSOCK(path.lstat().st_mode):
        raise RuntimeError("Invalid IPC entry")
    with socket.socket(socket.AF_UNIX) as probe:
        probe.settimeout(1)
        try:
            probe.connect(str(path))
        except ConnectionRefusedError:
            path.unlink()
        else:
            raise RuntimeError("Renderer already running")


def main():
    os.umask(0o007)
    with SOCKET.with_suffix(".lock").open("a") as lock, TemporaryDirectory() as scratch:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        clear_stale(SOCKET)
        adapters = {}
        catalog = "missing_bank"
        if (ROOT / VERSION).exists():
            try:
                verify(ROOT / VERSION)
                from .lexicon import Chiaki

                adapters[PROFILE["digest"]] = Chiaki(ROOT / VERSION)
                catalog = "ready"
            except Exception:
                catalog = "invalid_bank"
        if ufr.ROOT.is_dir():
            try:
                adapters.update(ufr.adapters(ufr.ROOT))
                catalog = "ready"
            except Exception:
                if not adapters:
                    catalog = "invalid_bank"
                print("UFR verification failed. Check the model volume or private image. See INSTALL.docker.md.", flush=True)
        jobs = Jobs(Path(scratch))
        try:
            with Server(SOCKET, jobs, adapters or None, catalog) as server:
                SOCKET.chmod(0o660)
                server.serve_forever()
        finally:
            jobs.close()


if __name__ == "__main__":
    main()
