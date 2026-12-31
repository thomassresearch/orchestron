from copy import deepcopy
import json
from pathlib import Path

import pytest

from orchestron.cli.orchestron_cli import build_runtime_config, normalize_performance_config, set_authored_version
from orchestron.song_occurrences import transpose_pattern
from orchestron.singer import vocals

FIXTURE = json.loads((Path(__file__).resolve().parents[4] / "backend/tests/fixtures/singer/contract.json").read_text())


def test_round_trip_and_runtime():
    config = deepcopy(FIXTURE["config"])
    for patch in ["voice", "piano", "voice"]:
        config["instruments"][0]["patchId"] = patch
        normalize_performance_config(config, [{"id": patch, "name": patch, "always_on": False}])
        set_authored_version(config)
        assert config["version"] == 41
        assert config["singerTakes"] == FIXTURE["config"]["singerTakes"]
        assert config["instruments"][0]["singer"] == FIXTURE["config"]["instruments"][0]["singer"]
        runtime = build_runtime_config(config)
        assert runtime["singer_takes"] == config["singerTakes"]
        track = runtime["score_tracks"][0]
        assert track["instrument_id"] == "lead"
        assert track["pads"][0]["vocals"] == FIXTURE["config"]["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]


def test_portable_reader_rejects_shared_invalid_cases():
    pad = FIXTURE["config"]["sequencer"]["scoreTracks"][0]["pads"][0]
    for key, value, code in FIXTURE["invalid"]:
        with pytest.raises(ValueError, match=code):
            vocals({**pad["vocals"], key: value}, pad["notes"])


def test_transposing_past_midi_limit_keeps_unassigned_text():
    pad = deepcopy(FIXTURE["config"]["sequencer"]["scoreTracks"][0]["pads"][0])
    pad.update(scaleRoot="C", mode="aeolian")
    pad["notes"][0]["pitch"] = 127
    result = transpose_pattern(
        {"name": "verse", "source": "score", "payload": pad}, {"chromaticSemitones": 1, "diatonicSteps": 0}
    )
    syllable = result["payload"]["vocals"]["words"][0]["syllables"][0]
    assert syllable["needsAttack"] and syllable["noteIds"] == ["n1"]


def test_clip_projection_uses_definition_and_binding():
    config = deepcopy(FIXTURE["config"])
    normalize_performance_config(config, [{"id": "piano", "name": "Piano", "always_on": False}])
    seq = config["sequencer"]
    seq["clipArrangement"] = deepcopy(FIXTURE["clip"])
    del seq["scoreTracks"][0]["pads"][0]["vocals"]
    track = build_runtime_config(config)["score_tracks"][0]
    assert track["instrument_id"] == "lead"
    assert track["pads"][0]["vocals"] == FIXTURE["clip"]["lanes"][0]["definitions"][0]["payload"]["vocals"]


def test_inspection_retains_vocal_payload_and_reports_local_audio():
    from orchestron.song_inspect import local_takes, vocal_details
    config = deepcopy(FIXTURE["config"])
    pad = config["sequencer"]["scoreTracks"][0]["pads"][0]
    assert local_takes(config)["singerTakes"]["count"] == 1
    assert vocal_details(pad)["vocals"]["language"] == pad["vocals"]["language"]
    assert config == FIXTURE["config"]
    pad["vocals"]["words"][0]["syllables"][0]["noteIds"].append("missing")
    with pytest.raises(ValueError):
        vocal_details(pad)


def test_two_words_on_one_note_survive_cli_runtime_projection():
    config = deepcopy(FIXTURE["config"])
    words = config["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]["words"]
    words.append(dict(id="more", text="noch",
                      syllables=[dict(id="next", text="noch", noteIds=["n1"], startPosition=6250)]))
    expected = deepcopy(words)
    normalize_performance_config(config, [{"id": "piano", "name": "Piano", "always_on": False}])
    track = build_runtime_config(config)["score_tracks"][0]
    assert track["pads"][0]["vocals"]["words"] == expected
    assert len(track["pads"][0]["notes"]) == 3


def test_harmony_survives_portable_runtime_projection():
    config = deepcopy(FIXTURE["config"])
    singer = config["instruments"][0]["singer"]
    singer["harmony"] = dict(version=1, method="diatonic", parts=[
        dict(interval=0, levelDb=0), dict(interval=2, levelDb=-3, voiceDigest=singer["voices"][0]["digest"])])
    expected = deepcopy(singer)
    normalize_performance_config(config, [{"id": "voice", "name": "Voice", "always_on": False}])
    set_authored_version(config)
    assert config["version"] == 41 and config["instruments"][0]["singer"] == expected
    assert build_runtime_config(config)["score_tracks"][0]["instrument_id"] == "lead"


def test_guided_pattern_identity_survives_runtime_projection():
    config = deepcopy(FIXTURE["config"])
    normalize_performance_config(config, [{"id": "piano", "name": "Piano", "always_on": False}])
    config["sequencer"]["clipArrangement"] = deepcopy(FIXTURE["clip"])
    lane = config["sequencer"]["clipArrangement"]["lanes"][0]
    guide = lane["definitions"][0]
    reference = dict(trackId=lane["id"], kind="score", patternId=guide["id"], interpretation="bass")
    binding = deepcopy(config["instruments"][0])
    binding.update(id="harmony-consumer", midiChannel=9)
    binding["singer"]["harmony"] = dict(
        version=1, method="diatonic", reference=reference, voiceLeading="smooth",
        parts=[dict(interval=0, levelDb=0), dict(interval=2, levelDb=-3)],
    )
    config["instruments"].append(binding)
    runtime = build_runtime_config(config)
    assert runtime["score_tracks"][0]["pads"][0]["pattern_id"] == guide["id"]
    reference["patternId"] = "removed"
    assert "pattern_id" not in build_runtime_config(config)["score_tracks"][0]["pads"][0]


@pytest.mark.parametrize("members", [False, True])
def test_edited_harmony_clip_and_baked_transposition(members):
    folder = Path(__file__).resolve().parents[4] / "backend/tests/fixtures/singer"
    config = deepcopy(FIXTURE["config"])
    config["instruments"][0]["singer"]["harmony"] = json.loads((folder / "harmony.json").read_text())["harmony"]
    clip = deepcopy(FIXTURE["clip"])
    clip["version"] = 15 if members else 14
    definition = clip["lanes"][0]["definitions"][0]
    edits = json.loads((folder / "layers.json").read_text())
    if members:
        config["instruments"][0]["singer"].update(count=12, mode="doubled")
        edits["version"] = 2
        edits["edits"].extend(json.loads((folder / "members.json").read_text()))
    for edit in edits["edits"]:
        edit["noteId"] = "n0"
    definition["payload"]["vocals"]["harmonyEdits"] = edits
    config["sequencer"]["clipArrangement"] = clip
    set_authored_version(config)
    assert config["version"] == (43 if members else 42)
    normalize_performance_config(config, [{"id": "piano", "name": "Piano", "always_on": False}])
    assert build_runtime_config(config)["score_tracks"][0]["pads"][0]["vocals"]["harmonyEdits"] == edits
    shifted = transpose_pattern(definition, {"chromaticSemitones": 1, "diatonicSteps": 0})
    upper = shifted["payload"]["vocals"]["harmonyEdits"]["edits"][0]
    assert [s["pitch"] for s in upper["segments"]] == [65, 66, 68, 70]
    if members:
        private = shifted["payload"]["vocals"]["harmonyEdits"]["edits"]
        assert private[2]["overrides"][0]["pitch"] == 70
        assert private[3]["segments"][1]["pitch"] == 72
        assert "pitch" not in private[3]["segments"][0]


def test_part_expression_clip_format_and_runtime():
    folder = Path(__file__).resolve().parents[4] / "backend/tests/fixtures/singer"
    config = deepcopy(FIXTURE["config"])
    clip = config["sequencer"]["clipArrangement"] = deepcopy(FIXTURE["clip"])
    layer = json.loads((folder / "expression.json").read_text().replace('"a"', '"n0"'))
    clip["lanes"][0]["definitions"][0]["payload"]["vocals"]["expressionOverrides"] = layer
    clip["version"] = 16
    set_authored_version(config)
    assert config["version"] == 44
    normalize_performance_config(config, [{"id": "voice", "name": "Voice", "always_on": False}])
    assert build_runtime_config(config)["score_tracks"][0]["pads"][0]["vocals"]["expressionOverrides"] == layer
