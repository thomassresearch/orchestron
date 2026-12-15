from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path
import sys

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from orchestron.rack_bindings import rack_bindings, remap_bindings  # noqa: E402
from orchestron.cli import orchestron_cli  # noqa: E402
from orchestron.cli.orchestron_cli import (  # noqa: E402
    CliContext,
    OrchestronCliError,
    add_effect_route_to_config,
    canonical_runtime_assignments,
    clear_effect_routes_for_target,
    command_edit_rebuild_runtime,
    ensure_standard_effect_matrix,
    graph_with_input_formula,
    graph_without_input_formula,
    input_formula_rows,
    normalize_performance_config,
    remove_effect_route_from_config,
    print_table,
)


def _ctx(*, json_output: bool = False) -> CliContext:
    return CliContext(
        api_url="http://localhost:8000/api",
        json_output=json_output,
        debug=False,
        timeout=20.0,
        session_file=Path("edit-session.json"),
    )


def _controller_fixture():
    definition = {"node_id": "attack", "min": 0.001, "max": 5, "default": 0.01, "scale": "logarithmic", "label": "Time"}
    patches = [{"id": "patch", "name": "Lead", "performance_controllers": [definition]}]
    config = orchestron_cli.empty_performance_config()
    config["instruments"] = [{"id": "bass", "patchId": "patch", "midiChannel": 1, "performanceControllerValues": {"attack": 0.04}},
                             {"id": "pad", "patchId": "patch", "midiChannel": 2, "performanceControllerValues": {"attack": 1.2}}]
    return config, patches


@pytest.mark.parametrize("version", range(1, 19))
def test_controller_values_survive_normalization_runtime_and_patch_id_remap(version):
    config, patches = _controller_fixture()
    config["version"] = version
    restored = normalize_performance_config(json.loads(json.dumps(config)), patches)
    assert restored["version"] == 22
    assignments = orchestron_cli.session_assignments_from_config(restored)
    assert [a["performance_controller_values"] for a in assignments] == [{"attack": 0.04}, {"attack": 1.2}]
    remapped = copy.deepcopy(restored)
    remap_bindings(rack_bindings(remapped), {"patch": "copy"})
    assert [(a["patchId"], a["performanceControllerValues"]) for a in remapped["instruments"]] == [("copy", {"attack": 0.04}), ("copy", {"attack": 1.2})]


def test_project_engine_settings_reach_the_audio_session():
    config, patches = _controller_fixture()
    config["engineConfig"] = {"sr": 44100, "control_rate": 2205}
    normalized = normalize_performance_config(config, patches)
    assert orchestron_cli.session_audio_request(normalized)["engine_config"] == {"sr": 44100, "control_rate": 2205}


def test_controller_midi_assignments_round_trip_and_reconcile():
    config, patches = _controller_fixture()
    config["instruments"][0]["performanceControllerMidiCCs"] = {"attack": 21, "deleted": 22}
    config["instruments"][1]["performanceControllerMidiCCs"] = {"attack": 50}
    restored = normalize_performance_config(json.loads(json.dumps(config)), patches)
    assert restored["version"] == 22
    assert [a["performance_controller_midi_ccs"] for a in orchestron_cli.session_assignments_from_config(restored)] == [{"attack": 21}, {"attack": 50}]
    remapped = copy.deepcopy(restored)
    remap_bindings(rack_bindings(remapped), {"patch": "copy"})
    assert remapped["instruments"][0]["performanceControllerMidiCCs"] == {"attack": 21}
    continuous = normalize_performance_config(config, [{**patches[0], "always_on": True}])
    assert all(not a["performanceControllerMidiCCs"] for a in continuous["instruments"])
    for value in (0, 51, 1.5, True, "21"):
        with pytest.raises(OrchestronCliError):
            orchestron_cli.performance_controller_midi_ccs({"attack": value})


def test_controller_commands_discover_set_reset_and_validate_without_losing_other_instances(tmp_path, monkeypatch, capsys):
    config, patches = _controller_fixture()
    ctx = _ctx(json_output=True)
    ctx.session_file = tmp_path / "edit.json"
    orchestron_cli.save_edit_session(ctx.session_file, {"config": config})
    monkeypatch.setattr(orchestron_cli.ApiClient, "get", lambda self, path: patches)

    def run(operation, **options):
        args = argparse.Namespace(controller_command=operation, binding="bass", node="attack", **options)
        orchestron_cli.command_edit_performance_controllers(args, ctx)
        return json.loads(capsys.readouterr().out)["result"]

    assert run("list")["controllers"][0]["value"] == 0.04
    assert run("set", value=0.01)["controllers"][0]["overridden"] is True
    assert run("reset")["performanceControllerValues"] == {}
    assert run("list")["controllers"][0]["overridden"] is False
    for invalid in (float("nan"), float("inf"), True, 6, 0):
        with pytest.raises(OrchestronCliError):
            run("set", value=invalid)
    saved = orchestron_cli.load_edit_session(ctx.session_file)["config"]
    assert saved["instruments"][0]["performanceControllerValues"] == {}
    assert saved["instruments"][1]["performanceControllerValues"] == {"attack": 1.2}
    saved["instruments"][0]["performanceControllerValues"] = {"removed": 1}
    orchestron_cli.save_edit_session(ctx.session_file, {"config": saved})
    orchestron_cli.command_edit_performance_controllers(argparse.Namespace(controller_command="reset", binding="bass", node="removed"), ctx)
    capsys.readouterr()
    assert orchestron_cli.load_edit_session(ctx.session_file)["config"]["instruments"][0]["performanceControllerValues"] == {}


def test_controller_runtime_push_resets_only_changed_values_with_revisions():
    from orchestron.runtime_updates import apply, settings
    config, _ = _controller_fixture()
    session = {"config": config, "attachedSessionId": "runtime", "runtimeSettings": settings(config)}
    active = {"session_id": "runtime", "instruments": orchestron_cli.session_assignments_from_config(config),
              "audio_graph": config["audioGraph"]}
    config["instruments"][0]["performanceControllerValues"] = {}
    assert orchestron_cli.runtime_assignments_match(config, active)
    calls = []
    snapshots = {"bass": {"values": {"attack": 0.04}, "revisions": {"attack": 4}},
                 "pad": {"values": {"attack": 2}, "revisions": {"attack": 9}}}
    client = argparse.Namespace(get=lambda path: snapshots, patch=lambda path, body: calls.append((path, body)))
    apply(client, "/sessions/runtime", session, active, {"generation": 0}, None)
    assert calls == [("/sessions/runtime/instruments/bass/performance-controllers",
                      {"values": {"attack": None}, "revisions": {"attack": 4}})]


def test_controller_runtime_push_failure_keeps_latest_staged_values():
    from orchestron.runtime_updates import apply
    config, _ = _controller_fixture()
    before = copy.deepcopy(config)

    def fail(path, body):
        raise OrchestronCliError("backend_error", "Temporary failure")

    client = argparse.Namespace(get=lambda _: {i["id"]: {"revisions": {"attack": 1}} for i in config["instruments"]},
                                patch=fail)
    with pytest.raises(OrchestronCliError):
        apply(client, "/sessions/runtime", {"config": config}, {"session_id": "runtime"}, {"generation": 0}, None)
    assert config == before


def test_print_table_wraps_patch_description_detail(capsys, monkeypatch) -> None:
    monkeypatch.setattr(
        orchestron_cli.shutil,
        "get_terminal_size",
        lambda fallback=(100, 24): orchestron_cli.os.terminal_size((60, 24)),
    )
    description = " ".join(f"word{i}" for i in range(30))

    print_table(
        [
            {
                "id": "patch-1",
                "name": "Lead",
                "schema_version": 1,
                "updated_at": "2026-06-07T12:00:00Z",
                "description": description,
            }
        ],
        [("id", "ID"), ("name", "Name"), ("schema_version", "Schema"), ("updated_at", "Updated")],
        _ctx(),
        detail_columns=[("description", "Description")],
    )

    output = capsys.readouterr().out
    assert "Description:" in output
    assert description not in output
    assert output.replace("\n", " ").count("word") == 30
    for line in output.splitlines():
        if "Description:" in line or line.startswith(" " * len("  Description: ")):
            assert len(line) <= 60


def test_print_table_json_output_keeps_full_patch_description(capsys) -> None:
    description = "x" * 2048
    rows = [
        {
            "id": "patch-1",
            "name": "Lead",
            "schema_version": 1,
            "updated_at": "2026-06-07T12:00:00Z",
            "description": description,
        }
    ]

    print_table(
        rows,
        [("id", "ID"), ("name", "Name")],
        _ctx(json_output=True),
        detail_columns=[("description", "Description")],
    )

    payload = json.loads(capsys.readouterr().out)
    assert payload == {"ok": True, "schemaVersion": 1, "result": rows}


def _formula_graph() -> dict[str, object]:
    return {
        "nodes": [
            {"id": "c1", "opcode": "const_k", "params": {"value": 0.8}, "position": {"x": 40, "y": 40}},
            {"id": "c2", "opcode": "const_k", "params": {"value": 0.4}, "position": {"x": 40, "y": 140}},
            {"id": "m1", "opcode": "k_mul", "params": {}, "position": {"x": 240, "y": 90}},
        ],
        "connections": [
            {"from_node_id": "c1", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
            {"from_node_id": "c2", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
        ],
        "ui_layout": {},
        "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
    }


def _k_mul_spec() -> dict[str, object]:
    return {
        "name": "k_mul",
        "inputs": [
            {"id": "a", "name": "A"},
            {"id": "b", "name": "B"},
        ],
    }


def _direct_outs_graph() -> dict[str, object]:
    return {
        "nodes": [
            {"id": "left_src", "opcode": "oscili", "params": {}, "position": {"x": 10, "y": 10}},
            {"id": "right_src", "opcode": "oscili", "params": {}, "position": {"x": 10, "y": 80}},
            {"id": "outs_1", "opcode": "outs", "params": {}, "position": {"x": 220, "y": 40}},
        ],
        "connections": [
            {"from_node_id": "left_src", "from_port_id": "aout", "to_node_id": "outs_1", "to_port_id": "left"},
            {"from_node_id": "right_src", "from_port_id": "aout", "to_node_id": "outs_1", "to_port_id": "right"},
        ],
        "ui_layout": {},
        "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
    }


def _routing_graph(*, inlets: tuple[str, ...] = (), outlets: tuple[str, ...] = ()) -> dict[str, object]:
    nodes = []
    for index, label in enumerate(inlets):
        nodes.append({"id": f"in_{label}", "opcode": "inleta", "params": {"sname": label}, "position": {"x": 0, "y": index * 80}})
    for index, label in enumerate(outlets):
        nodes.append({"id": f"out_{label}", "opcode": "outleta", "params": {"sname": label}, "position": {"x": 260, "y": index * 80}})
    return {
        "nodes": nodes,
        "connections": [],
        "ui_layout": {},
        "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
    }


def test_graph_input_formula_auto_binds_inbound_connections_for_scaling() -> None:
    graph, formula = graph_with_input_formula(
        _formula_graph(),
        target_node_id="m1",
        target_port_id="a",
        expression="0.1 * in1",
        assignments=[],
        target_opcode_spec=_k_mul_spec(),
    )

    assert formula == {
        "expression": "0.1 * in1",
        "inputs": [
            {"token": "in1", "from_node_id": "c1", "from_port_id": "kout"},
            {"token": "in2", "from_node_id": "c2", "from_port_id": "kout"},
        ],
    }
    assert graph["ui_layout"]["input_formulas"]["m1::a"] == formula


def test_standard_effect_matrix_redirects_direct_outputs_without_cloning() -> None:
    patches = {
        "lead": {
            "id": "lead",
            "name": "Lead",
            "description": "",
            "schema_version": 1,
            "graph": _direct_outs_graph(),
            "always_on": False,
        },
        "reverb": {
            "id": "reverb",
            "name": "reverb effect",
            "description": "",
            "schema_version": 1,
            "graph": _routing_graph(inlets=("left", "right"), outlets=("left", "right")),
            "always_on": True,
        },
        "compressor": {
            "id": "compressor",
            "name": "compressor effect",
            "description": "",
            "schema_version": 1,
            "graph": _routing_graph(inlets=("left", "right"), outlets=("left", "right")),
            "always_on": True,
        },
    }

    class FakeApiClient:
        def get(self, path: str) -> object:
            if path == "/patches":
                return [
                    {"id": patch["id"], "name": patch["name"], "always_on": patch["always_on"]}
                    for patch in patches.values()
                ]
            if path.startswith("/patches/"):
                return patches[path.removeprefix("/patches/")]
            raise AssertionError(f"Unexpected GET {path}")

        def post(self, path: str, payload: object) -> object:
            assert path == "/sessions/validate-instruments"
            return {"diagnostics": []}

    config = {
        "version": 8,
        "instruments": [{"patchId": "lead", "patchName": "Lead", "midiChannel": 1, "level": 10}],
        "sequencer": {},
    }

    # Direct outputs may have multiple incoming signals and authored formulas.
    # The mixer routes both channels without rewriting any of the patch.
    graph = patches["lead"]["graph"]
    graph["connections"].append({**graph["connections"][0], "from_node_id": "right_src"})
    graph["ui_layout"]["input_formulas"] = {"outs_1::left": {"expression": "0.1 * (in1 + in2)", "inputs": [
        {"token": token, "from_node_id": node, "from_port_id": "aout"}
        for token, node in [("in1", "left_src"), ("in2", "right_src")]
    ]}}
    before_graph = copy.deepcopy(graph)
    result = ensure_standard_effect_matrix(config, FakeApiClient())

    assert graph == before_graph
    assert result["convertedSources"] == []
    source, reverb, compressor = config["instruments"]
    assert source["id"] == "instrument-1"
    assert source["patchId"] == "lead"
    assert "outs" in {n["opcode"] for n in patches["lead"]["graph"]["nodes"]}
    assert config["audioGraph"]["masterId"] == "$master"
    assert reverb["patchId"] == "reverb"
    assert reverb["midiChannel"] == 0
    def incoming(identity):
        return [{"sourceId": r["sourceId"], "channel": r["sourcePort"]} for r in config["audioGraph"]["routes"] if r["targetId"] == identity]

    assert incoming(reverb["id"]) == [
        {"sourceId": "instrument-1", "channel": "$direct.left"},
        {"sourceId": "instrument-1", "channel": "$direct.right"},
    ]
    assert incoming(compressor["id"]) == [
        {"sourceId": "instrument-1", "channel": "$direct.left"},
        {"sourceId": "instrument-1", "channel": "$direct.right"},
        {"sourceId": "standard-reverb-effect", "channel": "left"},
        {"sourceId": "standard-reverb-effect", "channel": "right"},
    ]
    assert incoming("$master") == [
        {"sourceId": "standard-compressor-effect", "channel": "left"},
        {"sourceId": "standard-compressor-effect", "channel": "right"},
    ]

    assert all(s == {"gainDb": None, "tap": "post"} for s in config["mixer"]["sends"].values())
    before = copy.deepcopy(config)
    second_result = ensure_standard_effect_matrix(config, FakeApiClient())
    assert second_result["convertedSources"] == []
    assert config == before
    assert all("level" not in b and "effectRoutes" not in b for b in config["instruments"])


def test_version_ten_normalization_expands_legacy_effect_sources() -> None:
    patches = [
        {
            "id": "lead",
            "name": "Lead",
            "always_on": False,
            "audio_inlet_names": [],
            "audio_outlet_names": ["left", "right"],
        },
        {
            "id": "effect",
            "name": "Effect",
            "always_on": True,
            "audio_inlet_names": ["left", "right"],
            "audio_outlet_names": ["left", "right"],
        },
    ]
    config = {
        "version": 8,
        "instruments": [
            {"patchId": "lead", "midiChannel": 1},
            {"id": "effect-a", "patchId": "effect", "midiChannel": 9, "effectSourceIds": ["instrument-1"]},
        ],
        "sequencer": {},
    }

    normalize_performance_config(config, patches)

    assert config["version"] == 22
    assert config["instruments"][0]["id"] == "instrument-1"
    assert config["instruments"][1]["midiChannel"] == 0
    assert [{"sourceId": r["sourceId"], "channel": r["sourcePort"]} for r in config["audioGraph"]["routes"]] == [
        {"sourceId": "instrument-1", "channel": "left"},
        {"sourceId": "instrument-1", "channel": "right"},
    ]


def test_general_effect_routes_support_chains_and_reject_cycles() -> None:
    patches = {
        "source": {
            "id": "source",
            "name": "Source",
            "always_on": False,
            "graph": _routing_graph(outlets=("left", "right")),
        },
        "effect-a": {
            "id": "effect-a",
            "name": "Effect A",
            "always_on": True,
            "graph": _routing_graph(inlets=("left", "right"), outlets=("left", "right")),
        },
        "effect-b": {
            "id": "effect-b",
            "name": "Effect B",
            "always_on": True,
            "graph": _routing_graph(inlets=("left", "right"), outlets=("left", "right")),
        },
    }
    config = {
        "version": 10,
        "instruments": [
            {"id": "source", "patchId": "source", "midiChannel": 1, "effectRoutes": []},
            {"id": "fx-a", "patchId": "effect-a", "midiChannel": 0, "effectRoutes": []},
            {"id": "fx-b", "patchId": "effect-b", "midiChannel": 0, "effectRoutes": []},
        ],
        "sequencer": {},
    }

    add_effect_route_to_config(
        config,
        patches,
        source_id="source",
        channel="left",
        target_id="fx-a",
    )
    add_effect_route_to_config(
        config,
        patches,
        source_id="fx-a",
        channel="right",
        target_id="fx-b",
    )

    assert [(r["sourceId"], r["sourcePort"], r["targetId"], r["targetPort"]) for r in config["audioGraph"]["routes"]] == [("source", "left", "fx-a", "left"), ("fx-a", "right", "fx-b", "right")]
    with pytest.raises(OrchestronCliError) as exc_info:
        add_effect_route_to_config(
            config,
            patches,
            source_id="fx-b",
            channel="left",
            target_id="fx-a",
        )
    assert exc_info.value.code == "effect_route_loop"

    assert remove_effect_route_from_config(
        config,
        source_id="fx-a",
        channel="right",
        target_id="fx-b",
    )
    assert clear_effect_routes_for_target(config, target_id="fx-a") == 1


def test_runtime_assignment_comparison_ignores_route_order() -> None:
    left = [
        {
            "id": "fx",
            "patch_id": "effect",
            "midi_channel": 0,
            "effect_routes": [
                {"source_id": "lead", "channel": "right"},
                {"source_id": "lead", "channel": "left"},
            ],
        }
    ]
    right = [
        {
            "id": "fx",
            "patchId": "effect",
            "midiChannel": 0,
            "effectRoutes": [
                {"sourceId": "lead", "channel": "left"},
                {"sourceId": "lead", "channel": "right"},
            ],
        }
    ]

    assert canonical_runtime_assignments(left) == canonical_runtime_assignments(right)


def test_rebuild_runtime_compiles_replacement_before_switching(tmp_path: Path, monkeypatch, capsys) -> None:
    session_file = tmp_path / "edit-session.json"
    session_file.write_text(
        json.dumps(
            {
                "name": "Runtime Test",
                "config": {
                    "version": 10,
                    "instruments": [
                        {
                            "id": "lead",
                            "patchId": "patch-1",
                            "patchName": "Lead",
                            "midiChannel": 1,
                            "level": 10,
                            "effectSourceIds": [],
                            "effectRoutes": [],
                        }
                    ],
                    "sequencer": {},
                },
                "attachedSessionId": "old-session",
                "runtimeOwnedByCli": True,
            }
        ),
        encoding="utf-8",
    )
    calls: list[tuple[str, str]] = []

    class FakeApiClient:
        def __init__(self, api_url: str, *, timeout: float = 20.0) -> None:
            self.api_url = api_url
            self.timeout = timeout

        def get(self, path: str) -> object:
            calls.append(("GET", path))
            if path == "/sessions/old-session":
                return {"session_id": "old-session", "state": "running", "instruments": []}
            if path == "/patches":
                return [{"id": "patch-1", "name": "Lead", "always_on": False}]
            raise AssertionError(f"Unexpected GET {path}")

        def post(self, path: str, payload: object | None = None) -> object:
            calls.append(("POST", path))
            if path == "/sessions/validate-instruments":
                return {"valid": True, "instruments": payload["instruments"], "resolved_routes": []}
            if path == "/sessions":
                return {"session_id": "new-session", "state": "idle"}
            if path == "/sessions/new-session/compile":
                return {"session_id": "new-session", "state": "compiled"}
            if path == "/sessions/old-session/stop":
                return {"session_id": "old-session", "state": "idle"}
            if path == "/sessions/new-session/start":
                return {"session_id": "new-session", "state": "running"}
            raise AssertionError(f"Unexpected POST {path}")

        def put(self, path: str, payload: object) -> object:
            raise AssertionError(f"Unexpected PUT {path}")

        def delete(self, path: str) -> object:
            calls.append(("DELETE", path))
            assert path == "/sessions/old-session"
            return None

    monkeypatch.setattr(orchestron_cli, "ApiClient", FakeApiClient)

    command_edit_rebuild_runtime(
        argparse.Namespace(start=None, replace_external=False),
        CliContext(
            api_url="http://localhost:8000/api",
            json_output=True,
            debug=False,
            timeout=20.0,
            session_file=session_file,
        ),
    )

    assert calls.index(("POST", "/sessions/new-session/compile")) < calls.index(
        ("POST", "/sessions/old-session/stop")
    )
    assert calls.index(("POST", "/sessions/old-session/stop")) < calls.index(
        ("POST", "/sessions/new-session/start")
    )
    assert calls[-1] == ("DELETE", "/sessions/old-session")
    saved = json.loads(session_file.read_text(encoding="utf-8"))
    assert saved["attachedSessionId"] == "new-session"
    assert saved["runtimeOwnedByCli"] is True
    assert json.loads(capsys.readouterr().out)["result"]["state"] == "running"


def test_rebuild_runtime_restores_old_session_when_replacement_start_fails(
    tmp_path: Path,
    monkeypatch,
) -> None:
    session_file = tmp_path / "edit-session.json"
    original = {
        "name": "Runtime Rollback",
        "config": {
            "version": 10,
            "instruments": [
                {
                    "id": "lead",
                    "patchId": "patch-1",
                    "patchName": "Lead",
                    "midiChannel": 1,
                    "level": 10,
                    "effectSourceIds": [],
                    "effectRoutes": [],
                }
            ],
            "sequencer": {},
        },
        "attachedSessionId": "old-session",
        "runtimeOwnedByCli": True,
    }
    session_file.write_text(json.dumps(original), encoding="utf-8")
    calls: list[tuple[str, str]] = []

    class FakeApiClient:
        def __init__(self, api_url: str, *, timeout: float = 20.0) -> None:
            self.api_url = api_url
            self.timeout = timeout

        def get(self, path: str) -> object:
            if path == "/sessions/old-session":
                return {"session_id": "old-session", "state": "running", "instruments": []}
            if path == "/patches":
                return [{"id": "patch-1", "name": "Lead", "always_on": False}]
            raise AssertionError(f"Unexpected GET {path}")

        def post(self, path: str, payload: object | None = None) -> object:
            calls.append(("POST", path))
            if path == "/sessions/validate-instruments":
                return {"valid": True, "instruments": payload["instruments"], "resolved_routes": []}
            if path == "/sessions":
                return {"session_id": "new-session", "state": "idle"}
            if path == "/sessions/new-session/compile":
                return {"session_id": "new-session", "state": "compiled"}
            if path == "/sessions/old-session/stop":
                return {"session_id": "old-session", "state": "idle"}
            if path == "/sessions/new-session/start":
                raise OrchestronCliError("runtime_start_failed", "replacement failed")
            if path == "/sessions/old-session/start":
                return {"session_id": "old-session", "state": "running"}
            raise AssertionError(f"Unexpected POST {path}")

        def put(self, path: str, payload: object) -> object:
            raise AssertionError(f"Unexpected PUT {path}")

        def delete(self, path: str) -> object:
            calls.append(("DELETE", path))
            assert path == "/sessions/new-session"
            return None

    monkeypatch.setattr(orchestron_cli, "ApiClient", FakeApiClient)

    with pytest.raises(OrchestronCliError) as exc_info:
        command_edit_rebuild_runtime(
            argparse.Namespace(start=None, replace_external=False),
            CliContext(
                api_url="http://localhost:8000/api",
                json_output=True,
                debug=False,
                timeout=20.0,
                session_file=session_file,
            ),
        )

    assert exc_info.value.code == "runtime_start_failed"
    assert calls[-2:] == [("DELETE", "/sessions/new-session"), ("POST", "/sessions/old-session/start")]
    saved = json.loads(session_file.read_text(encoding="utf-8"))
    assert saved["attachedSessionId"] == "old-session"


def test_graph_input_formula_accepts_explicit_connection_bindings() -> None:
    graph, formula = graph_with_input_formula(
        _formula_graph(),
        target_node_id="m1",
        target_port_id="a",
        expression="dry + (wet * 0.5)",
        assignments=["dry=c1.kout", "wet=c2.kout"],
        target_opcode_spec=_k_mul_spec(),
    )

    assert formula["inputs"] == [
        {"token": "dry", "from_node_id": "c1", "from_port_id": "kout"},
        {"token": "wet", "from_node_id": "c2", "from_port_id": "kout"},
    ]
    rows = input_formula_rows(graph)
    assert rows == [
        {
            "target": "m1.a",
            "target_key": "m1::a",
            "expression": "dry + (wet * 0.5)",
            "input_count": 2,
            "inputs": "dry=c1.kout, wet=c2.kout",
        }
    ]


def test_extended_formula_operands_and_validation():
    operands = orchestron_cli.describe_formula_operands()
    assert {"%", "&&", "||", "?", ":"} <= set(operands["operators"])
    assert {"min", "max", "limit", "pow", "log", "sqrt", "sin", "cos"} <= set(operands["functions"])
    bindings = [{"token": "x", "from_port_id": "aout"}, {"token": "y", "from_port_id": "kout"}]
    orchestron_cli.validate_formula_expression("y && !0 ? limit(max(x, 0), 0, 1) : pow(2, -2)", bindings)
    for invalid in ("x ? 1 : 0", "1 % 0", "max(1)", "sr < 1 < 2", "log(-1)", "a(x)"):
        with pytest.raises(OrchestronCliError):
            orchestron_cli.validate_formula_expression(invalid, bindings)


def test_graph_input_formula_rejects_unknown_formula_token() -> None:
    with pytest.raises(OrchestronCliError) as exc_info:
        graph_with_input_formula(
            _formula_graph(),
            target_node_id="m1",
            target_port_id="a",
            expression="in1 + in9",
            assignments=[],
            target_opcode_spec=_k_mul_spec(),
        )

    assert exc_info.value.code == "invalid_formula"
    assert "in9" in exc_info.value.message
    assert exc_info.value.retry


def test_graph_input_formula_clear_removes_empty_formula_layout() -> None:
    graph, _formula = graph_with_input_formula(
        _formula_graph(),
        target_node_id="m1",
        target_port_id="a",
        expression="0.1 * in1",
        assignments=[],
        target_opcode_spec=_k_mul_spec(),
    )

    cleared, existed = graph_without_input_formula(graph, target_node_id="m1", target_port_id="a")

    assert existed is True
    assert "input_formulas" not in cleared["ui_layout"]


def test_command_patches_formula_set_updates_patch_graph(monkeypatch, capsys) -> None:
    patch = {
        "id": "patch-1",
        "name": "Lead Patch",
        "updated_at": "2026-12-15T08:00:00Z",
        "description": "",
        "schema_version": 1,
        "graph": _formula_graph(),
    }
    put_call: dict[str, object] = {}

    class FakeApiClient:
        def __init__(self, api_url: str, *, timeout: float = 20.0) -> None:
            self.api_url = api_url
            self.timeout = timeout

        def get(self, path: str) -> object:
            if path == "/patches":
                return [{"id": "patch-1", "name": "Lead Patch"}]
            if path == "/patches/patch-1":
                return patch
            if path == "/opcodes/k_mul":
                return _k_mul_spec()
            raise AssertionError(f"Unexpected GET {path}")

        def post(self, path, payload):
            assert path == "/patches/compile"
            put_call["checked"] = payload["patch"]
            return {}

        def put(self, path: str, payload: object) -> object:
            put_call["path"] = path
            put_call["payload"] = payload
            assert isinstance(payload, dict)
            return {"id": "patch-1", "name": payload["name"], "graph": payload["graph"]}

    monkeypatch.setattr(orchestron_cli, "ApiClient", FakeApiClient)

    orchestron_cli.command_patches_formula_set(
        argparse.Namespace(patch="Lead Patch", target="m1.a", expression="0.1 * in1", input=[]),
        _ctx(json_output=True),
    )

    result = json.loads(capsys.readouterr().out)["result"]
    saved_payload = put_call["payload"]
    assert put_call["path"] == "/patches/patch-1"
    assert saved_payload == {**put_call["checked"], "expected_updated_at": patch["updated_at"]}
    assert saved_payload["graph"]["ui_layout"]["input_formulas"]["m1::a"]["expression"] == "0.1 * in1"
    assert result["targetKey"] == "m1::a"
    assert result["inputs"][0] == {"token": "in1", "from_node_id": "c1", "from_port_id": "kout"}


@pytest.mark.parametrize("version", range(1, 14))
def test_controller_channel_defaults_and_roundtrip(version):
    config = orchestron_cli.empty_performance_config()
    config["version"] = version
    curve = orchestron_cli.add_controller_sequencer_to_config(config, controller_number=74,
        name=None, length_beats=4, curve="slow_sweep", enabled=True)
    manual = orchestron_cli.add_midi_controller_to_config(config, controller_number=74, name=None, value=30, enabled=True)
    assert curve["targetChannels"] == list(range(1, 17))
    assert manual["targetChannels"] == list(range(1, 17))
    del curve["targetChannels"]
    del manual["targetChannels"]
    normalized = normalize_performance_config(json.loads(json.dumps(config)), [])
    assert normalized["version"] == 22
    assert normalized["sequencer"]["midiControllers"][0]["targetChannels"] == list(range(1, 17))
    assert orchestron_cli.build_runtime_config(normalized)["controller_tracks"][0]["target_channels"] == list(range(1, 17))
    normalized["sequencer"]["controllerSequencers"][0]["targetChannels"] = [16, 1, 16, 0, True, "2"]
    normalized["sequencer"]["midiControllers"][0]["targetChannels"] = [3, 9]
    restored = normalize_performance_config(json.loads(json.dumps(normalized)), [])
    assert restored["sequencer"]["midiControllers"][0]["targetChannels"] == [3, 9]
    assert orchestron_cli.build_runtime_config(restored)["controller_tracks"][0]["target_channels"] == [1, 16]


def test_route_to_internal_master_needs_no_target_patch_or_binding():
    config = orchestron_cli.empty_performance_config()
    config['instruments'] = [{'id': 'lead', 'patchId': 'patch', 'midiChannel': 1}]
    row = add_effect_route_to_config(config, {'patch': {'audio_outlet_names': ['left', 'right']}},
                                     source_id='lead', channel='left', target_id='$master', target_port='left')
    assert row['targetId'] == '$master'
    assert row['targetPort'] == 'left'
    assert len(config['instruments']) == 1


def test_arpeggiator_pad_migration_and_runtime_contract():
    config = orchestron_cli.empty_performance_config()
    arp = orchestron_cli.add_arpeggiator_to_config(config, input_channel=6, target_channel=5,
            name="Pulse", pattern="down", rate="1/8T", octaves=2, enabled=True)
    assert len(arp["pads"]) == 8
    assert arp["playbackMode"] == "arranger"
    arp["pads"][3].update(lengthBeats=7, steps=[{"kind": "chord", "ratchets": 3}])
    wire = orchestron_cli.build_runtime_config(config)["arpeggiators"][0]
    assert wire["pads"][0]["rate"] == "1/8T"
    assert wire["pads"][3]["length_beats"] == 7
    assert wire["pads"][3]["steps"][0]["ratchets"] == 3
    assert wire["pad_loop_sequence"] == [0]
    assert normalize_performance_config(config, [])["version"] == 22


def test_note_offsets_survive_cli_normalization_and_runtime_conversion():
    config = orchestron_cli.empty_performance_config()
    config["sequencer"]["tracks"] = [{"id": "lead", "pads": [{"steps": [
        {"note": 60, "timingOffsetPercent": -20}]}]}]
    config["sequencer"]["drummerTracks"] = [{"id": "drums", "rows": [{"id": "snare", "key": 38}],
        "pads": [{"rows": [{"rowId": "snare", "steps": [{"active": True, "timingOffsetPercent": 25}]}]}]}]
    restored = normalize_performance_config(json.loads(json.dumps(config)), [])
    runtime = orchestron_cli.build_runtime_config(restored)
    assert restored["version"] == 22
    assert runtime["tracks"][0]["pads"][0]["steps"][0]["timing_offset_percent"] == -20
    assert runtime["tracks"][1]["pads"][0]["steps"][0]["timing_offset_percent"] == 25


def test_drummer_ratchets_survive_cli_normalization_and_runtime_conversion():
    performance = {'version': 17, 'instruments': [], 'sequencer': {'drummerTracks': [{
        'id': 'drums', 'midiChannel': 10, 'timing': {'meterDenominator': 8, 'stepsPerBeat': 3},
        'rows': [{'id': 'kick', 'key': 36}], 'pads': [{'lengthBeats': 4, 'rows': [
            {'rowId': 'kick', 'steps': [{'active': True, 'velocity': 100, 'ratchets': 4, 'ratchetEndVelocity': 40}]}]}]
    }]}}
    result = normalize_performance_config(copy.deepcopy(performance), [])
    assert result['version'] == 22
    assert result['sequencer']['drummerTracks'] == performance['sequencer']['drummerTracks']
    runtime = orchestron_cli.build_runtime_config(result)
    assert runtime['tracks'][0]['pads'][0]['steps'][0] == {
        'note': 36, 'hold': False, 'velocity': 100, 'timing_offset_percent': 0,
        'ratchets': 4, 'ratchet_end_velocity': 40}
    assert runtime['tracks'][0]['timing']['meter_denominator'] == 8


@pytest.mark.parametrize("size", [3, 4, 5])
def test_piano_roll_autochord_survives_cli_normalization_and_edit_session(tmp_path, size):
    config = orchestron_cli.empty_performance_config()
    rolls = [{"id": "piano-1", "autoChordEnabled": True, "autoChordSize": size},
             {"id": "piano-2", "autoChordEnabled": False, "autoChordSize": 5}]
    config["sequencer"]["pianoRolls"] = rolls
    normalized = normalize_performance_config(copy.deepcopy(config), [])
    assert normalized["version"] == 22
    assert normalized["sequencer"]["pianoRolls"] == rolls
    session_file = tmp_path / "autochord.json"
    orchestron_cli.save_edit_session(session_file, {"config": normalized})
    assert orchestron_cli.load_edit_session(session_file)["config"]["sequencer"]["pianoRolls"] == rolls


@pytest.mark.parametrize("controller_type,valid,invalid", [("integer", -2, -1.5), ("bool", 1, 0.5)])
def test_discrete_controller_commands_validate_types(tmp_path, monkeypatch, capsys, controller_type, valid, invalid):
    config, patches = _controller_fixture()
    definition = patches[0]["performance_controllers"][0]
    definition.update(controller_type=controller_type, min=-3 if controller_type == "integer" else 0,
                      max=3 if controller_type == "integer" else 1, default=0, scale="linear")
    ctx = _ctx(json_output=True)
    ctx.session_file = tmp_path / "edit.json"
    orchestron_cli.save_edit_session(ctx.session_file, {"config": config})
    monkeypatch.setattr(orchestron_cli.ApiClient, "get", lambda self, path: patches)
    args = argparse.Namespace(controller_command="set", binding="bass", node="attack", value=valid)
    orchestron_cli.command_edit_performance_controllers(args, ctx)
    result = json.loads(capsys.readouterr().out)["result"]
    assert result["controllers"][0]["controller_type"] == controller_type
    assert result["performanceControllerValues"] == {"attack": valid}
    args.value = invalid
    with pytest.raises(OrchestronCliError):
        orchestron_cli.command_edit_performance_controllers(args, ctx)
    assert orchestron_cli.load_edit_session(ctx.session_file)["config"]["instruments"][0]["performanceControllerValues"] == {"attack": valid}
    # A manually edited staged value is rejected before backend validation/commit.
    config["instruments"][0]["performanceControllerValues"] = {"attack": invalid}
    with pytest.raises(OrchestronCliError):
        orchestron_cli.validate_edit_session({"config": config}, argparse.Namespace(get=lambda path: patches))
