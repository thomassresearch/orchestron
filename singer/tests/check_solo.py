"""Run on stdin inside a provisioned Singer container, bypassing the audio cache."""

from singer import ufr
from singer.engine import Engines
from singer.install import ROOT, VERSION
from singer.lexicon import Chiaki
from singer.protocol import validate_part


def check(adapter):
    profile = adapter.profile
    voice = profile["digest"]
    plan = dict(
        language="en",
        words=["home"],
        frames=36000,
        quality="final",
        recipe=profile["recipe"],
        voice=voice,
        lexicon=profile["lexicon"],
        notes=[dict(start=2400, end=33600, pitch=60, velocity=90, syllable=0)],
    )
    syllables = validate_part(plan, adapter)
    engines = Engines()

    def render(**changes):
        return engines[voice].render(dict(plan, **changes), syllables, lambda stage: None)[0]

    first = render()
    second = render(takeRevision=123456)
    assert first != second
    assert first == render()
    engines.clear()
    assert second == render(takeRevision=123456)
    print(profile["bankId"], "reproducible")


check(Chiaki(ROOT / VERSION))
if ufr.ROOT.exists():
    for adapter in ufr.adapters(ufr.ROOT).values():
        check(adapter)
