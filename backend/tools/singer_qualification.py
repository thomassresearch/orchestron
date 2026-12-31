"""Run from the app container with backend/tests/fixtures/singer/phrases.json on stdin."""

import argparse
import json
from pathlib import Path
import shutil
import sys

import numpy as np
from time import monotonic

from backend.app.services.singer_preparation import SingerPreparation


def phrase(client, fixture, lang, profile):
    words = fixture["text"].removesuffix(" +").replace(",", "").split()
    inputs = dict(words=words, language=lang, voice=profile["digest"], lexicon=profile["lexicon"])
    rows = client.pronounce(inputs)["syllables"]
    assert len(rows) == len(fixture["notes"]) - 1

    def frame(t):
        return round(t * 512 * 48000 / 44100)

    notes = [
        dict(start=frame(start), end=frame(end), pitch=pitch, velocity=100, syllable=min(i, len(rows) - 1))
        for i, (pitch, start, end) in enumerate(fixture["notes"])
    ]
    return dict(inputs, notes=notes, recipe=profile["recipe"], frames=notes[-1]["end"], quality="final")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=6)
    parser.add_argument("--output", type=Path, default=Path("/tmp/singer-demo"))
    parser.add_argument("--language", choices=["de", "en"])
    parser.add_argument("--controls", action="store_true", help="Exercise manual German phones and per-note envelopes")
    args = parser.parse_args()
    fixtures = json.load(sys.stdin)
    args.output.mkdir(exist_ok=True)
    service = SingerPreparation()
    try:
        client = service.client
        profile = client.voices()["voices"][0]
        health = client.health()
        print(
            json.dumps(
                dict(
                    build=health["build"],
                    threads=health["threads"],
                    provider=health["provider"],
                    credit=profile["credit"],
                )
            ),
            flush=True,
        )
        for lang in [args.language] if args.language else fixtures:
            plan = phrase(client, fixtures[lang], lang, profile)
            if args.controls:
                plan["notes"][0]["expression"] = dict(
                    pitchCents=[[0, -50], [5000, 0]],
                    tension=[[0, 0.25]],
                    breathiness=[[10000, -0.2]],
                    dynamicsDb=[[0, -3], [10000, 0]],
                    vibrato=dict(delay=5000, rateHz=5, depthCents=15),
                )
                if lang == "de":
                    plan["overrides"] = [
                        dict(
                            word=len(plan["words"]) - 1,
                            alphabet=profile["languages"][lang],
                            phones=["d", "i", "ch"],
                            weights=[0.8, 1.2, 1],
                            onsetMs=15,
                        )
                    ]
            for i in range(args.runs):
                plan["takeRevision"] = i
                start = monotonic()
                take = service.prepare("qualification", plan).result(timeout=130)
                elapsed = monotonic() - start
                start = monotonic()
                cached = service.prepare("qualification", plan).result()
                assert take is cached
                cache = monotonic() - start
                if not i:
                    shutil.copyfile(take.path, args.output / (lang + ".wav"))
                fields = take.metadata.copy()
                if lang == "de":
                    assert [p[0] for p in fields["alignment"][-3:]] == ["d", "i", "ch"]
                pcm = np.fromfile(take.path, dtype="<f4", offset=44).reshape(-1, 2)
                assert np.array_equal(pcm[:, 0], pcm[:, 1])
                fields["peak"] = float(np.max(np.abs(pcm)))
                fields["rms"] = float(np.sqrt(np.mean(pcm**2)))
                assert fields["rms"] > 1e-5
                del fields["alignment"]
                print(
                    json.dumps(dict(fields, language=lang, iteration=i, totalSeconds=elapsed, cacheSeconds=cache)),
                    flush=True,
                )
                service.discard("qualification", take.key)
    finally:
        service.close()


if __name__ == "__main__":
    main()
