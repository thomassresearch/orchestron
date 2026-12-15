"""Stream native transfers. Publish a complete, verified file without replacing a user file."""

from contextlib import contextmanager
from hashlib import file_digest
from io import TextIOWrapper
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile, SpooledTemporaryFile
from urllib import request
from zipfile import BadZipFile, ZipFile, ZIP_DEFLATED, is_zipfile

CHUNK = 64 * 1024


@contextmanager
def json_body(payload):
    """Compute Content-Length without building simultaneous JSON strings and byte buffers."""
    with SpooledTemporaryFile(max_size=16 * CHUNK) as source:
        text = TextIOWrapper(source, encoding="utf-8")
        try:
            json.dump(payload, text, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            text.flush()
        finally:
            text.detach()
        size = source.tell()
        source.seek(0)
        yield source, {"Content-Type": "application/json", "Content-Length": str(size)}


def copy_response(response, output):
    headers = getattr(response, "headers", {})
    expected = headers.get("Content-Length")
    received = 0
    while chunk := response.read(CHUNK):
        output.write(chunk)
        received += len(chunk)
    if not received or expected is not None and received != int(expected):
        raise ValueError("Incomplete export. Check the connection and retry.")
    return headers.get("X-Orchestron-Export-Format")


@contextmanager
def temporary_output(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix=".orchestron-", delete=False) as stream:
        temp = Path(stream.name)
    try:
        yield temp
    finally:
        temp.unlink(missing_ok=True)


def publish(temp, path, members):
    with temp.open("rb") as source:
        digest = file_digest(source, "sha256").hexdigest()
    size = temp.stat().st_size
    os.link(temp, path)  # Atomic no-replace, even if another writer won during download.
    return {"path": str(path), "bytes": size, "sha256": digest, "members": members}


def save_download(path, download, *, native_member=None, validate_audio=None):
    """The callback streams into a file and may return the server's format header."""
    if path.exists():
        raise FileExistsError(f"File already exists: {path}")
    with temporary_output(path) as temp:
        with temp.open("wb") as output:
            kind = download(output)
            output.flush()
            os.fsync(output.fileno())
        if not temp.stat().st_size:
            raise ValueError("Empty download.")
        if validate_audio is not None:
            metadata = validate_audio(temp)
            return {**publish(temp, path, []), "audio": metadata}
        if is_zipfile(temp):
            try:
                with ZipFile(temp) as archive:
                    members = archive.namelist()
                    if not members or archive.testzip() is not None:
                        raise ValueError("Incomplete or corrupt ZIP archive.")
            except (BadZipFile, EOFError) as exc:
                raise ValueError("Invalid ZIP archive.") from exc
            if path.suffix.lower() == ".json":
                raise ValueError("This export includes companion files. Choose a .zip output path.")
            return publish(temp, path, members)
        if not native_member or kind == "zip":
            raise ValueError("Expected a complete ZIP archive.")
        # The native exporter always emits a JSON object. Catch a short response
        # even from a proxy that omitted the Content-Length header.
        with temp.open("rb") as source:
            head = source.read(CHUNK).lstrip()
            source.seek(max(0, temp.stat().st_size - CHUNK))
            if not head.startswith(b"{") or not source.read(CHUNK).rstrip().endswith(b"}"):
                raise ValueError("Incomplete native export.")
        if path.suffix.lower() != ".zip":
            return publish(temp, path, [])
        with temporary_output(path) as packed:
            with ZipFile(packed, "w", compression=ZIP_DEFLATED) as archive:
                archive.write(temp, native_member)
            return publish(packed, path, [native_member])


def decode_dx7(client, path, *, cartridge=False):
    """Decode the same bounded bytes the command will use. The server validates Yamaha SysEx."""
    with path.open("rb") as stream:
        data = stream.read(4105)
    if len(data) not in ((4104,) if cartridge else (163, 4104)):
        raise ValueError("Expected a complete DX7 cartridge." if cartridge else "Expected a DX7 voice or cartridge.")
    req = request.Request(client._url("/opcodes/fm_dx7/voices"), data=data, method="POST",
                          headers={"Content-Type": "application/octet-stream"})
    return data, client._open(req, operation="decode DX7 SysEx")
