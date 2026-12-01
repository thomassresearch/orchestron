"""DX7 UDO prototype with combined, serial, and measured adaptive rendering.

Input: saved API performance JSON and arranged [engine_sample, MIDI bytes] events.
Run as a module, with the production Rust batch library available.
"""

from __future__ import annotations

import argparse
from collections import defaultdict
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import time
from types import SimpleNamespace

import numpy as np

from backend.app.engine.ctcsound_loader import load_ctcsound_module
from backend.app.engine.parallel_csound_renderer import BlockInputs
from backend.app.engine.partition_native import NativeCsoundPartition
from backend.app.engine.rust_worker.bridge import RustBatchLoop
from backend.app.engine.rust_worker.build import default_library
from backend.app.models.audio import AudioGraph, MixerState
from backend.app.models.patch import EngineConfig, PatchDocument
from backend.app.models.render_protocol import MidiDelivery, RendererPolicy
from backend.app.models.session import SessionInstrumentAssignment
from backend.app.services.compiler_service import CompilerService
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.render_partition_plan import plan_render_partitions
from backend.app.services.session_instrument_resolver import SessionInstrumentResolver

from backend.app.engine.voice_workers import VoiceWorkers
from backend.tools.dx7_adaptive_workers import AdaptiveWorkers, MAX_RENDER_LANES, available_render_cpus, startup_groups

VOICE_MODES = ("adaptive-voices", "adaptive-voices-serial", "parallel-voices")
RENDER_MODES = ("combined", "serial", "adaptive", "adaptive-cold", *VOICE_MODES)

SR, BLOCK, BATCH = 48000, 16, 256
STEPS = BATCH // BLOCK
LIVE_START, KEY_UP = 8 * SR, 16 * SR
LONG_KEY_UP = 64 * SR
LONG_BATCHES = 80 * SR // BATCH
BATCHES = 3375  # 18 seconds including two seconds of release
BUDGET_NS = BATCH * 1e9 / SR


def compile_rack(path):
    config = json.loads(path.read_text())["config"]
    patches = {
        p["sourcePatchId"]: PatchDocument(
            id=p["sourcePatchId"],
            name=p["name"],
            always_on=p["alwaysOn"],
            instrument_type=p["instrumentType"],
            graph=p["graph"],
        )
        for p in config["patchDefinitions"]
    }
    resolver = SessionInstrumentResolver(SimpleNamespace(get_patch_document=patches.__getitem__))
    targets = [
        resolver.compile_target(
            SessionInstrumentAssignment(
                id=row["id"],
                patch_id=row["patchId"],
                midi_channel=row["midiChannel"],
                dx7_banks=row.get("dx7Banks", {}),
                performance_controller_values=row.get("performanceControllerValues", {}),
                performance_controller_midi_ccs=row.get("performanceControllerMidiCCs", {}),
            )
        )
        for row in config["instruments"]
    ]
    audio = AudioGraph.model_validate(config["audioGraph"])
    engine = EngineConfig.model_validate(config["engineConfig"])
    if (engine.sr, engine.ksmps, engine.nchnls) != (SR, BLOCK, 2):
        raise ValueError("This workload requires stereo 48 kHz with ksmps=16")
    opcodes = OpcodeService("/static/icons")
    compiler = CompilerService(opcodes)
    graph = compiler.analyze_realtime_graph(targets, audio, engine_config=engine)
    plan = plan_render_partitions(
        graph, policy=RendererPolicy(mode="auto", max_workers=MAX_RENDER_LANES), isolate_upstream=True
    )
    compiled = compiler.compile_realtime_partitions(
        targets, audio, MixerState.model_validate(config["mixer"]), plan, engine_config=engine, verify_voices=True
    )
    channels = {"patch:" + t.assignment_id: t.midi_channel for t in targets if t.midi_channel}
    owners = {p.id: [channels[s] for s in p.stages if s in channels] for p in plan.partitions if p.id != "downstream"}
    if compiled.programs and (
        not owners
        or not any(p.id == "downstream" for p in compiled.programs)
        or any(p.predecessors for p in plan.partitions if p.id != "downstream")
    ):
        raise ValueError("Expected independent upstream partitions and the shared downstream mix")
    kernels = {p.id: p.voice_kernel for p in compiled.programs if p.voice_kernel is not None}
    return plan, compiled, owners, kernels


def capture_arrangement(performance, output):
    """Project the saved arranger once, outside the rendering benchmark."""
    from orchestron.cli.orchestron_cli import build_runtime_config
    from backend.app.models.session import SessionSequencerConfigRequest
    from backend.app.services.performance_export_service import PerformanceExportService

    config = build_runtime_config(json.loads(performance.read_text())["config"])
    for track in config["tracks"]:
        track["enabled"] = True
    config["playback_loop"] = False
    events = PerformanceExportService(None, None)._capture_offline_midi_events(
        request=SimpleNamespace(
            sequencer_config=SessionSequencerConfigRequest.model_validate(config), midi_controllers=[]
        ),
        controller_default_channels=(),
    )
    with output.open("x") as stream:
        json.dump([[round(e.time_seconds * SR), list(e.message)] for e in events], stream)


def arranged_events(path, chord_size, held, key_up=KEY_UP, channel=6):
    events = json.loads(path.read_text())
    if key_up == LONG_KEY_UP:
        # Repeat four full arrangement phrases. The note-on at the right edge
        # is the pickup of the next phrase. Keep it only on the final pass.
        phrase = [
            (sample, msg) for sample, msg in events if sample < KEY_UP or (sample == KEY_UP and msg[0] & 0xF0 == 0x80)
        ]
        events = [
            (offset + sample, msg)
            for offset in range(0, key_up, KEY_UP)
            for sample, msg in (events if offset + KEY_UP == key_up else phrase)
        ]
    if held:
        # Distinct from every live-chord key. Its gate spans every promotion.
        events.extend([(0, [0x90 + channel - 1, 43, 100]), (key_up, [0x80 + channel - 1, 43, 0])])
    previous = []
    for index in range((key_up - LIVE_START) // (SR // 2)):
        sample = LIVE_START + index * (SR // 2)
        new = [48 + 2 * (index % 2) + offset for offset in (0, 4, 7, 11, 14, 17, 21, 24)[:chord_size]]
        events.extend((sample, [0x80 + channel - 1, key, 0]) for key in previous)
        events.extend((sample, [0x90 + channel - 1, key, 96]) for key in new)
        previous = new
    events.extend((key_up, [0x80 + channel - 1, key, 0]) for key in previous)
    return events


def midi_batches(path, chord_size, held, light, key_up=KEY_UP, batch_count=BATCHES, channel=6):
    if light:
        events = [(LIVE_START, [0x90 + channel - 1, 43, 100]), (key_up, [0x80 + channel - 1, 43, 0])]
    else:
        events = arranged_events(path, chord_size, held, key_up, channel)
    by_step = defaultdict(list)
    for seq, (sample, message) in enumerate(sorted(events, key=lambda event: event[0]), 1):
        if not 0 <= sample < batch_count * BATCH:
            raise ValueError("Event outside the benchmark window")
        by_step[sample // BLOCK].append(
            MidiDelivery(sequence=seq, source="bench", target_engine_sample=sample, message=tuple(message), late=False)
        )
    batches = {}
    for step, midi in by_step.items():
        rows = batches.setdefault(step // STEPS, [BlockInputs()] * STEPS)
        rows[step % STEPS] = BlockInputs(midi=tuple(midi))
    return batches


def start_loop(stack, module, library, program, engine, buses, native_out, pcm_out):
    instance = NativeCsoundPartition(module, program.csd, engine, 8)
    stack.callback(instance.close)

    def bus_views(connections):
        return tuple(
            tuple(tuple((name, buses[bus][slot, step]) for bus, name in connections) for step in range(STEPS))
            for slot in range(2)
        )

    def output_views(array):
        return tuple(array) if program.owns_output else ()

    meters = tuple(np.zeros((STEPS, len(program.meters))) for _ in range(2))
    loop = RustBatchLoop(
        library=library,
        instance=instance,
        engine=engine,
        inputs=bus_views(program.inputs),
        outputs=bus_views(program.outputs),
        meter_views=meters,
        meter_names=program.meters,
        samples=None,
        final_views=output_views(native_out),
        pcm_views=output_views(pcm_out),
        mode_views=output_views(np.zeros((2, 1))),
    )
    stack.callback(loop.close)
    return loop, instance


def render_batches(args, result, *, live_messages=None, capture=None):
    """Yield each newly rendered batch; the browser adapter pulls this same iterator on demand."""
    if not hasattr(os, "sched_getaffinity"):
        raise ValueError("This benchmark requires Linux thread affinity")
    cpus = available_render_cpus(args.max_workers)
    plan, compiled, owners, kernels = compile_rack(args.performance)
    channel = getattr(args, "channel", 6)
    long_trial = getattr(args, "long_trial", False)
    key_up = LONG_KEY_UP if long_trial else KEY_UP
    batch_count = LONG_BATCHES if long_trial else BATCHES
    batches = midi_batches(
        args.events,
        args.keys if live_messages is None else 0,
        not args.omit_held,
        args.light,
        key_up,
        batch_count,
        channel,
    )
    module, library = load_ctcsound_module(), default_library()
    buses = {b.id: np.zeros((2, STEPS, BLOCK)) for b in plan.buses}
    native = np.zeros((2, BATCH, 2))
    pcm = np.zeros(native.shape, dtype=np.float32)
    if capture is None:
        capture = np.empty((batch_count, BATCH, 2))
    pcm_hash = hashlib.sha256()
    times = []
    with ExitStack() as stack:
        stack.callback(os.sched_setaffinity, 0, os.sched_getaffinity(0))
        os.sched_setaffinity(0, {cpus[0]})
        programs = compiled.programs
        if args.mode == "combined" or not programs:
            meters = tuple(m for s in plan.graph.stages for m in s.meters)
            programs = [
                SimpleNamespace(
                    id="downstream", csd=compiled.canonical.csd, inputs=(), outputs=(), meters=meters, owns_output=True
                )
            ]

        def build(program):
            return start_loop(stack, module, library, program, plan.graph.engine, buses, native, pcm)

        workers = voice_workers = None
        initial, weights = [], []
        voice_cpu = None
        branch_cpus = cpus
        names = [p.id for p in programs if p.id != "downstream"]
        chosen = [name for name, kernel in kernels.items() if kernel.channel == channel]
        if names and args.mode in ("adaptive", "adaptive-cold", *VOICE_MODES):
            initial, weights = startup_groups(plan, names, len(cpus))
            if args.mode == "adaptive-cold":
                initial = [list(range(len(names)))]
            elif args.mode in VOICE_MODES and len(cpus) > len(initial) and len(chosen) == 1:
                branch_cpus, voice_cpu = cpus[:-1], cpus[-1]
        loops = {}
        for p in programs:
            if voice_cpu is not None and p.id == chosen[0]:
                voice_workers = VoiceWorkers(
                    stack,
                    p,
                    build,
                    STEPS,
                    BLOCK,
                    BUDGET_NS,
                    voice_cpu if args.mode != "adaptive-voices-serial" else None,
                )
                if args.mode == "parallel-voices":
                    voice_workers.stats.update(activation_batch=0, trigger="parallel qualification control")
                loops[p.id] = voice_workers
            else:
                loops[p.id] = build(p)[0]
        upstream = [(name, loops[name]) for name in names]
        if initial:
            workers = AdaptiveWorkers(stack, branch_cpus, upstream, STEPS, BUDGET_NS, initial)
        trace_batches = workers and getattr(args, "trace", False)
        if trace_batches:
            result["trace_branches"] = [name for name, _ in upstream]
            result["batch_trace_ns"] = []
        release_buses = [
            buses[bus] for p in programs if long_trial and owners.get(p.id) == [channel] for bus, _ in p.outputs
        ]
        for batch in range(batch_count):
            slot, events = batch % 2, batches.get(batch)
            # Browser-generated MIDI arrives between pulls. Seal it into the first
            # control block still available, preserving receipt order for replay.
            if live_messages is not None and batch in live_messages:
                events = list(events or [BlockInputs()] * STEPS)
                events[0] = BlockInputs(midi=events[0].midi + tuple(live_messages[batch]))
            trace = {} if trace_batches else None
            if trace_batches:
                cpu_start = time.thread_time_ns()
            start = time.perf_counter_ns()
            if workers:
                costs = workers.render(slot, events, trace=trace)
            else:
                for _, loop in upstream:
                    loop.render(slot, STEPS, events)
            mix_start = time.perf_counter_ns()
            if trace_batches:
                mix_cpu_start = time.thread_time_ns()
            loops["downstream"].render(slot, STEPS, events)
            end = time.perf_counter_ns()
            if trace_batches:
                mix_cpu = time.thread_time_ns() - mix_cpu_start
            if workers and batch + 1 < batch_count:
                workers.observe(batch, end - start, costs, end - mix_start)
            finish = time.perf_counter_ns()
            times.append(finish - start)
            if trace_batches:
                trace.update(
                    start=start,
                    mix_start=mix_start,
                    mix_end=end,
                    finish=finish,
                    mix_cpu=mix_cpu,
                    coordinator_cpu=time.thread_time_ns() - cpu_start,
                )
                result["batch_trace_ns"].append(trace)
            if release_buses and batch * BATCH >= key_up:
                for bus in release_buses:
                    nonzero = np.flatnonzero(bus[slot])
                    if nonzero.size:
                        result["last_keyboard_sample"] = max(
                            result.get("last_keyboard_sample", 0), batch * BATCH + int(nonzero[-1])
                        )
            capture[batch] = native[slot]
            pcm_hash.update(pcm[slot])
            yield pcm[slot]
    if not np.isfinite(capture).all() or not np.any(capture):
        raise ValueError("Nonfinite or silent output")
    if hashlib.sha256(capture.astype(np.float32)).digest() != pcm_hash.digest():
        raise ValueError("Delivered PCM differs from the native render converted to float32")
    if args.reference:
        # The baseline is written once in a fresh results directory.
        if args.write_reference:
            with args.reference.open("xb") as f:
                np.save(f, capture)
        else:
            reference = np.load(args.reference, mmap_mode="r")
            np.testing.assert_array_equal(capture.view("uint64"), reference.view("uint64"))
    result.update(
        mode=args.mode,
        keys=args.keys,
        light=args.light,
        cpus=cpus,
        branch_channels=owners,
        canonical_fallback=not bool(compiled.programs),
        verified_voice_channels={k.channel: k.kind for k in kernels.values()},
        promotions=workers.promotions if workers else [],
        overlap_batches=workers.overlaps if workers else 0,
        initial_groups=[[upstream[i][0] for i in group] for group in initial],
        startup_weights={name: weight for (name, _), weight in zip(upstream, weights)},
        active_lanes=(len(workers.groups) if workers else 1)
        + int(voice_workers is not None and voice_workers.stats["activation_batch"] is not None),
        voice_workers=voice_workers.stats if voice_workers else None,
        native_sha256=hashlib.sha256(capture).hexdigest(),
        pcm_sha256=pcm_hash.hexdigest(),
        batch_ns=times,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("performance", type=Path)
    parser.add_argument("events", type=Path)
    parser.add_argument("mode", choices=("prepare", *RENDER_MODES))
    parser.add_argument(
        "--long-trial", action="store_true", help="Repeat four arrangement phrases and render the complete release"
    )
    parser.add_argument("--keys", type=int, choices=(4, 8), default=4)
    parser.add_argument(
        "--max-workers",
        type=int,
        default=MAX_RENDER_LANES,
        help="Total rendering lanes including main, capped by effective CPUs and 12",
    )
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--write-reference", action="store_true")
    parser.add_argument("--channel", type=int, choices=range(1, 17), default=6)
    parser.add_argument("--light", action="store_true", help="Eight seconds idle followed by one held keyboard note")
    parser.add_argument("--omit-held", action="store_true", help="Canonical counterfactual for the handoff check")
    args = parser.parse_args()
    if args.mode == "prepare":
        capture_arrangement(args.performance, args.events)
    else:
        if args.write_reference and (args.reference is None or args.mode != "combined"):
            parser.error("--write-reference requires combined mode and --reference")
        if args.max_workers < 1:
            parser.error("--max-workers must be positive")
        result = {}
        for _ in render_batches(args, result):
            pass
        print(json.dumps(result))
