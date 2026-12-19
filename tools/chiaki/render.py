"""Render a monophonic MIDI file with CHiAKi, entirely on the local CPU."""

import argparse
import json
import os
from pathlib import Path
import platform
from statistics import median
from time import perf_counter
import wave


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("midi", type=Path, help="MIDI melody, optionally with lyrics events")
    parser.add_argument("-o", "--output", type=Path, required=True, help="44.1 kHz mono PCM WAV")
    parser.add_argument("--lyrics", type=Path, help="UTF-8 lyrics file overriding MIDI lyrics")
    parser.add_argument(
        "--language",
        "--lang",
        choices=("en", "de"),
        default="en",
        help="pronunciation and singer language (default: en)",
    )
    parser.add_argument("--track", type=int, help="zero-based melody track (default: merge all)")
    parser.add_argument("--threads", type=int, default=min(12, os.cpu_count() or 1))
    parser.add_argument("--runs", type=int, default=1, help="synthesis passes, saving the first take")
    parser.add_argument("--report", type=Path, help="write per-stage timings as JSON")
    args = parser.parse_args()
    if args.threads < 1 or args.runs < 1:
        parser.error("--threads and --runs must be positive")
    if args.output.suffix.lower() != ".wav" or (args.report and args.report.suffix.lower() != ".json"):
        parser.error("Use a .wav output and a .json report.")
    paths = [p.resolve() for p in (args.midi, args.lyrics, args.output, args.report) if p]
    if len(set(paths)) != len(paths):
        parser.error("Input and output paths must be distinct.")
    return args


def main():
    start = perf_counter()
    args = arguments()
    # Include the heavyweight imports in time to first WAV.
    import numpy as np
    import onnxruntime as ort
    from score import RATE, layout, read_midi, syllables
    from singer import Singer

    notes, embedded = read_midi(args.midi, args.track)
    text = args.lyrics.read_text(encoding="utf-8-sig") if args.lyrics else embedded
    groups = layout(notes, syllables(text, args.language))
    ready = perf_counter()
    singer = Singer(args.threads, language=args.language)
    loaded = perf_counter()
    print(f"Vocal: CHiAKi (DiffSinger) v1.8.1 | {args.language} | {len(notes)} notes | CPU | {args.threads} threads")
    print(f"Input and imports {ready - start:.3f}s | model load {loaded - ready:.3f}s")
    passes = []
    for index in range(args.runs):
        before = perf_counter()
        audio, stages = singer.render(groups)
        elapsed = perf_counter() - before
        duration = len(audio) / RATE
        passes.append({"synthesis_s": elapsed, "rtf": elapsed / duration, "stages_s": stages})
        if index == 0:
            peak = float(np.max(np.abs(audio)))
            if peak < 1e-5:
                raise ValueError("The voice produced silence.")
            pcm = np.rint(audio * (0.90 * 32767 / peak)).astype("<i2")
            args.output.parent.mkdir(parents=True, exist_ok=True)
            with wave.open(str(args.output), "wb") as wav:
                wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
                wav.writeframes(pcm.tobytes())
            first_wav = perf_counter() - start
            print(f"Wrote {duration:.3f}s to {args.output} in {first_wav:.3f}s including setup")
        print(
            f"Pass {index + 1}: {elapsed:.3f}s synthesis | RTF {elapsed / duration:.3f} | "
            f"{duration / elapsed:.2f}x real time",
            flush=True,
        )
    warm = None
    if args.runs > 1:
        warm = median(p["synthesis_s"] for p in passes[1:])
        print(f"Warm median: {warm:.3f}s | RTF {warm / duration:.3f} | {duration / warm:.2f}x real time")
    if args.report:
        report = dict(
            voice="CHiAKi (DiffSinger) v1.8.1",
            language=args.language,
            provider="CPUExecutionProvider",
            onnxruntime=ort.__version__,
            python=platform.python_version(),
            system=platform.system(),
            macos=platform.mac_ver()[0],
            machine=platform.machine(),
            threads=args.threads,
            midi=args.midi.name,
            notes=len(notes),
            sample_rate=RATE,
            audio_s=duration,
            imports_and_score_s=ready - start,
            load_s=loaded - ready,
            first_wav_s=first_wav,
            warm_median_s=warm,
            passes=passes,
        )
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    try:
        main()
    except (OSError, EOFError, ValueError) as exc:
        raise SystemExit(f"Render failed: {exc}") from exc
