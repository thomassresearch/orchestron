"""Finite, host-fed Csound voice. Test an immutable take and a bounded shared page ring."""

import hashlib
import json
import multiprocessing as mp
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import time

import ctcsound
import numpy as np

PAGE = 8192
SLOTS = 4


def producer(path, data, published, consumed, stop, offset):
    # This process alone touches the file. Publish sequence after both channels.
    ring = np.frombuffer(data, "<f4").reshape(SLOTS, PAGE, 2)
    with open(path, "rb") as src:
        src.seek(offset * 8)
        seq = 0
        while not stop.is_set():
            if seq - consumed.value >= SLOTS:
                stop.wait(0.001)
                continue
            slot = ring[seq % SLOTS]
            got = src.readinto(slot)
            if not got:
                src.seek(0)
                continue
            while got < slot.nbytes:
                src.seek(0)
                got += src.readinto(memoryview(slot).cast("B")[got:])
            seq += 1
            published.value = seq


class Pages:
    def __init__(self, path, offset):
        if not path.stat().st_size or path.stat().st_size % 8:
            raise ValueError("invalid stereo float file")
        ctx = mp.get_context("spawn")
        self.published = ctx.Value("q", 0)
        self.consumed = ctx.Value("q", 0)
        self.stop = ctx.Event()
        self.data = ctx.RawArray("f", SLOTS * PAGE * 2)
        self.ring = np.frombuffer(self.data, "<f4").reshape(SLOTS, PAGE, 2)
        self.worker = ctx.Process(
            target=producer, args=(path, self.data, self.published, self.consumed, self.stop, offset)
        )
        self.worker.start()
        self.cursor = 0
        self.misses = 0
        deadline = time.monotonic() + 10
        while self.published.value < SLOTS:
            if not self.worker.is_alive() or time.monotonic() > deadline:
                self.close()
                raise RuntimeError("page prefill failed")
            time.sleep(0.001)
        self.ready = SLOTS

    def copy(self, out):
        while len(out):
            seq, pos = divmod(self.cursor, PAGE)
            n = min(len(out), PAGE - pos)
            if seq >= self.ready:
                self.ready = self.published.value
            if seq >= self.ready:
                self.misses += n
                out[:n].fill(0)
            else:
                out[:n] = self.ring[seq % SLOTS, pos : pos + n]
            self.cursor += n
            if pos + n == PAGE:
                self.consumed.value = seq + 1
            out = out[n:]

    def close(self):
        self.stop.set()
        self.worker.join(5)
        if self.worker.exitcode != 0:
            raise RuntimeError("producer did not exit cleanly")


class Preload:
    misses = 0

    def __init__(self, path, offset):
        self.frames = np.fromfile(path, "<f4").reshape(-1, 2)
        self.cursor = offset

    def copy(self, out):
        while len(out):
            n = min(len(out), len(self.frames) - self.cursor)
            out[:n] = self.frames[self.cursor : self.cursor + n]
            out = out[n:]
            self.cursor = (self.cursor + n) % len(self.frames)

    def close(self):
        pass


def csd(rate, k, file=False):
    source = 'aL, aR diskin2 "dry.wav", 1, 0, 0, 0, 1' if file else "aL, aR ins"
    return f"""<CsoundSynthesizer>
<CsOptions>
-d -m0 {"-W -f -o result.wav" if file else "-n -iadc"}
</CsOptions>
<CsInstruments>
sr = {rate}
ksmps = {k}
nchnls = 2
nchnls_i = 2
0dbfs = 1
instr 1
{source}
outs aL, aR
endin
</CsInstruments>
<CsScore>
i 1 0 {1 if file else 900}
</CsScore>
</CsoundSynthesizer>
"""


class Voice:
    def __init__(self, source, rate=48000, k=32, start=0, cut=2**60):
        self.source, self.k, self.start, self.cut = source, k, start, cut
        self.cursor = 0
        self.cs = ctcsound.Csound()
        self.cs.setHostImplementedAudioIO(1, 0)
        if self.cs.compileCsdText(csd(rate, k)) or self.cs.start():
            raise RuntimeError("failed to start finite Csound reader")
        self.input = self.cs.spin().reshape(k, 2)
        self.output = self.cs.spout().reshape(k, 2)

    def render(self, frames):
        if frames % self.k:
            raise ValueError(frames)
        result = np.empty((frames, 2), "<f4")
        for pos in range(0, frames, self.k):
            lo = max(0, self.start - self.cursor)
            hi = min(self.k, self.cut - self.cursor)
            if lo or hi != self.k:
                self.input.fill(0)
            if lo < hi:
                self.source.copy(self.input[lo:hi])
            if self.cs.performKsmps():
                raise RuntimeError("unexpected end of score")
            result[pos : pos + self.k] = self.output
            self.cursor += self.k
        return result

    def close(self):
        self.source.close()
        self.cs.cleanup()
        self.cs.reset()


def disk_reference(root, pcm, rate):
    folder = root / "export"
    folder.mkdir()
    body = pcm.tobytes()
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + len(body),
        b"WAVE",
        b"fmt ",
        16,
        3,
        2,
        rate,
        rate * 8,
        8,
        32,
        b"data",
        len(body),
    )
    (folder / "dry.wav").write_bytes(header + body)
    (folder / "render.csd").write_text(csd(rate, 1, True))
    target = root / "relocated"
    shutil.move(folder, target)
    start = time.perf_counter()
    subprocess.run(["csound", "render.csd"], cwd=target, check=True)
    disk_s = time.perf_counter() - start
    decoded = subprocess.check_output(
        ["ffmpeg", "-loglevel", "error", "-i", "result.wav", "-f", "f32le", "-"], cwd=target
    )
    np.testing.assert_array_equal(np.frombuffer(decoded, "<f4").reshape(-1, 2), pcm)
    return dict(relocated_sha256=hashlib.sha256(decoded).hexdigest(), cli_s=disk_s)


def compare(path, rate, k, source):
    frames = rate // k * k
    offset, start, cut = 113, 13, frames - 19
    dry = np.fromfile(path, "<f4").reshape(-1, 2)
    expected = np.zeros((frames, 2), "<f4")
    expected[start:cut] = dry[np.arange(offset, offset + cut - start) % len(dry)]
    t = time.perf_counter()
    voice = Voice(source(path, offset), rate, k, start)
    setup = time.perf_counter() - t
    try:
        out = []
        t = time.perf_counter()
        left = frames
        while left:
            n = min(512, left)
            if left <= 512:
                voice.cut = cut
            out.append(voice.render(n))
            left -= n
        elapsed = time.perf_counter() - t
        result = np.concatenate(out)
        np.testing.assert_array_equal(result, expected)
        assert voice.source.misses == 0
        return dict(
            reader=source.__name__,
            rate=rate,
            k=k,
            setup_s=setup,
            render_s=elapsed,
            frames=frames,
            misses=voice.source.misses,
            sha256=hashlib.sha256(result.tobytes()).hexdigest(),
        )
    finally:
        voice.close()


def verify(path):
    results = []
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        impulse = np.zeros((439, 2), "<f4")
        impulse[::37, 0], impulse[::41, 1] = 0.375, -0.625
        synthetic = root / "stereo.f32"
        impulse.tofile(synthetic)
        for item in [synthetic] + ([path] if path else []):
            rates = [44100, 48000] if item == synthetic else [48000]
            for rate in rates:
                for k in [1, 32]:
                    for source in [Preload, Pages]:
                        results.append(dict(signal=item.name, **compare(item, rate, k, source)))
            audio = np.fromfile(item, "<f4").reshape(-1, 2)
            # Repeat the exact K=1 seek/cut reference as a portable, trimmed slice.
            expected = np.zeros((48000, 2), "<f4")
            expected[13:-19] = audio[(113 + np.arange(48000 - 32)) % len(audio)]
            disk = Path(tempfile.mkdtemp(dir=directory))
            ref = disk_reference(disk, expected, 48000)
            assert ref["relocated_sha256"] == results[-3]["sha256"]
            # Producer exit must not invalidate already published pages. Verify that
            # one missing frame yields silence, never a stale frame from slot zero.
            reader = Pages(item, 113)
            reader.close()
            retained = np.empty((SLOTS * PAGE + 1, 2), "<f4")
            reader.copy(retained)
            np.testing.assert_array_equal(retained[:-1], audio[(113 + np.arange(SLOTS * PAGE)) % len(audio)])
            assert reader.misses == 1 and not retained[-1].any()
            results.append(dict(signal=item.name, retained_frames=len(retained) - 1, **ref))
    print(json.dumps(dict(csound=ctcsound.Csound().version(), slots=SLOTS, page=PAGE, comparisons=results)))


if __name__ == "__main__":
    import sys

    verify(Path(sys.argv[1]) if len(sys.argv) > 1 else None)
