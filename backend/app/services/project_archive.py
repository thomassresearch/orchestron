"""Portable working copy and checkpoint tree, with one bounded JSON member per snapshot."""

import json
from itertools import chain
from datetime import datetime
from typing import Annotated, Literal
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select, text

from backend.app.services import singer_bundle
from backend.app.models.export import ExportedPatchDefinition
from backend.app.models.performance import PerformanceBase
from backend.app.models.rack_bindings import rack_bindings
from backend.app.models.version_label import unique_legacy_labels, version_label_key
from backend.app.services.gen_asset_references import (
    collect_referenced_gen_audio_stored_names_from_payload as asset_names,
)
from backend.app.services.performance_versions import patch_definition, restore_version_patch
from backend.app.services.bundle_streams import write_json as stream_json
from backend.app.services.persisted_json_limits import dump_compact_json
from backend.app.storage.db import PatchRecord, PerformanceRecord, PerformanceVersionRecord
from backend.app.storage.project_folders import store_project
from backend.app.storage.repositories.contracts import ensure_utc

FORMAT = "orchestron.project"
MANIFEST = "project.orch.json"
WORKING = "snapshots/working.json"
Identity = Annotated[str, Field(min_length=1, max_length=64)]


class SnapshotInfo(BaseModel):
    id: Identity
    name: str = Field(min_length=1, max_length=128)
    description: str = Field(max_length=2048)
    created_at: datetime


class WorkingInfo(SnapshotInfo):
    updated_at: datetime


class VersionInfo(SnapshotInfo):
    parent_id: Identity | None
    label: str = Field(min_length=1, max_length=128)


class ProjectManifest(BaseModel):
    format: Literal["orchestron.project"]
    version: Literal[1, 2]
    working: WorkingInfo
    versions: list[VersionInfo]

    @model_validator(mode="after")
    def validate_tree(self):
        if not self.versions:
            return self
        children = {}
        for version in self.versions:
            children.setdefault(version.parent_id, []).append(version.id)
        roots = children.get(None, [])
        if not roots or len({v.id for v in self.versions}) != len(self.versions):
            raise ValueError("Project history requires unique version IDs and at least one root.")
        pending = roots.copy()
        visited = 0
        while pending:
            visited += 1
            parent = pending.pop()
            pending.extend(children.get(parent, []))
        if visited != len(self.versions):
            raise ValueError("Project history contains a missing parent or a cycle.")
        return self


def version_member(index):
    return f"snapshots/versions/{index}.json"


def _rack_patch_ids(config):
    rack = config.get("instruments", [])
    if not isinstance(rack, list) or any(
        not isinstance(b, dict) or (b.get("patchId") is not None and not isinstance(b["patchId"], str)) for b in rack
    ):
        raise ValueError("Invalid archive rack instruments.")
    return {b["patchId"] for b in rack_bindings(config) if b.get("patchId")}


def _complete_working_rack(db, config):
    definitions = config.get("patchDefinitions", config.get("patch_definitions", []))
    if not isinstance(definitions, list) or any(
        not isinstance(d, dict) or not isinstance(d.get("sourcePatchId"), str) for d in definitions
    ):
        raise ValueError("Invalid embedded working-copy instruments.")
    by_id = {d["sourcePatchId"]: d for d in definitions}
    if len(by_id) != len(definitions):
        raise ValueError("Duplicate embedded working-copy instrument.")
    for identity in sorted(_rack_patch_ids(config) - by_id.keys()):
        patch = db.get(PatchRecord, identity)
        if patch is None:
            raise ValueError(f"Cannot archive missing rack instrument '{identity}'.")
        by_id[identity] = patch_definition(patch)
    config.pop("patch_definitions", None)
    if by_id or definitions or "patchDefinitions" in config:
        config["patchDefinitions"] = list(by_id.values())


def vocal_estimate(container, project_id):
    sizes = {}
    voices = set()
    with container.database.session() as db:
        working = db.get(PerformanceRecord, project_id)
        if working is None:
            raise HTTPException(404, "Performance not found")
        rows = db.scalars(select(PerformanceVersionRecord.config_json).where(
            PerformanceVersionRecord.performance_id == project_id).execution_options(yield_per=1))
        for value in chain([working.config_json], rows):
            if '"singer' not in value:
                continue
            config = json.loads(value)
            sizes.update(singer_bundle.audio_names(singer_bundle.collect(config)))
            for binding in rack_bindings(config):
                for voice in (binding.get("singer") or {}).get("voices", []):
                    voices.add(voice["bankId"] + " " + voice["version"])
    return {"bytes": sum(sizes.values()), "voices": sorted(voices)}


def write_archive(container, project_id, output, editable_only=False):
    limits = container.settings
    total = 0
    with (
        container.gen_asset_service.protect_references(),
        container.database.session() as db,
        ZipFile(output, "w", compression=ZIP_DEFLATED) as archive,
    ):
        db.execute(text("BEGIN"))  # All checkpoints, rack definitions and working copy use the same read snapshot.
        working = db.get(PerformanceRecord, project_id)
        if working is None:
            raise HTTPException(404, "Performance not found")

        def reserve(size):
            nonlocal total
            total += size
            if (
                len(archive.filelist) >= limits.bundle_import_zip_max_members
                or total > limits.bundle_import_zip_max_uncompressed_bytes
            ):
                raise HTTPException(413, "Project exceeds the archive member or uncompressed size limit.")

        refs = {}

        def write_json(path, payload):
            for key, ref in singer_bundle.collect(payload, editable=editable_only).items():
                if refs.setdefault(key, ref) != ref:
                    raise ValueError("Conflicting project Singer selections")
            with archive.open(path, "w") as target:
                size = stream_json(target, payload, limits.bundle_import_json_max_bytes)
                reserve(size)

        config = json.loads(working.config_json)
        _complete_working_rack(db, config)
        base = config.get("versionBase")
        if isinstance(base, dict) and (
            base.get("performanceId") != project_id or not isinstance(base.get("id"), str)
            or not db.scalar(select(PerformanceVersionRecord.id).where(
                PerformanceVersionRecord.performance_id == project_id, PerformanceVersionRecord.id == base["id"]))
        ):
            config.pop("versionBase")  # A clone or an older editor may point at a missing checkpoint.
        _snapshot(container, working, config)
        write_json(WORKING, config)
        assets = asset_names(config)
        versions = []
        stmt = (
            select(PerformanceVersionRecord)
            .where(PerformanceVersionRecord.performance_id == project_id)
            .order_by(PerformanceVersionRecord.created_at, PerformanceVersionRecord.id)
        )
        for index, row in enumerate(db.scalars(stmt.execution_options(yield_per=1))):
            config = json.loads(row.config_json)
            _snapshot(container, row, config)
            write_json(version_member(index), config)
            assets.update(asset_names(config))
            versions.append(
                VersionInfo(
                    id=row.id,
                    parent_id=row.parent_id,
                    name=row.name,
                    description=row.description,
                    label=row.label,
                    created_at=ensure_utc(row.created_at),
                )
            )
        manifest = ProjectManifest(
            format=FORMAT,
            version=2 if refs else 1,
            working=WorkingInfo(
                id=project_id,
                name=working.name,
                description=working.description,
                created_at=ensure_utc(working.created_at),
                updated_at=ensure_utc(working.updated_at),
            ),
            versions=versions,
        )
        write_json(MANIFEST, manifest.model_dump(mode="json"))
        singer_bundle.write(archive, container, refs, reserve)
        for name in sorted(assets):
            path = container.gen_asset_service.resolve_audio_path(name)
            if not path.is_file():
                raise ValueError(f"Missing project audio asset '{name}'.")
            size = path.stat().st_size
            if size > container.gen_asset_service.max_audio_asset_bytes:
                raise HTTPException(413, "A project audio asset exceeds the size limit.")
            reserve(size)
            archive.write(path, f"audio/{name}")
    if output.tell() > limits.bundle_import_max_bytes:
        raise HTTPException(413, "Project ZIP exceeds the import size limit.")


def _snapshot(container, info, raw):
    config = PerformanceBase(name=info.name, description=info.description, config=raw).config
    container.performance_service._validate_config(config)
    definitions = config.get("patchDefinitions", [])
    if not isinstance(definitions, list):
        raise ValueError("Expected project instrument definitions.")
    validated = {}
    for entry in definitions:
        patch = ExportedPatchDefinition.model_validate(entry)
        container.patch_service.validate_graph(patch.graph)
        if patch.source_patch_id in validated:
            raise ValueError("Duplicate archive instrument definition.")
        validated[patch.source_patch_id] = patch.model_dump(mode="json", by_alias=True)
    if _rack_patch_ids(config) - validated.keys():
        raise ValueError("Archive is missing a rack instrument definition.")
    if validated or "patchDefinitions" in config or isinstance(info, VersionInfo):
        config["patchDefinitions"] = list(validated.values())
    container.performance_service._validate_config(config)
    container.performance_service.verify_samples(config)
    return config


def import_snapshots(container, manifest, read_config, folder, audio_names):
    new_id = str(uuid4())
    versions = {v.id: str(uuid4()) for v in manifest.versions}
    referenced = set()
    with container.database.session() as db:
        db.execute(text("BEGIN IMMEDIATE"))
        labels = unique_legacy_labels(v.label for v in manifest.versions)
        for index, info in enumerate(manifest.versions):
            config = _snapshot(container, info, read_config(version_member(index)))
            names = asset_names(config)
            referenced.update(names)
            db.add(
                PerformanceVersionRecord(
                    id=versions[info.id],
                    performance_id=new_id,
                    parent_id=versions.get(info.parent_id),
                    label=labels[index],
                    label_key=version_label_key(labels[index]),
                    name=info.name,
                    description=info.description,
                    created_at=ensure_utc(info.created_at),
                    config_json=dump_compact_json(config),
                    asset_names_json=dump_compact_json(sorted(names)),
                )
            )
            db.flush()
        info = manifest.working
        config = _snapshot(container, info, read_config(WORKING))
        referenced.update(asset_names(config))
        if referenced != audio_names:
            raise ValueError("Archive audio members do not match the working copy and history.")
        base = config.get("versionBase")
        if base is not None:
            if (
                not isinstance(base, dict)
                or base.get("performanceId") != info.id
                or not isinstance(base.get("id"), str)
                or base["id"] not in versions
            ):
                raise ValueError("Invalid working-copy branch base.")
            config["versionBase"] = {"performanceId": new_id, "id": versions[base["id"]]}
        restored = {}
        for definition in config.get("patchDefinitions", []):
            identity = restore_version_patch(db, definition, import_missing=True)
            db.flush()
            restored[definition["sourcePatchId"]] = patch_definition(db.get(PatchRecord, identity))
        for binding in rack_bindings(config):
            definition = restored.get(binding.get("patchId"))
            if definition and definition["sourcePatchId"] != binding["patchId"]:
                binding["patchId"] = definition["sourcePatchId"]
                if "patchName" in binding:
                    binding["patchName"] = definition["name"]
        if restored:
            config["patchDefinitions"] = list(restored.values())
        container.performance_service._validate_config(config)
        # Keep both projects addressable by name when restoring into the source folder.
        existing = {
            name.casefold()
            for name in db.scalars(select(PerformanceRecord.name).where(PerformanceRecord.folder == folder))
        }
        name = info.name
        index = 1
        while name.casefold() in existing:
            suffix = " (copy)" if index == 1 else f" (copy {index})"
            name = info.name[: 128 - len(suffix)] + suffix
            index += 1
        db.add(
            PerformanceRecord(
                id=new_id,
                folder=folder,
                name=name,
                description=info.description,
                config_json=dump_compact_json(config),
                created_at=ensure_utc(info.created_at),
                updated_at=ensure_utc(info.updated_at),
            )
        )
        store_project(db, new_id, folder)
    return {"id": new_id, "name": name, "folder": folder}
