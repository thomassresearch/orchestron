from __future__ import annotations

from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from orchestron.cli import orchestron_cli as cli  # noqa: E402


def test_step_controller_survives_normalization_and_runtime_conversion():
    config = cli.empty_performance_config()
    track = cli.add_controller_sequencer_to_config(config, controller_number=74, name="Steps",
        length_beats=2, curve="flat", enabled=True)
    track.update(controllerMode="step", resetValue=12, targetChannels=[2, 5])
    track["pads"][0]["steps"] = [None, 0, 64, 64, None, 127, None, None] + [None] * 119 + [80]
    restored = cli.normalize_performance_config(config, [])
    assert restored["version"] == 22
    assert restored["sequencer"]["controllerSequencers"][0]["pads"][0]["steps"][-1] == 80
    wire = cli.build_runtime_config(restored)["controller_tracks"][0]
    assert (wire["controller_mode"], wire["reset_value"], wire["target_channels"]) == ("step", 12, [2, 5])
    assert wire["pads"][0]["steps"][:8] == [None, 0, 64, 64, None, 127, None, None]
    assert len(wire["pads"][0]["steps"]) == 128


def test_legacy_curve_defaults_and_invalid_step_values():
    config = cli.empty_performance_config()
    config["version"] = 19
    track = cli.add_controller_sequencer_to_config(config, controller_number=74, name="Curve",
        length_beats=2, curve="flat", enabled=True)
    track.pop("controllerMode")
    track.pop("resetValue")
    track["pads"][0].pop("steps")
    restored = cli.normalize_performance_config(config, [])
    wire = cli.build_runtime_config(restored)["controller_tracks"][0]
    assert wire["controller_mode"] == "curve" and wire["reset_value"] == 0
    assert wire["pads"][0]["steps"] == [None] * 128
    assert cli.normalize_controller_steps([0, 127, -1, 128, 1.5, True, "4"])[:7] == [0, 127, None, None, None, None, None]


def test_gate_mode_survives_normalization_and_runtime_conversion():
    config = cli.empty_performance_config()
    track = cli.add_controller_sequencer_to_config(config, controller_number=74, name="Gates",
        length_beats=2, curve="flat", enabled=True)
    track.update(controllerMode="gate", gatePercent=75, resetValue=12)
    track["pads"][0]["gateSteps"] = [0, "hold", None, 100]
    restored = cli.normalize_performance_config(config, [])
    assert restored["version"] == 37
    wire = cli.build_runtime_config(restored)["controller_tracks"][0]
    assert (wire["controller_mode"], wire["reset_value"], wire["gate_percent"]) == ("gate", 12, 75)
    assert wire["pads"][0]["gate_steps"] == [0, "hold", None, 100]


def test_gate_sequence_and_shared_mixer_channel_round_trip():
    config = cli.empty_performance_config()
    config["version"] = 38
    config["mixer"] = {"midiChannel": 11, "strips": {"$master": {"gainCC": 21}}, "sends": {}}
    track = cli.add_controller_sequencer_to_config(config, controller_number=21, name="Master",
        length_beats=2, curve="flat", enabled=True)
    track.update(controllerMode="gate", gatePercent=75, targetChannels=[11])
    restored = cli.normalize_performance_config(config, [])
    assert restored["version"] == 38
    assert restored["mixer"]["strips"]["$master"]["gainCC"] == 21
    assert cli.build_runtime_config(restored)["controller_tracks"][0]["target_channels"] == [11]


def test_controller_conversion_matches_wire_contract():
    import pytest
    from backend.app.models.session import SessionSequencerConfigRequest
    from orchestron.song_model import SongError

    config = cli.empty_performance_config()
    track = cli.add_controller_sequencer_to_config(config, controller_number=74, name="Values",
        length_beats=2, curve="flat", enabled=True)
    for mode in ("curve", "step", "gate"):
        track.update(controllerMode=mode, resetValue=7)
        wire = cli.build_runtime_config(config)
        parsed = SessionSequencerConfigRequest.model_validate(wire)
        assert parsed.controller_tracks[0].controller_mode == wire["controller_tracks"][0]["controller_mode"] == mode
        assert parsed.controller_tracks[0].reset_value == 7
    for key, bad in (("controllerMode", "steps"), ("controllerMode", None), ("resetValue", 128),
                     ("resetValue", False), ("gatePercent", 0)):
        track.update(controllerMode="step", resetValue=7, gatePercent=50)
        track[key] = bad
        with pytest.raises(SongError) as exc:
            cli.build_runtime_config(config)
        assert exc.value.path.endswith(key)
        assert track[key] == bad


def test_no_startup_reset_survives_runtime_conversion():
    config = cli.empty_performance_config()
    track = cli.add_controller_sequencer_to_config(config, controller_number=21, name="Fade",
        length_beats=2, curve="flat", enabled=True)
    track.update(controllerMode="step", noStartupReset=True)
    cli.set_authored_version(config)
    restored = cli.normalize_performance_config(config, [])
    assert restored["version"] == 39
    assert cli.build_runtime_config(restored)["controller_tracks"][0]["no_startup_reset"] is True
