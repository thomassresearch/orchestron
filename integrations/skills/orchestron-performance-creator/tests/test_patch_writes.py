"""Both standalone clients share the compile and conditional-write contract."""

import json
from pathlib import Path

import pytest

from orchestron.cli import orchestron_cli as cli

from orchestron_patch.cli import orchestron_patch_cli as pc


@pytest.fixture
def synth(library, patch_cli, tmp_path):
    file = tmp_path / "synth.json"
    file.write_text(json.dumps({"name": "L" * 128, "family": "subtractive", "performance_controllers": [
        {"id": "attack", "target": "amp_madsr.iatt", "min": .001, "max": 1, "default": .2}]}))
    created = patch_cli("patch", "create", file)
    assert created["compile"]["state"] == "compiled"
    patch = created["patch"]
    assert len(patch["name"]) == 128
    assert patch["performance_controllers"][0]["node_id"] == "attack"
    assert patch_cli("patch", "compile", patch["id"])["orc"]
    assert library.get("/api/sessions").json() == []
    assert len(library.get("/api/patches").json()) == 1
    return patch


def test_formula_preflights_exact_draft_and_preserves_failed_target(library, run_cli, synth):
    path = "/api/patches/" + synth["id"]
    synth["graph"]["nodes"].append(
        {"id": "limiter", "opcode": "maxalloc", "params": {"icount": 4}, "position": {"x": 0, "y": 0}})
    library.put(path, json={"graph": synth["graph"], "instrument_type": "percussion"}).raise_for_status()
    before = library.get(path).json()
    set_formula = ("patches", "formulas", "set", synth["id"], "--target")
    error = run_cli(*set_formula, "limiter.icount", "--expression", "2 + 2", error="backend_validation_error")
    assert "maxalloc" in error["message"]
    assert library.get(path).json() == before
    run_cli(*set_formula, "amp_madsr.iatt", "--expression", "in1 * 0.5")
    changed = library.get(path).json()
    assert changed["instrument_type"] == "percussion"
    assert changed["graph"]["ui_layout"]["input_formulas"]["amp_madsr::iatt"]["expression"] == "in1 * 0.5"
    run_cli("patches", "formulas", "clear", synth["id"], "--target", "amp_madsr.iatt")
    assert library.get(path).json()["graph"] == before["graph"]
    assert library.get("/api/sessions").json() == []


def test_formula_write_conflict_during_compile(library, run_cli, synth, monkeypatch):
    path = "/api/patches/" + synth["id"]
    original = cli.ApiClient.post

    def race(self, route, payload=None):
        result = original(self, route, payload)
        assert route == "/patches/compile"
        library.put(path, json={"name": "Newer graph"}).raise_for_status()
        return result

    monkeypatch.setattr(cli.ApiClient, "post", race)
    failure = run_cli("patches", "formulas", "set", synth["id"], "--target", "amp_madsr.iatt",
                      "--expression", "in1 * 0.5", error="backend_http_error")
    assert "409" in failure["message"]
    saved = library.get(path).json()
    assert saved["name"] == "Newer graph" and saved["graph"] == synth["graph"]


def test_template_preflight_is_optional_and_never_allocates_a_session(patch_cli, library, tmp_path):
    file = tmp_path / "template.json"
    file.write_text(json.dumps({"family": "simple_osc", "is_template": True}))
    result = patch_cli("patch", "create", file)
    assert result["compile"] is None
    assert result["patch"]["is_template"]
    checked = patch_cli("patch", "create", file, "--name", "Checked", "--compile")
    assert checked["compile"]["state"] == "compiled"
    assert library.get("/api/sessions").json() == []


def test_generator_rejects_native_raw_empty_and_ambiguous_replacements(library, synth, patch_cli, tmp_path):
    from orchestron_patch.cli.native_graph import native_definition

    path = "/api/patches/" + synth["id"]
    before = library.get(path).content
    file = tmp_path / "input.json"
    for document, error in (
        (native_definition(synth), "wrong_patch_format"), (synth, "wrong_patch_format"),
        (synth["graph"], "wrong_patch_format"), ({}, "empty_spec"), ({"name": "Oops"}, "empty_spec"),
        ({"family": "simple_osc", "graph": synth["graph"]}, "wrong_patch_format"),
        ({"family": "simple_osc", "typo": 1}, "unknown_field"),
    ):
        file.write_text(json.dumps(document))
        patch_cli("patch", "update", synth["id"], file, "--compile", error=error)
        assert library.get(path).content == before
    assert len(library.get("/api/patches").json()) == 1


def test_native_round_trip_and_targeted_edit_preserve_branch_and_formula_layout(library, patch_cli, tmp_path):
    from backend.tests.csound_test_support import load_patch_fixture
    from orchestron_patch.cli.native_graph import native_definition

    patch = load_patch_fixture("velocity_if").model_dump(mode="json", by_alias=True)
    patch["instrument_type"] = "percussion"
    native = native_definition(patch)
    file = tmp_path / "input.orch.instrument.json"
    file.write_text(json.dumps(native))
    saved = patch_cli("patch", "import", file)["patch"]
    assert saved["graph"] == patch["graph"] and saved["schema_version"] == 2
    assert saved["instrument_type"] == "percussion"
    path = "/api/patches/" + saved["id"]
    exported = tmp_path / "copy.orch.instrument.json"
    patch_cli("patch", "get", saved["id"], "--out", exported)
    assert json.loads(exported.read_text()) == {**native, "sourcePatchId": saved["id"]}
    patch_cli("patch", "get", saved["id"], "--out", exported, error="write_failed")
    original = library.get(path).content
    command = ("patch", "edit", saved["id"], "--set", "branch.rhs=0.75")
    plan = patch_cli(*command)
    assert plan["nodes"]["changed"] == ["branch"] and not plan["stateChanged"]
    assert library.get(path).content == original
    edited = patch_cli(*command, "--apply", plan["applyToken"])["patch"]
    before = saved["graph"]
    next(n for n in before["nodes"] if n["id"] == "branch")["params"]["rhs"] = .75
    assert edited["graph"] == before
    restore = ("patch", "update", saved["id"], exported, "--native")
    token = patch_cli(*restore)["applyToken"]
    assert patch_cli(*restore, "--apply", token)["patch"]["graph"] == patch["graph"]


def test_edit_merges_formulas_and_keeps_rack_override_and_stereo_layout(library, synth, patch_cli, tmp_path):
    path = "/api/patches/" + synth["id"]
    command = ("patch", "edit", synth["id"])
    for target in ("amp_madsr.iatt", "amp_madsr.idec"):
        file = tmp_path / "formula.json"
        file.write_text(json.dumps({target: {"expression": "in1 * 0.5"}}))
        edit = (*command, "--formulas", file)
        plan = patch_cli(*edit)
        assert plan["formulas"] == [target.replace(".", "::")]
        patch_cli(*edit, "--apply", plan["applyToken"])
    saved = library.get(path).json()
    assert len(saved["graph"]["ui_layout"]["input_formulas"]) == 2
    edit = (*command, "--set", "attack.default=0.4")
    plan = patch_cli(*edit)
    assert plan["controllers"] == {"added": [], "changed": ["attack"], "removed": []}
    changed = patch_cli(*edit, "--apply", plan["applyToken"])["patch"]
    expected = saved["graph"]
    next(n for n in expected["nodes"] if n["id"] == "attack")["params"]["default"] = .4
    assert changed["graph"] == expected
    rack = library.post("/api/sessions/validate-instruments", json={"instruments": [
        {"id": "part", "patch_id": synth["id"], "midi_channel": 1, "performance_controller_values": {"attack": .8}}
    ]})
    assert rack.json()["instruments"][0]["performance_controller_values"] == {"attack": .8}


def test_graph_regeneration_requires_the_exact_reviewed_revision(library, synth, patch_cli, tmp_path):
    path = "/api/patches/" + synth["id"]
    file = tmp_path / "new.json"
    file.write_text(json.dumps({"family": "simple_osc", "instrument_type": "percussion"}))
    replace = ("patch", "update", synth["id"], file)
    plan = patch_cli(*replace)
    assert plan["controllers"]["removed"] == ["attack"] and plan["connections"]["removed"]
    assert library.get(path).json() == synth
    library.put(path, json={"name": "Concurrent change"}).raise_for_status()
    patch_cli(*replace, "--apply", plan["applyToken"], error="patch_plan_changed")
    assert library.get(path).json()["graph"] == synth["graph"]
    fresh = patch_cli(*replace)
    file.write_text(json.dumps({"family": "fm_pad"}))
    patch_cli(*replace, "--apply", fresh["applyToken"], error="patch_plan_changed")
    file.write_text(json.dumps({"family": "simple_osc", "instrument_type": "percussion"}))
    saved = patch_cli(*replace, "--apply", fresh["applyToken"])["patch"]
    assert saved["instrument_type"] == "percussion" and saved["name"] == "Concurrent change"
    assert not saved["performance_controllers"]


def test_asset_backed_native_template_preserves_references_on_same_server(library, patch_cli, tmp_path):
    uploaded = library.post("/api/assets/gen-audio", content=b"RIFFdemoWAVEfmt ",
        headers={"X-File-Name": "keys.wav", "Content-Type": "audio/wav"}).json()
    gen = {"mode": "ftgen", "tableNumber": 5, "startTime": 0, "tableSize": 0,
           "routineNumber": 1, "normalize": True, "sampleAsset": uploaded}
    content = {"sourcePatchId": "original", "name": "Incomplete", "isTemplate": True, "instrumentType": "continuous",
               "alwaysOn": True, "graph": {"nodes": [{"id": "table", "opcode": "GEN"}], "connections": [],
               "ui_layout": {"gen_nodes": {"table": gen}}}}
    file = tmp_path / "template.orch.instrument.json"
    file.write_text(json.dumps(content))
    result = patch_cli("patch", "import", file)
    assert result["compile"] is None
    saved = result["patch"]
    assert saved["is_template"] and saved["always_on"] and saved["instrument_type"] == "continuous"
    command = ("patch", "edit", saved["id"], "--name", "Keys")
    token = patch_cli(*command)["applyToken"]
    edited = patch_cli(*command, "--apply", token)["patch"]
    assert edited["graph"]["ui_layout"]["gen_nodes"]["table"] == gen
    from zipfile import ZipFile
    archive = tmp_path / "keys.orch.instrument.zip"
    report = patch_cli("patch", "export", saved["id"], "--out", archive)
    with ZipFile(archive) as bundle:
        assert bundle.namelist() == report["members"]
        assert bundle.read("audio/" + uploaded["stored_name"]) == b"RIFFdemoWAVEfmt "
        assert json.loads(bundle.read("instrument.orch.instrument.json"))["graph"] == edited["graph"]
    patch_cli("patch", "export", saved["id"], "--out", archive, error="export_failed")
    assert library.get("/api/sessions").json() == []


def test_generated_port_profile_and_live_catalog(patch_cli, library, tmp_path):
    from tools.sync_skill_contracts import generator_ports

    assert (Path(pc.__file__).parent / "opcode_ports.py").read_bytes() == generator_ports()
    file = tmp_path / "layers.json"
    file.write_text(json.dumps({"layers": [{"opcode": name} for name in sorted(pc.SOURCE_OPCODES)] * 2,
                                "instrument_type": "percussion",
                                "effects": [{"opcode": name} for name in pc.MONO_EFFECT_OUTPUTS]}))
    offline = patch_cli("spec", "validate", file)
    online = patch_cli("spec", "validate", file, "--online")
    assert online == {**offline, "server_compiled": True}
    assert online["offline_port_profile"] == pc.PORT_PROFILE
    assert library.get("/api/patches").json() == []
    assert patch_cli("patch", "create", file)["patch"]["instrument_type"] == "percussion"


@pytest.mark.parametrize("kind", ["generated", "native", "source", "effect", "saved"])
def test_isolated_audition_renders_without_writing_graphs(patch_cli, library, tmp_path, kind):
    from backend.tests.api_test_support import _always_on_effect_patch_payload, _create_basic_patch
    from backend.tests.csound_test_support import load_patch_fixture

    if "wav" not in library.get("/api/render-jobs/capabilities").json()["formats"]:
        pytest.skip("Native Csound, ffmpeg and ffprobe required")
    file, out = tmp_path / "graph.json", tmp_path / "audition.wav"
    options = ["--native", file]
    if kind == "generated":
        content = {"family": "subtractive", "name": "Generated", "performance_controllers": [
            {"id": "attack", "target": "amp_madsr.iatt", "min": .001, "default": .2}]}
        options = ["--spec", file, "--value", "attack=0.01"]
    elif kind == "effect":
        content = _always_on_effect_patch_payload()
        for node in content["graph"]["nodes"][:2]:
            node["params"]["sname"] = node["id"]
        content["graph"]["audio_interface"] = {"role": "effect", "mainInput": "input",
            "groups": [{"id": "input", "name": "Pairs", "direction": "input", "ports": ["in_l", "in_r"]}]}
    elif kind in ("source", "saved"):
        identity = _create_basic_patch(library)
        content = library.get("/api/patches/" + identity).json()
        if kind == "source":
            content.update(instrument_type="continuous", always_on=True)
        else:
            options = ["--patch-id", identity]
    else:
        content = load_patch_fixture("almost_dx7").model_dump(mode="json", by_alias=True)
    file.write_text(json.dumps(content))
    before = library.get("/api/patches").json()
    args = ["patch", "audition", *options, "--out", out]
    patch_cli(*args, "--steps", "[129]", error="invalid_steps")
    result = patch_cli(*args, "--steps", '[60, {"hold": true}, [64,67], null]')
    assert result["testSource"] == (kind == "effect")
    assert result["audio"]["sourcePeak"] > .001
    assert result["audio"]["bits"] == 32 and result["audio"]["sampleRate"] == 48000
    assert not result["listened"] and not result["spectrogramsInspected"]
    assert out.read_bytes().startswith(b"RIFF")
    if kind == "generated":
        # The first 16 beats are silent. Only the second pad can yield sound.
        long_steps = [None] * 64 + [69, {"hold": True}] + [None] * 62
        long = patch_cli("patch", "audition", *options, "--steps", json.dumps(long_steps),
                         "--tempo", 240, "--out", tmp_path / "long.wav")
        assert long["audio"]["sourcePeak"] > .001
        assert long["audio"]["durationSeconds"] >= 8
    patch_cli(*args, error="invalid_output")
    assert library.get("/api/patches").json() == before
    assert library.get("/api/sessions").json() == []


@pytest.mark.parametrize("fixture", ["almost_dx7", "dx7", "branch_controller", "midi_legato", "stereo_delay"])
def test_native_graph_path_uses_full_catalog(library, patch_cli, fixture):
    file = Path(__file__).resolve().parents[4] / "backend/tests/fixtures/patches" / (fixture + ".patch.json")
    check = patch_cli("graph", "validate", file)
    assert not check["stateChanged"]
    assert library.get("/api/patches").json() == []
    result = patch_cli("patch", "import", file)
    assert check["nodes"] == len(result["patch"]["graph"]["nodes"])
    assert result["compile"]["state"] == "compiled"
    original_edges = json.loads(file.read_bytes())["graph"]["connections"]
    assert result["patch"]["graph"]["connections"] == original_edges
    if fixture == "branch_controller":
        assert result["patch"]["graph"]["control_flow"]
    if fixture == "stereo_delay":
        assert len(check["inputs"]) == 2 and len(check["outputs"]) >= 2


def test_fm6_and_dx7_voice_edits_preserve_driven_inputs(patch_cli, library, tmp_path):
    from backend.app.models.dx7 import node_voice, read_sysex
    from backend.app.models.fm6 import FM6_PRESETS
    from backend.tests.csound_test_support import load_patch_fixture

    fm = load_patch_fixture("almost_dx7").model_dump(mode="json")
    node = next(row for row in fm["graph"]["nodes"] if row["opcode"] == "fm6_voice")
    fm["graph"]["connections"] = [edge for edge in fm["graph"]["connections"]
                                    if edge["to_node_id"] != node["id"] or edge["to_port_id"] in ("kfreq", "ivelocity")]
    node["params"] = {"ipreset": 1}
    file, values = tmp_path / "synth.json", tmp_path / "voice.json"
    file.write_text(json.dumps(fm))
    saved = patch_cli("patch", "import", file)["patch"]
    command = ("patch", "edit", saved["id"], "--fm6", f"{node['id']}={values}")
    for invalid in ({"algorithm": 9}, {"op1_enabled": False}, {"bogus": 1}, {"ipreset": 3, "algorithm": 1}):
        values.write_text(json.dumps(invalid))
        patch_cli(*command, error="invalid_fm6")
    values.write_text(json.dumps({"algorithm": 4, "op1_ratio": 1.4}))
    token = patch_cli(*command)["applyToken"]
    edited = patch_cli(*command, "--apply", token)["patch"]["graph"]
    assert edited["connections"] == saved["graph"]["connections"]
    params = next(row["params"] for row in edited["nodes"] if row["id"] == node["id"])
    assert params["algorithm"] == 4 and params["op1_ratio"] == 1.4 and params["ipreset"] == 0
    assert params["op2_level"] == FM6_PRESETS[0]["voice"]["op2_level"]

    dx = load_patch_fixture("dx7").model_dump(mode="json")
    identity = next(row["id"] for row in dx["graph"]["nodes"] if row["opcode"] == "fm_dx7")
    file.write_text(json.dumps(dx))
    saved = patch_cli("patch", "import", file)["patch"]
    syx = Path(__file__).resolve().parents[4] / "backend/tests/fixtures/dx7/iron_bell.syx"
    dx_command = ("patch", "edit", saved["id"], "--dx7", f"{identity}={syx}")
    patch_cli(*dx_command, "--voice-number", "2", error="invalid_dx7")
    token = patch_cli(*dx_command)["applyToken"]
    changed = patch_cli(*dx_command, "--apply", token)["patch"]["graph"]
    params = next(row["params"] for row in changed["nodes"] if row["id"] == identity)
    assert node_voice(params) == read_sysex(syx.read_bytes())[0]
    assert changed["connections"] == saved["graph"]["connections"]


def test_managed_media_previews_and_portable_archive(patch_cli, library, tmp_path, run_cli, monkeypatch):
    from conftest import local_library
    import wave
    from zipfile import ZipFile

    sample, font = tmp_path / "hit.wav", tmp_path / "keys.sf2"
    with wave.open(str(sample), "wb") as stream:
        stream.setparams((1, 2, 44100, 0, "NONE", ""))
        stream.writeframes(bytes(128))
    font.write_bytes(b"RIFF0000sfbk")
    audio_receipt, font_receipt = tmp_path / "hit.json", tmp_path / "font.json"
    for source, receipt in [(sample, audio_receipt), (font, font_receipt)]:
        report = patch_cli("asset", "upload", source, "--out", receipt)
        assert json.loads(receipt.read_text())["asset"] == report["asset"]
        patch_cli("asset", "upload", source, "--out", receipt, error="io_error")
    file = tmp_path / "media.json"
    file.write_text(json.dumps({"name": "Sample tables", "isTemplate": True, "graph": {
        "nodes": [{"id": "table", "opcode": "GEN"}, {"id": "font", "opcode": "sfload"}], "connections": [],
        "ui_layout": {"gen_nodes": {"table": {"routineNumber": 1, "tableSize": 0, "tableNumber": 5}}}}}))
    saved = patch_cli("patch", "import", file)["patch"]
    command = ("patch", "edit", saved["id"])
    patch_cli(*command, "--asset", f"table={font_receipt}", error="wrong_asset")
    args = (*command, "--asset", f"table={audio_receipt}", "--asset", f"font={font_receipt}")
    plan = patch_cli(*args)
    assert plan["managedAssets"] == {"gen_nodes": ["table"], "sfload_nodes": ["font"]}
    assert library.get("/api/patches/" + saved["id"]).json()["graph"] == saved["graph"]
    changed = patch_cli(*args, "--apply", plan["applyToken"])["patch"]
    archive = tmp_path / "media.orch.instrument.zip"
    patch_cli("patch", "export", changed["id"], "--out", archive)
    with ZipFile(archive) as bundle:
        assert sorted(bundle.read(k) for k in bundle.namelist() if k.startswith("audio/")) == sorted(
            [sample.read_bytes(), font.read_bytes()])
    with local_library(tmp_path / "empty", monkeypatch) as other:
        run_cli("patches", "import", archive, "--on-conflict", "fail")
        [item] = other.get("/api/patches").json()
        layout = other.get("/api/patches/" + item["id"]).json()["graph"]["ui_layout"]
        store = other.app.state.container.gen_asset_service
        for key, node, path in (("sfload_nodes", "font", font), ("gen_nodes", "table", sample)):
            name = layout[key][node]["sampleAsset"]["stored_name"]
            assert store.resolve_audio_path(name).read_bytes() == path.read_bytes()


def test_both_clients_discover_the_same_library_and_formula_contract(library, patch_cli, run_cli, synth):
    health = patch_cli("health")
    assert health["status"] == "ok" and run_cli("health") == health
    osc = patch_cli("opcodes", "get", "vco2")
    assert osc["name"] == "vco2" and osc["inputs"] and osc["outputs"]
    catalog = patch_cli("patch", "list")
    assert catalog == run_cli("patches", "list")
    assert [item["id"] for item in catalog] == [synth["id"]]
    assert run_cli("patches", "get", synth["name"]) == library.get("/api/patches/" + synth["id"]).json()
    operands = run_cli("patches", "formulas", "operands")
    assert operands["arguments"]["limit"] == 3 and "sr" in operands["literals"]
    expression = "limit(in1, 0.01, 0.9)"
    run_cli("patches", "formulas", "set", synth["id"], "--target", "amp_madsr.iatt", "--expression", expression)
    rows = run_cli("patches", "formulas", "list", synth["id"])
    assert [(row["target"], row["expression"]) for row in rows] == [("amp_madsr.iatt", expression)]
