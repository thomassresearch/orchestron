"""Private Score draft and real Csound qualification. No browser or hardware MIDI required."""

import argparse
from concurrent.futures import Future
from dataclasses import replace
import hashlib
import json
import shutil
import sys
from pathlib import Path
from time import perf_counter
import wave

import numpy as np

from backend.app.engine.renderer_factory import create_realtime_renderer
from backend.app.engine.session_renderer_options import SessionRendererOptions
from backend.app.models.patch import PatchDocument, EngineConfig
from backend.app.models.render_protocol import RendererPolicy
from backend.app.models.session import SessionInstrumentAssignment, SessionScoreSequencerTrackConfig
from backend.app.models.singer import input_key
from backend.app.services.arpeggiator_runtime import PerformanceMidiRouter
from backend.app.services.compiler_service import CompilerService
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.sequencer_playback import implementation
from backend.app.services.sequencer_preparation import _prepare
from backend.app.services.sequencer_runtime import SessionSequencerRuntime
from backend.app.services.singer_playback import SoloPlayback
from backend.app.services.singer_preparation import SingerPreparation, Take
from backend.tests.render_plan_support import synthetic_costs
from backend.tools._parallel_render_workload import Workload, build_workload_inputs
from backend.tools.benchmark_partition_render import FIXTURE

CANONICAL = 48000
FIXTURES = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
INSTRUMENT = SessionInstrumentAssignment(id="source0", patch_id="singer", midi_channel=1)


def score(language):
    data = json.loads((FIXTURES / "singer/phrases.json").read_text())[language]
    words = data["text"].removesuffix(" +").replace(",", "").split()
    notes, lyrics = [], []

    def tick(frame):
        return round(frame * 512 * 40320 / 44100)

    for i, (pitch, start, end) in enumerate(data["notes"]):
        notes.append(dict(id=str(i), pitch=pitch, start_ticks=tick(start), duration_ticks=tick(end) - tick(start)))
    i = 0
    for j, word in enumerate(words):
        syllables = []
        for part in {"across": ["a", "cross"], "Über": ["Ü", "ber"], "Dächern": ["Dä", "chern"]}.get(word, [word]):
            syllables.append(dict(id=f"s{i}", text=part, noteIds=[str(i)]))
            i += 1
        lyrics.append(dict(id=f"w{j}", text=word, syllables=syllables))
    assert i == len(notes) - 1
    lyrics[-1]["syllables"][-1]["noteIds"].append(str(i))
    return SessionScoreSequencerTrackConfig(
        track_id="lead",
        instrument_id=INSTRUMENT.id,
        length_beats=20,
        pads=[dict(pad_index=0, length_beats=20, notes=notes, vocals=dict(version=1, language=language, words=lyrics))],
    )


def setup(rate, block):
    spec = next(row for row in json.loads(FIXTURE.read_text())["cases"] if row["id"] == "realtime_4")
    spec.pop("filter_resonance")
    targets, graph, mixer, request = build_workload_inputs(Workload.model_validate(spec), block)
    patch = PatchDocument.model_validate_json((FIXTURES / "patches/solo_singer.patch.json").read_text())
    targets[0] = replace(targets[0], patch=patch)
    graph = graph.model_copy(
        update={
            "routes": [
                r.model_copy(update={"source_port": r.source_port.removeprefix("$direct.")})
                if r.source_id == INSTRUMENT.id
                else r
                for r in graph.routes
            ]
        }
    )
    for target in targets:
        target.patch.graph.engine_config = EngineConfig(sr=rate, ksmps=block)
    request.tracks = []
    request.timing.tempo_bpm = 120
    compiler = CompilerService(OpcodeService("/static/icons"))
    artifact = compiler.compile_patch_bundle(
        targets, audio_graph=graph, mixer=mixer, midi_input="internal:loopback", rtmidi_module="null"
    )
    return compiler, targets, graph, mixer, request, artifact


class Signal(SingerPreparation):
    """Repeatable stereo reference exercises exactly the same reader and events."""

    def __init__(self):
        super().__init__(self)

    def voices(self):
        return {"voices": [dict(digest="a" * 64, lexicon="b" * 64, recipe={}, languages={"en": "en", "de": "de"})]}

    def prepare(self, owner, plan):
        key = input_key(plan)
        path = self.folder / (key + ".wav")
        times = np.arange(plan["frames"]) / CANONICAL
        signal = np.stack([np.sin(times * 2 * np.pi * freq) for freq in (221, 333)], axis=1)
        body = (signal * 0.25).astype("<f4").tobytes()
        path.write_bytes(bytes(44) + body)
        take = Take(path, key, dict(frames=len(signal), digest=hashlib.sha256(body).hexdigest()))
        self.cache[owner, key] = take
        result = Future()
        result.set_result(take)
        return result


class Replay:
    """Read the same private, verified service response for a host-only Csound probe."""

    def __init__(self, folder):
        self.folder = folder
        self.client = self
        self.cache = {}

    def voices(self):
        return json.loads((self.folder / "catalog.json").read_text())

    def prepare(self, owner, plan):
        key = input_key(plan)
        path = self.folder / f"{key}.wav"
        data = json.loads(path.with_suffix(".json").read_text())
        assert data["frames"] == plan["frames"]
        assert hashlib.sha256(path.read_bytes()).hexdigest() == data["wavDigest"]
        result = Future()
        result.set_result(Take(path, key, data))
        return result

    def close(self):
        pass


def mac_capacity():
    """Diagnostic-only host probe. The production admission policy is unchanged."""
    from multiprocessing.shared_memory import SharedMemory
    import os
    import subprocess
    from backend.app.engine.render_capacity import RenderCapacity, MIB

    info = subprocess.check_output(["/usr/bin/vm_stat"], text=True)
    pages = {s.split(":")[0]: int(s.split(":")[1].strip().rstrip(".")) for s in info.splitlines()[1:] if ":" in s}
    available = (pages["Pages free"] + pages["Pages inactive"]) * os.sysconf("SC_PAGE_SIZE")
    probe = SharedMemory(create=True, size=16 * MIB)
    try:
        probe.buf[::4096] = bytes(16 * MIB // 4096)
        return RenderCapacity(float(os.cpu_count() or 1), True, available, probe.size, ("macOS diagnostic",))
    finally:
        probe.close()
        probe.unlink()


def run(mode, args, service, rate=48000, block=32):
    compiler, targets, graph, mixer, request, artifact = setup(rate, block)
    starts_at = []
    options = SessionRendererOptions(
        policy=RendererPolicy(mode=mode, max_workers=3), costs=synthetic_costs, allow_unqualified=True
    )
    if sys.platform == "darwin" and mode == "parallel":
        from backend.app.engine.render_capacity import RenderAdmission

        options = replace(options, admission=RenderAdmission(mac_capacity))
    worker = create_realtime_renderer(renderer_options=options)
    if worker.backend != "ctcsound":
        raise RuntimeError("Real Csound required")
    if mode == "parallel":
        worker.prepare(compiler, targets, graph, mixer, artifact)
    router = PerformanceMidiRouter(
        enqueue_timestamped_midi=worker.enqueue_timestamped_midi,
        current_engine_sample=lambda: worker.render_sample_cursor,
    )
    seq = SessionSequencerRuntime(
        session_id="phase3",
        midi_service=router,
        midi_input_selector="internal:loopback",
        clock_mode="render_driven",
        publish_event=lambda *_: None,
        controller_default_channels=(1, 2, 3, 4),
    )

    def before(_, sample):
        tempo = seq.advance_render_block(sample_rate=rate, ksmps=block, block_start_sample=sample)
        if args.clock and bus.commands and bus.commands[-1].velocity:
            starts_at.append(sample)
        router.advance_render_block(
            block_start_sample=sample, block_end_sample=sample + block, sample_rate=rate, tempo_bpm=tempo
        )

    def render(frames):
        parts = []
        while frames:
            n = min(frames, 512)
            result = worker.render_blocks(block_count=n // block, target_sample_rate=rate, before_block=before)
            seq.drain_render_transport_events(
                engine_sample_start=result.engine_sample_start, engine_sample_end=result.engine_sample_end
            )
            worker.drain_mixer_meters()
            parts.append(np.frombuffer(result.pcm_f32le, "<f4").reshape(-1, 2))
            frames -= n
        return np.concatenate(parts)

    solo = None
    try:
        worker.start(artifact.csd, "internal:loopback", "null")
        worker.configure_mixer(artifact.manifest, artifact.manifest["initialControls"])
        if mode == "parallel" and worker.renderer_diagnostics["selected"] != mode:
            raise RuntimeError(worker.renderer_diagnostics)
        bus = seq.singer_bus = worker.singer_bus
        solo = SoloPlayback("qualification", bus, service)
        assert (bus.rate, bus.block) == (rate, block)
        if args.clock:
            request.timing.tempo_bpm = 240
            request.score_tracks = [
                SessionScoreSequencerTrackConfig(
                    track_id="lead",
                    instrument_id=INSTRUMENT.id,
                    length_beats=1,
                    timing=dict(beat_unit="meter", meter_denominator=8, beat_rate_numerator=2),
                    pads=[
                        dict(
                            pad_index=0,
                            length_beats=1,
                            notes=[dict(id="n", pitch=60, start_ticks=0, duration_ticks=10080)],
                            vocals=dict(
                                version=1,
                                language="en",
                                words=[
                                    dict(id="word", text="sun", syllables=[dict(id="s", text="sun", noteIds=["n"])])
                                ],
                            ),
                        )
                    ],
                )
            ]
            config = solo.prepare(_prepare(request, (1,)), request, [INSTRUMENT])
            seq.apply_prepared(config)
            seq.start(0)
            audio = render(round(100 * rate / 16) // block * block)
            errors = [actual - round(i * rate / 16) for i, actual in enumerate(starts_at)]
            print(
                json.dumps(
                    dict(
                        mode=mode,
                        kernel=implementation,
                        rate=rate,
                        block=block,
                        count=len(errors),
                        maxError=max(map(abs, errors)),
                        peak=float(np.max(np.abs(audio))),
                    )
                ),
                flush=True,
            )
            assert len(errors) == 100 and max(map(abs, errors)) <= block
            assert np.isfinite(audio).all() and 0.001 < np.max(abs(audio)) < 1
            assert not np.array_equal(audio[:, 0], audio[:, 1])
            return
        if args.passage or args.draft:
            if args.passage:
                draft = score("en")
                draft.pads = []
                for i, lang in enumerate(("en", "de", "en", "de")):
                    pad = score(lang).pads[0]
                    pad.pad_index = i
                    for note in pad.notes:
                        note.pitch += 2 * (i // 2)
                    draft.pads.append(pad)
                draft.pad_loop_enabled = True
                draft.pad_loop_sequence = [0, 1, 2, 3]
                seconds = 80
            else:
                data = sys.stdin.read(1048577) if args.draft == "-" else Path(args.draft).read_text()
                if len(data) > 1048576:
                    raise ValueError("Draft exceeds 1 MiB")
                draft = SessionScoreSequencerTrackConfig.model_validate_json(data)
                if (draft.instrument_id, draft.midi_channel) != (INSTRUMENT.id, 1):
                    raise ValueError("Use source0 on channel 1")
                seconds = args.seconds
            request.score_tracks = [draft]
            config = solo.prepare(_prepare(request, (1,)), request, [INSTRUMENT])
            seq.apply_prepared(config)
            seq.start(0)
            begin = perf_counter()
            audio = render(rate * seconds)
            assert np.isfinite(audio).all() and 0 < np.max(abs(audio)) < 1
            print(
                json.dumps(
                    dict(
                        mode=mode,
                        kernel=implementation,
                        seconds=seconds,
                        elapsed=perf_counter() - begin,
                        starts=bus.starts,
                        cuts=bus.cuts,
                        pages=solo.pages.loaded,
                        resident=len(solo.pages.ready),
                        misses=solo.pages.misses,
                        errors=solo.pages.errors,
                        sha256=hashlib.sha256(audio).hexdigest(),
                    )
                ),
                flush=True,
            )
            if args.passage:
                assert bus.starts == 8 and solo.pages.loaded > len(solo.pages.ready)
            assert solo.pages.misses == solo.pages.errors == 0
            with wave.open(str(args.output / f"draft-{mode}.wav"), "wb") as f:
                f.setparams((2, 2, rate, 0, "NONE", "NONE"))
                f.writeframes(np.rint(audio * 32767).astype("<i2").tobytes())
            return
        for language in ("en", "de"):
            request.score_tracks = [score(language)]
            start = perf_counter()
            config = solo.prepare(_prepare(request, (1,)), request, [INSTRUMENT])
            prepare_seconds = perf_counter() - start
            clip = config.tracks["lead"].pads[0].phrases[0]
            if args.save_takes:
                args.save_takes.mkdir(parents=True, exist_ok=True)
                path = args.save_takes / f"{clip.take.key}.wav"
                shutil.copyfile(clip.take.path, path)
                path.with_suffix(".json").write_text(json.dumps(clip.take.metadata))
                (args.save_takes / "catalog.json").write_text(json.dumps(dict(voices=solo.voices)))
            seq.apply_prepared(config)
            seq.start(0)
            starts = bus.starts
            start = perf_counter()
            audio = render(rate * 10 * args.repeats)
            elapsed = perf_counter() - start
            assert len(audio) == rate * 10 * args.repeats and np.isfinite(audio).all()
            peak = float(np.abs(audio).max())
            assert 0.001 < peak < 1, peak
            if args.repeats > 1:
                a, b = audio[: rate * 10], audio[rate * 10 : rate * 20]
                assert np.allclose(a[24000:], b[24000:], atol=2e-5), np.max(abs(a - b))
            assert bus.starts - starts == args.repeats, (bus.starts, starts)
            assert solo.pages.misses == solo.pages.errors == 0
            filename = args.output / f"{language}-{mode}.wav"
            with wave.open(str(filename), "wb") as f:
                f.setparams((2, 2, rate, 0, "NONE", "NONE"))
                f.writeframes(np.rint(audio[: 10 * rate] * 32767).astype("<i2").tobytes())
            print(
                json.dumps(
                    dict(
                        mode=mode,
                        language=language,
                        kernel=implementation,
                        starts=bus.starts - starts,
                        workers=worker.renderer_diagnostics["worker_count"] if mode == "parallel" else 1,
                        prepare=round(prepare_seconds, 3),
                        seconds=round(elapsed, 3),
                        rtf=round(elapsed / (10 * args.repeats), 4),
                        peak=round(peak, 5),
                        misses=solo.pages.misses,
                        pages=solo.pages.loaded,
                        digest=clip.take.metadata["digest"],
                        wav=hashlib.sha256(filename.read_bytes()).hexdigest(),
                    )
                ),
                flush=True,
            )
            seq.stop()
    finally:
        worker.stop()
        if solo:
            solo.pages.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    draft = parser.add_mutually_exclusive_group()
    draft.add_argument("--draft", help="One private Score track as JSON, or - for stdin. Use source0, MIDI 1.")
    draft.add_argument("--passage", action="store_true", help="Exercise page eviction with four distinct takes.")
    parser.add_argument("--seconds", type=int, default=10, choices=range(1, 81), metavar="1..80")
    parser.add_argument("--mode", choices=["single", "parallel", "both"], default="both")
    sources = parser.add_mutually_exclusive_group()
    sources.add_argument("--clock", action="store_true")
    sources.add_argument("--signal", action="store_true")
    sources.add_argument("--save-takes", type=Path)
    sources.add_argument("--replay", type=Path)
    parser.add_argument("--repeats", type=int, choices=[1, 2, 3, 4], default=2)
    parser.add_argument("--output", type=Path, default=Path("/tmp/phase3"))
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    service = Signal() if args.signal or args.clock else Replay(args.replay) if args.replay else SingerPreparation()
    try:
        for mode in ("single", "parallel") if args.mode == "both" else (args.mode,):
            if args.clock:
                for block in (32, 1):
                    for rate in (44100, 48000):
                        run(mode, args, service, rate, block)
            else:
                run(mode, args, service)
    finally:
        service.close()


if __name__ == "__main__":
    main()
