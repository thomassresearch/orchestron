"""Import-safe spawn target. Each child owns the native instances for one partition."""
from __future__ import annotations

from contextlib import ExitStack
import hashlib
from functools import partial
import json
import multiprocessing
from multiprocessing.connection import wait
import os
import threading
from types import SimpleNamespace

import numpy as np

from backend.app.engine.ctcsound_loader import load_ctcsound_module
from backend.app.engine.sample_voices import LocalSampleCommands
from backend.app.engine.partition_native import NativeCsoundPartition
from backend.app.engine.render_block_codec import MIDI_MAGIC, RENDER_MAGIC, SteadyBlockCodec
from backend.app.engine.render_cpu_placement import apply_worker_cpu
from backend.app.engine.render_ipc import (
    FINAL_BUS, FINAL_PCM_BUS, FINAL_F32_MODE_BUS, MESSAGE, Region, SharedArena, decode_audio, expected_done, validate_envelope, validate_render,
)
from backend.app.models.render_protocol import EngineFormat, Error, Init, Ready, RenderBatch, Stop, Stopped


def native_float32_mode():
    """Report output flushing (bit 0) and input flushing (bit 1) independently.

    x86 DAZ and FTZ are separate flags. In particular, Csound can preserve
    subnormal PCM on narrowing while treating it as zero during interpolation.
    Integer views construct/inspect subnormals without floating-point arithmetic.
    """
    narrowed = np.full(32, 1e-40, dtype=np.float64).astype(np.float32)
    inputs = np.full(32, 0x00010000, dtype=np.uint32).view(np.float32)
    widened = inputs.astype(np.float64)
    return int(not np.any(narrowed.view(np.uint32))) | (int(not np.any(widened.view(np.uint64))) << 1)


def _exit_with_parent():
    # A native call can hang indefinitely. Do not rely on the render loop polling
    # getppid(): the sentinel also detects death while compiling or performing.
    parent = multiprocessing.parent_process()
    if parent is not None:
        wait([parent.sentinel])
        os._exit(1)


def run_csound_process(name, size, bootstrap, digest, command_ready, reply_ready, *, predecessor_ready=(), successor_ready=(), cpu_affinity=None, sample_asset_dir=None, voice_options=None, _batch_factory=None):
    """Small spawn arguments; CSD/metadata live in the pre-provisioned arena.

    No queue feeder threads, callbacks, schedulers or Python service objects cross
    the control channel. Darwin uses a bounded nonblocking wakeup datagram in
    addition to the semaphore publication fence. A watchdog tracks parent
    liveness. Certified voice workers can also use an admitted DSP helper.
    """
    threading.Thread(target=_exit_with_parent, daemon=True, name="csound-parent-watch").start()
    # Native Csound can write directly to file descriptors, bypassing Python's
    # streams. Report bounded errors through the mailbox, never through a pipe
    # whose reader could stop draining during realtime work.
    with open(os.devnull, "wb") as quiet:
        os.dup2(quiet.fileno(), 1)
        os.dup2(quiet.fileno(), 2)
    if _batch_factory is None:
        from backend.app.engine.rust_worker.bridge import default_batch_factory
        _batch_factory = default_batch_factory
    _serve(name, size, bootstrap, digest, command_ready, reply_ready,
           predecessor_ready=predecessor_ready, successor_ready=successor_ready, cpu_affinity=cpu_affinity,
           sample_asset_dir=sample_asset_dir, voice_options=voice_options, _batch_factory=_batch_factory)


def _serve(name, size, bootstrap, digest, command_ready, reply_ready, *, native_factory=None,
           predecessor_ready=(), successor_ready=(), cpu_affinity=None, sample_asset_dir=None, voice_options=None, _batch_factory=None):
    """The injected native factory is only for spawn-based fault/barrier tests."""
    arena = SharedArena(size=size, name=name)
    owners = ExitStack()
    instance = None
    batch_loop = None
    identity = reply = None
    sequence, sample, revision = 0, 0, 0
    phase = "protocol"
    float32_mode = None
    try:
        raw = arena.read(bootstrap)
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError("Partition bootstrap digest mismatch.")
        config = json.loads(raw)
        if len(predecessor_ready) != len(config["predecessors"]) or len(successor_ready) != len(config["successors"]):
            raise ValueError("Dependency barriers do not match provisioned graph.")
        program = SimpleNamespace(**config["program"])
        engine = SimpleNamespace(**config["engine"])
        batch_blocks = config["batch_blocks"]
        identity = dict(protocol_version=1, epoch=config["epoch"], partition_id=program.id,
                        plan_hash=config["plan_hash"])
        command, reply = Region(**config["command"]), Region(**config["reply"])
        audio = {bus: decode_audio(value) for bus, value in config["audio"].items()}
        meters = decode_audio(config["meters"])
        # Pre-create all native-width views; none points into a Csound instance.
        for region in (*audio.values(), meters):
            for slot in (0, 1):
                arena.audio(region, slot)
        native_format = EngineFormat(sample_rate=engine.sample_rate, ksmps=engine.ksmps,
            zero_dbfs=engine.zero_dbfs, native_sample_type="float64" if config["sample_bytes"] == 8 else "float32")
        command_ready.acquire()
        message = arena.receive(command)
        validate_envelope(message, identity)
        if (not isinstance(message, Init) or message.artifact_hash != config["artifact_hash"]
                or message.engine != native_format):
            raise ValueError("Partition INIT does not match provisioned artifact/engine.")
        phase = "start"
        apply_worker_cpu(cpu_affinity)
        phase = "compile"
        samples = LocalSampleCommands(program.csd, engine.sample_rate, engine.ksmps)
        codec = SteadyBlockCodec(digest)
        # Layout and ownership are immutable for this epoch. Validate/view once,
        # rather than hash AudioRegion dataclasses for each channel every block.
        def block_views(connections):
            return tuple(tuple(tuple((channel, arena.audio(audio[bus], slot)[
                index * engine.ksmps:(index + 1) * engine.ksmps]) for bus, channel in connections)
                for index in range(batch_blocks)) for slot in (0, 1))

        inputs, outputs = block_views(program.inputs), block_views(program.outputs)
        meter_views = tuple(arena.audio(meters, slot).reshape(batch_blocks, len(program.meters)) for slot in (0, 1))
        final_views = tuple(arena.audio(audio[FINAL_BUS], slot) for slot in (0, 1)) if program.owns_output else ()
        pcm_views = tuple(arena.audio(audio[FINAL_PCM_BUS], slot) for slot in (0, 1)) if program.owns_output else ()
        mode_views = tuple(arena.audio(audio[FINAL_F32_MODE_BUS], slot) for slot in (0, 1)) if program.owns_output else ()
        if voice_options:
            from backend.app.engine.voice_workers import VoiceWorkers
            from backend.app.services.compiler_partitioned import RealtimePartitionProgram
            from backend.app.services.compiler_voice_independence import VoiceKernel

            fields = config["program"].copy()
            kernel = VoiceKernel(**fields.pop("voice_kernel"))
            verified = RealtimePartitionProgram(**fields, voice_kernel=kernel)
            module = load_ctcsound_module()

            def build(spec):
                native = NativeCsoundPartition(module, spec.csd, engine, config["sample_bytes"])
                owners.callback(native.close)
                loop = _batch_factory(instance=native, engine=engine, inputs=block_views(spec.inputs),
                    outputs=block_views(spec.outputs), meter_names=spec.meters, samples=samples,
                    meter_views=meter_views if spec.meters else (), final_views=(), pcm_views=(), mode_views=())
                owners.callback(loop.close)
                return loop, native

            helper_slots, counters = voice_options
            batch_loop = VoiceWorkers(owners, verified, build, batch_blocks, engine.ksmps,
                batch_blocks * engine.ksmps * 1e9 / engine.sample_rate, None,
                helper_slots=helper_slots, counters=counters[kernel.channel],
                peers=tuple(c for channel, c in counters.items() if channel != kernel.channel), trace=False)
        else:
            if native_factory is None:
                instance = NativeCsoundPartition(load_ctcsound_module(), program.csd, engine, config["sample_bytes"],
                                                 sample_asset_dir=sample_asset_dir)
            else:
                instance = native_factory(program, engine, config["sample_bytes"])
            owners.callback(instance.close)
            if native_factory is None:
                input_copies = tuple(tuple(tuple(instance.bind_audio_transfer(channel, values, into_csound=True)
                                                for channel, values in block) for block in slot) for slot in inputs)
                output_copies = tuple(tuple(tuple(instance.bind_audio_transfer(channel, values, into_csound=False)
                                                 for channel, values in block) for block in slot) for slot in outputs)
                meter_readers = tuple(instance.bind_meter_reader(channel) for channel in program.meters)
            else:
                input_copies = tuple(tuple(tuple(partial(instance.cs.setAudioChannel, channel, values)
                                                for channel, values in block) for block in slot) for slot in inputs)
                output_copies = tuple(tuple(tuple(partial(instance.cs.audioChannel, channel, values)
                                                 for channel, values in block) for block in slot) for slot in outputs)
                meter_readers = tuple(partial(instance.cs.controlChannel, channel) for channel in program.meters)
            # Normal workers use Rust; diagnostic/fault targets may inject another loop.
            if _batch_factory is not None:
                if native_factory is not None:
                    raise ValueError("Native batch loops require the real native owner.")
                batch_loop = _batch_factory(instance=instance, engine=engine, inputs=inputs, outputs=outputs,
                    meter_views=meter_views, meter_names=program.meters, final_views=final_views,
                    pcm_views=pcm_views, mode_views=mode_views, samples=samples)
                if batch_loop is not None:
                    owners.callback(batch_loop.close)
        ready = Ready(**identity, artifact_hash=config["artifact_hash"], engine=native_format)
        arena.send(reply, arena.encode(ready, reply))
        reply_ready.release()
        while True:
            command_ready.acquire()
            phase = "protocol"
            data = arena.receive_bytes(command)
            if data.startswith(RENDER_MAGIC):
                next_revision, block_count = codec.validate(data, sequence=sequence, sample=sample,
                                                            revision=revision, max_blocks=batch_blocks)
                deliveries = None
                completion = codec.done(data)
            elif data.startswith(MIDI_MAGIC):
                deliveries = codec.decode_midi(data, sequence=sequence, sample=sample, revision=revision,
                                               frames=engine.ksmps, max_blocks=batch_blocks)
                next_revision, block_count = revision, len(deliveries)
                completion = codec.done(data)
            else:
                message = MESSAGE.validate_json(data)
                validate_envelope(message, identity)
                if isinstance(message, Stop):
                    phase = "shutdown"
                    owners.close()
                    arena.send(reply, arena.encode(Stopped(**identity), reply))
                    reply_ready.release()
                    break
                validate_render(message, identity, sequence=sequence, sample=sample, frames=engine.ksmps,
                                revision=revision, buses=tuple(audio), controls=program.controls, max_blocks=batch_blocks)
                next_revision = message.control_revision
                deliveries = message.blocks if isinstance(message, RenderBatch) else (message,)
                block_count = len(deliveries)
                completion = arena.encode(expected_done(message), reply)
            phase = "render"
            # Parent has sealed this batch for every partition. Wait directly on
            # each predecessor's publication fence, without a parent wakeup and
            # redispatch between waves. No next batch is issued until *all* DONEs
            # are validated. Cancellation/error uses bounded parent reaping, and
            # the watchdog still handles parent death even while blocked here.
            for predecessor in predecessor_ready:
                predecessor.acquire()
                if predecessor.acquire(False):
                    raise ValueError("Duplicate dependency publication.")
            slot = sequence % 2
            if batch_loop is not None:
                batch_loop.render(slot, block_count, deliveries)
            else:
                # DEPRECATED: retained for explicit Python rollback and comparison.
                # Native stand-in tests also use this loop. Do not remove yet.
                for block_index in range(block_count):
                    delivery = deliveries[block_index] if deliveries is not None else None
                    midi = [event.message for event in delivery.midi] if delivery else ()
                    controls = [(c.channel, c.value) for c in delivery.controls] if delivery else ()
                    for copy in input_copies[slot][block_index]:
                        copy()
                    if delivery:
                        for event in delivery.samples:
                            channel, fields = samples.resolve(event)
                            instance.cs.setControlChannel(channel, 0 if fields else 1)
                            if fields and instance.cs.scoreEvent("i", fields) != 0:
                                raise RuntimeError("Native sample attack failed.")
                    instance.perform(midi, controls)
                    for copy in output_copies[slot][block_index]:
                        copy()
                    if program.owns_output:
                        span = slice(block_index * engine.ksmps, (block_index + 1) * engine.ksmps)
                        output = (instance.output_buffer if native_factory is None else
                                  np.asarray(instance.cs.spout()).reshape(engine.ksmps, 2))
                        np.copyto(final_views[slot][span], output)
                        del output  # No borrowed native view survives shutdown/reset.
                        # Retain the native thread's float32/subnormal behavior.
                        with np.errstate(over="ignore"):
                            pcm_views[slot][span] = final_views[slot][span]
                        if not np.isfinite(pcm_views[slot][span]).all():
                            raise RuntimeError("Partition output exceeds float32 PCM range.")
                        if float32_mode is None:
                            float32_mode = native_float32_mode()
                        mode_views[slot][0] = float32_mode
                    for index, read_meter in enumerate(meter_readers):
                        value = read_meter()
                        meter_views[slot][block_index, index] = value if native_factory is None else value[0]
                    if (any(not np.isfinite(values).all() for _, values in outputs[slot][block_index])
                            or not np.isfinite(meter_views[slot][block_index]).all()):
                        raise RuntimeError("Native partition produced nonfinite audio/meters.")
            arena.send(reply, completion)
            for successor in successor_ready:
                successor.release()
            # Publish the parent acknowledgement last. Once all acknowledgements
            # arrive, every edge has been both released and consumed, so a
            # leftover edge count is an invalid duplicate, not a late valid write.
            reply_ready.release()
            sequence += 1
            sample += block_count * engine.ksmps
            revision = next_revision
    except BaseException as exc:
        if identity is not None and reply is not None:
            error = Error(**identity, code=getattr(exc, "code", phase), detail=str(exc)[:2048], last_complete_sequence=sequence - 1)
            arena.send(reply, arena.encode(error, reply))
            reply_ready.release()
    finally:
        try:
            owners.close()
        finally:
            arena.close()
