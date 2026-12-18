import hashlib
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import pytest

from orchestron.transfers import CHUNK, copy_response, json_body, save_download


class Response(BytesIO):
    headers = {}

    def read(self, count=-1):
        assert 0 < count <= CHUNK
        return super().read(count)


def test_chunked_transfer_hashes_and_packs_without_reading_entire_files(tmp_path, monkeypatch):
    def forbidden(*args):
        raise AssertionError("read_bytes would load the entire payload")

    monkeypatch.setattr(Path, "read_bytes", forbidden)
    payload = {"parts": ["a" * CHUNK] * 32}
    with json_body(payload) as (body, headers):
        assert body.seek(0, 2) == int(headers["Content-Length"]) > CHUNK * 32
        body.seek(0)
        response = Response(body.read())
    path = tmp_path / "pack.zip"
    result = save_download(path, lambda output: copy_response(response, output), native_member="performance.orch.json")
    with ZipFile(path) as archive:
        assert archive.read(result["members"][0]) == response.getvalue()
    with path.open("rb") as output:
        assert hashlib.file_digest(output, "sha256").hexdigest() == result["sha256"]
    assert path.stat().st_size == result["bytes"]


@pytest.mark.parametrize("reason", ["short", "corrupt", "cancel", "raced", "truncated", "empty"])
def test_failed_download_never_leaves_a_partial_file(tmp_path, reason):
    path = tmp_path / "pack.zip"

    def download(stream):
        if reason == "cancel":
            stream.write(b"partial")
            raise KeyboardInterrupt
        if reason == "raced":
            path.write_bytes(b"other writer")
        response = Response({"corrupt": b"PK not a zip", "empty": b"", "truncated": b'{"version":'}.get(reason, b"{}"))
        response.headers = {"Content-Length": "8"} if reason == "short" else {}
        return copy_response(response, stream)

    expected = {"cancel": KeyboardInterrupt, "raced": FileExistsError}.get(reason, ValueError)
    with pytest.raises(expected):
        save_download(path, download, native_member="performance.orch.json")
    if reason == "raced":
        assert path.read_bytes() == b"other writer"
    assert list(tmp_path.iterdir()) == ([path] if reason == "raced" else [])
