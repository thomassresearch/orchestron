"""Resolve authored layers before slicing the original notes into syllables."""


def part_layers(vocals, layout):
    data = vocals.get("expressionOverrides")
    if not data or data["lineupId"] != layout.get("lineupId"):
        return {}
    return {layer["target"]["partId"]: layer for layer in data["layers"] if layer["target"]["kind"] == "part"}


def apply_notes(rows, layer):
    for entry in layer.get("notes", []):
        identity = entry["noteId"]
        row = rows[identity] = dict(rows.get(identity, {}))
        splines = set(row.get("splines", ()))
        for key, value in entry["controls"].items():
            splines.discard(key)
            if value["mode"] == "off":
                row.pop(key, None)
            elif key == "vibrato":
                row[key] = {k: v for k, v in value.items() if k != "mode"}
            else:
                row[key] = value["points"]
                if value["interpolation"] == "spline":
                    splines.add(key)
        row["splines"] = splines


def section_expressions(plans, sections, assignments):
    """Canonicalize each bank to its first audible use. Encode only differing notes."""
    for section, by_bank in zip(sections, assignments, strict=True):
        for bank, plan in by_bank.items():
            replacements = []
            for index, (base, note) in enumerate(zip(plans[bank]["notes"], plan["notes"], strict=True)):
                if base.get("expression") != note.get("expression"):
                    replacements.append(dict(index=index, expression=note.get("expression", {})))
            if replacements:
                section.setdefault("expressions", []).append(dict(bank=bank, notes=replacements))
