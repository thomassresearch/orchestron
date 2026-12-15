"""Run the real API with an isolated fixture library and mock audio on a loopback socket."""

from contextlib import contextmanager
from pathlib import Path
import shutil
import socket
import threading
import time

import uvicorn

from backend.tests.api_test_support import _client


@contextmanager
def fixture_server(root, *, host_midi_token=None, frontend_dist=None):
    app = _client(root, host_midi_token=host_midi_token).app
    if frontend_dist is not None:
        shutil.copytree(frontend_dist, root / "frontend_dist", dirs_exist_ok=True)
        icons = Path(__file__).resolve().parents[1] / "app" / "static" / "icons"
        shutil.copytree(icons, root / "static" / "icons", dirs_exist_ok=True)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        host, port = listener.getsockname()
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 15
            while not server.started:
                if not thread.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError("Test API did not start")
                time.sleep(.01)
            yield f"{host}:{port}"
        finally:
            server.should_exit = True
            thread.join(timeout=10)
            if thread.is_alive():
                raise RuntimeError("Test API did not shut down")
