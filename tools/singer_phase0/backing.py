"""Loopback adapter for the repo's real sequencer, Csound renderers, worker and worklet."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
import os
from pathlib import Path
import time

import numpy as np
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles

from backend.app.engine.renderer_factory import create_realtime_renderer
from backend.app.engine.session_renderer_options import SessionRendererOptions
from backend.app.models.render_protocol import RendererPolicy
from backend.app.models.sequencer_constants import TRANSPORT_STEPS_PER_BEAT
from backend.app.services.arpeggiator_runtime import PerformanceMidiRouter
from backend.app.services.compiler_service import CompilerService
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.sequencer_playback import implementation
from backend.app.services.sequencer_runtime import SessionSequencerRuntime
from backend.tests.render_plan_support import synthetic_costs
from backend.tools._parallel_render_workload import Workload, build_workload_inputs
from backend.tools.benchmark_partition_render import FIXTURE
from reader import Pages, Voice
from pull_trace import Trace, wall_ms

K = 32
RATE = 48000
MAX_SECONDS = 620
MODE = os.getenv("RENDERER", "single")
app = FastAPI(docs_url=None, redoc_url=None)
busy = False


class Mix:
    def __init__(self, vocals):
        spec = next(row for row in json.loads(FIXTURE.read_text())["cases"] if row["id"] == "realtime_4")
        resonance = spec.pop("filter_resonance")
        case = Workload.model_validate(spec)
        targets, graph, mixer, request = self.workload(case, vocals)
        # The fixture's 10,000 transport steps last only 312.5 s at 240 BPM,
        # regardless of the track's local four-step grid.
        self.replay_original = os.getenv("REPLAY_ORIGINAL") == "1"
        if not self.replay_original:
            steps = math.ceil((MAX_SECONDS + 1) * request.timing.tempo_bpm * TRANSPORT_STEPS_PER_BEAT / 60)
            request = request.model_copy(update={"playback_end_step": steps})
        self.end_step = request.playback_end_step
        for target in targets:
            for node in target.patch.graph.nodes:
                if node.opcode == "moogladder":
                    node.params["kres"] = resonance
        compiler = CompilerService(OpcodeService("/static/icons"))
        artifact = compiler.compile_patch_bundle(
            targets, audio_graph=graph, mixer=mixer, midi_input="internal:loopback", rtmidi_module="null"
        )
        options = SessionRendererOptions(
            policy=RendererPolicy(mode=MODE, max_workers=3), costs=synthetic_costs, allow_unqualified=True
        )
        w = self.worker = create_realtime_renderer(renderer_options=options)
        if w.backend != "ctcsound":
            raise RuntimeError("real Csound required")
        if MODE == "parallel":
            w.prepare(compiler, targets, graph, mixer, artifact)
        self.router = PerformanceMidiRouter(
            enqueue_timestamped_midi=w.enqueue_timestamped_midi, current_engine_sample=lambda: w.render_sample_cursor
        )
        self.seq = SessionSequencerRuntime(
            session_id="phase0",
            midi_service=self.router,
            midi_input_selector="internal:loopback",
            clock_mode="render_driven",
            publish_event=lambda *_: None,
            controller_default_channels=tuple(range(1, case.sources + 1)),
        )
        self.voice = None
        self.rows = []
        self.started = time.time()
        try:
            w.start(artifact.csd, "internal:loopback", "null")
            w.configure_mixer(artifact.manifest, artifact.manifest["initialControls"])
            self.configure(request, vocals)
            self.seq.start(0)
            if MODE == "parallel" and w.renderer_diagnostics["selected"] != MODE:
                raise RuntimeError(w.renderer_diagnostics)
            self.workers = w.renderer_diagnostics["worker_count"] if MODE == "parallel" else 1
            self.csd = hashlib.sha256(artifact.csd.encode()).hexdigest()
        except Exception:
            self.close()
            raise

    def workload(self, case, vocals):
        return build_workload_inputs(case, K)

    def configure(self, request, vocals):
        self.seq.configure(request)
        if vocals:
            self.voice = Voice(Pages(Path("/results/take.f32"), 0))

    def before(self, _index, sample):
        tempo = self.seq.advance_render_block(sample_rate=RATE, ksmps=K, block_start_sample=sample)
        self.router.advance_render_block(
            block_start_sample=sample, block_end_sample=sample + K, sample_rate=RATE, tempo_bpm=tempo
        )

    def pull(self, blocks):
        t = time.perf_counter()
        result = self.worker.render_blocks(block_count=blocks, target_sample_rate=RATE, before_block=self.before)
        self.seq.drain_render_transport_events(
            engine_sample_start=result.engine_sample_start, engine_sample_end=result.engine_sample_end
        )
        self.worker.drain_mixer_meters()
        x = np.frombuffer(result.pcm_f32le, "<f4").reshape(-1, 2)
        if len(x) != blocks * K or not np.isfinite(x).all():
            raise RuntimeError("invalid Csound PCM")
        peak = float(np.max(abs(x)))
        if self.voice:
            x = x + 0.3 * self.voice.render(len(x))
        audio = x.tobytes()
        elapsed = 1000 * (time.perf_counter() - t)
        self.rows.append((elapsed, len(x), peak))
        return audio, elapsed

    def summary(self):
        cost, frames, peaks = np.asarray(self.rows).T
        # Only include pulls fully inside each complete second. The prepared
        # voice is summed later, so it cannot mask an early backing stop.
        ends = np.cumsum(frames).astype(int)
        starts = ends - frames
        full = starts // RATE == (ends - 1) // RATE
        windows = np.zeros(ends[-1] // RATE + 1)
        np.maximum.at(windows, (ends[full] - 1) // RATE, peaks[full])
        return dict(
            start=self.started,
            end=time.time(),
            sha256=self.csd,
            renderer=MODE,
            sequencer=implementation,
            workers=self.workers,
            backing_peak=float(max(peaks)),
            replay_original=self.replay_original,
            backing_end_step=self.end_step,
            backing_seconds=len(windows) - 1,
            min_second_peak=float(min(windows[:-1], default=0)),
            requests=len(cost),
            rendered=int(sum(frames)),
            vocals=bool(self.voice),
            misses=self.voice.source.misses if self.voice else 0,
            refill_ms=np.percentile(cost, [50, 95, 99, 100]).tolist(),
            load_percent=100 * sum(cost) * 48 / sum(frames),
        )

    def close(self):
        if self.voice:
            self.voice.close()
        self.worker.stop()


@app.middleware("http")
async def isolate(request, call_next):
    response = await call_next(request)
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
    return response


@app.websocket("/pcm")
async def pcm(ws: WebSocket, vocals: bool):
    global busy
    if busy or ws.headers.get("origin") != f"http://{ws.headers.get('host')}":
        await ws.close()
        return
    busy = True
    owner = ThreadPoolExecutor(1)
    loop = asyncio.get_running_loop()
    mix = None
    trace = None
    try:
        await ws.accept()
        mix = await loop.run_in_executor(owner, getattr(app.state, "mix", Mix), vocals)
        if os.getenv("TRACE_PULLS"):
            trace = Trace(MODE)
        cursor = 0
        while True:
            msg = await ws.receive_json()
            now = time.perf_counter_ns()
            if msg["type"] == "claim_controller":
                await ws.send_json(
                    dict(
                        type="stream_config",
                        ksmps=K,
                        channels=2,
                        engine_sample_rate=RATE,
                        target_sample_rate=RATE,
                        max_blocks_per_request=512,
                        sequencer_status={"transport_subunit": 0},
                    )
                )
            elif msg["type"] == "clock_sync":
                await ws.send_json(
                    dict(
                        type="clock_sync",
                        request_id=msg["request_id"],
                        client_send_perf_ms=msg["client_send_perf_ms"],
                        server_received_monotonic_ns=now,
                        server_sent_monotonic_ns=time.perf_counter_ns(),
                    )
                )
            elif msg["type"] == "request_render":
                blocks = msg["block_count"]
                if not 1 <= blocks <= 512 or cursor > MAX_SECONDS * RATE:
                    raise RuntimeError("request outside proof bounds")
                if trace:
                    audio, ms = await loop.run_in_executor(owner, trace.measure, mix.pull, blocks, wall_ms())
                else:
                    audio, ms = await loop.run_in_executor(owner, mix.pull, blocks)
                await ws.send_json(
                    dict(
                        type="render_chunk",
                        engine_sample_start=cursor,
                        engine_sample_end=cursor + blocks * K,
                        channels=2,
                        target_frame_count=blocks * K,
                        target_sample_rate=RATE,
                        engine_sample_rate=RATE,
                        telemetry=dict(request_id=msg["request_id"], render_service_time_ms=ms),
                    )
                )
                await ws.send_bytes(audio)
                if trace:
                    trace.rows[-1].append(wall_ms())
                cursor += blocks * K
    except WebSocketDisconnect:
        pass
    finally:
        if mix:
            await loop.run_in_executor(owner, mix.close)
            if trace:
                trace.finish()
            if mix.rows:
                print("TRIAL " + json.dumps(mix.summary()), flush=True)
        owner.shutdown()
        busy = False


if __name__ == "__main__":
    app.mount("/", StaticFiles(directory="/results/web", html=True))
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="warning", ws_per_message_deflate=False)
