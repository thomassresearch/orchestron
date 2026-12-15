"""Visible clip windows and group membership in the editor's persisted formats."""


def window_parts(model):
    """Yield (visible window ID, source part ID) pairs for every lane."""
    for lane in model["lanes"]:
        end, join = None, None
        for clip in sorted(lane["clips"], key=lambda c: c["start"]):
            if not join or join != clip.get("windowGroupId") or end != clip["start"]:
                window = clip["id"]
            yield window, clip["id"]
            end, join = clip["start"] + clip["length"], clip.get("windowGroupId")


def validate_clip_groups(model, identity):
    if "clipGroups" not in model:
        return
    groups = model["clipGroups"]
    if model["version"] < 8 or not isinstance(groups, list):
        raise ValueError("Invalid clip groups.")
    available = {window for window, _ in window_parts(model)}
    for group in groups:
        if not isinstance(group, dict):
            raise ValueError("Invalid clip group.")
        identity(group.get("id"))
        label, members = group.get("label"), group.get("memberIds")
        if (not isinstance(label, str) or not label.strip() or len(label) > 128
                or not isinstance(members, list) or len(members) < 2):
            raise ValueError("A clip group needs a label and at least two windows.")
        within_group = set()
        for member in members:
            if not isinstance(member, str) or member not in available or member in within_group:
                raise ValueError("Clip group members must identify distinct visible windows valid for this format.")
            within_group.add(member)
        if model["version"] < 9:
            available.difference_update(within_group)
