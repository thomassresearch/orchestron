"""Both standalone clients share the compile and conditional-write contract."""

import json
from pathlib import Path
import sys

import pytest

from orchestron.cli import orchestron_cli as cli

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "orchestron-patch-creator" / "src"))
from orchestron_patch.cli import orchestron_patch_cli as pc  # noqa: E402


@pytest.fixture
def patch_cli(library, capsys):
    def invoke(*args, error=None):
        code = pc.main(["--api-url", "http://testserver/api", "--json", *map(str, args)])
        output = capsys.readouterr()
        assert code == (1 if error else 0), output.err or output.out
        if error:
            problem = json.loads(output.err)["error"]
            assert problem["code"] == error, problem
            return problem
        return json.loads(output.out)["data"]
    return invoke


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
