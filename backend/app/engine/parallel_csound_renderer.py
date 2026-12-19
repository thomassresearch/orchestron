"""Internal execution coordinator used by the opt-in session renderer.

Only an explicit caller can start it with a validated coarse compilation. The
default factory returns CsoundWorker. The T06 facade owns live operations and
next-start fallback; T07 owns admission and performance selection.
"""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
import multiprocessing
from pathlib import Path
from multiprocessing.connection import wait
import selectors
import threading
import time
from typing import Callable

import numpy as np
from pydantic import Field

from backend.app.services import compiler_singer as singer
from backend.app.engine.browser_audio_pcm import StreamingStereoResampler
from backend.app.engine.csound_process import run_csound_process
from backend.app.engine.realtime_renderer import EngineRenderResult
from backend.app.engine.sample_voices import parse_bindings
from backend.app.engine.voice_workers import VoiceBankCounters
from backend.app.engine.render_capacity import MAX_RENDER_LANES
from backend.app.engine.render_block_codec import SteadyBlockCodec, encode_midi
from backend.app.engine.render_cpu_placement import PROCESS_RENDER_CPU_PLACEMENT
from backend.app.engine.render_notification import completion_notification
from backend.app.engine.render_ipc import (
    FINAL_BUS, FINAL_PCM_BUS, FINAL_F32_MODE_BUS, MESSAGE, MailboxCapacityError, SharedArena,
    build_layout, coordination_blocks, expected_done, slots_for, validate_envelope,
)
from backend.app.models.render_protocol import (
    Contract, ControlWrite, EngineFormat, Error, Init, MidiDelivery, Ready, Render, RenderBatch, RendererPolicy, SampleDeliveries, Stop,
)
from backend.app.services.compiler_partitioned import validate_realtime_partition_compilation

MAX_REQUEST_FRAMES = 192_000


class PartitionRuntimeError(RuntimeError):
    """The epoch is unusable; the caller must discard this entire PCM request."""


class PartitionCancelled(PartitionRuntimeError):
    pass


class BlockInputs(Contract):
    """Already drained/gated parent events; callbacks execute once before sealing."""
    samples: SampleDeliveries = ()
    midi: tuple[MidiDelivery, ...] = Field(default=(), max_length=16384)
    controls: tuple[ControlWrite, ...] = Field(default=(), max_length=16384)
    control_revision: int = Field(default=0, ge=0)


@dataclass
class _Child:
    process: object
    command_ready: object
    reply_ready: object
    regions: object
    identity: dict
    codec: SteadyBlockCodec
    busy: bool = False


class PartitionRenderCoordinator:
    """One render owner, one sealed batch, and an all-predecessor completion barrier.

    prepare_block(index, S) is a trusted, nonblocking parent callback. It must not
    recursively call lifecycle/render methods. No callback is sent to a child.
    Cancellation cannot forcibly interrupt arbitrary Python code in that callback.
    """
    def __init__(self, *, policy=None, _worker_target=run_csound_process):
        self.policy = policy or RendererPolicy()
        self._target = _worker_target
        self._context = multiprocessing.get_context("spawn")
        self._operation = threading.Lock()
        self._state = threading.Lock()
        self._cancel = threading.Event()
        self._external_cancel = None
        self._stop_serial = 0
        self._stoppers = 0
        self._children = {}
        self._voice_counters = {}
        self._worker_cpus = ()
        self._dependency_fences = {}
        self._death_poll = None
        self._arena = None
        self._layout = None
        self._running = False
        self.epoch = 0
        self.committed_sample = self.sealed_sample = self.published_sample = 0
        self._sequence = self._revision = 0
        self._preparing_sample = None
        self.singer_bus = None
        self._batch_blocks = 1
        self._meter_frames = []
        self._next_meter_sample = 0
        self.last_meters = {}
        self._pcm_views = self._mode_views = self._meter_views = ()

    @property
    def is_running(self):
        return self._running and not self._cancel.is_set()

    @property
    def render_sample_cursor(self):
        # Incoming events cannot enter an already drained block. During parent
        # preparation callbacks this is the original k-block's exact boundary;
        # once sealed, new arrivals target the next unsealed interval.
        return self._preparing_sample if self._preparing_sample is not None else max(self.committed_sample, self.sealed_sample)

    @property
    def coordination_frames(self):
        return self._batch_blocks * self._format.ksmps

    @property
    def process_ids(self):
        """Internal diagnostics, never a public session response."""
        return tuple(child.process.pid for child in self._children.values())

    @property
    def worker_count(self):
        return len(self._children)

    @property
    def shared_memory_name(self):
        return self._arena.name if self._arena is not None else None

    def _check(self, deadline):
        if self._cancel.is_set() or (self._external_cancel is not None and self._external_cancel.is_set()):
            raise PartitionCancelled("Partition operation cancelled.")
        if time.monotonic() >= deadline:
            raise PartitionRuntimeError("Partition operation timed out.")

    def _send(self, child, message, data=None):
        if child.busy or child.reply_ready.acquire(False):
            raise PartitionRuntimeError("Duplicate/unsolicited partition completion.")
        self._arena.send(child.regions.command, data or self._arena.encode(message, child.regions.command))
        child.busy = True
        child.command_ready.release()

    def _check_quiescent(self):
        if self._death_poll.select(0):
            raise PartitionRuntimeError("Partition exited outside its completion barrier.")
        for child in self._children.values():
            if child.busy or child.reply_ready.acquire(False):
                raise PartitionRuntimeError("Duplicate/unsolicited partition completion.")
        if any(fence.acquire(False) for fence in self._dependency_fences.values()):
            raise PartitionRuntimeError("Duplicate/unconsumed dependency publication.")

    def _receive_completion(self, child, wanted):
        received = self._arena.receive_bytes(child.regions.reply)
        if not isinstance(wanted, bytes) or received.startswith(b"{"):
            received = MESSAGE.validate_json(received)
            validate_envelope(received, child.identity)
            if isinstance(received, Error):
                raise PartitionRuntimeError(f"Partition {child.identity['partition_id']} {received.code}: {received.detail}")
        return received

    def _collect(self, expected, deadline):
        pending = dict(expected)
        while pending:
            self._check(deadline)
            for identity, wanted in tuple(pending.items()):
                self._check(deadline)
                child = self._children[identity]
                if child.reply_ready.acquire(timeout=min(.005, max(0, deadline - time.monotonic()))):
                    received = self._receive_completion(child, wanted)
                    if received != wanted:
                        raise PartitionRuntimeError("Partition completion does not match sealed interval/artifact.")
                    child.busy = False
                    del pending[identity]
                # Successful completion is checked against all process sentinels
                # at the global barrier. On a missing reply, detect death promptly
                # without one waitpid syscall per child on every successful block.
                elif self._death_poll.select(0):
                    # A different pending child may have published its failure
                    # and exited while we waited on this child's reply. Drain
                    # published replies before replacing that error with death.
                    for pending_identity, pending_wanted in pending.items():
                        pending_child = self._children[pending_identity]
                        if pending_child.reply_ready.acquire(False):
                            self._receive_completion(pending_child, pending_wanted)
                    raise PartitionRuntimeError("A partition exited unexpectedly.")

    @contextmanager
    def _start_ownership(self):
        # Start cannot wait indefinitely behind an arbitrary parent callback,
        # including one whose cancellation has already timed out.
        if not self._operation.acquire(blocking=False):
            raise PartitionRuntimeError("A partition operation still owns the renderer; Stop must finish before Start.")
        try:
            yield
        finally:
            self._operation.release()

    @property
    def voice_cpu_assignments(self):
        return tuple((tid, c.helper_cpu) for c in self._voice_counters.values() if (tid := c.helper_tid))

    @property
    def voice_bank_status(self):
        return {channel: {"activation_sample": counters.activation_sample or None,
                          "release_sample": counters.release_sample or None,
                          "overlap_batches": counters.overlap_batches}
                for channel, counters in self._voice_counters.items()}

    def start(self, compilation, plan, *, cancel_event=None, sample_asset_dir=None, voice_helpers=0):
        with self._state:
            if self._stoppers:
                raise PartitionCancelled("Start cancelled by concurrent Stop.")
            serial = self._stop_serial
        with self._start_ownership():
            with self._state:
                if self._stoppers or serial != self._stop_serial:
                    raise PartitionCancelled("Start cancelled by concurrent Stop.")
                if self._running or self._children or self._arena is not None:
                    raise PartitionRuntimeError("Stop and reap the previous partition epoch before starting.")
                self._cancel = threading.Event()
                self._external_cancel = cancel_event
                self.epoch += 1
                self.committed_sample = self.sealed_sample = self.published_sample = 0
                self._sequence = self._revision = self._next_meter_sample = 0
                self._meter_frames.clear()
                self._float32_mode = None
                self._resampler = StreamingStereoResampler()
                self.last_meters = {}
            deadline = time.monotonic() + self.policy.startup_timeout_seconds
            try:
                self._check(deadline)
                validate_realtime_partition_compilation(compilation, plan)
                if not compilation.programs or plan.layout != "coarse":
                    raise ValueError("Explicit partition execution requires a coarse compilation.")
                if len(compilation.programs) > self.policy.max_workers or plan.graph.engine.channels != 2:
                    raise ValueError("Unsupported partition worker count or output format.")
                soundfont_stages = set()
                for resource in plan.graph.resources:
                    if resource.resource.startswith("soundfont:"):
                        filename = resource.resource.removeprefix("soundfont:")
                        if not sample_asset_dir or not (Path(sample_asset_dir) / filename).is_file():
                            raise ValueError("SoundFont asset unavailable at partition startup.")
                        soundfont_stages.add(resource.stage)
                workers = len(compilation.programs)
                certified = [p for p in compilation.programs if p.voice_kernel is not None]
                if not 0 <= voice_helpers <= min(len(certified), min(MAX_RENDER_LANES, self.policy.max_workers) - workers):
                    raise ValueError("Voice helper count exceeds partition or CPU capacity.")
                cpus = PROCESS_RENDER_CPU_PLACEMENT.acquire(self, workers + voice_helpers)
                self._worker_cpus = cpus[:workers]
                helper_slots = tuple((cpu, self._context.Semaphore(1)) for cpu in cpus[workers:])
                self._voice_counters = {p.voice_kernel.channel: self._context.RawValue(VoiceBankCounters)
                                        for p in certified if helper_slots}
                self._plan, self._compilation = plan, compilation
                self.singer_bus = None
                self._sample_channels = {p.id: frozenset(parse_bindings(p.csd) | singer.bindings(p.csd)) for p in compilation.programs}
                self._all_sample_channels = frozenset().union(*self._sample_channels.values())
                if (len(self._all_sample_channels) != sum(map(len, self._sample_channels.values()))
                        or self._all_sample_channels != (parse_bindings(compilation.canonical.csd) | singer.bindings(compilation.canonical.csd)).keys()):
                    raise ValueError("Each Sample Player channel must have exactly one worker.")
                self._render_programs = tuple((p,
                    tuple(b for b, _ in (*p.inputs, *p.outputs)) + ((FINAL_BUS, FINAL_PCM_BUS, FINAL_F32_MODE_BUS) if p.owns_output else ()),
                    frozenset(p.controls)) for p in compilation.programs)
                self._all_controls = frozenset(name for p in compilation.programs for name in p.controls)
                # Dependency topology cannot change within an epoch. Compute the
                # exact same predecessor waves once, without a per-block graph walk.
                completed, waves = set(), []
                while len(completed) < len(plan.partitions):
                    wave = tuple(p.id for p in plan.partitions if p.id not in completed
                                 and all(pred in completed for pred in p.predecessors))
                    if not wave:
                        raise PartitionRuntimeError("Partition dependency barrier cannot advance.")
                    waves.append(wave)
                    completed.update(wave)
                self._waves = tuple(waves)
                self._dependency_fences = {(pred, p.id): self._context.Semaphore(0)
                                           for p in plan.partitions for pred in p.predecessors}
                self._death_poll = selectors.DefaultSelector()
                self._format = EngineFormat(sample_rate=plan.graph.engine.sample_rate, ksmps=plan.graph.engine.ksmps,
                    zero_dbfs=plan.graph.engine.zero_dbfs, native_sample_type="float64" if plan.sample_bytes == 8 else "float32")
                self._layout = build_layout(compilation, plan, self.epoch,
                    limit=min(self.policy.max_shared_memory_bytes, plan.shared_audio_limit),
                    coordination_frames=self.policy.coordination_frames)
                self._batch_blocks = coordination_blocks(self._format.ksmps, self.policy.coordination_frames)
                self._arena = SharedArena(size=self._layout.size)
                for identity, regions in self._layout.workers.items():
                    self._arena.write(regions.bootstrap, self._layout.bootstraps[identity])
                # Allocate/reuse views before rendering, including the final stereo output.
                for region in (*self._layout.audio.values(), *(r.meters for r in self._layout.workers.values())):
                    for slot in (0, 1):
                        self._arena.audio(region, slot)
                self._pcm_views = tuple(self._arena.audio(self._layout.audio[FINAL_PCM_BUS], slot) for slot in (0, 1))
                self._mode_views = tuple(self._arena.audio(self._layout.audio[FINAL_F32_MODE_BUS], slot) for slot in (0, 1))
                self._meter_views = tuple(tuple((p.meters, self._arena.audio(self._layout.workers[p.id].meters, slot)
                                                .reshape(self._batch_blocks, len(p.meters)))
                                               for p in compilation.programs) for slot in (0, 1))
                ready = {}
                for program, cpu in zip(compilation.programs, self._worker_cpus, strict=True):
                    self._check(deadline)
                    regions = self._layout.workers[program.id]
                    command, reply = self._context.Semaphore(0), completion_notification(self._context)
                    envelope = dict(protocol_version=1, epoch=self.epoch, partition_id=program.id, plan_hash=plan.plan_hash)
                    process = self._context.Process(target=self._target, name=f"csound-{program.id}", daemon=True,
                        args=(self._arena.name, self._arena.size, regions.bootstrap, regions.bootstrap_hash, command, reply),
                        kwargs={"cpu_affinity": cpu,
                                **({"voice_options": (helper_slots, self._voice_counters)}
                                   if helper_slots and program.voice_kernel else {}),
                                **({"sample_asset_dir": sample_asset_dir} if parse_bindings(program.csd)
                                   or soundfont_stages.intersection(program.stages) else {}),
                                "predecessor_ready": tuple(fence for (pred, target), fence in self._dependency_fences.items()
                                                           if target == program.id),
                                "successor_ready": tuple(fence for (source, target), fence in self._dependency_fences.items()
                                                         if source == program.id)})
                    child = _Child(process, command, reply, regions, envelope, SteadyBlockCodec(regions.bootstrap_hash))
                    self._children[program.id] = child
                    process.start()
                    self._death_poll.register(process.sentinel, selectors.EVENT_READ)
                    init = Init(**envelope, artifact_hash=compilation.artifact_hash, engine=self._format)
                    self._send(child, init)
                    ready[program.id] = Ready(**envelope, artifact_hash=compilation.artifact_hash, engine=self._format)
                self._collect(ready, deadline)
                self._check_quiescent()
                with self._state:
                    self._check(deadline)
                    self._running = True
            except BaseException:
                self._invalidate_and_cleanup()
                raise

    def _descriptors(self, sample, inputs):
        descriptors = {}
        # Empty and MIDI-only batches have identical deliveries for every
        # partition. Encode once, then bind each header to its own bootstrap.
        if not any(entry.controls or entry.samples for entry in inputs):
            revision = inputs[-1].control_revision
            midi = any(entry.midi for entry in inputs)
            if not midi or revision == self._revision:
                payload = encode_midi(inputs, sample, self._format.ksmps) if midi else None
                for key, child in self._children.items():
                    codec = child.codec
                    if payload is None:
                        encoded = codec.render(self._sequence, sample, revision, len(inputs))
                    else:
                        encoded = codec.render_midi(self._sequence, sample, revision, len(inputs), payload)
                        self._arena.check_capacity(encoded, child.regions.command)
                    descriptors[key] = (None, encoded, codec.done(encoded))
                return descriptors
        for program, buses, subscribed in self._render_programs:
            child = self._children[program.id]
            channels = self._sample_channels[program.id]
            deliveries = tuple((entry, tuple(c for c in entry.controls if c.channel in subscribed),
                                tuple(e for e in entry.samples if e.channel in channels) if entry.samples else ())
                               for entry in inputs)
            if not any(entry.midi or controls or samples for entry, controls, samples in deliveries):
                encoded = child.codec.render(self._sequence, sample, inputs[-1].control_revision, len(inputs))
                descriptors[program.id] = (None, encoded, child.codec.done(encoded))
                continue
            slots = slots_for(buses, self._sequence)
            blocks = tuple(Render(**child.identity, sequence=self._sequence,
                sample_start=sample + index * self._format.ksmps, frame_count=self._format.ksmps,
                control_revision=entry.control_revision, slots=slots, midi=entry.midi, controls=controls, samples=samples)
                for index, (entry, controls, samples) in enumerate(deliveries))
            message = blocks[0] if len(blocks) == 1 else RenderBatch(**child.identity,
                sequence=self._sequence, sample_start=sample, frame_count=len(blocks) * self._format.ksmps,
                control_revision=inputs[-1].control_revision, slots=slots, blocks=blocks)
            descriptors[program.id] = (message, self._arena.encode(message, child.regions.command), expected_done(message))
        return descriptors

    def _render_prepared(self, inputs, pcm, request_start, deadline, offset=0):
        sample, count = self.committed_sample, len(inputs)
        while True:
            try:
                descriptors = self._descriptors(sample, inputs[:count])
                break
            except MailboxCapacityError:
                if count == 1:
                    raise
                # A valid dense k-block must not fail just because its neighbours
                # share this batch. Split before dispatch; never truncate events.
                count = max(1, count // 2)
        self._check(deadline)
        self._check_quiescent()
        if self.singer_bus is not None:
            self.singer_bus.publish(self._arena, self._layout, self._sequence % 2, offset, count)
        self.sealed_sample = sample + count * self._format.ksmps
        expected = {}
        for wave in self._waves:
            for partition_id in wave:
                message, encoded, completion = descriptors[partition_id]
                self._send(self._children[partition_id], message, encoded)
                expected[partition_id] = completion
        self._collect(expected, deadline)
        self._check(deadline)
        self._check_quiescent()
        slot = self._sequence % 2
        output = self._pcm_views[slot][:count * self._format.ksmps]
        mode = float(self._mode_views[slot][0])
        if mode not in (0., 1., 2., 3.) or (self._float32_mode is not None and mode != self._float32_mode):
            raise PartitionRuntimeError("Invalid/changed native float32 conversion mode.")
        self._float32_mode = int(mode)
        # Validate every k-period before committing. Materialize Python meter
        # dictionaries only for subscribed timestamps and the last snapshot.
        views = self._meter_views[slot]
        if not np.isfinite(output).all() or any(
            not np.isfinite(values[:count]).all() for names, values in views if names
        ):
            raise PartitionRuntimeError("Partition output contains nonfinite audio/meters.")
        pcm[sample - request_start:self.sealed_sample - request_start] = output
        with self._state:
            self._check(deadline)
            for index in range(count):
                boundary = sample + (index + 1) * self._format.ksmps
                if boundary < self._next_meter_sample and index != count - 1:
                    continue
                self.last_meters = {name: float(value) for names, values in views
                                    for name, value in zip(names, values[index], strict=True)}
                if boundary >= self._next_meter_sample:
                    self._meter_frames.append({"engineSample": boundary, "channels": self.last_meters})
                    self._meter_frames = self._meter_frames[-32:]
                    self._next_meter_sample = boundary + max(1, self._format.sample_rate // 15)
            self.committed_sample = self.sealed_sample
            self._revision = inputs[count - 1].control_revision
            self._sequence += 1
        return count

    def render_blocks(self, *, block_count, target_sample_rate, prepare_block: Callable | None = None):
        if (type(block_count) is not int or block_count < 1 or type(target_sample_rate) is not int
                or not 8000 <= target_sample_rate <= 192000):
            raise ValueError("Invalid partition render request size/rate.")
        epoch = self.epoch
        with self._operation:
            if not self.is_running or epoch != self.epoch:
                raise PartitionCancelled("Partition epoch is not running.")
            frames = block_count * self._format.ksmps
            if frames > MAX_REQUEST_FRAMES:
                raise ValueError("Partition render request exceeds frame capacity.")
            start = self.committed_sample
            pcm = np.empty((frames, 2), dtype=np.float32)
            try:
                for first in range(0, block_count, self._batch_blocks):
                    batch_start, revision = self.committed_sample, self._revision
                    prepared = []
                    for index in range(first, min(block_count, first + self._batch_blocks)):
                        deadline = time.monotonic() + self.policy.render_timeout_seconds
                        self._check(deadline)
                        sample = batch_start + (index - first) * self._format.ksmps
                        self._preparing_sample = sample
                        inputs = prepare_block(index, sample) if prepare_block is not None else BlockInputs(control_revision=revision)
                        if not isinstance(inputs, BlockInputs):
                            raise ValueError("Parent preparation must return BlockInputs.")
                        if inputs.control_revision < revision:
                            raise ValueError("Control revision moved backwards.")
                        if (len({c.channel for c in inputs.controls}) != len(inputs.controls)
                                or any(c.channel not in self._all_controls for c in inputs.controls)):
                            raise ValueError("Unknown or uncoalesced parent control write.")
                        if inputs.samples and any(e.channel not in self._all_sample_channels for e in inputs.samples):
                            raise ValueError("Unknown Sample Player channel.")
                        if self.singer_bus is not None:
                            self.singer_bus.capture(index - first)
                        prepared.append(inputs)
                        revision = inputs.control_revision
                        self._preparing_sample = sample + self._format.ksmps
                    offset = 0
                    while offset < len(prepared):
                        deadline = time.monotonic() + self.policy.render_timeout_seconds
                        offset += self._render_prepared(prepared[offset:], pcm, start, deadline, offset)
                    self._preparing_sample = None
                # Keep the single renderer's order: float32 engine blocks (now
                # converted in the native owner), then one resample per request.
                if target_sample_rate != self._format.sample_rate and self._float32_mode & 2:
                    # The native thread also treats float32 subnormal *inputs*
                    # as zero when widening them for interpolation (DAZ on x86).
                    bits = pcm.view(np.uint32)
                    magnitude = bits & 0x7fffffff
                    bits[(magnitude > 0) & (magnitude < 0x00800000)] &= 0x80000000
                pcm = self._resampler.process(pcm, source_sample_rate=self._format.sample_rate,
                                                   target_sample_rate=target_sample_rate)
                if target_sample_rate != self._format.sample_rate and self._float32_mode & 1:
                    # Interpolation may create new float32 subnormals. Match the
                    # native thread's cast without changing this API thread's FP
                    # environment; integer masks retain the sign of zero.
                    bits = pcm.view(np.uint32)
                    magnitude = bits & 0x7fffffff
                    subnormal = (magnitude > 0) & (magnitude < 0x00800000)
                    bits[subnormal] &= 0x80000000
                result = EngineRenderResult(start, self.committed_sample, self._format.sample_rate, target_sample_rate,
                                           2, block_count, len(pcm), np.asarray(pcm, dtype="<f4").tobytes())
                with self._state:
                    self._check(deadline)
                    self.published_sample = self.committed_sample
                    return result
            except BaseException:
                self._invalidate_and_cleanup()
                raise
            finally:
                self._preparing_sample = None

    def drain_meter_frames(self):
        with self._state:
            frames, self._meter_frames = self._meter_frames, []
            return frames

    def stop(self):
        # Signal before waiting for render ownership, so a native hang or a
        # queued multi-block request cannot defer Stop indefinitely.
        with self._state:
            self._stop_serial += 1
            self._stoppers += 1
            self._cancel.set()
            self._running = False
        try:
            if not self._operation.acquire(timeout=self.policy.stop_timeout_seconds * 2):
                raise PartitionRuntimeError("Parent preparation has not yielded; cleanup remains owned by that operation.")
            try:
                self._invalidate_and_cleanup()
            finally:
                self._operation.release()
        finally:
            with self._state:
                self._stoppers -= 1

    def _invalidate_and_cleanup(self):
        self._running = False
        self._cancel.set()
        self.epoch += 1
        with self._state:
            self._meter_frames.clear()
            self.last_meters = {}
        deadline = time.monotonic() + self.policy.stop_timeout_seconds
        if self._death_poll is not None:
            self._death_poll.close()
            self._death_poll = None
        for child in self._children.values():
            if child.process.pid is not None and child.process.is_alive() and not child.busy:
                stop = Stop(**child.identity)
                self._arena.send(child.regions.command, self._arena.encode(stop, child.regions.command))
                child.command_ready.release()

        def join_until(end):
            alive = [c.process for c in self._children.values() if c.process.pid is not None and c.process.is_alive()]
            while alive and time.monotonic() < end:
                wait([p.sentinel for p in alive], timeout=max(0, end - time.monotonic()))
                alive = [p for p in alive if p.is_alive()]
            return alive

        alive = join_until(deadline - self.policy.stop_timeout_seconds * .5)
        for process in alive:
            process.terminate()
        alive = join_until(deadline - self.policy.stop_timeout_seconds * .25)
        for process in alive:
            process.kill()
        alive = join_until(deadline)
        if alive:
            # Retain handles and arena for a later Stop. Never advertise clean
            # rollback/fallback while an old native owner is still alive.
            raise PartitionRuntimeError("Partition process could not be reaped; epoch remains quarantined.")
        for child in self._children.values():
            if child.process.pid is not None:
                child.process.join(timeout=0)
            child.process.close()
            if hasattr(child.reply_ready, "close"):
                child.reply_ready.close()
        self._children.clear()
        self._dependency_fences.clear()
        self._pcm_views = self._mode_views = self._meter_views = ()
        if self._arena is not None:
            self._arena.close()
            self._arena = None
        self._layout = None
        PROCESS_RENDER_CPU_PLACEMENT.release(self)
        self._voice_counters = {}
        self._worker_cpus = ()
