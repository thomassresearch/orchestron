"""Benchmark an exported eight-note chord using a native Orchestron instrument.

Example: uv run python -m backend.tools.benchmark_performance_controls "Feral Wire.orch.instrument.json" memory wander ratio coupling grain speed
"""

import argparse
from io import BytesIO
import json
from pathlib import Path
import re
import resource
from statistics import median
import subprocess
import tempfile
import zipfile

from backend.app.models.export import PerformanceCsdExportRequest
from backend.app.models.patch import PatchGraph
from backend.app.services.audio_port_names import audio_port_names
from backend.app.services.compiler_service import CompilerService
from backend.app.services.gen_asset_service import GenAssetService
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.performance_export_service import PerformanceExportService


def chord_request(instrument, bindings, automated):
    timing = dict(tempo_bpm=60, steps_per_beat=4)
    notes = [
        dict(id=str(pitch), pitch=pitch, start_ticks=0, duration_ticks=4 * 20160)
        for pitch in (45, 48, 52, 55, 57, 60, 64, 67)
    ]
    controllers = [
        dict(
            track_id=node,
            controller_number=bindings[node],
            target_channels=[1],
            timing=timing,
            length_beats=4,
            pads=[
                dict(
                    pad_index=0,
                    keypoints=[dict(position=0, value=25), dict(position=0.5, value=103), dict(position=1, value=40)],
                )
            ],
        )
        for node in automated
    ]
    ports = audio_port_names(PatchGraph.model_validate(instrument["graph"]), opcode="outleta")
    routes = [
        dict(id=side, sourceId="voice", sourcePort=side if side in ports else f"$direct.{side}",
             targetId="$master", targetPort=side)
        for side in ("left", "right")
    ]
    payload = dict(
        eventSource="score",
        performanceExport=dict(
            format="orchestron.performance",
            version=1,
            exported_at="2026-01-01T00:00:00Z",
            patch_definitions=[dict(instrument, sourcePatchId="patch")],
            performance=dict(
                name="Chord",
                config=dict(
                    version=22,
                    instruments=[
                        dict(id="voice", patchId="patch", midiChannel=1, performanceControllerMidiCCs=bindings)
                    ],
                    audioGraph=dict(masterId="$master", routes=routes),
                ),
            ),
        ),
        sequencerConfig=dict(
            timing=timing,
            step_count=32,
            playback_end_step=32,
            score_tracks=[
                dict(
                    track_id="notes",
                    midi_channel=1,
                    timing=timing,
                    length_beats=4,
                    pads=[dict(pad_index=0, length_beats=4, notes=notes)],
                )
            ],
            controller_tracks=controllers,
        ),
    )
    return PerformanceCsdExportRequest.model_validate(payload)


def export_chord(service, instrument, bindings, automated, directory):
    archive = service.build_performance_csd_archive(chord_request(instrument, bindings, automated))
    with zipfile.ZipFile(BytesIO(archive)) as files:
        csd = files.read("Chord/Chord.csd").decode()
        for name in files.namelist():
            if name.startswith("Chord/assets/") and not name.endswith("/"):
                asset = directory / Path(name).relative_to("Chord")
                asset.parent.mkdir(parents=True, exist_ok=True)
                asset.write_bytes(files.read(name))
    score = csd.split("<CsScore>")[1]
    assert len(re.findall(r"^i \d+ 0 4 ", score, re.M)) == 8, score
    assert len(set(re.findall(r"^(gk__vcs_perf_[0-9a-f]+) init", csd, re.M))) == len(automated)
    return re.sub(r"<CsOptions>.*?</CsOptions>", "<CsOptions>\n-n -d -m0\n</CsOptions>", csd, flags=re.S)


def cpu():
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    return usage.ru_utime + usage.ru_stime


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("instrument", type=Path)
    parser.add_argument("controllers", nargs="+", help="K-rate-compatible controller node IDs, representative first")
    parser.add_argument("--trials", type=int, default=7)
    args = parser.parse_args()
    instrument = json.loads(args.instrument.read_text())
    bindings = {node: 21 + i for i, node in enumerate(args.controllers)}
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp)
        service = PerformanceExportService(CompilerService(OpcodeService("/static/icons")), GenAssetService(directory))
        cases = {
            "baseline": ({}, []),
            "static": (bindings, []),
            "one": (bindings, args.controllers[:1]),
            "all": (bindings, args.controllers),
        }
        for label, (assigned, automated) in cases.items():
            (directory / f"{label}.csd").write_text(export_chord(service, instrument, assigned, automated, directory))
        assert (directory / "baseline.csd").read_bytes() == (directory / "static.csd").read_bytes()
        times = {label: [] for label in cases}
        labels = list(cases)
        for trial in range(args.trials + 1):
            for label in labels:
                start = cpu()
                result = subprocess.run(["csound", label + ".csd"], cwd=directory, check=True, capture_output=True)
                if trial:
                    times[label].append(cpu() - start)
                else:
                    log = re.sub(r"\x1b\[[0-9;]*m", "", result.stderr.decode(errors="replace"))
                    peaks = re.search(r"overall amps:\s*([0-9.]+)\s+([0-9.]+)", log)
                    assert peaks and min(map(float, peaks.groups())) > 0, f"{label} produced no stereo signal"
            labels = labels[1:] + labels[:1]
        baseline = median(times["baseline"])
        for label, samples in times.items():
            duration = median(samples)
            print(f"{label:10} {duration:.4f} CPU s  {(duration / baseline - 1) * 100:+.2f}%  {samples}")


if __name__ == "__main__":
    main()
