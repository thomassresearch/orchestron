import json
from io import BytesIO

import pytest
from fastapi import HTTPException

from backend.app.services.bundle_streams import CHUNK, StagedImports, read_json, write_json


def test_json_streams_handle_split_utf8_numbers_and_escapes():
    value = {"x": ["𝄞" * 12000, 2**72, 1.25e-32, None, '"\\\n'] * 12}
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()

    class Bounded(BytesIO):
        def read(self, size=-1):
            assert 0 <= size <= CHUNK
            return super().read(size)

        def readinto(self, buffer):
            assert len(buffer) <= CHUNK
            return super().readinto(buffer)

        def write(self, data):
            assert len(data) <= CHUNK
            return super().write(data)

    stream = Bounded()
    assert write_json(stream, value, len(raw)) == len(raw)
    assert stream.getvalue() == raw
    assert read_json(stream, len(raw), "too large") == value
    with pytest.raises(HTTPException, match="413"):
        write_json(Bounded(), value, len(raw) - 1)
    with pytest.raises(ValueError, match="too large"):
        read_json(stream, len(raw) - 1, "too large")


@pytest.mark.parametrize("data", [b"{}{}", b"{}!", b"[]!", b"{", b'{"x":"\\xff"}', b"1e9999"])
def test_malformed_json_streams(data):
    with pytest.raises(ValueError):
        read_json(BytesIO(data), 512, "too large")


def test_staged_file_lifetime_and_capacity():
    uploads = StagedImports()
    files = [BytesIO() for _ in range(4)]
    tokens = [uploads.add(file, None) for file in files]
    with pytest.raises(HTTPException, match="429"):
        uploads.add(BytesIO(), None)
    uploads.discard(tokens[0])
    assert files[0].closed
    assert uploads.take(tokens[1])[0] is files[1]
    with pytest.raises(HTTPException, match="410"):
        uploads.take(tokens[1])
    uploads.close()
    assert not files[1].closed
    files[1].close()
    assert all(file.closed for file in files)
