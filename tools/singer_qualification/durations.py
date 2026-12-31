"""Run on stdin in the app. Alternate languages, bound each request and time fresh synthesis."""

import json
from pathlib import Path
import sys
import time

from backend.app.services.singer_preparation import SingerPreparation
from backend.tools.singer_qualification import phrase


def stretch(part, seconds):
    # End short cases on complete words, preserving the two-note melisma for the full demo.
    count = {1.5: 2, 4.5: 5}.get(seconds, len(part["notes"]))
    notes = part["notes"][:count]
    words = part["words"]
    if count < len(part["notes"]):
        # "Über" uses two syllables, as does "Dächern" at the five-note boundary.
        end = {2: 1, 5: 3}[count] if part["language"] == "de" else count
        words = words[:end]
    if seconds == 20:
        offset = notes[-1]["end"]
        syllables = notes[-1]["syllable"] + 1
        notes = notes + [
            dict(n, start=n["start"] + offset, end=n["end"] + offset, syllable=n["syllable"] + syllables) for n in notes
        ]
        words = words * 2
    frames = round(seconds * 48000)
    scale = frames / notes[-1]["end"]
    return dict(
        part,
        words=words,
        frames=frames,
        notes=[dict(n, start=round(n["start"] * scale), end=round(n["end"] * scale)) for n in notes],
    )


def main():
    duration = int(sys.argv[1])
    service = SingerPreparation()
    try:
        client = service.client
        fixture = json.loads(Path("backend/tests/fixtures/singer/phrases.json").read_text())
        voice = client.voices()["voices"][0]
        demos = {lang: phrase(client, row, lang, voice) for lang, row in fixture.items()}
        # Overlap the complete transport interval, including Chrome and worker startup.
        deadline = time.time() + duration
        i = 0
        while True:
            for lang, demo in demos.items():
                seconds = (1.5, 4.5, 10, 20)[i % 4] if i < 12 else None
                plan = dict(stretch(demo, seconds) if seconds else demo, takeRevision=i + 100)
                begin = time.time()
                take = service.prepare("duration", plan).result(timeout=130)
                elapsed = time.time() - begin
                metadata = take.metadata.copy()
                del metadata["alignment"]
                assert take.path.stat().st_size == 44 + plan["frames"] * 8
                assert not metadata.get("cacheHits")
                cache = time.perf_counter()
                assert service.prepare("duration", plan).result() is take
                hit = time.perf_counter() - cache
                print(
                    json.dumps(
                        dict(
                            metadata,
                            language=lang,
                            iteration=i,
                            duration=seconds,
                            start=begin,
                            totalSeconds=elapsed,
                            cacheSeconds=hit,
                            voicedFrames=sum(n["end"] - n["start"] for n in plan["notes"]),
                        )
                    ),
                    flush=True,
                )
                service.discard("duration", take.key)
            i += 1
            if i >= (32 if duration and "--soak-only" not in sys.argv else 12) and time.time() > deadline:
                break
    finally:
        service.close()


if __name__ == "__main__":
    main()
