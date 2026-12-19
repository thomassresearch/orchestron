"""Cheap socket probe. Missing models do not make a healthy supervisor fail."""

import socket

from .protocol import SOCKET

with socket.socket(socket.AF_UNIX) as client:
    client.settimeout(2)
    client.connect(str(SOCKET))
    client.sendall(b"GET /v1/health HTTP/1.0\r\n\r\n")
    if not client.makefile("rb").readline().startswith(b"HTTP/1.0 200 "):
        raise SystemExit(1)
