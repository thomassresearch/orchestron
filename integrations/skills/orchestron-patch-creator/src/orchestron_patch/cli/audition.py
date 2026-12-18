"""Bounded, isolated stereo draft audition. No library or playback sessions are created."""

from datetime import datetime, timezone
import json
import math
from pathlib import Path
from urllib.parse import quote

from .audio_ports import patch_audio_port_names, stereo_ports
from .instruments import apply_inputs, inputs
from .errors import PatchCliError
from .native_graph import native_definition, native_patch
from .render_audio import render_once


def steps_for(raw):
    if raw is None:
        return [{"note": 60, "velocity": 60}, None, {"note": 60, "velocity": 104}, None,
                {"note": 67, "velocity": 85}, {"hold": True}, None, None]
    steps = json.loads(raw)
    if not isinstance(steps, list) or not 1 <= len(steps) <= 128:
        raise PatchCliError("invalid_steps", "Provide 1–128 steps at four steps per beat.")
    for step in steps:
        value = step if isinstance(step, dict) else {"note": step}
        pitches = value.get("note")
        if pitches is None:
            pitches = []
        elif not isinstance(pitches, list):
            pitches = [pitches]
        velocity = value.get("velocity", 100)
        if (value.keys() - {"note", "velocity", "hold"} or len(pitches) > 16
                or any(type(note) is not int or not 0 <= note <= 127 for note in pitches)
                or type(velocity) is not int or not 0 <= velocity <= 127 or type(value.get("hold", False)) is not bool
                or (value.get("hold") and pitches)):
            raise PatchCliError("invalid_steps", "Use MIDI notes, chords, rests or note/velocity and hold objects.")
    return steps


def controller_values(assignments):
    values = {}
    for assignment in assignments:
        node, _, raw = assignment.partition("=")
        value = json.loads(raw)
        if not node or node in values or type(value) not in (float, int) or not math.isfinite(value):
            raise PatchCliError("invalid_value", "Supply NODE=NUMBER once per controller.")
        values[node] = value
    return values


def connect(routes, source, outputs, target, inputs):
    if not outputs or not inputs:
        raise PatchCliError("ambiguous_stereo_ports", "Declare the main stereo input and output groups.")
    for out_port, in_port in zip(outputs, inputs, strict=True):
        routes.append({"id": f"preview-{len(routes)}", "sourceId": source, "sourcePort": out_port,
                       "targetId": target, "targetPort": in_port, "kind": "main"})


def audition_payload(patch, source, steps, tempo, values):
    # Keep the performance and its dependencies inside this single render request.
    continuous = patch["instrument_type"] == "continuous"
    preview = {"id": "preview", "patchId": "draft", "midiChannel": 0 if continuous else 1,
               "performanceControllerValues": values}
    instruments = [preview]
    definitions = [native_definition({**patch, "id": "draft", "is_template": False})]
    routes = []
    outputs = stereo_ports(patch, direction="output")
    if outputs != ["$direct.left", "$direct.right"]:
        connect(routes, "preview", outputs, "$master", ["left", "right"])
    channels = [] if continuous else [1]
    if source:
        connect(routes, "source", stereo_ports(source, direction="output"), "preview",
                stereo_ports(patch, direction="input"))
        definitions.append(native_definition({**source, "id": "source"}))
        instruments.append({"id": "source", "patchId": "source", "midiChannel": 2})
        channels.append(2)
    beats = (len(steps) + 3) // 4
    # The note pad limit is 16 beats, even though a pattern may hold 128
    # cells. Keep the requested four-step grid across the pad boundary.
    pads = [{"pad_index": offset // 64, "length_beats": min(16, beats - offset // 4),
             "steps": steps[offset:offset + 64] if channels else []}
            for offset in range(0, len(steps), 64)]
    tracks = [{"track_id": f"notes-{channel}", "midi_channel": channel, "length_beats": pads[0]["length_beats"],
               "timing": {"tempo_bpm": tempo, "steps_per_beat": 4},
               "pads": pads, "pad_loop_enabled": len(pads) > 1, "pad_loop_repeat": False,
               "pad_loop_sequence": list(range(len(pads))) if len(pads) > 1 else []}
              for channel in channels or [1]]
    return {
        "performanceExport": {
            "format": "orchestron.performance", "version": 1, "exported_at": datetime.now(timezone.utc).isoformat(),
            "performance": {"name": "Draft audition", "config": {"version": 22, "instruments": instruments,
                "audioGraph": {"masterId": "$master", "routes": routes}}},
            "patch_definitions": definitions,
        },
        "eventSource": "midiFile",
        "sequencerConfig": {"timing": {"tempo_bpm": tempo, "steps_per_beat": 8},
                            "step_count": 8, "playback_end_step": beats * 8, "tracks": tracks},
    }


def command(args, ctx):
    from . import orchestron_patch_cli as cli

    output = Path(args.out).expanduser().absolute()
    if output.exists() or output.is_symlink() or output.suffix.lower() != ".wav":
        raise PatchCliError("invalid_output", "Choose a new .wav file.", path=str(output))
    steps, values = steps_for(args.steps), controller_values(args.value)
    if not 30 <= args.tempo <= 300:
        raise PatchCliError("invalid_tempo", "Tempo must be in the range 30–300 BPM.")
    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    if args.spec:
        patch = cli.build_patch_payload(cli.load_spec(Path(args.spec)))
    elif args.native:
        patch = cli.load_spec(Path(args.native))
    else:
        patch = client.get("/patches/" + quote(args.patch_id, safe=""))
    patch = native_patch(patch)
    apply_inputs(patch["graph"], args, client)
    cli.compile_payload_preflight(client, patch)
    if "wav" not in client.get("/render-jobs/capabilities")["formats"]:
        raise PatchCliError("render_unavailable", "No WAV renderer is available on this server.")
    source = None
    if patch_audio_port_names(patch, opcode="inleta"):
        source = native_patch(cli.build_patch_payload({"name": "Audition source", "family": "simple_osc"}))
    payload = audition_payload(patch, source, steps, args.tempo, values)
    options = {"format": "wav", "sampleRate": 48000, "bits": 32, "bitrate": 320, "normalize": False}
    result = render_once(client, payload, options, output)
    cli.print_payload({**result, "testSource": bool(source), "tempo": args.tempo,
                       "steps": steps if source or not patch["always_on"] else [], "controllerValues": values,
                       "libraryChanged": False, "listened": False, "spectrogramsInspected": False}, ctx)


def register(patch):
    parser = patch.add_parser("audition", help="Render an isolated float WAV from an instrument or unsaved draft.")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--patch-id", help="Saved instrument ID.")
    source.add_argument("--spec", help="Generator spec file.")
    source.add_argument("--native", help="Full native instrument file.")
    parser.add_argument("--steps", help="JSON array of MIDI notes, chords, rests, note/velocity or hold objects.")
    parser.add_argument("--tempo", type=int, default=120)
    parser.add_argument("--value", action="append", default=[], metavar="NODE=NUMBER")
    parser.add_argument("--out", required=True, help="New WAV filename.")
    inputs(parser)
    parser.set_defaults(func=command)
