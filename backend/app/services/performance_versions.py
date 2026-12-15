"""Immutable performance checkpoints and non-destructive patch restoration."""

import json
from datetime import datetime
from hashlib import sha256
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import HTTPException
from sqlalchemy import bindparam, select, text
from sqlalchemy.orm import load_only

from backend.app.core.container import AppContainer
from backend.app.models.export import ExportedPatchDefinition
from backend.app.models.performance import PerformanceResponse, VersionCreateRequest, VersionRenameRequest, VersionSummary
from backend.app.models.version_label import version_label_key
from backend.app.models.rack_bindings import rack_bindings, remap_bindings
from backend.app.services.gen_asset_references import collect_referenced_gen_audio_stored_names_from_payload
from backend.app.services.persisted_json_limits import dump_compact_json
from backend.app.storage.project_folders import attach_folder, store_project
from backend.app.storage.db import PatchRecord, PerformanceRecord, PerformanceVersionRecord, utcnow
from backend.app.storage.repositories.contracts import ensure_utc


def patch_definition(patch: PatchRecord) -> dict:
    return {
        "sourcePatchId": patch.id,
        "name": patch.name,
        "description": patch.description,
        "isTemplate": patch.is_template,
        "alwaysOn": patch.always_on,
        "instrumentType": patch.instrument_type,
        "schema_version": patch.schema_version,
        "graph": json.loads(patch.graph_json),
    }


def _summary(row):
    return VersionSummary(
        id=row.id,
        performance_id=row.performance_id,
        parent_id=row.parent_id,
        label=row.label,
        created_at=ensure_utc(row.created_at),
    )


def list_versions(container: AppContainer, project_id: str) -> list[VersionSummary]:
    version = PerformanceVersionRecord
    with container.database.session() as db:
        if not db.scalar(select(PerformanceRecord.id).where(PerformanceRecord.id == project_id)):
            raise HTTPException(404, "Performance not found")
        rows = db.execute(
            select(version.id, version.performance_id, version.parent_id, version.label, version.created_at)
            .where(version.performance_id == project_id)
            .order_by(version.created_at, version.id)
        )
        return [_summary(row) for row in rows]


def _check_label_available(db, project_id: str, label: str, *, exclude: str | None = None) -> None:
    version = PerformanceVersionRecord
    query = select(version.id).where(version.performance_id == project_id, version.label_key == version_label_key(label))
    if exclude is not None:
        query = query.where(version.id != exclude)
    if db.scalar(query) is not None:
        raise HTTPException(409, "A version in this performance already has that name.")


def rename_version(container: AppContainer, project_id: str, version_id: str, request: VersionRenameRequest) -> VersionSummary:
    version = PerformanceVersionRecord
    label = request.label
    with container.database.session() as db:
        db.execute(text("BEGIN IMMEDIATE"))
        row = db.scalar(select(version).where(version.id == version_id, version.performance_id == project_id)
                        .options(load_only(version.id, version.performance_id, version.parent_id, version.label, version.created_at)))
        if row is None:
            raise HTTPException(404, "Version not found")
        if row.label == label:
            return _summary(row)
        _check_label_available(db, project_id, label, exclude=row.id)
        row.label = label
        row.label_key = version_label_key(label)
        folder = db.scalar(select(PerformanceRecord.folder).where(PerformanceRecord.id == project_id))
        store_project(db, project_id, folder, previous=folder, version_id=version_id)
        return _summary(row)


def delete_version(container: AppContainer, project_id: str, version_id: str, mode: str, expected_descendants: list[str]):
    version = PerformanceVersionRecord
    with container.database.session() as db:
        db.execute(text("BEGIN IMMEDIATE"))
        rows = db.execute(select(version.id, version.parent_id).where(version.performance_id == project_id)
                          .order_by(version.created_at, version.id)).all()
        parents = dict(rows)
        if version_id not in parents:
            raise HTTPException(404, "Version not found")
        children = {}
        for child, parent in rows:
            children.setdefault(parent, []).append(child)
        pending = list(children.get(version_id, []))
        descendants = set()
        while pending:
            child = pending.pop()
            descendants.add(child)
            pending.extend(children.get(child, []))
        if descendants != set(expected_descendants):
            raise HTTPException(409, "Version history changed. Review the branches and try again.")
        removed = descendants | {version_id} if mode == "subtree" else {version_id}
        parent = parents[version_id]
        project = db.get(PerformanceRecord, project_id)
        previous_updated_at = ensure_utc(project.updated_at)
        tables = ["main"]
        if project.folder:
            tables.append(attach_folder(db, project.folder))
        ids = sorted(removed)
        for schema in tables:
            table = f"{schema}.performance_versions"
            if mode == "reroot":
                db.execute(text(f"UPDATE {table} SET parent_id=:parent WHERE performance_id=:project AND parent_id=:id"),
                           {"parent": parent, "project": project_id, "id": version_id})
            # Batch ids to stay below SQLite's parameter limit on large trees.
            for offset in range(0, len(ids), 500):
                db.execute(text(f"DELETE FROM {table} WHERE performance_id=:project AND id IN :ids")
                           .bindparams(bindparam("ids", expanding=True)), {"project": project_id, "ids": ids[offset:offset + 500]})
        config = json.loads(project.config_json)
        base = config.get("versionBase")
        if isinstance(base, dict) and isinstance(base.get("id"), str) and base["id"] in removed:
            if parent:
                config["versionBase"] = {"performanceId": project_id, "id": parent}
            else:
                config.pop("versionBase")
            project.config_json = dump_compact_json(config)
            project.updated_at = utcnow()
            store_project(db, project_id, project.folder, previous=project.folder)
        return {"removed": ids, "parent": parent, "previous_updated_at": previous_updated_at,
                "updated_at": ensure_utc(project.updated_at)}


def create_version(container: AppContainer, request: VersionCreateRequest) -> VersionSummary:
    project_id = request.performance_id or str(uuid4())
    service = container.performance_service
    config = service.normalize_config(request.config)
    with container.gen_asset_service.protect_references(), container.database.session() as db:
        # Serialize the project/parent check, first root and snapshot with deletion and other writers.
        db.execute(text("BEGIN IMMEDIATE"))
        project_folder = db.scalar(select(PerformanceRecord.folder).where(PerformanceRecord.id == project_id))
        if request.performance_id and project_folder is None:
            raise HTTPException(404, "Performance not found")
        _check_label_available(db, project_id, request.label)
        parent_id = request.parent_id
        if parent_id:
            parent_owner = db.scalar(
                select(PerformanceVersionRecord.performance_id).where(PerformanceVersionRecord.id == parent_id)
            )
            if parent_owner != project_id:
                raise HTTPException(422, "Parent version does not belong to this performance")
        else:
            parent_id = db.scalar(
                select(PerformanceVersionRecord.id).where(
                    PerformanceVersionRecord.performance_id == project_id, PerformanceVersionRecord.parent_id.is_(None)
                ).order_by(PerformanceVersionRecord.created_at, PerformanceVersionRecord.id)
            )

        try:
            bindings = list(rack_bindings(config))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        definitions = {}
        for binding in bindings:
            patch_id = binding.get("patchId")
            if patch_id is None or patch_id == "":
                continue
            if not isinstance(patch_id, str):
                raise HTTPException(422, "Invalid rack patch ID")
            if patch_id not in definitions:
                patch = db.get(PatchRecord, patch_id)
                if patch is None:
                    raise HTTPException(422, f"Missing rack patch '{patch_id}'")
                definitions[patch_id] = patch_definition(patch)
        config = {**config, "patchDefinitions": list(definitions.values())}
        config.pop("versionBase", None)
        service._validate_config(config)
        service.verify_samples(config)
        asset_names = collect_referenced_gen_audio_stored_names_from_payload(config)
        try:
            for name in asset_names:
                if not container.gen_asset_service.resolve_audio_path(name).is_file():
                    raise ValueError(f"Missing version asset '{name}'")
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        now = utcnow()
        version = PerformanceVersionRecord(
            id=str(uuid4()),
            performance_id=project_id,
            parent_id=parent_id,
            label=request.label,
            label_key=version_label_key(request.label),
            name=request.name,
            description=request.description,
            created_at=now,
            asset_names_json=dump_compact_json(sorted(asset_names)),
            config_json=dump_compact_json(config),
        )
        db.add(version)
        if request.performance_id is None:
            config["versionBase"] = {"performanceId": project_id, "id": version.id}
            service._validate_config(config)
            db.add(
                PerformanceRecord(
                    id=project_id,
                    folder=request.folder,
                    name=request.name,
                    description=request.description,
                    config_json=dump_compact_json(config),
                    created_at=now,
                    updated_at=now,
                )
            )
        folder = request.folder if project_folder is None else project_folder
        store_project(db, project_id, folder, previous=project_folder or "", version_id=version.id)
        return _summary(version)


def restore_version_patch(db, definition, *, import_missing=False, occupied_names=None):
    source = definition["sourcePatchId"]
    current = db.get(PatchRecord, source)
    if current is not None and patch_definition(current) == definition:
        return source
    # Reuse an exact historical copy on subsequent loads, even after the original was edited.
    digest = sha256(json.dumps(definition, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    name = f"{definition['name'][:108]} (v. {digest[:8]})"
    candidate = str(uuid5(NAMESPACE_URL, f"orchestron:version-patch:{digest}"))
    if current is None and import_missing:
        # Portable imports keep ordinary UUIDs and instrument names on a fresh installation.
        try:
            candidate = str(UUID(source))
        except ValueError:
            candidate = str(uuid5(NAMESPACE_URL, f"orchestron:import-patch:{digest}"))
        if occupied_names is None or definition["name"].strip().casefold() not in occupied_names:
            name = definition["name"]
        else:
            # On a second request the existing name may be our own stable copy.
            prior = db.get(PatchRecord, candidate)
            if prior is not None and patch_definition(prior) == {**definition, "sourcePatchId": candidate}:
                return candidate
    while (existing := db.get(PatchRecord, candidate)) is not None:
        if patch_definition(existing) == {**definition, "sourcePatchId": candidate, "name": name}:
            return candidate
        candidate = str(uuid5(NAMESPACE_URL, candidate))
    now = utcnow()
    db.add(
        PatchRecord(
            id=candidate,
            name=name,
            description=definition["description"],
            is_template=definition["isTemplate"],
            always_on=definition["alwaysOn"],
            instrument_type=definition["instrumentType"],
            schema_version=definition["schema_version"],
            graph_json=dump_compact_json(definition["graph"]),
            created_at=now,
            updated_at=now,
        )
    )
    return candidate


def restore_working_instruments(container: AppContainer, project_id: str, expected_updated_at: datetime) -> dict[str, str]:
    """Restore missing references from one saved revision. Never substitute an unrelated name match."""
    with container.gen_asset_service.protect_references(), container.database.session() as db:
        db.execute(text("BEGIN IMMEDIATE"))
        project = db.get(PerformanceRecord, project_id)
        if project is None:
            raise HTTPException(404, "Performance not found")
        if ensure_utc(project.updated_at) != ensure_utc(expected_updated_at):
            raise HTTPException(409, "Performance changed. Reload before restoring instruments.")
        config = json.loads(project.config_json)
        try:
            referenced = {row["patchId"] for row in rack_bindings(config) if isinstance(row.get("patchId"), str)}
            definitions = config.get("patchDefinitions", config.get("patch_definitions", []))
            if not isinstance(definitions, list):
                raise ValueError("Invalid embedded instruments.")
            existing = set(db.scalars(select(PatchRecord.id).where(PatchRecord.id.in_(referenced))))
            plan = {}
            for entry in definitions:
                if not isinstance(entry, dict) or not isinstance(entry.get("sourcePatchId"), str):
                    raise ValueError("Invalid embedded instrument.")
                source = entry["sourcePatchId"]
                if source not in referenced or source in existing:
                    continue
                if source in plan:
                    raise ValueError("Duplicate embedded instrument.")
                patch = ExportedPatchDefinition.model_validate(entry)
                container.patch_service.validate_graph(patch.graph)
                plan[source] = patch.model_dump(mode="json", by_alias=True)
            for asset in collect_referenced_gen_audio_stored_names_from_payload({"patchDefinitions": list(plan.values())}):
                if not container.gen_asset_service.resolve_audio_path(asset).is_file():
                    raise ValueError(f"Missing instrument asset '{asset}'")
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        # A matching display name alone is insufficient. Give conflicting restored
        # copies the same deterministic suffix used by historical instruments.
        names = {name.strip().casefold() for name in db.scalars(select(PatchRecord.name))}
        mapping = {source: source for source in existing}
        for source, definition in plan.items():
            key = definition["name"].strip().casefold()
            mapping[source] = restore_version_patch(db, definition, import_missing=True, occupied_names=names)
            names.add(key)
        return mapping


def version_clip_source(container: AppContainer, project_id: str, version_id: str, *, material=False) -> dict:
    """Read authored sequencer data without restoring historical library instruments."""
    version = PerformanceVersionRecord
    with container.database.session() as db:
        raw = db.scalar(select(version.config_json).where(version.performance_id == project_id, version.id == version_id))
    if raw is None:
        raise HTTPException(404, "Version not found")
    config = json.loads(raw)
    sequencer = config.get("sequencer") or {}
    if not isinstance(sequencer, dict):
        raise HTTPException(422, "Invalid checkpoint sequencer")
    sequencer.pop("clipHistory", None)
    if material:
        return {k: config[k] for k in ("version", "sequencer", "instruments", "sampleAssets", "mixer", "audioGraph") if k in config}
    return {"version": config.get("version", 1), "sequencer": sequencer}


def load_version(container: AppContainer, project_id: str, version_id: str,
                 expected_updated_at: datetime | None = None) -> PerformanceResponse:
    with container.database.session() as db:
        db.execute(text("BEGIN IMMEDIATE"))
        row = db.get(PerformanceVersionRecord, version_id)
        if row is None or row.performance_id != project_id:
            raise HTTPException(404, "Version not found")
        working = db.execute(select(PerformanceRecord.folder, PerformanceRecord.updated_at)
                             .where(PerformanceRecord.id == project_id)).one_or_none()
        if working is None:
            raise HTTPException(404, "Performance not found")
        if expected_updated_at is not None and ensure_utc(working.updated_at) != ensure_utc(expected_updated_at):
            raise HTTPException(409, "Performance changed. Reload before restoring instruments.")
        config = json.loads(row.config_json)
        # The catalog now supplies the exact restored definitions to the normal project loader.
        mapping = {d["sourcePatchId"]: restore_version_patch(db, d) for d in config.pop("patchDefinitions")}
        remap_bindings(rack_bindings(config), mapping)
        return PerformanceResponse(
            id=project_id,
            folder=working.folder,
            name=row.name,
            description=row.description,
            config=config,
            created_at=ensure_utc(row.created_at),
            updated_at=ensure_utc(row.created_at),
        )
