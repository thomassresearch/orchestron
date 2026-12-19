"""Validate measured coverage. Print only aggregate, non-project evidence to stdout."""

from hashlib import sha256
import itertools
import json
from pathlib import Path
import sys

import numpy as np


def rows(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line]


def quantiles(values):
    return [round(float(n), 6) for n in np.percentile(values, [0, 50, 95, 100])]


def latency(samples, voiced):
    return dict(
        n=len(samples),
        wallSeconds=quantiles([r["totalSeconds"] for r in samples]),
        timelineRTF=quantiles([r["totalSeconds"] * 48000 / r["frames"] for r in samples]),
        voicedRTF=quantiles([r["totalSeconds"] * 48000 / r.get("voicedFrames", voiced) for r in samples]),
        cpuSeconds=quantiles([r["cpuSeconds"] for r in samples]),
        peakKiB=max(r["rssKiB"] for r in samples),
        maxWavBytes=max(r["bytes"] for r in samples),
        medianMs={
            key: round(float(1000 * np.median([r[key] for r in samples])), 4)
            for key in (
                "queueSeconds",
                "pronounceSeconds",
                "loadSeconds",
                "renderSeconds",
                "transferSeconds",
                "cacheSeconds",
            )
        },
        medianStageMs={
            k: round(float(1000 * np.median([r["stages"][k] for r in samples])), 3) for k in samples[0]["stages"]
        },
    )


def solo(folder, lang, voiced, trials):
    cold = [rows(folder / f"cold-{lang}-{n}.jsonl") for n in (1, 2, 3)]
    assert all(batch[0]["provider"] == "CPUExecutionProvider" for batch in cold)
    warm = cold[2][2:]
    assert len(warm) == 20 and all(r["iteration"] > 0 for r in warm)
    report = dict(cold=latency([batch[1] for batch in cold], voiced), warm=latency(warm, voiced))
    for name, data in trials.items():
        series = [r for r in data if r["language"] == lang]
        for seconds in (1.5, 4.5, 10, 20):
            sample = [r for r in series if r["duration"] == seconds]
            assert len(sample) == 3
            report[f"{name}-{seconds}s"] = latency(sample, voiced)
        if name == "loaded":
            demos = [r for r in series if r["duration"] is None][:20]
            assert len(demos) == 20
            report["loaded"] = latency(demos, voiced)
    return report


def choir(folder):
    report = []
    for load, lang, mode in itertools.product(("", "load-"), ("en", "de"), ("hybrid", "doubled", "independent")):
        header, *cases = rows(folder / f"{load}{lang}-{mode}.jsonl")
        assert header["provider"] == "CPUExecutionProvider"
        mix = cases.pop() if load else None
        if load:
            assert mix["min_second_peak"] > 0 and mix["renderer"] == "single"
        assert [r["members"] for r in cases] == ([1, 4, 16, 32] if mode == "hybrid" else [4, 16, 32])
        for r in cases:
            count = r["members"]
            if not load:
                audio = (folder / "choir" / f"{lang}-{mode}-{count}.wav").read_bytes()
                assert len(audio) == 44 + r["frames"] * 8
                assert sha256(audio[44:]).hexdigest() == r["digest"]
            expected = {"hybrid": min(4, count), "doubled": 1, "independent": count}[mode]
            assert r["hits"] == 0 and r["passes"] == expected == len(set(r["sources"]))
            assert r["peak"] < 1 and r["monoRatio"] > 0.5
            report.append(
                dict(
                    load=bool(load),
                    language=lang,
                    mode=r["mode"],
                    n=count,
                    passes=expected,
                    digest=r["digest"],
                    seconds=round(r["seconds"], 3),
                    peakMiB=round(r["peakMiB"], 2),
                    peak=round(r["peak"], 5),
                    rms=round(r["rms"], 5),
                    monoRatio=round(r["monoRatio"], 4),
                    balanceDb=round(r["balanceDb"], 3),
                    rangeDb=round(r["rangeDb"], 3),
                    lastMs=round(r["lastMs"], 6),
                )
            )
    return report


def transport(folder, loaded):
    result = {}
    settings = None
    for stage in ("backing", "idle", "prepared", "loaded", "paused", "limited"):
        raw = folder / (stage + "-browser.json")
        if stage in ("paused", "limited") and not raw.exists():
            continue
        clients = json.loads(raw.read_text())
        servers = {r["renderer"]: r for r in rows(folder / (stage + "-render.jsonl"))}
        assert set(servers) == {"single", "parallel"} and len(clients) == 2
        for mode, client in zip(("single", "parallel"), clients, strict=True):
            server = servers[mode]
            settings = settings or client["latencySettings"]
            assert client["latencySettings"] == settings
            assert server["backing_seconds"] >= 600 and server["min_second_peak"] > 0
            assert server["rendered"] >= client["written"] >= client["read"] >= 600 * 48000
            assert server["vocals"] == client["vocals"] == (stage in ("prepared", "loaded", "paused", "limited"))
            if stage in ("limited", "loaded"):
                jobs = loaded if stage == "loaded" else rows(folder / "limited-cpu.jsonl")
                start = client["start"] / 1000
                end = client["end"] / 1000
                assert jobs[0]["start"] <= start
                assert jobs[-1]["start"] + jobs[-1]["totalSeconds"] >= end
                busy = sum(max(0, min(end, r["start"] + r["totalSeconds"]) - max(start, r["start"])) for r in jobs)
                assert busy >= 0.99 * (end - start)
            expected = list(range(0, server["rendered"], 480000)) if server["vocals"] else []
            exact = server.get("starts", []) == expected and server.get("events", 0) == len(expected)
            result.setdefault(stage, {})[mode] = dict(
                workers=server["workers"],
                kernel=server["sequencer"],
                csd=server["sha256"],
                requests=server["requests"],
                workletRead=client["read"],
                workletWritten=client["written"],
                underruns=client["underruns"],
                overruns=client["overruns"],
                seconds=server["backing_seconds"],
                refillsMs=[round(float(t), 3) for t in server["refill_ms"]],
                misses=server["misses"],
                errors=server.get("errors", 0),
                starts=server.get("events", 0),
                exactStarts=exact,
            )
            if stage in ("limited", "loaded"):
                result[stage][mode]["inferenceOverlapSeconds"] = round(busy, 3)
    return dict(browser=clients[0]["browser"], latency=settings, conditions=result)


def main(folder):
    score = Path("backend/tests/fixtures/singer/phrases.json").read_bytes()
    trials = {name: rows(folder / f"{name}-cpu.jsonl") for name in ("idle", "loaded")}
    report = dict(
        fixture=sha256(score).hexdigest(), solo={}, choir=choir(folder), browser=transport(folder, trials["loaded"])
    )
    for language, row in json.loads(score).items():

        def frame(tick):
            return round(tick * 512 * 48000 / 44100)

        voiced = sum(frame(b) - frame(a) for _, a, b in row["notes"])
        report["solo"][language] = solo(folder, language, voiced, trials)
    clocks = rows(folder / "clock-cython.jsonl") + rows(folder / "clock-python.jsonl")
    cases = {(c["kernel"], c["mode"], c["block"], c["rate"]) for c in clocks}
    assert len(clocks) == 16 and cases == set(
        itertools.product(("python", "cython"), ("single", "parallel"), (1, 32), (44100, 48000))
    )
    assert all(c["count"] == 100 and c["maxError"] <= c["block"] for c in clocks)
    if (folder / "limited-cpu.jsonl").is_file():
        limited = rows(folder / "limited-cpu.jsonl")
        assert rows(folder / "limited-warmup.jsonl")[0]["threads"] == 2
        report["limitedDemos"] = {
            lang: latency([x for x in limited if x["language"] == lang and x["duration"] is None], None)
            for lang in ("en", "de")
        }
    report["clock"] = clocks
    report["passage"] = rows(folder / "passage.jsonl")
    report["takes"] = rows(folder / "replay.jsonl")
    report["limits"] = rows(folder / "limits.log")[0]
    report["faults"] = json.loads((folder / "faults.log").read_text().splitlines()[-1])
    assert len(report["passage"]) == 2
    assert len({r["sha256"] for r in report["passage"]}) == 1
    assert all(r["misses"] == r["errors"] == 0 for r in report["passage"])
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
