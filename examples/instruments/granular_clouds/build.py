"""Rebuild the editable Granular Clouds graph and native instrument."""
import json
from pathlib import Path

from backend.app.models.export import ExportedPatchDefinition
from backend.app.services.compiler_service import CompilerService
from backend.app.services.opcode_service import OpcodeService
from examples.instruments.continuous_effects.build import Effect

GROUPS = {
    "Capture": [
        ("buffer", "Buffer (s)", .25, 8, 4),
        ("freeze", "Freeze", 0, 1, 0),
        ("position", "Position (%)", 0, 100, 20),
        ("spray", "Position randomness (%)", 0, 100, 40),
    ],
    "Grains": [
        ("size", "Grain size (ms)", 5, 500, 120),
        ("density", "Grains per second", 1, 100, 24),
        ("jitter", "Timing randomness (%)", 0, 100, 35),
        ("amplitude", "Amplitude randomness (%)", 0, 100, 25),
        ("reverse", "Reverse probability (%)", 0, 100, 20),
        ("window", "Window", 0, 2, 0),
    ],
    "Pitch": [
        ("pitch", "Transpose (st)", -24, 24, 0),
        ("variation", "Pitch randomness (st)", 0, 24, .3),
        ("scale", "Quantisation", 0, 7, 0),
    ],
    "Stereo": [
        ("spread", "Grain pan spread (%)", 0, 100, 65),
        ("dry", "Dry pan", -100, 100, 0),
        ("wet", "Wet pan", -100, 100, 0),
    ],
    "Phrase": [
        ("auto", "Automatic tail", 0, 1, 1),
        ("threshold", "Silence (dBFS)", -80, -20, -50),
        ("silence", "Silence duration (ms)", 50, 2000, 300),
        ("trigger", "Trigger", 0, 1, 0),
        ("duration", "Cloud duration (s)", .1, 30, 4),
        ("fade", "Fade-out (s)", .01, 15, 2),
    ],
    "Timing & output": [
        ("sync", "Tempo sync", 0, 1, 0),
        ("division", "Grain interval", 0, 8, 2),
        ("reverb", "Reverb (%)", 0, 100, 15),
        ("mix", "Wet mix (%)", 0, 100, 40),
        ("gain", "Output (dB)", -60, 6, -3),
    ],
}

DESCRIPTION = ("Continuous stereo insert. Position looks back from the newest audio. Freeze holds "
               "until released. Trigger starts a timed tail. Window 0/1/2 = Hann/Sine/Tukey. "
               "Quantisation 0–7 = off, chromatic, major, minor, major/minor pentatonic, major/minor triad. "
               "Interval 0–8 = 1/64, 1/32T, 1/32, 1/16T, 1/16, 1/8T, 1/8, 1/4T, 1/4. "
               "Only buffer length requires restart.")


def build():
    controls = [item for group in GROUPS.values() for item in group]
    effect = Effect("Granular Clouds", "cloud", controls, DESCRIPTION)
    effect.node("processor", "granular_clouds", 1200, 0)
    for side in ("left", "right"):
        effect.wire(("in_" + side, "asignal"), "processor", "a" + side)
    for index, (group, item) in enumerate((group, item) for group, items in GROUPS.items() for item in items):
        key = item[0]
        node = effect.nodes[index]
        node["position"] = dict(x=320 + 360 * (index % 2), y=200 * (index // 2))
        kind = "bool" if item[3] == 1 else "integer" if key in {"window", "scale", "division"} else "float"
        node["params"].update(controller_group=group, controller_type=kind)
        effect.wire((key, "iout"), "processor", ("i" if key == "buffer" else "k") + key)
    patch = effect.finish(("processor", "aleftout"), ("processor", "arightout"))
    patch.description = DESCRIPTION
    return patch


if __name__ == "__main__":
    patch = build()
    CompilerService(OpcodeService("/static/icons")).compile_patch(patch, "0", "none")
    folder = Path(__file__).resolve().parent
    native = ExportedPatchDefinition(sourcePatchId=patch.id, **patch.model_dump(exclude={"id"}))
    (folder / "granular_clouds.patch.json").write_text(
        patch.model_dump_json(by_alias=True, exclude={"created_at", "updated_at"}, indent=2) + "\n")
    (folder.parent / "Granular_Clouds.orch.instrument.json").write_text(
        json.dumps(native.model_dump(mode="json", by_alias=True), indent=2) + "\n")
