"""Native and MIDI/SCORE exports use the backend's existing bounded exporter."""

from argparse import BooleanOptionalAction
from copy import deepcopy
from pathlib import Path

from .transfers import save_download
from .song_model import fail
from .patch_transfer import collect_definitions


def export_payload(args, ctx, client):
    from .cli import orchestron_cli as cli

    options = {
        "samplesInSubfolder": args.samples_in_subfolder,
        "approximateControllerCurves": args.approximate_controller_curves,
        "useOriginalControllerCurves": args.use_original_controller_curves,
        "controllerCurveTolerance": args.controller_curve_tolerance,
    }
    explicit = {key: value for key, value in options.items() if value is not None}
    if args.mode == "native" and explicit:
        fail("Curve and companion-file options apply only to MIDI and SCORE exports.", code="csd_options")
    if args.mode == "midi" and set(explicit) - {"samplesInSubfolder"}:
        fail("Curve reconstruction options apply to SCORE exports only.", code="csd_options")
    session = cli.load_edit_session(ctx.session_file)
    cli.validate_edit_session(session, client)
    config = deepcopy(session["config"])
    # Native envelopes carry one set of current definitions at the top level.
    for key in ("versionBase", "patchDefinitions", "patch_definitions"):
        config.pop(key, None)
    if args.mode != "native":
        # Prune before resolving dependencies. A missing Undo-only patch must
        # never prevent a CSD export of playable music.
        config.get("sequencer", {}).pop("clipHistory", None)
        config.pop("arrangerHistory", None)
        config.pop("markovPresets", None)
    definitions = collect_definitions(config, client)
    bundle = {
        "format": "orchestron.performance",
        "version": 1,
        "exported_at": cli.now_iso(),
        "performance": {"name": session["name"], "description": session.get("description", ""), "config": config},
        "patch_definitions": definitions,
    }
    if args.mode == "native":
        return bundle
    return {
        "performanceExport": bundle,
        "sequencerConfig": cli.build_runtime_config(config),
        "eventSource": "midiFile" if args.mode == "midi" else "score",
        "midiControllers": config.get("sequencer", {}).get("midiControllers", []),
        **explicit,
    }


def new_output(filename):
    path = Path(filename).expanduser().absolute()
    if path.exists() or path.is_symlink():
        fail("Choose a new output filename. Existing files are preserved.", str(path), "output_exists")
    return path


def command(args, ctx):
    from .cli import orchestron_cli as cli

    path = new_output(args.output)
    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    payload = export_payload(args, ctx, client)
    route = "/bundles/export/performance" if args.mode == "native" else "/bundles/export/performance-csd"
    artifact = save_download(path, lambda output: client.download(route, payload, output),
                             native_member="performance.orch.json" if args.mode == "native" else None)
    cli.print_payload(
        {
            "operation": "export",
            "mode": args.mode,
            **artifact,
            "authoredStateChanged": False,
            "source": "staged",
            "rendered": False,
        },
        ctx,
    )


def csd_options(parser):
    parser.add_argument("--samples-in-subfolder", action=BooleanOptionalAction,
                        help="Put companion files in assets/ or choose a flat archive.")
    parser.add_argument("--approximate-controller-curves", action=BooleanOptionalAction)
    parser.add_argument("--use-original-controller-curves", action=BooleanOptionalAction)
    parser.add_argument("--controller-curve-tolerance", type=int, choices=range(1, 11))


def register(edit):
    parser = edit.add_parser(
        "export", help="Export staged authored music through the backend's native or CSD exporter."
    )
    parser.add_argument("--mode", choices=["native", "midi", "score"], default="native")
    parser.add_argument("--output", required=True)
    csd_options(parser)
    parser.set_defaults(func=command)
