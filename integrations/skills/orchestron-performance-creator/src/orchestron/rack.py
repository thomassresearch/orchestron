"""Atomic, revision-checked performance rack edits using server-side proposal validation."""

from base64 import b64encode
from copy import deepcopy
from pathlib import Path
from urllib.parse import quote

from . import insert_routing, rack_history, song_history
from .clip_arrangement import track_clip_groups
from .song_model import KEYS, fail, identity, model, upgrade, validate
from .song_session import backup_draft
from .transfers import decode_dx7


def require_stopped(session, client):
    runtime = session.get("attachedSessionId")
    if runtime and client.get("/sessions/" + quote(runtime, safe="")).get("state") not in ("idle", "compiled", "error"):
        fail("Stop the attached engine before changing the rack or its routing.", code="engine_running")


def engine_matches(config, session_info):
    live = session_info.get("engine_config")
    return all(live is not None and live.get(key) == value for key, value in config.get("engineConfig", {}).items())


def _move(config, binding, other, after):
    from .cli.orchestron_cli import instrument_by_binding_id

    target = instrument_by_binding_id(config, other)
    if bool(target["midiChannel"]) != bool(binding["midiChannel"]):
        fail("Move within the note group or within the Continuous group.", code="rack_order")
    if binding is not target:
        config["instruments"].remove(binding)
        config["instruments"].insert(config["instruments"].index(target) + int(after), binding)


def _assign_channel(config, binding, channel):
    key, previous = binding["id"], binding["midiChannel"]
    seq = config["sequencer"]
    if channel == previous:
        return
    if channel and (any(b["midiChannel"] == channel for b in config["instruments"])
                    or any(a["inputChannel"] == channel for a in seq.get("arpeggiators", []))):
        fail("This MIDI channel is already in use.", code="duplicate_midi_channel")
    lanes = {lane["id"]: lane for lane in seq.get("clipArrangement", {}).get("lanes", [])}
    owned, shared = rack_history.usage(config, key)
    if not channel and (owned or shared):
        fail("Redirect note and automation lanes before switching to Continuous.", code="rack_in_use",
             devices=sorted(owned | shared))
    if previous and channel:
        for source, field in KEYS.items():
            for track in seq.get(field, []):
                lane = lanes.get(track["id"], {})
                if source == "controller":
                    target = (track.get("automationTarget") or {}).get("instrumentId")
                    if target == key:
                        track["targetChannels"] = [channel]
                    elif not target and previous in (targets := track.get("targetChannels", [])) and len(targets) < 16:
                        track["targetChannels"] = sorted((set(targets) - {previous}) | {channel})
                elif source == "arpeggiator":
                    if lane.get("targetInstrumentId") == key or (
                            "targetInstrumentId" not in lane and track["targetChannel"] == previous):
                        track["targetChannel"] = channel
                elif not lane.get("arpeggiatorId") and (
                        lane.get("instrumentId") == key or ("instrumentId" not in lane and track["midiChannel"] == previous)):
                    track["midiChannel"] = channel
    binding["midiChannel"] = channel


def update(config, binding, args, catalog):
    from .cli.orchestron_cli import find_by_id_or_name

    if not any((args.patch, args.channel, args.before, args.after)):
        fail("Choose a patch, channel or position.", code="empty_rack_edit")
    patch = (find_by_id_or_name(list(catalog.values()), args.patch, kind="patch") if args.patch
             else catalog[binding["patchId"]])
    if patch.get("is_template"):
        fail("Complete the template before adding it to a performance.", code="template_instrument")
    if patch["always_on"] and args.channel:
        fail("Continuous instruments use channel 0.", code="continuous_channel")
    channel = 0 if patch["always_on"] else args.channel or binding["midiChannel"]
    if not channel and not patch["always_on"]:
        fail("Choose an available MIDI channel for this note instrument.", code="missing_midi_channel")
    if binding["patchId"] != patch["id"]:
        targets = {node for device in config["sequencer"].get("controllerSequencers", [])
                   if (target := device.get("automationTarget")) and target["instrumentId"] == binding["id"]
                   for node in target["controllerNodeIds"]}
        controls = {d["node_id"] for d in patch.get("performance_controllers", []) if not d.get("error")}
        if targets - controls or (args.reset_overrides and targets):
            fail("Retarget existing automation before changing its controller assignments.",
                 code="automation_conflict", controllers=sorted(targets))
        if args.reset_overrides:
            for key in ("dx7Banks", "sampleMap", "sampleAssets", "performanceControllerValues", "performanceControllerMidiCCs", "controllerMidiChannel"):
                binding.pop(key, None)
        binding.update(patchId=patch["id"], patchName=patch["name"])
    _assign_channel(config, binding, channel)
    if args.before or args.after:
        _move(config, binding, args.before or args.after, args.after is not None)
    return {"bindingId": binding["id"], "patchId": binding["patchId"], "midiChannel": channel}


def _remove(config, owner, include_lanes):
    if owner in config["audioGraph"].get("insertOwners", {}):
        fail("Detach this insert from its parent chain first.", code="insert_owned")
    seq = config["sequencer"]
    owned, shared = rack_history.usage(config, owner)
    if shared or (owned and not include_lanes):
        fail("Reassign shared inputs first. Use --include-lanes for owned arranger lanes.",
             code="rack_in_use", owned=sorted(owned), shared=sorted(shared))
    before = deepcopy(config)
    rack = rack_history.remove(config, owner, allowed=owned)
    removed = [item["binding"]["id"] for item in rack["bindings"]]
    if seq.get("clipArrangement") is not None:
        devices = []
        for source, key in KEYS.items():
            for i in reversed(range(len(seq.get(key, [])))):
                device = seq[key][i]
                if device["id"] in owned:
                    devices.append({"action": "delete", "source": source, "device": deepcopy(device), "index": i,
                                    "syncIds": [t["id"] for t in seq["tracks"] if t.get("syncToTrackId") == device["id"]]})
        finish = track_clip_groups(config)
        for change in devices:
            song_history.apply_device_change(seq, change, True)
        arrangement = model(config)
        arrangement["lanes"] = [lane for lane in arrangement["lanes"] if lane["id"] not in owned]
        if "hiddenInstrumentIds" in arrangement:
            arrangement["hiddenInstrumentIds"] = [key for key in arrangement["hiddenInstrumentIds"] if key not in removed]
        finish()
        upgrade(config, 7)
        arrangement["revision"] += 1
        deletion = {"ownerId": owner, "rack": rack, "devices": devices}
        song_history.record(config, model(before), "Remove rack instrument", before, deletion=deletion)
    return {"removed": removed, "lanes": sorted(owned), "connections": len(rack["routes"])}


def _check_cartridges(binding, client):
    patch = client.get("/patches/" + quote(binding["patchId"], safe=""))
    if not any(n["opcode"] == "fm_dx7" for n in patch["graph"]["nodes"]):
        fail("Choose an instrument containing fm_dx7 or clear its cartridges first.", code="dx7_required")


def _cartridge(binding, args, client):
    slot = str(args.slot)
    if args.clear:
        banks = binding.get("dx7Banks", {})
        banks.pop(slot, None)
        if not banks:
            binding.pop("dx7Banks", None)
    else:
        _check_cartridges(binding, client)
        path = Path(args.file).expanduser()
        data, _voices = decode_dx7(client, path, cartridge=True)
        binding.setdefault("dx7Banks", {})[slot] = {"name": path.name, "data": b64encode(data).decode("ascii")}
    return {"bindingId": binding["id"], "banks": {k: v["name"] for k, v in binding.get("dx7Banks", {}).items()}}


def _engine(config, args):
    settings = config.setdefault("engineConfig", {})
    updates = {k: getattr(args, k) for k in ("sr", "control_rate", "ksmps", "software_buffer", "hardware_buffer")
               if getattr(args, k) is not None}
    if not updates:
        fail("Choose a synthesis rate or engine buffer size.", code="empty_rack_edit")
    if "ksmps" in updates:
        settings.pop("control_rate", None)
    elif "control_rate" in updates:
        settings.pop("ksmps", None)
    settings.update(updates)
    return {}


def command(args, ctx):
    from .cli import orchestron_cli as cli

    session = cli.load_edit_session(ctx.session_file)
    config = session["config"]
    revision = session.get("editRevision", 0)
    if args.expected_revision is not None and args.expected_revision != revision:
        fail("The staged rack changed. Inspect it before retrying.", code="conflict", currentRevision=revision)
    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    if args.action != "bypass":
        require_stopped(session, client)
    previous = deepcopy(config)
    catalog = {patch["id"]: patch for patch in client.get("/patches")}
    if "audioGraph" not in config:
        cli.normalize_performance_config(config, list(catalog.values()), reconcile_mappings=False)
    if args.action == "engine":
        result = _engine(config, args)
    elif args.edit_command == "insert" and args.action == "set":
        result = insert_routing.replace_chain(config, catalog, args.owner, args.processor or [])
    else:
        binding = cli.instrument_by_binding_id(config, identity(args.binding))
        if args.action == "set":
            result = update(config, binding, args, catalog)
            if args.patch and binding.get("dx7Banks"):
                _check_cartridges(binding, client)
        elif args.action == "remove":
            result = _remove(config, binding["id"], args.include_lanes)
        elif args.action == "bank":
            result = _cartridge(binding, args, client)
        else:
            result = insert_routing.bypass(config, catalog, binding, args.state == "on")
    cli.normalize_samples(config, enforce_version=False)
    cli.set_authored_version(config)
    if config.get("sequencer", {}).get("clipArrangement") is not None:
        validate(config)
        if args.action == "remove" and (warning := song_history.read(config)[1]):
            fail(warning, code="history_conflict")
    proposal = client.post("/performances/validate", {"config": config})
    if args.action == "engine":
        if not proposal.get("engine_config"):
            fail("The server did not confirm the proposed engine settings.", code="unsupported_engine")
        config["engineConfig"] = result["engineConfig"] = proposal["engine_config"]
    write = previous != config and not args.dry_run
    if write:
        if (args.action == "remove" and config["sequencer"].get("clipArrangement") is None) or (
                args.action == "set" and getattr(args, "patch", None)):
            result["recoveryFile"] = backup_draft(ctx.session_file)
        session.update(editRevision=revision + 1, updatedAt=cli.now_iso(), dirty=True)
        cli.save_edit_session(ctx.session_file, session)
    cli.print_payload({"operation": f"{args.edit_command}.{args.action}", "stateChanged": write,
                       "revision": revision + int(write), "runtimeApplied": False, "saved": False,
                       "validation": proposal["validation"], **result}, ctx)


def register(edit):
    def action(parent, name, description):
        parser = parent.add_parser(name, help=description)
        parser.add_argument("--expected-revision", type=int)
        parser.add_argument("--dry-run", action="store_true")
        parser.set_defaults(func=command)
        return parser

    rack = edit.add_parser("rack", help="Stage validated rack and synthesis edits.").add_subparsers(
        dest="action", required=True)
    change = action(rack, "set", "Change patch, MIDI channel or rack position without changing the binding ID.")
    change.add_argument("binding")
    change.add_argument("--patch")
    change.add_argument("--channel", type=int, choices=range(1, 17))
    change.add_argument("--reset-overrides", action="store_true", help="Clear overrides on replacement.")
    order = change.add_mutually_exclusive_group()
    order.add_argument("--before")
    order.add_argument("--after")
    remove = action(rack, "remove", "Remove an owner and its dedicated inserts with recovery.")
    remove.add_argument("binding")
    remove.add_argument("--include-lanes", action="store_true")
    bank = action(rack, "bank", "Load or clear a 32-voice DX7 cartridge.")
    bank.add_argument("binding")
    bank.add_argument("--slot", type=int, required=True, choices=range(1, 17))
    options = bank.add_mutually_exclusive_group(required=True)
    options.add_argument("--file")
    options.add_argument("--clear", action="store_true")
    engine = action(rack, "engine", "Stage performance synthesis settings, using the server to resolve ksmps.")
    engine.add_argument("--sr", type=int)
    rates = engine.add_mutually_exclusive_group()
    rates.add_argument("--control-rate", type=int)
    rates.add_argument("--ksmps", type=int)
    engine.add_argument("--software-buffer", type=int)
    engine.add_argument("--hardware-buffer", type=int)

    inserts = edit.add_parser("insert", help="Edit simple insert chains and bypass.").add_subparsers(
        dest="action", required=True)
    chain = action(inserts, "set", "Set the ordered processor IDs. Detached processors stay on the rack.")
    chain.add_argument("owner")
    settings = chain.add_mutually_exclusive_group(required=True)
    settings.add_argument("--processor", action="append", help="Repeat in signal order.")
    settings.add_argument("--clear", action="store_true")
    bypass = action(inserts, "bypass", "Set the mixer bypass state of an insert.")
    bypass.add_argument("binding")
    bypass.add_argument("state", choices=("on", "off"))
