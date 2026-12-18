"""Two persistent Csound voice banks with ordered per-note output and bounded scratch."""

import ctypes
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import os
import re
from statistics import quantiles
import time
from threading import get_native_id

import numpy as np

WINDOW = 24
# Leave room for the serial output owner, dependent mix and IPC. At 48 kHz
# the two banks can already use 3 ms of a 5.33 ms batch before those stages.
HIGH_BANK_FRACTION = 0.55
LOW_LOAD_FRACTION = 0.10
LOAD_WINDOW_SECONDS = 0.25
LOW_LOAD_SECONDS = 2

# Fixed simultaneous scratch capacity. Additional concurrent notes run locally.
SLOTS_PER_BANK = 16
AUDIO_TABLES = (6200, 6201)
OWNER_TABLE = 6202


class VoiceBankCounters(ctypes.Structure):
    """Epoch-owned telemetry. Only the partition thread writes these fields."""

    _fields_ = [(name, ctypes.c_uint64) for name in
                ("activation_sample", "release_sample", "overlap_batches", "helper_cpu", "helper_tid", "waiting_until")]


def _once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"Unsupported verified voice program: expected one {old!r}")
    return text.replace(old, new)


def voice_programs(program, steps, block):
    """Lower a compiler-verified private voice into banks and one ordered output owner."""
    kernel = program.voice_kernel
    if kernel is None:
        raise ValueError("Voice banks require a compiler-verified MIDI partition")
    csd = program.csd
    header = f"instr {kernel.instrument}\n"
    before, note = csd.split(header)
    body, after = note.split("\nendin", 1)
    dx7 = kernel.kind == "dx7"
    if dx7:
        call = re.search(r"^ (\w+), (\w+) fm_dx7 .+$", body, re.M)
        if not call or body.count(" fm_dx7 ") != 1:
            raise ValueError("Expected one compiler-lowered DX7 call")
        audio, done = call.group(1, 2)
        bank_body = body[: call.end()]
        stride = block + 2
    else:
        first_port, first_signal = kernel.outlets[0]
        bank_body = body[: body.index(f" outleta {first_port}, {first_signal}")]
        stride = block * len(kernel.outlets)
    row_size = stride * steps
    slots = 2 * SLOTS_PER_BANK
    table_size = SLOTS_PER_BANK * row_size
    # All three instances receive the same MIDI and begin each batch with the
    # allocator's ownership map. A negative generation is retired but reserved
    # until all readers finish this batch. Zero is available for a new start.
    ticket = f""" giBenchNext += 1
 iGeneration = giBenchNext
 iBank = (iGeneration - 1) % 2
 iSlot = iBank
 while iSlot < {slots} do
  iOwner table iSlot, giBenchOwners
  if iOwner == 0 igoto CLAIM_ROW
  iSlot += 2
 od
 igoto ROW_READY
 CLAIM_ROW:
 tableiw iGeneration, iSlot, giBenchOwners
 ROW_READY:
 iLocal = (iSlot >= {slots} ? 1 : 0)
 kLocal init iLocal
 iRow = int(iSlot / 2) * {row_size}
 giBenchRow = iRow
 iTable = {AUDIO_TABLES[0]} + iBank
"""
    index = f""" kClock timek
 kBase = iRow + ((kClock - 1) % {steps}) * {stride}
 aPos phasor sr / ksmps
 aIndex = kBase + aPos * ksmps
"""

    def make(bank):
        tables = AUDIO_TABLES if bank is None else (AUDIO_TABLES[bank],)
        globals_ = (
            "giBenchNext init 0\ngiBenchRow init 0\n"
            + "".join(f"giBench{t} ftgen {t}, 0, -{table_size}, -2, 0\n" for t in tables)
            + f"giBenchOwners ftgen {OWNER_TABLE}, 0, -{slots}, -2, 0\n"
        )
        prefix = before
        if bank is None and not dx7:
            # The init pass sets the same xtratim/envelope lifetime on the
            # proxy. Only the owning bank executes the private DSP at k-rate.
            loads, local, publish = [], [], []
            for n, (name, signal) in enumerate(kernel.outlets):
                out = f"aBenchOut{n}"
                loads.append(f" {out} table aIndex + {n * block}, iTable")
                local.append(f" {out} = {signal}")
                publish.append(f" outleta {name}, {out}")
            part = "\n".join(
                [
                    ticket,
                    " if kLocal == 0 kgoto BANK_READ",
                    bank_body,
                    " if iLocal == 0 igoto BANK_READ",
                    *local,
                    " igoto OUTPUT_READY",
                    " kgoto OUTPUT_READY",
                    " BANK_READ:",
                    index,
                    *loads,
                    " tablew k(iGeneration), k(iSlot), giBenchOwners",
                    " OUTPUT_READY:",
                    *publish,
                ]
            )
            return replace(program, voice_kernel=None, csd=prefix + globals_ + header + part + "\nendin" + after)
        if bank is None:
            proxy = (
                f" iExtra table iRow + {block + 1}, iTable\n xtratim iExtra\n"
                + index
                + f" {audio} table aIndex, iTable\n {done} table kBase + {block}, iTable"
            )
            # Exhausting simultaneous scratch capacity only affects placement.
            # The overflow voice uses the original FM call for its entire life.
            part = _once(
                body,
                call[0],
                " if kLocal == 1 kgoto LOCAL_FM\n if iLocal == 1 igoto LOCAL_FM\n"
                + proxy
                + "\n igoto FM_READY\n kgoto FM_READY\n LOCAL_FM:\n"
                + call[0]
                + "\n FM_READY:",
            )
            part = _once(
                part,
                " if k_vcs_dx7_stop == 1 then",
                " kLastRow lastcycle\n"
                " if kLocal == 0 && (k_vcs_dx7_stop == 1 || kLastRow == 1) then\n"
                "  kCurrent table iSlot, giBenchOwners\n"
                "  if kCurrent == iGeneration then\n"
                "   tablew -k(iGeneration), k(iSlot), giBenchOwners\n  endif\n endif\n"
                " if k_vcs_dx7_stop == 1 then",
            )
            return replace(
                program, voice_kernel=None, csd=prefix + globals_ + header + ticket + part + "\nendin" + after
            )
        # Keep the native note start, release envelope and phase initialization.
        # Publish the UDO's actual xtratim before its corresponding proxy initializes.
        if dx7:
            prefix = _once(
                prefix,
                "xtratim iDuration + 1/kr",
                f"xtratim iDuration + 1/kr\n tableiw iDuration + 1/kr, giBenchRow + {block + 1}, {AUDIO_TABLES[bank]}",
            )
            prefix = _once(prefix, "opcode vcs_dx7_voice,", globals_ + "opcode vcs_dx7_voice,")
        else:
            prefix += globals_
        prefix = re.sub(r"^(?:connect |alwayson ).*\n", "", prefix, flags=re.M)
        # Keep the compiler's full DX7 pool in each bank. Attacks overlap
        # retiring voices and can use all 16 rows before the next reclaim.
        # Admission already charges the full reserve for each native owner.
        # Initialize the performance-pass skip before bypassing note init on the
        # other bank. Both passes must avoid the untouched UDO instance.
        stores = (
            f" tablew {audio}, aIndex, iTable\n tablew {done}, kBase + {block}, iTable\n"
            if dx7
            else "".join(
                f" tablew {signal}, aIndex + {n * block}, iTable\n" for n, (_, signal) in enumerate(kernel.outlets)
            )
        )
        part = (
            ticket
            + f" kSkip init (iBank != {bank} || iLocal == 1 ? 1 : 0)\n if kSkip == 1 kgoto BANK_END\n if iBank != {bank} || iLocal == 1 igoto BANK_END\n"
            # Release the retired native instance too, returning its nested UDOs
            # to Csound's pool before future attacks. Fractional p1 targets only
            # this instance, as in the original DX7 allocator.
            + """ kOwner table iSlot, giBenchOwners
 if kOwner != iGeneration then
  reinit BANK_RECLAIM
  turnoff2 p1, 4, 0
  kgoto BANK_END
 endif
"""
            + bank_body
            + "\n"
            + index
            + stores
            + """ igoto BANK_END
 kgoto BANK_END
 BANK_RECLAIM:
 p1 = int(p1)+0.5
 rireturn
 BANK_END:
endin
"""
        )
        suffix = after[after.index("</CsInstruments>") :]
        return replace(program, voice_kernel=None, csd=prefix + header + part + suffix, outputs=(), meters=())

    return make(None), [make(0), make(1)], table_size


def _table(instance, number, length):
    pointer = ctypes.POINTER(ctypes.c_double)()
    get = instance._library.csoundGetTable
    get.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.POINTER(ctypes.c_double)), ctypes.c_int]
    get.restype = ctypes.c_int
    if get(instance.cs.cs, ctypes.byref(pointer), number) != length or not pointer:
        raise ValueError(f"Cannot bind DX7 voice table {number}")
    return np.ctypeslib.as_array(pointer, shape=(length,))


def _pin_helper(cpu):
    os.sched_setaffinity(0, {cpu})
    return get_native_id()


class VoiceWorkers:
    def __init__(self, stack, program, build, steps, block, budget, extra_cpu, *, helper_slots=(), counters=None,
                 peers=(), trace=True):
        output, programs, size = voice_programs(program, steps, block)
        self.kernel = program.voice_kernel
        self.output, allocator = build(output)
        self.banks = []
        self.tables = []
        for table, spec in zip(AUDIO_TABLES, programs, strict=True):
            loop, instance = build(spec)
            self.banks.append(loop)
            self.tables.append(
                (
                    _table(allocator, table, size),
                    _table(instance, table, size),
                    _table(instance, OWNER_TABLE, 2 * SLOTS_PER_BANK),
                )
            )
        self.owners = _table(allocator, OWNER_TABLE, 2 * SLOTS_PER_BANK)
        self.last_generation = np.zeros_like(self.owners)
        self.executor = None
        if extra_cpu is not None:
            self.executor = stack.enter_context(
                ThreadPoolExecutor(1, initializer=os.sched_setaffinity, initargs=(0, {extra_cpu}))
            )
            if self.executor.submit(os.sched_getaffinity, 0).result() != {extra_cpu}:
                raise RuntimeError("Failed to pin DX7 voice helper")
        self.helper_slots = helper_slots
        if helper_slots:
            self.executor = stack.enter_context(ThreadPoolExecutor(1, thread_name_prefix="csound-voice"))
            self.executor.submit(time.thread_time_ns).result()
        self.counters = counters
        self.peers = peers
        self.frames = 0
        self.block = block
        self.steps = steps
        self.observed_steps = self.elapsed_ns = self.first_ns = self.second_ns = 0
        self.trace = trace
        self.budget = budget
        self.permit = None
        sample_rate = steps * block * 1e9 / budget
        self.load_window_frames = max(1, round(sample_rate * LOAD_WINDOW_SECONDS))
        self.release_frames = max(1, round(sample_rate * LOW_LOAD_SECONDS))
        self.window_frames = self.window_cpu_ns = self.low_frames = 0
        self.retry_at_frame = 0
        self.window = deque(maxlen=WINDOW)
        self.high = 0
        self.debt = 0
        self.batch = 0
        self.stats = dict(
            extra_cpu=extra_cpu,
            patch=self.kernel.patch_name,
            channel=self.kernel.channel,
            kernel=self.kernel.kind,
            activation_batch=None,
            overlap_batches=0,
            batches_ns=[],
            phases_ns=[],
            scratch_claims=0,
            reused_rows=0,
            peak_rows=0,
            note_starts=0,
        )

    def _bank(self, bank, slot, steps, events):
        start = time.perf_counter_ns()
        cpu = time.thread_time_ns()
        self.banks[bank].render(slot, steps, events)
        return start, time.perf_counter_ns(), time.thread_time_ns() - cpu

    def render(self, slot, steps, events):
        start = time.perf_counter_ns()
        owner_cpu = time.thread_time_ns() if self.permit is not None else 0
        self.owners[self.owners < 0] = 0
        for _, _, owners in self.tables:
            np.copyto(owners, self.owners)
        split = self.stats["activation_batch"] is not None
        if split:
            future = self.executor.submit(self._bank, 1, slot, steps, events)
            first = self._bank(0, slot, steps, events)
            second = future.result()
        else:
            first = self._bank(0, slot, steps, events)
            second = self._bank(1, slot, steps, events)
        self.stats["overlap_batches"] += max(first[0], second[0]) < min(first[1], second[1])
        joined = time.perf_counter_ns()
        for destination, source, _ in self.tables:
            np.copyto(destination, source)
        barrier = time.perf_counter_ns()
        if self.kernel.kind == "outlets":
            # Reserve existing rows for this entire batch. Each surviving native
            # proxy renews its own row, even for instruments without xtratim.
            np.negative(self.owners, out=self.owners)
        self.output.render(slot, steps, events)
        end = time.perf_counter_ns()
        if self.trace:
            self.stats["batches_ns"].append((first[1] - first[0], second[1] - second[0], end - barrier, end - start))
            self.stats["phases_ns"].append(
                (
                    first[0] - start,
                    second[0] - start,
                    first[2],
                    second[2],
                    joined - max(first[1], second[1]),
                    barrier - joined,
                )
            )
            if events:
                self.stats["note_starts"] += sum(
                    1
                    for step in events
                    for e in step.midi
                    if e.message[0] == 0x90 + self.kernel.channel - 1 and e.message[2] > 0
                )
            generations = np.abs(self.owners)
            claimed = (generations != 0) & (generations != self.last_generation)
            if np.any(claimed):
                self.stats["scratch_claims"] += int(claimed.sum())
                self.stats["reused_rows"] += int(np.count_nonzero(self.last_generation[claimed]))
                self.last_generation[claimed] = generations[claimed]
                self.stats["peak_rows"] = max(self.stats["peak_rows"], int(np.count_nonzero(generations)))
        self.batch += 1
        self.frames += steps * self.block
        if split and self.counters is not None:
            self.counters.overlap_batches = self.stats["overlap_batches"]
        if self.permit is not None:
            # The two threads separately account CPU time. Their sum estimates
            # serial demand, including allocator and copies, excluding wait time.
            cpu_ns = time.thread_time_ns() - owner_cpu + second[2]
            self._observe_split(steps * self.block, cpu_ns)
        elif not split and self.executor is not None and self.frames >= self.retry_at_frame:
            # A short final pull contributes its actual audio duration. Coalesce
            # short pulls so a few k-blocks cannot masquerade as two full windows.
            self.observed_steps += steps
            self.elapsed_ns += end - start
            self.first_ns += first[2]
            self.second_ns += second[2]
            if self.observed_steps >= self.steps:
                scale = self.steps / self.observed_steps
                self.observe(self.elapsed_ns * scale, self.first_ns * scale, self.second_ns * scale)
                self.observed_steps = self.elapsed_ns = self.first_ns = self.second_ns = 0
            if self.stats["activation_batch"] is not None and self.helper_slots:
                self._claim_helper()

    def _claim_helper(self):
        for cpu, permit in self.helper_slots:
            if permit.acquire(False):
                try:
                    if cpu is not None:
                        tid = self.executor.submit(_pin_helper, cpu).result()
                        self.counters.helper_cpu = cpu
                        self.counters.helper_tid = tid
                except BaseException:
                    permit.release()
                    raise
                self.permit = permit
                self.counters.waiting_until = 0
                self.counters.activation_sample = self.frames
                return
        # Advisory only. Cover the retry delay and two fresh promotion
        # windows. The semaphore remains the sole authority for ownership.
        self.counters.waiting_until = self.frames + self.load_window_frames + 2 * WINDOW * self.steps * self.block
        self._resume_serial()

    def _observe_split(self, frames, cpu_ns):
        self.window_frames += frames
        self.window_cpu_ns += cpu_ns
        if self.window_frames < self.load_window_frames:
            return
        audio_ns = self.budget * self.window_frames / (self.steps * self.block)
        # A sustained tail can keep a helper busy at 20% while a busier
        # passage in another bank runs serially. Yield after two seconds
        # below half the promotion threshold when another owner is waiting.
        contested = any(peer.waiting_until > self.frames for peer in self.peers)
        release_fraction = HIGH_BANK_FRACTION / 2 if contested else LOW_LOAD_FRACTION
        if self.window_cpu_ns < release_fraction * audio_ns:
            self.low_frames += self.window_frames
        else:
            self.low_frames = 0
        self.window_frames = self.window_cpu_ns = 0
        if self.low_frames >= self.release_frames:
            # Both banks and the ordered output have finished this batch. Only
            # execution placement changes. The native voices keep their state.
            self.counters.helper_tid = 0
            self.counters.release_sample = self.frames
            self.permit.release()
            self.permit = None
            self.low_frames = 0
            self._resume_serial()

    def _resume_serial(self):
        self.stats["activation_batch"] = None
        self.debt = self.high = 0
        self.window.clear()
        self.observed_steps = self.elapsed_ns = self.first_ns = self.second_ns = 0
        self.retry_at_frame = self.frames + self.load_window_frames

    def observe(self, elapsed, first_cpu, second_cpu):
        # A helper can recover at most the shorter bank's work. Charging an
        # allocator stall or a descheduled thread the full wall-clock overrun
        # would promote even two nearly idle banks.
        recoverable = min(elapsed - self.budget, first_cpu, second_cpu)
        self.debt = max(0, self.debt + recoverable)
        self.window.append(first_cpu + second_cpu)
        if self.debt >= self.budget:
            self.stats.update(activation_batch=self.batch, trigger="one batch of recoverable overrun")
        if len(self.window) == WINDOW:
            # Inclusive twentieths use the same linear p95 interpolation
            # without NumPy's first-call imports on the audio thread.
            p95 = quantiles(self.window, n=20, method="inclusive")[-1]
            self.high = self.high + 1 if p95 / self.budget >= HIGH_BANK_FRACTION else 0
            self.window.clear()
            if self.high == 2 and self.stats["activation_batch"] is None:
                self.stats.update(activation_batch=self.batch, trigger="two high bank CPU p95 windows")
