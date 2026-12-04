"""Named groups of visible clip windows, including joined source parts."""

from copy import deepcopy

from .clip_arrangement import window_parts, update_group_version
from .song_authoring import fresh_clip
from .song_model import fail, fields, find, identity, model, ticks, uid, upgrade


def put(config, value, create=False):
    fields(value, {"id", "label", "memberIds"}, {"id", "label", "memberIds"}, "clipGroup")
    group = deepcopy(value)
    identity(group["id"])
    group["label"] = identity(group["label"]).strip()
    arrangement = model(config)
    groups = arrangement.setdefault("clipGroups", [])
    previous = next((g for g in groups if g["id"] == group["id"]), None)
    if previous is None:
        groups.append(group)
    elif create:
        fail("Clip group ID already exists.", group["id"], "conflict")
    else:
        groups[groups.index(previous)] = group
    update_group_version(config["sequencer"])
    upgrade(config, arrangement["version"])
    return group


def command(config, action, value):
    if action in ("create", "put"):
        return put(config, value, create=action == "create")
    allowed = {"rename": {"label"}, "ungroup": set(), "move": {"at"}, "copy": {"at", "newId", "label"}}
    if action not in allowed:
        fail("Unknown clip group operation.", "operation.op")
    extra = allowed[action]
    required = extra - {"label"} if action == "copy" else extra
    fields(value, {"id"} | extra, {"id"} | required, "clipGroup")
    arrangement = model(config)
    groups = arrangement.get("clipGroups", [])
    group = find(groups, value["id"])
    if action == "rename":
        group["label"] = identity(value["label"]).strip()
        return deepcopy(group)
    if action == "ungroup":
        groups.remove(group)
        update_group_version(config["sequencer"])
        return {"ungroupedId": group["id"]}
    windows = set(group["memberIds"])
    owners = {part: window for window, part in window_parts(arrangement)}
    parts = [(lane, clip) for lane in arrangement["lanes"] for clip in lane["clips"] if owners[clip["id"]] in windows]
    delta = ticks(value["at"]) - min(c["start"] for _, c in parts)
    ids, joins = {}, {}
    for lane, clip in parts:
        if action == "copy":
            original = clip["id"]
            clip = fresh_clip(clip)
            ids[original] = clip["id"]
            for key in ("windowGroupId", "continuityId"):
                if key in clip:
                    joins.setdefault(clip[key], uid())
                    clip[key] = joins[clip[key]]
            lane["clips"].append(clip)
        clip["start"] += delta
        arrangement["end"] = max(arrangement["end"], clip["start"] + clip["length"])
    if action == "copy":
        complete = [g for g in groups if windows.issuperset(g["memberIds"])]
        for other in complete:
            if other is group:
                continue
            put(config, {"id": uid(), "label": other["label"],
                         "memberIds": [ids[i] for i in other["memberIds"]]}, create=True)
        return put(config, {"id": value["newId"], "label": value.get("label", group["label"]),
                            "memberIds": [ids[i] for i in group["memberIds"]]}, create=True)
    if {part: window for window, part in window_parts(arrangement)} != owners:
        fail("Moving this group would join or split a window.", "at", "conflict")
    return deepcopy(group)
