"""Library dependencies retained by a performance and its reversible rack edits."""


def history_bindings(config):
    sequencer = config.get("sequencer")
    history = sequencer.get("clipHistory") if isinstance(sequencer, dict) else None
    entries = history.get("entries") if isinstance(history, dict) else None
    for entry in entries if isinstance(entries, list) else ():
        if not isinstance(entry, dict):
            continue
        racks = []
        if "material" in entry:
            edit = entry["material"]
            racks = edit.get("racks") if isinstance(edit, dict) else None
            if not isinstance(racks, list) or len(racks) > 64:
                raise ValueError("Invalid material history.")
        deletion = entry.get("instrumentDeletion")
        if isinstance(deletion, dict) and "rack" in deletion:
            racks = [*racks, deletion["rack"]]
        for rack in racks:
            if not isinstance(rack, dict) or not isinstance(rack.get("bindings"), list):
                raise ValueError("Invalid historical rack.")
            for row in rack["bindings"]:
                if not isinstance(row, dict) or not isinstance(row.get("binding"), dict):
                    raise ValueError("Invalid historical binding.")
                yield row["binding"]


def rack_bindings(config):
    instruments = config.get("instruments", [])
    if not isinstance(instruments, list) or any(not isinstance(row, dict) for row in instruments):
        raise ValueError("Invalid instrument rack.")
    yield from instruments
    yield from history_bindings(config)


def remap_bindings(bindings, identities, *, require_resolved=False):
    """Preserve instance identities, mixer references, controller IDs and sample maps."""
    for binding in bindings:
        source = binding.get("patchId")
        if source is not None and not isinstance(source, str):
            raise ValueError("Invalid rack patch ID.")
        if source in identities:
            binding["patchId"] = identities[source]
        elif require_resolved:
            raise ValueError("Every historical instrument needs an explicit import decision.")
