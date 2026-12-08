"""Render a deterministic stereo audition and benchmark native Csound blocks."""
import json
from pathlib import Path
import re
import resource
from time import perf_counter_ns

import numpy as np

from backend.app.engine.ctcsound_loader import load_ctcsound_module
from backend.tools.granular_clouds_audio import render_clouds
from backend.tools.stereo_delay_audio import compile_probe
from backend.tools.tube_overdrive_audio import write_float_wav
from examples.instruments.granular_clouds.build import build

SR = 48000


def benchmark(patch, count, stress):
    settings = {"cloud_density": 100, "cloud_size": 500, "cloud_buffer": 8, "cloud_jitter": 0} if stress else {}
    orc = compile_probe(patch, values=settings).orc
    orc = re.sub(r"(?m)^(\s*a_probe_\w+_aout_\d+) = 0(?:\.0)?\s*$", r"\1 oscili .1, 440", orc)
    csd = (f"<CsoundSynthesizer>\n<CsOptions>\n-n -d -m0\n</CsOptions>\n<CsInstruments>\n{orc}\n"
           "</CsInstruments>\n<CsScore>\nf 0 10\n</CsScore>\n</CsoundSynthesizer>")
    engines = [load_ctcsound_module().Csound() for _ in range(count)]
    times = np.zeros(4500)
    try:
        for engine in engines:
            if engine.compileCsdText(csd) or engine.start():
                raise RuntimeError("Csound startup failed")
        for i in range(-3000, len(times)):
            if i == 0:
                rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            start = perf_counter_ns()
            for engine in engines:
                if engine.performKsmps():
                    raise RuntimeError("Unexpected end of benchmark")
            if i >= 0:
                times[i] = (perf_counter_ns() - start) / 1000
        return dict(instances=count, stress=stress, realtime_fraction=times.mean() / (32e6 / SR),
                    p99_us=float(np.percentile(times, 99)), worst_us=times.max(),
                    peak_rss_growth=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss - rss)
    finally:
        for engine in engines:
            engine.cleanup()
            engine.reset()


def audition(patch, folder):
    t = np.arange(SR * 13) / SR
    source = np.zeros((len(t), 2))
    for index, note in enumerate([57, 64, 68, 71, 76, 71, 69, 64, 55, 62, 66, 69, 74, 69, 66, 62]):
        age = t - index * .34 - (1.7 if index >= 8 else 0)
        env = np.clip(age * 100, 0, 1) * np.exp(-4 * np.maximum(0, age)) * np.clip((.9-age)*50, 0, 1)
        phase = 2 * np.pi * 440 * 2**((note-69)/12) * age
        source += (.18 * env * (np.sin(phase) + .32*np.sin(2*phase)))[:, None] * (
            [1, .72] if index % 2 else [.72, 1])
    write_float_wav(folder / "source.wav", source)
    for name, events in [("default", []), ("freeze", [(2, "freeze", 1), (2.2, "scale", 6),
                            (2.2, "variation", 12), (2.5, "reverse", 90), (4.4, "freeze", 0),
                            (4.5, "sync", 1), (4.5, "bpm", 112), (6, "mix", 80)])]:
        audio = render_clouds(patch, source, events)
        assert np.isfinite(audio).all() and abs(audio).max() < 1
        assert not np.any(audio[-SR//2:]), "The phrase tail did not finish"
        write_float_wav(folder / f"{name}.wav", audio)


if __name__ == "__main__":
    instrument = build()
    out = Path("output/granular-clouds")
    out.mkdir(exist_ok=True, parents=True)
    audition(instrument, out)
    results = [benchmark(instrument, n, stress) for n in (1, 4) for stress in (False, True)]
    (out / "benchmark.json").write_text(json.dumps(results, indent=2) + "\n")
    print(results)
    if any(run["instances"] == 1 and run["realtime_fraction"] >= 1 for run in results):
        raise SystemExit("Single-instance rendering exceeded the realtime budget.")
