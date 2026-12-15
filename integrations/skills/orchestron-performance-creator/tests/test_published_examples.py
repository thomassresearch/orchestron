"""Exercise the examples customers actually receive, against disposable libraries."""

import json
import re
import shlex
import tomllib

import pytest
import yaml

from backend.app.models.session import SessionSequencerConfigRequest
from tools.sync_skill_commands import PATCH, PERFORMANCE, orchestron_cli as perf, orchestron_patch_cli as pc, reference


def guides(skill):
    yield skill / "SKILL.md"
    yield from sorted((skill / "references").glob("*.md"))


def snippets(skill, languages):
    for path in guides(skill):
        for i, match in enumerate(re.finditer(r"```(" + languages + r")\n(.*?)```", path.read_text(), re.S), 1):
            yield path, f"{path.stem}-{i}", match[2]


@pytest.mark.parametrize("skill,module", [(PATCH, pc), (PERFORMANCE, perf)], ids=["patch", "performance"])
def test_guides_match_installed_parser(skill, module, run_cli, patch_cli, library):
    parser = module.build_parser()
    call = patch_cli if module is pc else run_cli
    published = (skill / "references/commands.md").read_text()
    assert published == reference(module)
    offline = call("capabilities", "--offline")
    assert offline["backend"]["status"] == "unknown"
    online = call("capabilities")
    assert online["backend"]["status"] == "verified"
    assert offline["client"] == online["client"]
    assert offline["client"]["version"] == tomllib.loads((skill / "pyproject.toml").read_text())["project"]["version"]
    assert offline["client"]["commandPaths"] == re.findall(r"^\| `([^`]+)` \|", published, re.M)
    if module is pc:
        assert online["backend"]["catalogSize"] == len(call("opcodes", "list"))
        assert online["client"]["generator"] == call("templates", "list")
    else:
        for key in ("performanceVersions", "clipVersions"):
            assert online["client"][key] == online["backend"][key]
    seen = set()
    for path, _, block in snippets(skill, "sh|shell|bash"):
        for line in re.sub(r"\\\n\s*", " ", block).splitlines():
            if parser.prog not in line:
                continue
            words = shlex.split(line, comments=True)
            for i, word in enumerate(words):
                if word != parser.prog and not word.endswith(f"/{parser.prog}.py"):
                    continue
                args = words[i + 1:]
                if "-h" in args or "--help" in args:
                    break
                try:
                    parsed = parser.parse_args(args)
                except SystemExit:
                    pytest.fail(f"{path.name} does not parse: {line}")
                assert callable(parsed.func)
                seen.add(line)
                break
    assert seen
    assert library.get("/api/sessions").json() == []


@pytest.mark.parametrize("skill", [PATCH, PERFORMANCE], ids=["patch", "performance"])
def test_local_reference_links(skill):
    for path in guides(skill):
        for ref in re.findall(r"\]\(([^)]+)\)", path.read_text()):
            if re.match(r"https?://", ref):
                continue
            relative, _, anchor = ref.partition("#")
            linked = (path.parent / relative).resolve() if relative else path
            assert linked.is_file(), (path, ref)
            if anchor:
                titles = re.findall(r"^#{1,6} (.+)$", linked.read_text(), re.M)
                assert anchor in {re.sub(r"[^\w -]", "", t.lower()).replace(" ", "-") for t in titles}, (path, ref)


@pytest.mark.parametrize("name,body", [
    (name, block) for _, name, block in snippets(PATCH, "yaml|yml")
], ids=lambda s: s if "\n" not in s else "")
def test_generator_examples_compile_and_save(tmp_path, patch_cli, library, name, body):
    # The short fragments in patch_spec.md are additions to a subtractive base.
    # Preserve the original YAML when publishing a complete example.
    data = yaml.safe_load(body)
    file = tmp_path / f"{name}.yaml"
    if "name" not in data:
        data = {"name": "Study", "family": "subtractive", **data}
        body = yaml.safe_dump(data)
    file.write_text(body)
    local = patch_cli("spec", "validate", file)
    remote = patch_cli("spec", "validate", file, "--online")
    assert remote == {**local, "server_compiled": True}
    assert library.get("/api/patches").json() == []
    rendered = tmp_path / "draft.json"
    patch_cli("graph", "render", file, "--out", rendered)
    saved = patch_cli("patch", "create", file)["patch"]
    graph = json.loads(rendered.read_text())
    assert [n["opcode"] for n in graph["nodes"]] == [n["opcode"] for n in saved["graph"]["nodes"]]
    assert [item["id"] for item in library.get("/api/patches").json()] == [saved["id"]]
    assert library.get("/api/sessions").json() == []


def validate_and_commit(run_cli, draft, library):
    run_cli("edit", "validate", "--offline")
    config = json.loads(draft.read_text())["config"]
    request = perf.build_runtime_config(config)
    SessionSequencerConfigRequest.model_validate(request)
    assert library.get("/api/performances").json() == []
    run_cli("edit", "validate")
    result = run_cli("edit", "commit")
    saved = library.get("/api/performances/" + result["performanceId"]).json()
    assert saved["config"]["version"] == config["version"]
    assert len(library.get("/api/performances").json()) == 1
    return request


@pytest.mark.parametrize("path", sorted((PERFORMANCE / "assets").glob("*.json")), ids=lambda p: p.stem)
def test_complete_songs(path, run_cli, draft, library):
    run_cli("edit", "begin", "--new", "--arranger", "clips", "--offline", "--name", path.stem)
    command = ("edit", "apply-song", "--file", path, "--mode", "create", "--offline")
    run_cli(*command)
    before = json.loads(draft.read_text())["config"]
    run_cli(*command)
    assert json.loads(draft.read_text())["config"] == before
    wire = validate_and_commit(run_cli, draft, library)
    if path.stem == "controller-modes":
        assert before["version"] == 37
        curve, step, gate = wire["controller_tracks"]
        assert [c["controller_mode"] for c in (curve, step, gate)] == ["curve", "step", "gate"]
        assert step["pads"][0]["steps"][:4] == [0, 64, 64, None]
        assert gate["pads"][0]["gate_steps"] == [127, "hold", None, 0]
        assert (gate["gate_percent"], gate["reset_value"], gate["target_channels"]) == (40, 7, [2])


@pytest.mark.parametrize("name,body", [
    (name, block) for path, name, block in snippets(PERFORMANCE, "yaml|yml|json")
    if path.name == "score_sequencer.md" or "tracks:" in block
], ids=lambda s: s if "\n" not in s else "")
def test_score_examples(name, body, tmp_path, run_cli, draft, library):
    path = tmp_path / f"{name}.yaml"
    path.write_text(body)
    from backend.tests.api_test_support import _create_basic_patch

    run_cli("edit", "begin", "--new", "--offline", "--name", name)
    patch = _create_basic_patch(library)
    spec = yaml.safe_load(body)
    channels = {item.get("channel", 1) for item in spec.get("tracks", [])} or {spec["midiChannel"]}
    for channel in sorted(channels):
        run_cli("edit", "add-instrument", "--patch", patch, "--channel", str(channel))
    if name.startswith("score_sequencer"):
        run_cli("edit", "add-score-sequencer", "--spec", path)
    else:
        run_cli("edit", "apply-score", path)
    validate_and_commit(run_cli, draft, library)
