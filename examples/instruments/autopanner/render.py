"""Compare Classic and binaural Autopanner levels with the same stereo input."""

import json
from pathlib import Path

import numpy as np

from backend.tools.stereo_delay_audio import SAMPLE_RATE, compile_probe, render_probe
from backend.tools.tube_overdrive_audio import load_patch, metrics, write_float_wav


def main():
    patch = load_patch(Path(__file__).resolve().parents[1] / "Autopanner.orch.instrument.json")
    output = Path("output/autopanner/audio")
    output.mkdir(parents=True, exist_ok=True)
    # 24 seconds covers two complete cycles of the default 3D motion.
    t = np.arange(24 * SAMPLE_RATE) / SAMPLE_RATE
    center = sum(np.sin(2 * np.pi * frequency * harmonic * t) / harmonic
                 for frequency in (110, 138.5913, 164.8138) for harmonic in range(1, 9)) * 0.035
    envelope = np.minimum(t / 0.03, 1) * np.minimum((24 - t) / 0.2, 1)
    source = np.column_stack([
        (center + 0.04 * np.sin(2 * np.pi * 440 * t)) * envelope,
        (center + 0.04 * np.sin(2 * np.pi * 660 * t)) * envelope,
    ])
    settings = {"default": {}, "binaural": {"ap_3d": 1}}
    for node in patch.graph.nodes:
        if node.id in {"ap_tempo", "ap_beats", "ap_depth", "ap_dist_center"}:
            for endpoint in ("min", "max"):
                values = {node.id: node.params[endpoint]}
                if node.id == "ap_dist_center":
                    values.update(ap_3d=1, ap_dist_depth=0)
                settings[f"{node.id}_{endpoint}"] = values
    write_float_wav(output / "source.wav", source)
    report = {}
    for name, values in settings.items():
        samples = render_probe(compile_probe(patch, values=values), source, 25)
        report[name] = dict(**metrics(samples), settings=values,
                            tail_peak=float(np.max(np.abs(samples[-SAMPLE_RATE:]))))
        if not values.get("ap_3d"):
            report[name]["cycle_seconds"] = 60 * values.get("ap_beats", 4) / values.get("ap_tempo", 120)
        if not np.isfinite(samples).all() or np.max(np.abs(samples)) >= 1:
            raise RuntimeError(f"Invalid or clipped audition: {name}")
        write_float_wav(output / f"{name}.wav", samples)
    (output / "metrics.json").write_text(json.dumps(report, indent=2) + "\n")
    delta_db = 20 * np.log10(report["binaural"]["rms"] / report["default"]["rms"])
    print(json.dumps(dict(renders=len(report), binaural_vs_classic_db=delta_db,
                          max_peak=max(r["peak"] for r in report.values()),
                          max_tail_peak=max(r["tail_peak"] for r in report.values()), output=str(output))))


if __name__ == "__main__":
    main()
