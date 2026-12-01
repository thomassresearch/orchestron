"""Loopback qualification server for real-time browser pulls from the DX7 prototype."""

import argparse
import asyncio
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import time
from types import SimpleNamespace

import anyio
import numpy as np
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
import uvicorn

from backend.app.models.render_protocol import MidiDelivery
from backend.tools.benchmark_threaded_dx7 import (
    BATCH,
    BATCHES,
    BLOCK,
    KEY_UP,
    LIVE_START,
    LONG_BATCHES,
    LONG_KEY_UP,
    RENDER_MODES,
    SR,
    render_batches,
)
from backend.tools.dx7_adaptive_workers import MAX_RENDER_LANES


class BrowserRender:
    """The dedicated executor owns this iterator, native handles, affinity and MIDI cursor."""

    def __init__(self, args, manual):
        self.args = args
        self.batch_count = LONG_BATCHES if args.long_trial else BATCHES
        key_up = LONG_KEY_UP if args.long_trial else KEY_UP
        self.message_count = 2 * args.keys * ((key_up - LIVE_START) // (SR // 2))
        self.rendered = 0
        self.sequence = 0
        self.pending = bytearray()
        self.live = defaultdict(list) if manual else None
        self.capture = np.empty((self.batch_count, BATCH, 2)) if manual else None
        self.result = {}
        self.batches = render_batches(args, self.result, live_messages=self.live, capture=self.capture)

    def pull(self, frames, midi_messages):
        start = time.perf_counter_ns()
        for message in midi_messages:
            if self.rendered >= self.batch_count:
                raise ValueError("Keyboard input past the end of the score")
            self.sequence += 1
            self.live[self.rendered].append(
                MidiDelivery(
                    sequence=self.sequence,
                    source="keyboard",
                    target_engine_sample=self.rendered * BATCH,
                    message=message,
                    late=False,
                )
            )
        size = frames * 8
        while len(self.pending) < size and self.rendered < self.batch_count:
            self.pending.extend(next(self.batches).tobytes())
            self.rendered += 1
        audio = bytes(self.pending[:size]).ljust(size, b"\0")
        del self.pending[:size]
        return audio, start, time.perf_counter_ns()

    def finish(self):
        next(self.batches, None)
        if self.live is not None:
            if self.sequence != self.message_count:
                raise ValueError(f"Incomplete keyboard replay: {self.sequence} messages")
            reference = np.empty_like(self.capture)
            canonical = SimpleNamespace(**{**vars(self.args), "mode": "combined"})
            comparison = {}
            for _ in render_batches(canonical, comparison, live_messages=self.live, capture=reference):
                pass
            np.testing.assert_array_equal(self.capture.view("uint64"), reference.view("uint64"))
            if self.result["pcm_sha256"] != comparison["pcm_sha256"]:
                raise ValueError("Manual MIDI reference PCM differs")
            self.result["keyboard_midi"] = [
                [event.target_engine_sample, event.message] for group in self.live.values() for event in group
            ]
        return self.result


def browser_app(performance, events, assets, references):
    app = FastAPI()
    busy = False
    completed_render = None

    @app.middleware("http")
    async def isolated(request, call_next):
        response = await call_next(request)
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.post("/result")
    async def result():
        # Chrome asks for verification after consuming the final score frame.
        if completed_render is None:
            raise HTTPException(409, "Audio has not finished rendering")
        return await completed_render()

    @app.websocket("/pcm")
    async def pcm(
        ws: WebSocket,
        mode: str,
        keys: int,
        limit: int = MAX_RENDER_LANES,
        channel: int = 6,
        manual: bool = False,
        trace: bool = False,
        long: bool = False,
    ):
        nonlocal busy, completed_render
        if (
            busy
            or ws.headers.get("origin") != f"http://{ws.headers.get('host')}"
            or mode not in RENDER_MODES
            or keys not in {4, 8}
            or not 1 <= channel <= 16
            or limit < 1
        ):
            await ws.close()
            return

        suffix = "" if channel == 6 else f"-ch{channel}"
        args = SimpleNamespace(
            performance=performance,
            events=events,
            mode=mode,
            channel=channel,
            keys=keys,
            max_workers=limit,
            trace=trace,
            long_trial=long,
            reference=None if manual else references / f"reference-{'long-' if long else ''}{keys}{suffix}.npy",
            write_reference=False,
            omit_held=False,
            light=False,
        )
        trial = BrowserRender(args, manual)
        owner = ThreadPoolExecutor(1, thread_name_prefix="dx7-render")
        loop = asyncio.get_running_loop()
        # The browser can pipeline three requests during startup/recovery.
        requests = asyncio.Queue(maxsize=3)
        send_lock = asyncio.Lock()
        busy = True

        verification = None

        def finish():
            nonlocal verification
            if verification is None:
                verification = loop.run_in_executor(owner, trial.finish)
            return asyncio.shield(verification)

        async def render_requests():
            nonlocal completed_render
            cursor = 0
            while True:
                request_id, frames, midi, received = await requests.get()
                audio, start, end = await loop.run_in_executor(owner, trial.pull, frames, midi)
                telemetry = dict(request_id=request_id, render_service_time_ms=(end - start) / 1e6)
                if trace:
                    telemetry.update(received_ns=received, start_ns=start, ready_ns=end)
                async with send_lock:
                    await ws.send_json(
                        dict(
                            type="render_chunk",
                            engine_sample_start=cursor,
                            engine_sample_end=cursor + frames,
                            channels=2,
                            target_frame_count=frames,
                            target_sample_rate=SR,
                            engine_sample_rate=SR,
                            telemetry=telemetry,
                        )
                    )
                    await ws.send_bytes(audio)
                cursor += frames
                if cursor >= BATCH * trial.batch_count:
                    completed_render = finish

        async def receive_requests():
            midi = []
            sequence = 0
            while True:
                msg = await ws.receive_json()
                received = time.perf_counter_ns()
                kind = msg["type"]
                if kind == "request_render":
                    blocks = msg["block_count"]
                    if type(blocks) is not int or not 1 <= blocks <= 512:
                        raise ValueError("Invalid render request")
                    # Commands arriving between pulls belong to the first unsealed batch
                    # of the next pull, including when the previous pull is still running.
                    await requests.put((msg["request_id"], blocks * BLOCK, midi, received))
                    midi = []
                elif manual and kind == "manual_midi":
                    key = msg["midi"]
                    if (
                        key["type"] not in {"note_on", "note_off"}
                        or key["channel"] != channel
                        or not 0 <= key["note"] < 128
                        or sequence >= trial.message_count
                    ):
                        raise ValueError("Unexpected keyboard input")
                    sequence += 1
                    midi.append(
                        (
                            (0x90 if key["type"] == "note_on" else 0x80) + channel - 1,
                            key["note"],
                            key.get("velocity", 0),
                        )
                    )
                elif kind == "claim_controller":
                    async with send_lock:
                        await ws.send_json(
                            dict(
                                type="stream_config",
                                ksmps=BLOCK,
                                channels=2,
                                engine_sample_rate=SR,
                                target_sample_rate=SR,
                                max_blocks_per_request=512,
                                sequencer_status={"transport_subunit": 0},
                            )
                        )
                elif kind == "clock_sync":
                    async with send_lock:
                        await ws.send_json(
                            dict(
                                type="clock_sync",
                                request_id=msg["request_id"],
                                client_send_perf_ms=msg["client_send_perf_ms"],
                                server_received_monotonic_ns=received,
                                server_sent_monotonic_ns=time.perf_counter_ns(),
                            )
                        )

        try:
            await ws.accept()
            async with anyio.create_task_group() as tasks:
                tasks.start_soon(render_requests)
                await receive_requests()
        except* WebSocketDisconnect:
            pass
        finally:
            completed_render = None
            # Cancellation cannot interrupt a native call. Queue teardown on the same
            # owner behind any active pull or verification, including on early disconnect.
            closed = loop.run_in_executor(owner, trial.batches.close)
            owner.shutdown(wait=False)

            with anyio.CancelScope(shield=True):
                try:
                    await closed
                finally:
                    busy = False

    app.mount("/", StaticFiles(directory=assets, html=True))
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("performance", "events", "assets", "references"):
        parser.add_argument(field, type=Path)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18792)
    args = parser.parse_args()
    uvicorn.run(
        browser_app(args.performance, args.events, args.assets, args.references),
        host=args.host,
        port=args.port,
        ws_per_message_deflate=False,
    )
