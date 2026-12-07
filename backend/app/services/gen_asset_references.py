from __future__ import annotations

from contextlib import contextmanager
from pathlib import PurePosixPath

from fastapi import HTTPException


@contextmanager
def persist_asset_references(store, payload, *, retain_missing=None):
    """Keep discovered assets alive until the surrounding database write commits."""
    names = collect_referenced_gen_audio_stored_names_from_payload(payload)
    if not names:
        yield
        return
    with store.protect_references():
        try:
            for name in names:
                if not store.resolve_audio_path(name).is_file():
                    if retain_missing is not None and retain_missing(name):
                        continue
                    raise ValueError(f"Referenced audio asset '{name}' is missing.")
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        yield


def collect_referenced_gen_audio_stored_names_from_payload(raw: object) -> set[str]:
    names: set[str] = set()
    payload = _as_dict(raw)
    if payload is None:
        return names

    for asset in sample_manifest_from_payload(payload).values():
        names.update((asset.source.stored_name, asset.playback.stored_name))

    for tab in payload.get("instrumentTabs", []) if isinstance(payload.get("instrumentTabs"), list) else []:
        patch = tab.get("patch") if isinstance(tab, dict) else None
        if isinstance(patch, dict):
            names.update(collect_referenced_gen_audio_stored_names_from_graph(patch.get("graph")))

    graph = payload.get("graph")
    if graph is not None:
        names.update(collect_referenced_gen_audio_stored_names_from_graph(graph))

    patch_definitions = payload.get("patch_definitions")
    if not isinstance(patch_definitions, list):
        patch_definitions = payload.get("patchDefinitions")
    if isinstance(patch_definitions, list):
        for entry in patch_definitions:
            entry_payload = _as_dict(entry)
            if entry_payload is None:
                continue
            graph = entry_payload.get("graph")
            if graph is not None:
                names.update(collect_referenced_gen_audio_stored_names_from_graph(graph))

    return names


def material_bindings(config):
    """Yield rack references retained by both applied and undone insertions."""
    seq = config.get("sequencer")
    history = seq.get("clipHistory") if isinstance(seq, dict) else None
    entries = history.get("entries") if isinstance(history, dict) else None
    for entry in entries if isinstance(entries, list) else ():
        if not isinstance(entry, dict) or "material" not in entry:
            continue
        edit = entry["material"]
        if not isinstance(edit, dict) or not isinstance(edit.get("racks"), list) or len(edit["racks"]) > 64:
            raise ValueError("Invalid material history.")
        for rack in edit["racks"]:
            if not isinstance(rack, dict) or not isinstance(rack.get("bindings"), list):
                raise ValueError("Invalid historical rack.")
            for row in rack["bindings"]:
                if not isinstance(row, dict) or not isinstance(row.get("binding"), dict):
                    raise ValueError("Invalid historical binding.")
                yield row["binding"]


def sample_manifest_from_payload(raw):
    from pydantic import TypeAdapter
    from backend.app.models.sample_player import SampleAssets

    if not isinstance(raw, dict):
        return {}
    performance = raw.get("performance")
    if isinstance(performance, dict):
        raw = performance.get("config", {})
    if not isinstance(raw, dict):
        return {}
    assets = raw.get("sampleAssets", {})
    for binding in material_bindings(raw):
        if binding.get("sampleAssets"):
            assets = {**assets, **binding["sampleAssets"]}
    return TypeAdapter(SampleAssets).validate_python(assets) if assets else {}


def collect_referenced_gen_audio_stored_names_from_graph(graph: object) -> set[str]:
    names: set[str] = set()
    graph_payload = _as_dict(graph)
    if graph_payload is None:
        return names
    ui_layout = _as_dict(graph_payload.get("ui_layout"))
    if ui_layout is None:
        return names

    gen_nodes = ui_layout.get("gen_nodes")
    if isinstance(gen_nodes, dict):
        for raw_node_config in gen_nodes.values():
            node_config = _as_dict(raw_node_config)
            if node_config is None or not _is_gen01_node_config(node_config):
                continue
            _add_sample_asset_stored_name(names, node_config.get("sampleAsset"))

    for layout_key in ("sfload_nodes", "adsyn_nodes"):
        file_nodes = ui_layout.get(layout_key)
        if isinstance(file_nodes, dict):
            for raw_node_config in file_nodes.values():
                node_config = _as_dict(raw_node_config)
                if node_config is not None:
                    _add_sample_asset_stored_name(names, node_config.get("sampleAsset"))
    return names


def collect_persisted_gen_audio_stored_names(
    *,
    patch_documents: object,
    performance_documents: object,
) -> set[str]:
    names: set[str] = set()
    if isinstance(patch_documents, (list, tuple)):
        iterable_patch_documents = patch_documents
    else:
        iterable_patch_documents = list(patch_documents)
    for document in iterable_patch_documents:
        graph = getattr(document, "graph", None)
        if graph is not None:
            names.update(collect_referenced_gen_audio_stored_names_from_graph(graph))

    if isinstance(performance_documents, (list, tuple)):
        iterable_performance_documents = performance_documents
    else:
        iterable_performance_documents = list(performance_documents)
    for document in iterable_performance_documents:
        config = getattr(document, "config", None)
        if config is not None:
            names.update(collect_referenced_gen_audio_stored_names_from_payload(config))
    return names


def normalize_zip_member_name(member_name: str) -> str:
    raw = member_name.replace("\\", "/")
    if raw.startswith("/"):
        return ""
    normalized = raw.strip("/")
    if not normalized:
        return ""
    path = PurePosixPath(normalized)
    if any(part in {"", ".", ".."} for part in path.parts):
        return ""
    return "/".join(path.parts)


def is_root_json_entry(member_name: str) -> bool:
    normalized = normalize_zip_member_name(member_name)
    if not normalized or normalized.startswith("audio/"):
        return False
    return "/" not in normalized and normalized.lower().endswith(".json")


def _add_sample_asset_stored_name(names: set[str], sample_asset: object) -> None:
    asset = _as_dict(sample_asset)
    if asset is None:
        return
    stored_name = asset.get("stored_name")
    if not isinstance(stored_name, str):
        return
    trimmed = stored_name.strip()
    if trimmed:
        names.add(trimmed)


def _is_gen01_node_config(raw_node_config: dict[str, object]) -> bool:
    routine_name = raw_node_config.get("routineName")
    if isinstance(routine_name, str):
        normalized = routine_name.strip().lower()
        if normalized:
            return normalized in {"1", "gen1", "gen01"}

    routine_number = _coerce_int(raw_node_config.get("routineNumber"), default=10)
    return abs(routine_number) == 1


def _coerce_int(value: object, *, default: int) -> int:
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    if isinstance(value, str):
        try:
            return int(float(value.strip()))
        except ValueError:
            return default
    return default


def _as_dict(value: object) -> dict[str, object] | None:
    if isinstance(value, dict):
        return value
    model_dump = getattr(value, "model_dump", None)
    if callable(model_dump):
        dumped = model_dump(mode="json", by_alias=False)
        if isinstance(dumped, dict):
            return dumped
    return None
