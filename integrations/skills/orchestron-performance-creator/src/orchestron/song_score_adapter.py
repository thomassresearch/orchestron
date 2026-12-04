"""Explicit score v1/v2 handoff; keep the existing musical parser and voice choices."""

from copy import deepcopy
from .song_authoring import migrate, stable_id
from .song_model import KEYS, fail, fingerprint, identity, model


def adapt(config, session, spec, document_id):
    from .cli.orchestron_cli import apply_score_spec_to_config, empty_performance_config, score_pad_sources

    identity(document_id)
    registry = session.setdefault("scoreHandoffs", {})
    digest = fingerprint(spec)
    if document_id in registry:
        if registry[document_id] == digest:
            return {"summary": "This score handoff was already applied; no music duplicated.", "handoffId": document_id}
        fail(
            "Handoff identity already names a different score. Use a new identity or edit its returned lanes.",
            "id",
            "conflict",
        )
    if "arrangement" in spec:
        fail("Composition score arrangement extensions are unsupported; use the song schema.", "score.arrangement")
    temporary = empty_performance_config(tempo=config["sequencer"].get("tempoBPM", 120))
    tracks = apply_score_spec_to_config(temporary, spec)
    for track in tracks:
        track["padLoopEnabled"] = True
        if not track["padLoopPattern"]["rootSequence"]:
            track["padLoopPattern"]["rootSequence"] = [{"type": "pad", "padIndex": track.get("activePad", 0)}]
            track["padLoopRepeat"] = False
    migrate(temporary)
    tempo = temporary["sequencer"]["tempoBPM"]
    if tempo != config["sequencer"]["tempoBPM"]:
        if model(config)["lanes"] or session.get("performanceId"):
            fail(
                "The handoff tempo differs from the song. Set the song tempo explicitly before importing.",
                "score.tempo",
                "conflict",
            )
        config["sequencer"]["tempoBPM"] = config["sequencer"]["timing"]["tempoBPM"] = tempo
    sources = {t["id"]: raw for t, raw in zip(tracks, spec.get("tracks", []), strict=True)}
    for lane in model(temporary)["lanes"]:
        raw = sources[lane["id"]]
        pads = score_pad_sources(raw, field="track")
        material = (
            "steps",
            "events",
            "grid_pattern",
            "gridPattern",
            "progression",
            "hits",
            "groove",
            "curve",
            "step_timing",
            "step_ratchets",
            "step_strum",
        )
        if raw.get("pads") and not any(key in raw for key in material):
            pads = pads[1:]  # The track object only supplies defaults for its pads.
        authored = {index: pad for pad, index, _ in pads}
        linked = {
            i.get("definitionId")
            for container in [*lane["clips"], *lane["definitions"]]
            for i in container.get("children", [])
        }
        retained = []
        for definition in lane["definitions"]:
            if definition["kind"] == "pattern":
                index = int(definition["id"].rsplit(":", 1)[1])
                if index not in authored and definition["id"] not in linked:
                    continue
                title = raw.get("name") or lane["source"].title()
                name = authored.get(index, {}).get("name")
                definition["name"] = (
                    name[:128] if isinstance(name, str) and name.strip() else f"{title} {index + 1}"[:128]
                )
            retained.append(definition)
        lane["definitions"] = retained
    mapping = {}

    def collect(value):
        if isinstance(value, dict):
            if isinstance(value.get("id"), str):
                mapping[value["id"]] = stable_id(document_id, value["id"])
            for v in value.values():
                collect(v)
        elif isinstance(value, list):
            for v in value:
                collect(v)

    collect(temporary["sequencer"])

    def remap(value, key=None):
        if isinstance(value, dict):
            return {k: remap(v, k) for k, v in value.items()}
        if isinstance(value, list):
            return [remap(v, key) for v in value]
        return (
            mapping.get(value, value)
            if isinstance(value, str) and key in ("id", "definitionId", "rowId", "syncToTrackId")
            else value
        )

    temporary = remap(temporary)
    for key in KEYS.values():
        config["sequencer"][key].extend(deepcopy(temporary["sequencer"].get(key, [])))
    model(config)["lanes"].extend(model(temporary)["lanes"])
    model(config)["end"] = max(model(config)["end"], model(temporary)["end"])
    registry[document_id] = digest
    return {
        "summary": "Adapted accepted voices and timing using the existing score parser.",
        "handoffId": document_id,
        "lanes": [{"laneId": lane["id"], "source": lane["source"]} for lane in model(temporary)["lanes"]],
    }
