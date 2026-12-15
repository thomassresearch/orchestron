from pathlib import Path
import sys
from importlib.util import find_spec
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from orchestron_patch.cli import orchestron_patch_cli as cli  # noqa: E402


class GeneratorTests(unittest.TestCase):
    def test_repeated_unnamed_layers_and_effects(self):
        spec = {"layers": [{"opcode": "oscili"}] * 2, "effects": [{"opcode": "butterhp", "id": "tone"}]}
        graph = cli.build_patch_payload(spec)["graph"]
        ids = [node["id"] for node in graph["nodes"]]
        self.assertEqual(len(set(ids)), len(ids))
        self.assertTrue({"oscili_oscili", "oscili_2_oscili", "tone_butterhp"} <= set(ids))
        self.assertEqual(graph, cli.build_patch_payload(spec)["graph"])

    def test_no_hidden_defaults(self):
        for extra in [
            {"layers": [{"id": "My Osc", "opcode": "oscili"}, {"id": "my-osc", "opcode": "noise"}]},
            {"layers": [{"id": " ", "opcode": "noise"}]},
            {"layers": [{"opcode": "oscili", "params": {"freq": 440}}]},
            {"layers": [{"opcode": "oscili", "params": {"ifn": 2}, "table": 3}]},
            {"effects": [{"opcode": "flanger", "gain": 2}]},
            {"effects": [{"opcode": "butterlp", "params": {"cutof": 0.2}}]},
            {"effects": [{"opcode": "butterlp", "cutoff": "dark"}]},
            {"formulas": {"amp_madsr.idrss": "2"}},
            {"output": {"pan": 2}}, {"output": {"mode": True}}, {"output": {"mode": 4}},
            {"envelope": {"sustain": 1.5}}, {"envelope": {"attack": -0.5}}, {"envelope": {"attack": None}},
            {"envelope": {"delay": "0"}}, {"envelope": {"attac": 1}}, {"envelope": "slow"},
            {"layers": None}, {"formulas": None}, {"effects": None}, {"instrument_type": "continuous"},
            *[{"layers": [{"opcode": "oscili", "gain": value}]} for value in
              ("typo", "1", True, -1, None, 10**400, float("inf"), float("nan"))],
        ]:
            with self.subTest(extra=extra), self.assertRaises(cli.PatchCliError):
                cli.build_patch_payload({"family": "simple_osc", **extra})

    def test_socket_check_includes_types_and_both_ends(self):
        for target in ("osc_oscili.missing", "output_left.sname", "output_pan2.asig", "velocity_ampmidi.iscal",
                       "osc_oscili.freq", "osc_oscili.amp", "env_attack_const.value"):
            with self.subTest(target=target), self.assertRaises(cli.PatchCliError):
                cli.build_patch_payload({"performance_controllers": [{"id": "knob", "target": target}]})
        for bad_source in ("missing", "kout"):
            graph = cli.build_patch_payload({"family": "simple_osc"})["graph"]
            graph["connections"][0]["from_port_id"] = bad_source
            if bad_source == "kout":
                graph["connections"][0]["from_node_id"] = "amp_velocity_envelope"
            with self.subTest(source=bad_source), self.assertRaises(cli.PatchCliError):
                cli.validate_graph_invariants(graph)
        spec = {"family": "simple_osc", "formulas": {"velocity_ampmidi.ifn": "1"}}
        self.assertIn("velocity_ampmidi::ifn", cli.build_patch_payload(spec)["graph"]["ui_layout"]["input_formulas"])

    def test_duplicate_mapping_keys(self):
        with tempfile.TemporaryDirectory() as directory:
            for suffix, data in [(".json", '{"output":{"pan":0,"pan":1}}'), (".yaml", "output:\n  pan: 0\n  pan: 1")]:
                if suffix == ".yaml" and find_spec("yaml") is None:
                    continue
                file = Path(directory) / ("test" + suffix)
                file.write_text(data)
                with self.assertRaisesRegex(cli.PatchCliError, "unique string"):
                    cli.load_spec(file)
