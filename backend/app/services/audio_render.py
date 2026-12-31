"""Run exclusively in a private job directory in a disposable worker."""

import json
import os
import shutil
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import numpy as np

from backend.app.engine.ctcsound_loader import load_ctcsound_module
from backend.app.engine.partition_native import NativeCsoundPartition
from backend.app.engine.rust_worker.bridge import RustBatchLoop
from backend.app.engine.rust_worker.build import default_library
from backend.app.models.export import PerformanceCsdExportRequest
from backend.app.services.singer_assets import SingerAssets
from backend.app.services.singer_export import stereo_wave_header
from backend.app.services.compiler_service import CompilerService
from backend.app.services.gen_asset_service import GenAssetService
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.performance_export_service import PerformanceExportService

BATCH = 1024


def report(**values):
    Path("update.tmp").write_text(json.dumps(values))
    os.replace("update.tmp", "update.json")


def synthesize(plan, rate, frames):
    engine = SimpleNamespace(sample_rate=rate, ksmps=1, channels=2, zero_dbfs=plan.zero_dbfs)
    native = NativeCsoundPartition(load_ctcsound_module(), plan.csd, engine, 8, sample_asset_dir="assets")
    loop = None
    try:
        slots = [[()] * BATCH] * 2
        pcm = [np.empty((BATCH, 2), dtype=np.float32) for _ in range(2)]
        loop = RustBatchLoop(
            library=default_library(),
            instance=native,
            engine=engine,
            inputs=slots,
            outputs=slots,
            meter_views=[],
            meter_names=[],
            mode_views=[],
            samples=None,
            final_views=[np.empty((BATCH, 2)) for _ in range(2)],
            pcm_views=pcm,
        )
        events = iter(sorted(((round(e.time_seconds * rate), e.sequence, e.message) for e in plan.events)))
        event = next(events, None)
        report(status="rendering", durationSeconds=frames / rate, renderedSeconds=0)
        last = time.monotonic()
        reported = 0
        speed = 0.0
        peak = 0.0
        with open("master.wav", "wb") as output:
            output.write(stereo_wave_header(rate, frames))
            for start in range(0, frames, BATCH):
                count = min(BATCH, frames - start)
                messages = {}
                while event and event[0] < start + count:
                    messages.setdefault(event[0] - start, bytearray()).extend(event[2])
                    event = next(events, None)
                loop.render_midi(count, {index: bytes(data) for index, data in messages.items()})
                audio = pcm[0][:count]
                audio /= engine.zero_dbfs
                block_peak = float(np.max(np.abs(audio)))
                if not np.isfinite(block_peak):
                    raise ValueError("Invalid audio level")
                peak = max(peak, block_peak)
                output.write(audio.tobytes())
                now = time.monotonic()
                if now - last > 0.25:
                    current = (start + count) / rate
                    measured = (current - reported) / (now - last)
                    speed = 0.75 * speed + 0.25 * measured if speed else measured
                    report(status="rendering", durationSeconds=frames / rate, renderedSeconds=current, speed=speed)
                    last, reported = now, current
        return peak
    finally:
        if loop:
            loop.close()
        native.close()


def render(options):
    rate = options["sampleRate"]
    store = GenAssetService(audio_dir=Path("inputs").resolve())
    compiler = CompilerService(opcode_service=OpcodeService(icon_prefix="/icons"), gen_asset_service=store)
    request = PerformanceCsdExportRequest.model_validate_json(Path("request.json").read_bytes())
    singers = SingerAssets(
        SimpleNamespace(
            gen_audio_assets_dir=Path("inputs").resolve(),
            gen_audio_assets_max_count=0,
            gen_audio_assets_max_total_bytes=0,
            gen_audio_asset_gc_min_age_seconds=0,
        )
    )
    exporter = PerformanceExportService(
        compiler, store, singer_assets=singers, infer=True, quota=options["quota"], workdir="."
    )
    if options.get("format") == "zip":
        with open("audio.zip", "wb") as output:
            exporter.build_performance_csd_archive(request, output=output)
            if output.tell() > options["quota"]:
                raise ValueError("CSD exceeds temporary storage quota")
        report(status="finalizing")
        return
    plan = exporter.prepare_audio(request, rate)
    frames = round(plan.duration * rate)
    if frames > options["maxDuration"] * rate:
        raise ValueError("Duration limit exceeded")
    required = frames * 16 + 1048576
    required += sum(a.source_path.stat().st_size for a in plan.assets if a.source_path.name.startswith("soundin."))
    if required > options["quota"] or shutil.disk_usage(".").free < required:
        raise ValueError("Insufficient render space")
    Path("assets").mkdir()
    for asset in plan.assets:
        os.link(asset.source_path, asset.archive_path)
    for name, source in plan.sources.items():
        Path(name).write_text(source)
    report(status="compiling", durationSeconds=frames / rate)
    peak = synthesize(plan, rate, frames)
    report(
        status="analyzing",
        peak=peak,
        durationSeconds=frames / rate,
        warnings=[str(item) for item in plan.warnings][:20],
    )


if __name__ == "__main__":
    os.chdir(sys.argv[1])
    try:
        render(json.loads(Path("options.json").read_text()))
    except Exception as exc:
        report(status="failed", error=str(exc)[:512])
        raise
