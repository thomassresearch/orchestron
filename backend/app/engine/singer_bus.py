"""Bounded host audio channels. The render thread only sees published PCM."""

from bisect import bisect_right
from collections import deque
from dataclasses import dataclass
from threading import Event, Thread

import numpy as np

from backend.app.engine.lane_output import lane_id
from backend.app.models.render_protocol import SampleDelivery
from backend.app.services.compiler_singer import SLOTS, bindings, channels

PAGE = 48000
LOOKAHEAD = 3
CAPACITY = 32
# 16 pinned attacks (same limit as the coordinator cache), reader pages and
# two pages for handoff between the IO producer and the render thread.
RESIDENT_BYTES = (16 + CAPACITY + 2) * PAGE * 2 * 4


class Pages:
    """Pin each attack. One producer publishes read-only pages by replacing the index."""

    def __init__(self, rate):
        self.rate = rate
        self.ready = {}
        self.requests = deque(maxlen=64)
        self.stop = Event()
        self.hits = self.misses = self.errors = self.loaded = 0
        self.thread = Thread(target=self._run, name="singer-pages", daemon=True)
        self.thread.start()

    def close(self):
        self.stop.set()
        self.thread.join()

    def read(self, take, page):
        first = page * PAGE
        count = min(PAGE, round(take.metadata["frames"] * self.rate / 48000) - first)
        source = first * 48000 // self.rate
        end = min(take.metadata["frames"], (first + count) * 48000 // self.rate + 2)
        with take.path.open("rb") as wav:
            wav.seek(44 + source * 8)
            values = np.fromfile(wav, dtype="<f4", count=(end - source) * 2).reshape(-1, 2)
        if len(values) != end - source:
            raise ValueError("Short Singer page")
        if self.rate == 48000:
            result = values[:count].T.copy()
        else:
            positions = (first + np.arange(count)) * (48000 / self.rate) - source
            result = np.stack([np.interp(positions, np.arange(len(values)), c) for c in values.T]).astype("f")
        result.flags.writeable = False
        return result

    def _run(self):
        while not self.stop.is_set():
            try:
                take, page = self.requests.popleft()
            except IndexError:
                self.stop.wait(0.002)
                continue
            key = take.key, page
            if key in self.ready:
                continue
            try:
                value = self.read(take, page)
            except (ValueError, OSError):
                self.errors += 1
                continue
            updated = self.ready.copy()
            if len(updated) >= CAPACITY:
                del updated[next(iter(updated))]
            updated[key] = value
            self.ready = updated
            self.loaded += 1

    def copy(self, reader, clip, position, out):
        size = out.shape[1]
        while size:
            page, offset = divmod(position, PAGE)
            length = min(PAGE - offset, size)
            if reader.requested != page:
                reader.requested = page
                for i in range(max(1, page), page + LOOKAHEAD + 1):
                    if i * PAGE < clip.frames and (clip.take.key, i) not in self.ready:
                        self.requests.append((clip.take, i))
            data = clip.attack if page == 0 else self.ready.get((clip.take.key, page))
            if data is None:
                self.misses += 1
                if not self.requests:
                    self.requests.append((clip.take, page))
            else:
                self.hits += 1
                out[:, :length] = data[:, offset : offset + length]
            size -= length
            position += length
            out = out[:, length:]


@dataclass(frozen=True, slots=True, eq=False)
class Clip:
    start: int
    end: int
    trim: int
    frames: int
    take: object
    attack: np.ndarray

    def __deepcopy__(self, memo):
        # A preview may copy the transport snapshot. Audio stays pinned by reference.
        return self


@dataclass(slots=True)
class Reader:
    parity: int = 0
    owner: tuple | None = None
    cursor: int = 0
    ramp: int = 0
    requested: int = -1
    clip: Clip | None = None
    previous: bool = False


def command(event, refs):
    cut = f"__vcs_cut_{event.channel}_{event.slot}_{event.note}"
    if not event.velocity:
        return cut, None
    return cut, (refs[event.channel], 0, -1, event.channel, event.slot, event.note, 0, 0, 0, 0, 0)


class SingerBus:
    def __init__(self, refs, rate, block, gate, batch=1):
        self.refs, self.rate, self.block, self.gate = refs, rate, block, gate
        self.names = tuple(name for ch in refs for name in channels(ch))
        self.pcm = np.zeros((len(self.names), block))
        self.batch = np.zeros((len(self.names), block * batch))
        self.slots = {
            (ch, slot): self.pcm[i : i + 2]
            for i, (ch, slot) in zip(
                range(0, len(self.names), 2), ((c, s) for c in refs for s in range(SLOTS)), strict=True
            )
        }
        self.readers = {slot: Reader() for slot in self.slots}
        self.commands = []
        self.fade = np.linspace(0.0, 1.0, max(1, rate // 500))
        self.starts = self.cuts = 0
        self.panic = False

    @classmethod
    def create(cls, csd, *args):
        refs = bindings(csd)
        return cls(refs, *args) if refs else None

    def _event(self, slot, reader, velocity):
        self.commands.append(SampleDelivery(channel=slot[0], slot=slot[1], note=reader.parity, velocity=velocity))

    def _cut(self, slot, reader):
        if reader.owner is not None:
            self._event(slot, reader, 0)
            reader.owner = reader.clip = None
            reader.previous = False
            self.cuts += 1

    def begin(self):
        self.pcm.fill(0)
        self.commands.clear()
        self.synced = False

    def finish(self):
        if not self.synced:
            for slot, reader in self.readers.items():
                self._cut(slot, reader)
        self.panic = False

    def sync(self, runtime, config):
        self.synced = True
        now = runtime._absolute_subunit
        scale = self.rate * config.timing.transport_subunit_duration_seconds
        for slot, reader in self.readers.items():
            track = config.singers.get(slot)
            if (
                not runtime._running
                or self.panic
                or not track
                or not track.enabled
                or lane_id(track.track_id) in self.gate.blocked
            ):
                self._cut(slot, reader)
                continue
            pad = runtime._active_pad_runtime(track)
            if pad is None or not pad.phrases:
                self._cut(slot, reader)
                continue
            local = runtime._local_transport_offset_for(track, now) + runtime._render_subunit_remainder
            frame = round(local * scale)
            index = bisect_right(pad.phrase_starts, frame) - 1
            if index < 0 or frame >= pad.phrases[index].end:
                self._cut(slot, reader)
                continue
            clip = pad.phrases[index]
            offset = frame - clip.start + clip.trim
            # A contiguous edit split retains the same pad and phase origin.
            owner = track.track_id, track.active_pad, index, track.phase_offset_subunit
            # Keep a sounding take coherent across an in-place lyric/voice edit.
            # A seek, launch or changed time mapping still chases immediately.
            if (
                reader.owner == owner
                and reader.clip is not None
                and reader.clip.take.key != clip.take.key
                and abs(frame - reader.clip.start + reader.clip.trim - reader.cursor) <= 1
                and frame < reader.clip.end
            ):
                clip = reader.clip
                reader.previous = True
                offset = reader.cursor
            if (
                reader.owner != owner
                or reader.clip is None
                or reader.clip.take.key != clip.take.key
                or abs(offset - reader.cursor) > 1
            ):
                self._cut(slot, reader)
                reader.parity ^= 1
                reader.owner = owner
                reader.ramp = 0
                reader.clip = clip
                reader.requested = -1
                self.starts += 1
                self._event(slot, reader, 1)
            else:
                offset = reader.cursor
            length = min(self.block, clip.frames - offset, clip.end - frame)
            if length <= 0:
                continue
            out = self.slots[slot][:, :length]
            config.singer_pages.copy(reader, clip, offset, out)
            if reader.ramp < len(self.fade):
                n = min(length, len(self.fade) - reader.ramp)
                out[:, :n] *= self.fade[reader.ramp : reader.ramp + n]
                reader.ramp += n
            left = clip.end - frame - length
            if left < len(self.fade):
                n = min(length, len(self.fade) - left)
                out[:, -n:] *= self.fade[left : left + n][::-1]
            reader.cursor = offset + length

    def send(self, csound):
        self.finish()
        for name, samples in zip(self.names, self.pcm, strict=True):
            csound.setAudioChannel(name, samples)
        for event in self.commands:
            channel, fields = command(event, self.refs)
            csound.setControlChannel(channel, 0 if fields else 1)
            if fields:
                csound.scoreEvent("i", fields)

    def capture(self, index):
        self.batch[:, index * self.block : (index + 1) * self.block] = self.pcm

    def publish(self, arena, layout, slot, offset, count):
        n, start = count * self.block, offset * self.block
        for name, samples in zip(self.names, self.batch, strict=True):
            arena.audio(layout.audio[name], slot)[:n] = samples[start : start + n]
