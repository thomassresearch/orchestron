"""Run via stdin in the private image with --network none and --memory 4g."""

from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from backend.app.models.singer import ensemble_plan, neural_count
from singer import ufr
from singer.engine import Engines
from singer.ensemble import Ensemble, finish
from singer.protocol import validate_part


def check():
    adapters = ufr.adapters(ufr.ROOT)
    engines = Engines()
    assert len(adapters) == 6
    for language, word in (("en", "home"), ("de", "Licht")):
        parts, rows, pins = [], [], []
        for digest, adapter in adapters.items():
            profile = adapter.profile
            plan = dict(
                language=language,
                words=[word],
                frames=36000,
                quality="final",
                recipe=profile["recipe"],
                voice=digest,
                lexicon=profile["lexicon"],
                notes=[dict(start=2400, end=33600, pitch=60, velocity=90, syllable=0)],
            )
            syllables = validate_part(plan, adapter)
            pcm, _ = engines[digest].render(plan, syllables, lambda stage: None)
            audio = np.frombuffer(pcm, "<f4")
            assert len(audio) == 72000 and np.isfinite(audio).all() and abs(audio).max() > 0.001
            print(profile["bankId"], language, abs(audio).max(), flush=True)
            parts.append(plan)
            rows.append(syllables)
            pins.append({k: profile[k] for k in ("bankId", "version", "adapterRevision", "digest")})
        assert len(set(engines.values())) == 1
        plan = ensemble_plan(parts[:4], dict(version=1, voices=pins[:4], count=4, mode="hybrid"))
        ensemble = Ensemble(engines)
        metadata = []
        with TemporaryDirectory() as scratch:
            for i in range(neural_count(plan)):
                mix, info = ensemble.step(plan, rows[:4], Path(scratch) / "mix", lambda stage: None, i)
                metadata.append(info)
            pcm, result = finish(plan, mix, metadata)
            assert len(pcm) == 36000 * 8 and result["members"] == 4


check()
