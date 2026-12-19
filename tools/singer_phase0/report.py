"""Check trial coverage and summarize the CPU-only phase-0 evidence."""

from collections import Counter
import hashlib
import json
import math
from pathlib import Path
from statistics import median
import sys

ROOT = Path(__file__).resolve().parents[2]


def read_rows(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def stats(rows):
    def field(key):
        return [row[key] for row in rows]

    wall = sorted(field("wall_s"))
    assert all(row["provider"] == "CPUExecutionProvider" and row["sessions"] == 8 for row in rows)
    assert all(row["peak"] > 0 and row["size"] == round(row["audio_s"] * 48000) * 8 for row in rows)
    synth = median(field("synth_s"))
    return dict(
        n=len(rows),
        audio_s=rows[0]["audio_s"],
        voiced_s=rows[0]["voiced_s"],
        synth_s=synth,
        rtf=synth / rows[0]["audio_s"],
        voiced_rtf=synth / rows[0]["voiced_s"],
        wall_s=median(wall),
        wall_p95_s=wall[math.ceil(0.95 * len(wall)) - 1],
        range_s=[wall[0], wall[-1]],
        cpu_s=median(field("cpu_s")),
        rss_high_kib=max(field("rss_kib")),
        distinct_takes=len(set(field("sha256"))),
        convert_s=median(field("convert_s")),
        overhead_s=median(row["wall_s"] - row["server_s"] for row in rows),
        stages_s={k: median(row["stages"][k] for row in rows) for k in rows[0]["stages"]},
    )


def playback(root, name, seconds=600):
    browser = json.loads((root / f"{name}-browser.json").read_text())
    render = sorted(read_rows(root / f"{name}-render.jsonl"), key=lambda row: row["renderer"], reverse=True)
    assert len(browser) == len(render) == 2
    for b, r in zip(browser, render, strict=True):
        assert b["port"] == {"single": "18871", "parallel": "18872"}[r["renderer"]]
        assert r["backing_peak"] > 0 and b["sampleRate"] == 48000
        assert r["rendered"] >= b["read"] >= seconds * 48000
        assert r["vocals"] == b["vocals"] == (name in {"loaded", "limited", "prepared", "resident"})
        # Archived runs predate the per-second backing activity guard.
        if "backing_end_step" in r and not r["replay_original"]:
            assert r["backing_seconds"] >= seconds and r["min_second_peak"] > 0.01
        assert r["start"] <= b["start"] / 1000 + 1 and r["end"] >= b["end"] / 1000 - 1
        r.update(underruns=b["underruns"], consumed=b["read"])
    return render, max(row["start"] for row in browser) / 1000, min(row["end"] for row in browser) / 1000


def overlap(rows, start, end):
    """Exclude startup and shutdown straddlers using the shared wall clock."""
    return [row for row in rows if start <= row["end_epoch"] - row["wall_s"] and row["end_epoch"] <= end]


def report(root):
    play = {name: playback(root, name) for name in ("backing", "idle", "prepared", "loaded", "limited")}
    assert len({r["sha256"] for runs, _, _ in play.values() for r in runs}) == 1
    benchmarks = {}
    coverage = {}
    for condition in ("solo", "loaded", "limited"):
        requests = []
        for lang in ("en", "de"):
            name = f"{condition}-{lang}"
            status, *rows = read_rows(root / f"{name}.jsonl")
            assert status["arch"] == "aarch64" and status["mode"] == "0o660"
            assert rows[0]["cold"] and all(row["language"] == lang for row in rows)
            requests.extend(rows)
            assert all(row["threads"] == (2 if condition == "limited" else 4) for row in rows)
            if condition == "limited":
                sample = rows[1:]
            else:
                # Fixed 20-pass demo sample plus 12 fixed-length runs. Keep tail work out of the distribution.
                sample = rows[1:33]
                assert Counter(r["duration"] for r in sample) == dict.fromkeys(["1.5", "4.5", "10", "20"], 3) | {
                    "demo": 20
                }
            assert not any(row["cold"] for row in sample)
            if condition != "solo":
                _, start, end = play[condition]
                sample = overlap(sample, start, end)
                assert len(sample) >= (10 if condition == "limited" else 30)
            elif lang == "en" and (root / "isolated-lengths-en.jsonl").exists():
                # The initial duration sweep overlapped a browser smoke check.
                # Use the full repeat for all four lengths, retaining both logs.
                extra = read_rows(root / "isolated-lengths-en.jsonl")[2:]
                assert all(r["threads"] == 4 and not r["cold"] and r["language"] == lang for r in extra)
                assert Counter(r["duration"] for r in extra) == dict.fromkeys(["1.5", "4.5", "10", "20"], 3)
                sample = sample[:20] + extra
            benchmarks[name] = {
                k: stats([row for row in sample if row["duration"] == k])
                for k in dict.fromkeys(row["duration"] for row in sample)
            }
        if condition != "solo":
            busy = sum(max(0, min(end, r["end_epoch"]) - max(start, r["end_epoch"] - r["wall_s"])) for r in requests)
            assert 0.95 <= busy / (end - start) <= 1.001
            coverage[condition] = dict(simultaneous_s=end - start, client_busy_s=busy)
    cold = [read_rows(root / f"cold-{n}.jsonl")[1:] for n in (1, 2, 3)]
    restarts = {}
    for i, lang in enumerate(("en", "de")):
        runs = [pair[i] for pair in cold]
        assert all(r["language"] == lang and r["cold"] for r in runs)
        restarts[lang] = dict(load_s=[r["load_s"] for r in runs], **stats(runs))
    files = [
        "backend/tests/fixtures/singer/phrases.json",
        "backend/tests/fixtures/parallel_render/qualification_workloads.json",
        "frontend/src/audio/browserClockProcessor.js",
        "frontend/src/audio/browserClockWorker.ts",
        "tools/chiaki/singer.py",
        "tools/chiaki/score.py",
        "tools/chiaki/german.py",
    ]
    return dict(
        benchmarks=benchmarks,
        playback={name: p[0] for name, p in play.items()},
        coverage=coverage,
        restarts=restarts,
        source_hashes={f: hashlib.sha256((ROOT / f).read_bytes()).hexdigest() for f in files},
    )


if __name__ == "__main__":
    print(json.dumps(report(Path(sys.argv[1])), indent=2, allow_nan=False))
