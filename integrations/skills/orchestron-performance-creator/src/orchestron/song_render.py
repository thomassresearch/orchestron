"""Render a staged performance with the server's bounded audio worker."""

from contextlib import suppress
import json
import os
from pathlib import Path
import time

from .song_export import export_payload, new_output
from .song_model import fail
from .render_audio import FORMATS, TERMINAL, decide, download, render_once, submit, wait_for_render


def save_handle(path, handle):
    # The credential lives only in the explicitly requested private file, never in music or stdout.
    path.parent.mkdir(parents=True, exist_ok=True)
    stream = os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="utf-8")
    try:
        with stream:
            json.dump(handle, stream)
            stream.flush()
            os.fsync(stream.fileno())
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def read_handle(path, client):
    if path.is_symlink() or path.stat().st_size > 8192:
        fail("Use the original private render job file.", str(path), "invalid_job")
    handle = json.loads(path.read_text(encoding="utf-8"))
    if (not isinstance(handle, dict) or handle.get("schema") != "orchestron.render.v1"
            or not all(isinstance(handle.get(key), str) and handle[key] for key in ("id", "token"))
            or handle.get("options", {}).get("format") not in FORMATS):
        fail("Invalid render job file.", str(path), "invalid_job")
    if handle.get("api") != client.api_url:
        fail("This render belongs to a different API. Select its original --api-url.", str(path), "wrong_server")
    return handle


def forget(path, handle):
    if path and path.is_file() and not path.is_symlink() and json.loads(path.read_text(encoding="utf-8")) == handle:
        path.unlink()


def start(args, ctx, client):
    output = new_output(args.output) if args.output else None
    job = new_output(args.job_file) if args.job_file else None
    if job and args.on_peak != "cancel":
        fail("Use render wait --on-peak for a submitted job.", code="render_options")
    if args.format in {"aiff", "flac"} and args.bits == 32:
        fail("AIFF and FLAC support 16 or 24 bits.", code="render_options")
    if args.format not in client.get("/render-jobs/capabilities")["formats"]:
        fail("Requested format unavailable. Check render capabilities on this server.", code="render_unavailable")
    payload = export_payload(args, ctx, client)
    options = {"format": args.format, "sampleRate": args.sample_rate, "bits": args.bits,
               "bitrate": args.bitrate, "normalize": args.normalize}
    if not job:
        return render_once(client, payload, options, output, args.on_peak)
    handle = submit(client, payload, options)
    try:
        save_handle(job, handle)
        return {"status": "submitted", "jobFile": str(job)}
    except BaseException:
        with suppress(Exception):
            client.render_request(handle, "DELETE")
        raise


def manage(args, client):
    if args.action == "capabilities":
        return client.get("/render-jobs/capabilities")
    path = Path(args.job_file).expanduser()
    handle = read_handle(path, client)
    if args.action == "cancel":
        state = client.render_request(handle, "DELETE")
        deadline = time.monotonic() + client.timeout
        while state["status"] not in TERMINAL and time.monotonic() < deadline:
            time.sleep(.1)
            state = client.render_request(handle)
        if state["status"] in {"failed", "cancelled"}:
            forget(path, handle)
        return state
    if args.action == "continue":
        decide(client, handle, args.normalize)
        return {"status": "decision_sent", "normalize": args.normalize}
    state = wait_for_render(client, handle, args.on_peak) if args.action == "wait" else client.render_request(handle)
    if state["status"] in {"failed", "cancelled"}:
        forget(path, handle)
        if args.action != "status":
            fail(state.get("error", "Renderer cancelled."), code="render_failed", status=state["status"])
    if args.action == "download":
        artifact = download(client, handle, state, new_output(args.output))
        forget(path, handle)
        return {**state, **artifact}
    return state


def command(args, ctx):
    from .cli import orchestron_cli as cli

    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    result = start(args, ctx, client) if args.command == "edit" else manage(args, client)
    cli.print_payload({**result, "authoredStateChanged": False}, ctx)


def register(root, edit):
    render = edit.add_parser("render", help="Render staged music once or submit a job for later download.")
    target = render.add_mutually_exclusive_group(required=True)
    target.add_argument("--output", help="Wait for verified audio and write a new file.")
    target.add_argument("--job-file", help="Submit and save a private job credential for render commands.")
    render.add_argument("--format", choices=FORMATS, default="wav")
    render.add_argument("--sample-rate", type=int, choices=(44100, 48000), default=48000)
    render.add_argument("--bits", type=int, choices=(16, 24, 32), default=24)
    render.add_argument("--bitrate", type=int, choices=(128, 192, 256, 320), default=320)
    render.add_argument("--normalize", action="store_true", help="Always normalize to -1 dBFS.")
    render.add_argument("--on-peak", choices=("normalize", "continue", "cancel"), default="cancel",
                        help="Action for synchronous output requiring a peak decision.")
    # prepare_audio always uses the native MIDI renderer and managed asset layout.
    render.set_defaults(func=command, mode="midi", samples_in_subfolder=None, approximate_controller_curves=None,
                        use_original_controller_curves=None, controller_curve_tolerance=None)
    actions = root.add_parser("render", help="Inspect server formats or manage a submitted render.").add_subparsers(
        dest="action", required=True)
    for action in ("capabilities", "status", "wait", "continue", "cancel", "download"):
        parser = actions.add_parser(action)
        if action != "capabilities":
            parser.add_argument("job_file")
        if action == "continue":
            decision = parser.add_mutually_exclusive_group(required=True)
            decision.add_argument("--normalize", action="store_true")
            decision.add_argument("--allow-clipping", action="store_false", dest="normalize")
        if action == "download":
            parser.add_argument("--output", required=True)
        if action == "wait":
            parser.add_argument("--on-peak", choices=("ask", "normalize", "continue"), default="ask")
        parser.set_defaults(func=command)
