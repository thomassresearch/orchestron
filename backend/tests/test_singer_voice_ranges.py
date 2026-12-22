"""Check source-controlled listening decisions without installing the voicebanks."""

from pathlib import Path
import re

import yaml

from singer.protocol import PROFILE
from singer.ufr import VOICES, profile


def midi(note):
    match = re.fullmatch(r"(C#?|D#?|E|F#?|G#?|A#?|B)(-1|[0-9])", note)
    assert match, note
    key, octave = match.groups()
    pitch = 12 * (int(octave) + 1) + "C C# D D# E F F# G G# A A# B".split().index(key)
    assert 0 <= pitch <= 127
    return pitch


def test_ranges_match_pinned_profiles_and_preserve_unknown_limits():
    data = Path(__file__).parents[1] / "app/data/singer_voice_ranges.yaml"
    catalog = yaml.safe_load(data.read_text(encoding="utf-8"))
    assert catalog["version"] == 1
    voices = catalog["voices"]
    installed = {p["digest"]: p for p in (PROFILE, *map(profile, VOICES))}
    assert len(voices) == len(installed)
    assert {v["digest"] for v in voices} == installed.keys()
    for voice in voices:
        pin = installed[voice["digest"]]
        assert (voice["bankId"], voice["version"]) == (pin["bankId"], pin["version"])
        if pin is PROFILE:
            assert voice["source"] == "publisher"
            assert voice["comfortable"] == ["C3", "G5"]
            assert voice["extended"] == ["G#2", "G#5"]
        elif voice["source"] == "pending":
            assert voice["comfortable"] is None and voice["extended"] is None
            continue
        else:
            assert voice["source"] in {"listening", "publisher"}
        low, high = map(midi, voice["comfortable"])
        bottom, top = map(midi, voice["extended"])
        assert bottom <= low <= high <= top
