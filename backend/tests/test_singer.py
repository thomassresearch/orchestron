from copy import deepcopy
import json
from pathlib import Path

import pytest

from backend.app.models.authored_formats import requirements
from backend.app.models.export import ExportPerformanceConfig
from backend.app.models.performance import PerformanceBase
from backend.app.models.rack_bindings import remap_bindings
from backend.app.models.session import SessionScorePadConfig, SessionInstrumentAssignment
from backend.app.models.singer import input_key, vocals

FIXTURE = json.loads((Path(__file__).parent / "fixtures/singer/contract.json").read_text())
CONFIG = FIXTURE["config"]
PAD = CONFIG["sequencer"]["scoreTracks"][0]["pads"][0]


def test_missing_dependencies_are_valid_and_remap_preserves_binding():
    document = deepcopy(CONFIG)
    remap_bindings(document["instruments"], {"piano": "singer"})
    binding = document["instruments"][0]
    assert binding["id"] == "lead"
    assert (
        SessionInstrumentAssignment(id="lead", patch_id="singer", singer=binding["singer"]).singer == binding["singer"]
    )
    result = ExportPerformanceConfig.model_validate(document).model_dump(by_alias=True)
    assert result["instruments"][0]["singer"] == binding["singer"]
    assert result["singerTakes"] == CONFIG["singerTakes"]
    assert (
        input_key({**FIXTURE["canonicalInput"], "words": ["U" + chr(776) + "ber"], "tempo": 120.0})
        == result["singerTakes"]["selections"][0]["inputKey"]
    )


@pytest.mark.parametrize("key,value,code", FIXTURE["invalid"])
def test_invalid_vocal_payload(key, value, code):
    with pytest.raises(ValueError, match=code):
        vocals({**PAD["vocals"], key: value}, PAD["notes"])


def test_no_inline_audio_or_invalid_config():
    for key, value in [("count", 33), ("voices", []), ("ready", True)]:
        doc = deepcopy(CONFIG)
        doc["instruments"][0]["singer"][key] = value
        with pytest.raises(ValueError):
            PerformanceBase(name="song", config=doc)
    for key, value in [("size", 4), ("path", "/tmp/file"), ("digest", "bad")]:
        doc = deepcopy(CONFIG)
        doc["singerTakes"]["selections"][0][key] = value
        with pytest.raises(ValueError):
            PerformanceBase(name="song", config=doc)
    with pytest.raises(ValueError, match="invalid_singer"):
        ExportPerformanceConfig.model_validate({"version": 41, "singer_takes": {"pcm": []}})
    with pytest.raises(ValueError, match="singer_format"):
        ExportPerformanceConfig.model_validate({"version": 40, "singer_takes": CONFIG["singerTakes"]})
    with pytest.raises(ValueError, match="dangling_singer_note"):
        SessionScorePadConfig(pad_index=0, vocals=PAD["vocals"])


def test_only_history_needs_new_version():
    for history in [
        {"deviceChange": {"source": "score", "device": {"pads": [PAD]}}},
        {"material": {"racks": [{"bindings": [{"binding": CONFIG["instruments"][0]}]}]}},
        {"changes": [{"path": ["lanes", 0, "definitions", 0, "payload", "vocals"]}]},
    ]:
        doc = {"sequencer": {"clipHistory": {"entries": [history]}}}
        need = requirements(doc, lambda _: False)
        assert (need.minimum(0), need.minimum(0, recovery=True)) == (41, 23)
        with pytest.raises(ValueError, match="singer_format"):
            PerformanceBase(name="song", config=dict(doc, version=40))


def test_history_cannot_hide_a_malformed_curve_or_an_old_clip_format():
    from backend.app.models.singer import singer_features

    definition = {"source": "score", "kind": "pattern", "payload": deepcopy(PAD)}
    model = {"version": 13, "lanes": [{"source": "score", "definitions": [definition]}]}
    path = ["lanes", 0, "definitions", 0, "payload", "vocals", "expression", 0, "pitchCents", 0, 1]
    change = {"kind": "replace", "path": path, "before": -35, "after": 40}
    history = {"version": 2, "entries": [{"changes": [change]}], "basis": deepcopy(model), "cursor": 0}
    doc = {"version": 41, "sequencer": {"clipArrangement": model, "clipHistory": history}}
    assert singer_features(doc)
    change["after"] = 201
    with pytest.raises(ValueError):
        singer_features(doc)
    model["version"] = 12
    with pytest.raises(ValueError, match="singer_clip_version"):
        singer_features(doc)


def test_singer_aggregate_limits_and_malformed_overrides():
    v = deepcopy(PAD["vocals"])
    v["words"][0]["separator"] = "ü" * 32768
    with pytest.raises(ValueError, match="singer_limit"):
        vocals(v, PAD["notes"])
    v["words"][0]["separator"] = " "
    v["words"][0]["syllables"][0]["overrides"][0]["weights"] = [0.5]
    with pytest.raises(ValueError):
        vocals(v, PAD["notes"])
    v = deepcopy(PAD["vocals"])
    v["expression"][0]["pitchCents"][0][1] = float("nan")
    with pytest.raises(ValueError):
        vocals(v, PAD["notes"])


def test_summary_is_derived_from_graph_without_a_voicebank():
    from backend.app.models.patch import PatchDocument
    from backend.app.services.patch_service import PatchService

    for opcode, expected in (("singer", True), ("oscili", False)):
        graph = {"nodes": [{"id": "source", "opcode": opcode, "params": {}}], "connections": []}
        summary = PatchService._list_item(PatchDocument(name="Fixture", graph=graph))
        assert summary.has_singer is expected


def test_shared_clip_is_valid_even_when_dormant():
    doc = deepcopy(CONFIG)
    doc["sequencer"]["clipArrangement"] = deepcopy(FIXTURE["clip"])
    assert PerformanceBase(name="song", config=doc).config["sequencer"]["clipArrangement"] == FIXTURE["clip"]
    doc["sequencer"]["clipArrangement"]["version"] = 12
    with pytest.raises(ValueError, match="singer_clip_version"):
        PerformanceBase(name="song", config=doc)
