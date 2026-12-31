from copy import deepcopy
import json
from pathlib import Path

import pytest

from backend.app.models.singer import expression_overrides, input_key, retain_lyrics, vocals
from backend.app.services.singer_phrases import phrases
from backend.app.services.score_sequencer import compile_score_track
from backend.tests.test_singer_layers import held, plan, config, Q
from backend.tests.test_singer_choir import render
from backend.tests.test_singer_preparation import request
from singer.ensemble import Ensemble
from singer.protocol import validate_request


def example():
    track = held()
    v = track.pads[0].vocals
    v.update(expressionOverrides=json.loads((Path(__file__).parent / "fixtures/singer/expression.json").read_text()),
             expression=[dict(noteId="a", dynamicsDb=[[0, 2]], vibrato=dict(rateHz=5, depthCents=40, delay=100))],
             phraseExpression=[dict(noteIds=["a"], control="dynamicsDb", points=[[0, -4], [10000, -4]])])
    return track, v, v["expressionOverrides"]["layers"]


def test_same_bank_three_expressions_and_cache(tmp_path):
    track, v, layers = example()
    vocals(v, [dict(id="a")])
    settings, engines = config(12, banks=1)
    settings["mode"] = "doubled"
    engine, = engines.values()
    engine.profile["controls"] = ["dynamicsDb", "vibrato"]
    p = plan(track, settings, engines)
    mixer = Ensemble(engines)
    render(p, mixer, tmp_path / "shared")
    lead, upper, lower = [call["notes"][0] for call in engine.calls]
    assert lead["expression"]["dynamicsDb"][0][1] == -2 and "vibrato" in lead["expression"]
    assert upper["expression"] == {"dynamicsDb": [[0, -6], [10000, -2]]}
    assert "expression" not in lower
    assert len(engine.calls[1]["cuts"]) == 3
    layers[0]["notes"][0]["controls"]["tension"] = dict(mode="override", interpolation="linear", points=[[0, 1]])
    assert input_key(plan(track, settings, engines)) == input_key(p)
    layers[0]["phrases"][0]["value"]["points"][0][1] = -11
    render(plan(track, settings, engines), mixer, tmp_path / "changed")
    assert len(engine.calls) == 4
    assert engine.calls[-1]["notes"][0]["expression"]["dynamicsDb"][0][1] == -9
    entry = p["ensemble"]["sections"][1]["expressions"][0]["notes"][0]
    entry["expression"]["tension"] = [[0, 0]]
    with pytest.raises(ValueError, match="unsupported_control"):
        validate_request(request(p), engines)


def test_middle_override_preserves_outer_time_domain_and_dedicated_bank():
    track, v, layers = example()
    source = track.pads[0]
    source.notes[0].duration_ticks = Q
    for i, name in enumerate("bc", 1):
        source.notes.append(source.notes[0].model_copy(update=dict(id=name, start_ticks=i * Q)))
        v["words"][0]["syllables"][0]["noteIds"].append(name)
    v["phraseExpression"][0].update(noteIds=list("abc"), points=[[0, -12], [10000, 0]])
    layers[0]["phrases"][0]["noteIds"] = ["b"]
    settings, engines = config(3, dedicated=[0, 1, 2])
    for engine in engines.values():
        engine.profile["controls"] = ["dynamicsDb"]
    pad = compile_score_track(track, 120).pads[0]
    global_line, = phrases(pad, v, 120, engine.profile)
    p = plan(track, settings, engines)
    upper = p["alternates"][0]["notes"]
    assert upper[0] == global_line.plan["notes"][0] and upper[2] == global_line.plan["notes"][2]
    assert upper[1]["expression"]["dynamicsDb"] == [[0, -8], [10000, -4]]
    assert all("expressions" not in s for s in p["ensemble"]["sections"])
    retain_lyrics(dict(vocals=v, notes=[dict(id="a")]))
    assert "phrases" not in layers[0]


def test_expression_validation_and_reserved_member_target():
    _, v, layers = example()
    layer = layers[0]
    for invalid in [dict(mode="off", points=[]), dict(mode="override", points=[[0, 4]], interpolation="linear")]:
        row = layer["notes"][0]["controls"]
        row["tension"] = invalid
        with pytest.raises(ValueError):
            vocals(v, [dict(id="a")])
        del row["tension"]
    layer["phrases"].append(deepcopy(layer["phrases"][0]))
    with pytest.raises(ValueError):
        vocals(v, [dict(id="a")])
    layer["phrases"].pop()
    future = v["expressionOverrides"]
    future["version"] = 2
    layer["target"].update(kind="member", memberId="part-1-2")
    expression_overrides(future, {"a"}, lambda points, bounds: None, allow_members=True)
    with pytest.raises(ValueError, match="unsupported_singer_version"):
        vocals(v, [dict(id="a")])


def test_expression_capability_is_required_for_shared_bank_differences():
    from backend.app.services.singer_client import RendererError
    from backend.app.services.singer_preparation import SingerPreparation

    class PreviousRenderer:
        def health(self):
            return dict(harmony=1, harmonyMembers=1, harmonySubdivisions=1, epoch="old")

    track, _, _ = example()
    cfg, engines = config(3, banks=1)
    for engine in engines.values():
        engine.profile["controls"] = ["dynamicsDb", "vibrato"]
    p = plan(track, cfg, engines)
    service = SingerPreparation(PreviousRenderer())
    try:
        with pytest.raises(RendererError, match="harmony_renderer_update_required"):
            service.prepare("old", p).result(timeout=2)
    finally:
        service.close()


def test_reduced_or_moved_choir_keeps_expression_dormant_until_restored():
    track, v, _ = example()
    del v["harmonyEdits"]
    cfg, engines = config(3, banks=1)
    for engine in engines.values():
        engine.profile["controls"] = ["dynamicsDb", "vibrato"]
    original = deepcopy(v)
    audible = plan(track, cfg, engines)
    reduced = dict(deepcopy(cfg), count=1, mode="solo")
    ids = ["part-0", "part-1", "part-2"]
    reduced["harmony"].update(version=2, lineupId="lead", activationOrder=ids, enabledPartIds=ids)
    for part, key in zip(reduced["harmony"]["parts"], ids, strict=True):
        part.update(partId=key, memberIds=[key + "-0"])
    single = plan(track, reduced, engines)
    track.instrument_id = "elsewhere"
    moved = plan(track, cfg, engines)
    assert input_key(moved) != input_key(audible)
    assert original == v
    overrides = v.pop("expressionOverrides")
    assert moved == plan(track, cfg, engines)
    track.instrument_id = "lead"
    assert single == plan(track, reduced, engines)
    v["expressionOverrides"] = overrides
    assert audible == plan(track, cfg, engines)
