"""Bounded native JSON streams and short-lived, single-use upload handles."""

import json
import math
from decimal import Decimal
from secrets import token_urlsafe
from threading import Lock, Timer

import ijson
from fastapi import HTTPException

CHUNK = 64 * 1024


class ImportBundleTooLargeError(ValueError):
    pass


def read_json(source, limit, message, *, size=None):
    # Check actual member sizes before parsing, even for a malformed document.
    if size is None:
        size = source.seek(0, 2)
        source.seek(0)
    if size > limit:
        raise ImportBundleTooLargeError(message)

    def events():
        depth = 0
        for prefix, event, value in ijson.parse(source, buf_size=CHUNK):
            if event in ("start_map", "start_array"):
                depth += 1
                if depth > 256:
                    raise ValueError("Bundle JSON nesting exceeds 256 levels.")
            elif event in ("end_map", "end_array"):
                depth -= 1
            elif isinstance(value, Decimal):
                value = float(value)
                if not math.isfinite(value):
                    raise ValueError("Non-finite JSON number.")
            yield prefix, event, value

    try:
        # Exhaust the iterator so trailing garbage is rejected too.
        (result,) = ijson.items(events(), "")
        return result
    except (ijson.JSONError, UnicodeError, OverflowError) as err:
        raise ValueError("Invalid UTF-8 JSON in bundle.") from err


def json_chunks(value):
    encoder = json.JSONEncoder(ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    buffer = bytearray()
    for part in encoder.iterencode(value):
        buffer.extend(part.encode("utf-8"))
        if len(buffer) >= CHUNK:
            offset = 0
            while len(buffer) - offset >= CHUNK:
                yield bytes(buffer[offset:offset + CHUNK])
                offset += CHUNK
            del buffer[:offset]
    if buffer:
        yield bytes(buffer)


def write_json(output, value, limit):
    size = 0
    for chunk in json_chunks(value):
        size += len(chunk)
        if size > limit:
            raise HTTPException(413, "Bundle JSON exceeds the import size limit.")
        output.write(chunk)
    return size


class StagedImports:
    """Own temporary files until cancellation, expiry, shutdown or atomic checkout."""

    def __init__(self):
        self._lock = Lock()
        self._entries = {}

    def add(self, source, filename):
        token = token_urlsafe(32)
        timer = Timer(900, self.discard, args=(token,))
        timer.daemon = True
        with self._lock:
            if len(self._entries) >= 4:
                raise HTTPException(429, "Too many pending imports. Cancel an import or retry later.")
            self._entries[token] = (source, filename, timer)
            timer.start()
        return token

    def take(self, token):
        with self._lock:
            entry = self._entries.pop(token, None)
        if not entry:
            raise HTTPException(410, "Import expired. Select the file again.")
        source, filename, timer = entry
        timer.cancel()
        return source, filename

    def discard(self, token):
        with self._lock:
            entry = self._entries.pop(token, None)
        if entry:
            entry[2].cancel()
            entry[0].close()

    def close(self):
        with self._lock:
            tokens = list(self._entries)
        for token in tokens:
            self.discard(token)
