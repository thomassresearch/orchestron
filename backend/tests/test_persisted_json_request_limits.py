import asyncio
from types import SimpleNamespace

import pytest

from backend.app.api.persisted_json_request_limits import PersistedJsonRequestLimitMiddleware
from backend.app.services.persisted_json_limits import PERSISTED_JSON_REQUEST_OVERHEAD_BYTES

LIMIT = PERSISTED_JSON_REQUEST_OVERHEAD_BYTES + 128


def exercise(chunks, declared=None):
    sent, received = [], []
    messages = iter(chunks)

    async def receive():
        item = next(messages)
        if item == "cancel":
            raise asyncio.CancelledError()
        if item == "disconnect":
            return {"type": "http.disconnect"}
        return {"type": "http.request", "body": item[0], "more_body": item[1]}

    async def send(message):
        sent.append(message)

    async def app(scope, replay, send):
        body = await replay()
        received.append(body)
        if body["type"] == "http.request":
            assert await replay() == {"type": "http.request", "body": b"", "more_body": False}

    headers = [] if declared is None else [(b"content-length", str(declared).encode())]
    middleware = PersistedJsonRequestLimitMiddleware(app, settings=SimpleNamespace(app_state_max_bytes=128),
                                                    api_prefix="/api")
    asyncio.run(middleware({"type": "http", "path": "/api/app-state", "method": "PUT", "headers": headers},
                           receive, send))
    return sent, received


@pytest.mark.parametrize("declared", [None, 1, LIMIT, "invalid"])
def test_exact_limit_and_overflow_before_next_chunk(declared):
    prefix = b"a" * (LIMIT - 1)
    sent, received = exercise([(prefix, True), (b"b", False)], declared)
    assert not sent and received == [{"type": "http.request", "body": prefix + b"b", "more_body": False}]
    sent, received = exercise([(prefix, True), (b"bc", True)], declared)
    assert sent[0]["status"] == 413 and not received


def test_oversize_declared_before_read_and_single_chunk_reuse():
    sent, received = exercise([], LIMIT + 1)
    assert sent[0]["status"] == 413 and not received
    body = b"x" * LIMIT
    sent, received = exercise([(body, False)])
    assert not sent and received[0]["body"] is body


def test_disconnect_and_cancellation_never_replay_partial_json():
    sent, received = exercise([(b"partial", True), "disconnect"])
    assert not sent and received == [{"type": "http.disconnect"}]
    with pytest.raises(asyncio.CancelledError):
        exercise([(b"partial", True), "cancel"])
