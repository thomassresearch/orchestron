"""Session-only independent transport, saved pattern launches and sparse lane controls."""

from copy import deepcopy
from urllib.parse import quote

from .song_model import KEYS, fail, lane_for
from .song_runtime import contains_wire

LAUNCH = "live-launcher"


def device(config, lane_id):
    seq = config["sequencer"]
    matches = [(kind, row) for kind, key in KEYS.items() for row in seq.get(key, []) if row["id"] == lane_id]
    if len(matches) != 1:
        fail("Select exactly one existing device by ID.", code="device_missing")
    kind, row = matches[0]
    if kind == "arpeggiator":
        return row, {"arpeggiator_id": lane_id}
    ids = ([f"drumrow:{lane_id}:{item['id']}" for item in row["rows"]] if kind == "drummer" else [lane_id])
    if not ids:
        fail("Add a row to the drummer before playback.", code="device_empty")
    return row, {"track_ids": ids}


def definition_slot(config, lane_id, key):
    lane = lane_for(config, lane_id)
    patterns = [item for item in lane["definitions"] if item["kind"] == "pattern"]
    for index, item in enumerate(patterns):
        if item["id"] == key:
            return index
    fail("Choose a saved pattern ID from this lane.", code="pattern_missing")


def generation(session, session_id, status):
    revision = status["configuration_generation"]
    prior = session.get("runtimeGeneration") if session.get("attachedSessionId") == session_id else None
    if prior is not None and prior != revision:
        fail("Runtime music has changed since attachment.", code="runtime_changed",
             expectedGeneration=prior, currentGeneration=revision)
    return revision


def _output(client, base, args, status, expected):
    output = status["lane_output"]
    if args.lane not in output["lanes"]:
        fail("This device has no prepared arranger output.", code="lane_missing")
    if args.revision is not None and args.revision != output["revision"]:
        fail("Lane controls have changed.", code="output_changed", currentRevision=output["revision"])
    if args.mute is None and args.solo is None:
        fail("Choose --mute, --no-mute, --solo or --no-solo.", code="empty_output_edit")
    controls = {key: {"mute": row["mute"], "solo": row["solo"]} for key, row in output["lanes"].items()}
    for key in ("mute", "solo"):
        if (value := getattr(args, key)) is not None:
            controls[args.lane][key] = value
    return client.put(base + "/lane-output", {
        "lanes": {k: v for k, v in controls.items() if v["mute"] or v["solo"]},
        "expected_generation": expected, "revision": output["revision"] + 1,
    })


def _launch(client, prefix, session, runtime, args, seq, target, status, expected, *, start):
    commands = session.setdefault("launches", {}).setdefault(runtime, {})
    previous = commands.get(args.lane, {})
    release = args.action == "release"
    for key in target.get("track_ids") or [args.lane]:
        playing = status.get("auditions", {}).get(key, {})
        gesture = playing.get("workspace_gesture")
        owned = bool(previous.get("active") and gesture == LAUNCH
                     and previous.get("revision") == playing.get("workspace_revision"))
        if playing.get("preview_gesture") or (gesture and not owned) or (release and not owned):
            fail("The workspace is not owned by this launch. Inspect the current session.", code="workspace_changed")
    revision = previous.get("revision", 0) + 1
    sequence = []
    if not release:
        if seq.get("clipArrangement") is not None:
            if args.definition is None:
                fail("Clip playback requires --definition with a saved pattern ID.", code="pattern_missing")
            sequence = [definition_slot(session["config"], args.lane, args.definition)]
        else:
            if args.pad is None:
                fail("A legacy device needs --pad 1..8.", code="pad_missing")
            sequence = [args.pad - 1]
    request = {**target, "gesture_id": LAUNCH, "revision": revision, "expected_generation": expected,
               "action": "workspace_end" if release else "workspace_start", "sequence": sequence}
    if start:
        client.post(prefix + "/start")
    try:
        result = client.post(prefix + "/sequencer/audition", request)
    except Exception:
        if start:
            client.post(prefix + "/stop")
        raise
    commands[args.lane] = {"active": not release, "revision": revision}
    return result


def command(args, ctx):
    from .cli import orchestron_cli as cli

    session = cli.load_edit_session(ctx.session_file)
    config = session["config"]
    row, target = device(config, args.lane)
    runtime = args.session_id or session.get("attachedSessionId")
    if not runtime:
        fail("Create or attach a runtime first.", code="runtime_session_missing")
    prefix = "/sessions/" + quote(runtime, safe="")
    base = prefix + "/sequencer"
    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    status = client.get(base + "/status")
    expected = generation(session, runtime, status)
    if args.action == "output":
        result = _output(client, base, args, status, expected)
    elif args.action in ("play", "stop", "launch", "release"):
        seq = config["sequencer"]
        if args.action in ("play", "launch"):
            info = client.get(prefix)
            if not cli.runtime_assignments_match(config, info):
                fail("Rebuild the runtime after changing the rack.", code="runtime_instruments_changed")
            snapshot = client.get(base + "/config")
            if snapshot["generation"] != expected or not contains_wire(
                    snapshot.get("config"), cli.build_runtime_config(deepcopy(config))):
                fail("Push this draft before playing or launching a saved pattern.", code="runtime_draft_differs")
        if args.action in ("launch", "release"):
            result = _launch(client, prefix, session, runtime, args, seq, target, status, expected,
                             start=args.action == "launch" and info.get("state") != "running")
            cli.save_edit_session(ctx.session_file, session)
        else:
            request = {**target, "action": args.action, "expected_generation": expected}
            if getattr(args, "pad", None) is not None:
                if seq.get("clipArrangement") is not None or row.get("padLoopEnabled"):
                    fail("Play a saved definition with device launch.", code="manual_required")
                request.update(pad_index=args.pad - 1, live_launch="track_ids" in target)
            result = client.post(base + "/device-transport", request)
    cli.print_payload({"operation": "device." + args.action, "sessionId": runtime, "laneId": args.lane,
                       "status": result, "authoredStateChanged": False, "audible": "unknown"}, ctx)


def register(edit):
    from argparse import BooleanOptionalAction
    parser = edit.add_parser("device", help="Temporary device transport, saved live patterns and Mute/Solo.")
    actions = parser.add_subparsers(dest="action", required=True)
    for action in ("launch", "release", "play", "stop", "output"):
        command_parser = actions.add_parser(action)
        command_parser.set_defaults(func=command)
        command_parser.add_argument("--lane", required=True, help="Stable saved device ID.")
        command_parser.add_argument("--session-id")
        if action == "launch":
            target = command_parser.add_mutually_exclusive_group(required=True)
            target.add_argument("--definition", help="Saved clip pattern ID, including patterns beyond slot eight.")
            target.add_argument("--pad", type=int, choices=range(1, 9), help="Legacy physical pad.")
        if action == "play":
            command_parser.add_argument("--pad", type=int, choices=range(1, 9), help="Manual physical pad.")
        if action == "output":
            command_parser.add_argument("--mute", action=BooleanOptionalAction)
            command_parser.add_argument("--solo", action=BooleanOptionalAction)
            command_parser.add_argument("--revision", type=int, help="Require this lane output revision.")
