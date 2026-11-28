"""Two FM voice banks and a single canonical allocator for the DX7 UDO benchmark."""

import ctypes
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import os
import re
import time

import numpy as np

from backend.tools.dx7_adaptive_workers import WINDOW

# Fixed simultaneous scratch capacity. Additional concurrent notes run locally.
SLOTS_PER_BANK = 16
AUDIO_TABLES = (6200, 6201)
OWNER_TABLE = 6202


def _once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"Unsupported channel 6 voice program: expected one {old!r}")
    return text.replace(old, new)


def voice_programs(program, steps, block):
    """Specialize only the measured one-fm_dx7 keyboard patch and its existing strip."""
    csd = program.csd
    match = re.search(r'^massign 6, "([^"]+)"$', csd, re.M)
    if not match or program.inputs or program.owns_output:
        raise ValueError("Expected the independent channel 6 MIDI branch")
    header = f"instr {match[1]}\n"
    before, note = csd.split(header)
    body, after = note.split("\nendin", 1)
    call = re.search(r"^ (\w+), (\w+) fm_dx7 .+$", body, re.M)
    if not call or body.count(" fm_dx7 ") != 1 or " vcs_dx7_allocation_1 int(16)" not in body:
        raise ValueError("Expected a single DX7 voice and its 16-slot allocator")
    audio, done = call.group(1, 2)
    stride = block + 2  # audio, done, and a reserved init-time release duration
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
            return replace(program, csd=prefix + globals_ + header + ticket + part + "\nendin" + after)
        # Keep the native note start, release envelope and phase initialization.
        # Publish the UDO's actual xtratim before its corresponding proxy initializes.
        prefix = _once(
            prefix,
            "xtratim iDuration + 1/kr",
            f"xtratim iDuration + 1/kr\n tableiw iDuration + 1/kr, giBenchRow + {block + 1}, {AUDIO_TABLES[bank]}",
        )
        prefix = _once(prefix, "opcode vcs_dx7_voice,", globals_ + "opcode vcs_dx7_voice,")
        prefix = re.sub(r"^(?:connect |alwayson ).*\n", "", prefix, flags=re.M)
        prefix = re.sub(
            r'^prealloc "vcs_dx7_(\w+)", (\d+), 1$',
            lambda m: f'prealloc "vcs_dx7_{m[1]}", {(int(m[2]) + 1) // 2}, 1',
            prefix,
            flags=re.M,
        )
        # Initialize the performance-pass skip before bypassing note init on the
        # other bank. Both passes must avoid the untouched UDO instance.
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
            + body[: call.end()]
            + "\n"
            + index
            + f" tablew {audio}, aIndex, iTable\n"
            + f" tablew {done}, kBase + {block}, iTable\n"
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
        return replace(program, csd=prefix + header + part + suffix, outputs=(), meters=())

    return make(None), [make(0), make(1)], table_size


def _table(instance, number, length):
    pointer = ctypes.POINTER(ctypes.c_double)()
    get = instance._library.csoundGetTable
    get.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.POINTER(ctypes.c_double)), ctypes.c_int]
    get.restype = ctypes.c_int
    if get(instance.cs.cs, ctypes.byref(pointer), number) != length or not pointer:
        raise ValueError(f"Cannot bind DX7 voice table {number}")
    return np.ctypeslib.as_array(pointer, shape=(length,))


class VoiceWorkers:
    def __init__(self, stack, program, build, steps, block, budget, extra_cpu):
        output, programs, size = voice_programs(program, steps, block)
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
        self.budget = budget
        self.window = deque(maxlen=WINDOW)
        self.high = 0
        self.debt = 0
        self.batch = 0
        self.stats = dict(
            extra_cpu=extra_cpu,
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
        self.output.render(slot, steps, events)
        end = time.perf_counter_ns()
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
                1 for step in events for e in step.midi if e.message[0] == 0x95 and e.message[2] > 0
            )
        generations = np.abs(self.owners)
        claimed = (generations != 0) & (generations != self.last_generation)
        if np.any(claimed):
            self.stats["scratch_claims"] += int(claimed.sum())
            self.stats["reused_rows"] += int(np.count_nonzero(self.last_generation[claimed]))
            self.last_generation[claimed] = generations[claimed]
            self.stats["peak_rows"] = max(self.stats["peak_rows"], int(np.count_nonzero(generations)))
        self.batch += 1
        if not split and self.executor is not None:
            elapsed = end - start
            self.debt = max(0, self.debt + elapsed - self.budget)
            self.window.append(elapsed)
            if self.debt >= self.budget:
                self.stats.update(activation_batch=self.batch, trigger="one batch of accumulated overrun")
            if self.batch % WINDOW == 0:
                self.high = self.high + 1 if np.percentile(self.window, 95) >= self.budget * 0.75 else 0
                if self.high == 2 and self.stats["activation_batch"] is None:
                    self.stats.update(activation_batch=self.batch, trigger="two high p95 windows")
