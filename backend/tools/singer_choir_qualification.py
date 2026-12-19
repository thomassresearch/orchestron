"""Feed the versioned phrases.json on stdin in an isolated app container with a CPU Singer."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
import sys
from time import monotonic

import numpy as np

from backend.app.models.singer import ensemble_plan, neural_count
from backend.app.services.singer_preparation import SingerPreparation
from backend.tools.singer_qualification import phrase


def metrics(x):
    def rms(samples):
        return float(np.sqrt(np.mean(samples.astype(float) ** 2)))

    blocks = x[: len(x) // 2400 * 2400].reshape(-1, 4800)
    levels = np.sqrt(np.mean(blocks**2, axis=1))
    lo, hi = np.percentile(levels[levels > 0.001], [10, 90])
    return dict(
        peak=float(np.max(np.abs(x))),
        rms=rms(x),
        monoRatio=rms(x.mean(axis=1)) / rms(x),
        sideRms=rms((x[:, 0] - x[:, 1]) / 2),
        balanceDb=20 * float(np.log10(rms(x[:, 0]) / rms(x[:, 1]))),
        rangeDb=20 * float(np.log10(hi / lo)),
        lastMs=rms(x[-48:]),
    )


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--cases", nargs="+", default=["en:hybrid:1:4:16:32", "de:hybrid:1:4:16:32"])
    cli.add_argument("--seed", type=int, default=74)
    cli.add_argument("--reuse", action="store_true")
    cli.add_argument("--output", type=Path, default=Path("/tmp/choir"))
    args = cli.parse_args()
    args.output.mkdir(exist_ok=True)
    raw = sys.stdin.buffer.read()
    fixtures = json.loads(raw)
    service = SingerPreparation()
    try:
        client = service.client
        profile = client.voices()["voices"][0]
        pin = {k: profile[k] for k in ("bankId", "digest", "version", "adapterRevision")}
        health = client.health()
        print(
            json.dumps(
                dict(
                    fixture=sha256(raw).hexdigest(),
                    profile=pin,
                    provider=health["provider"],
                    worker=health["state"],
                    threads=health["threads"],
                )
            ),
            flush=True,
        )
        for case in args.cases:
            lang, mode, *sizes = case.split(":")
            part = phrase(client, fixtures[lang], lang, profile)
            for n in map(int, sizes):
                seed = args.seed if args.reuse else args.seed + n
                settings = dict(version=1, voices=[pin], count=n, mode=mode if n > 1 else "solo", seed=seed)
                plan = ensemble_plan([part], settings)
                begin = monotonic()
                take = service.prepare("qualification", plan).result()
                elapsed = monotonic() - begin
                info = take.metadata
                x = np.fromfile(take.path, dtype="<f4", offset=44).reshape(-1, 2)
                assert len(x) == part["frames"] and info["members"] == n and np.isfinite(x).all()
                hashes = info.get("sourceDigests", [info["digest"]])
                assert len(hashes) == neural_count(plan) == len(set(hashes))
                assert np.max(np.abs(x)) > 0.01
                if n > 1:
                    assert not np.array_equal(x[:, 0], x[:, 1])
                # Compare the first bank's phoneme boundaries to the common score.
                assert [r[0] for r in info["alignment"]] == [
                    p
                    for row in client.pronounce({k: part[k] for k in ("words", "language", "voice", "lexicon")})[
                        "syllables"
                    ]
                    for p in row["phones"]
                ]
                row = dict(
                    lang=lang,
                    mode=settings["mode"],
                    members=n,
                    seed=seed,
                    passes=len(hashes),
                    hits=info.get("cacheHits", 0),
                    seconds=elapsed,
                    peakMiB=info["rssKiB"] / 1024,
                    inputKey=take.key,
                    digest=info["digest"],
                    sources=hashes,
                    frames=len(x),
                    onset=info["alignment"][0][1],
                    release=info["alignment"][-1][-1],
                    warnings=info["warnings"],
                    **metrics(x),
                )
                if n == 1:
                    row["duplicateControl"] = metrics(np.repeat(x[:, :1], 2, axis=1))
                print(json.dumps(row), flush=True)
                shutil.copy(take.path, args.output / f"{lang}-{mode}-{n}.wav")
                service.discard("qualification", take.key)
    finally:
        service.close()


if __name__ == "__main__":
    main()
