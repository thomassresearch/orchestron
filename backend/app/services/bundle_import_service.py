"""Apply a confirmed import using one database transaction and one asset batch."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select, text

from backend.app.core.container import AppContainer
from backend.app.models.export import ExportedPatchDefinition
from backend.app.models.patch import PatchCreateRequest, PatchUpdateRequest
from backend.app.models.performance import PerformanceCreateRequest, PerformanceUpdateRequest
from backend.app.models.rack_bindings import rack_bindings
from backend.app.services.patch_service import PatchService
from backend.app.services.performance_versions import patch_definition
from backend.app.storage.db import PatchRecord, PerformanceRecord
from backend.app.storage.repositories.contracts import ensure_utc
from backend.app.services.performance_service import PerformanceService
from backend.app.storage.repositories.patch_repository import PatchRepository
from backend.app.storage.repositories.performance_repository import PerformanceRepository


class ImportReference(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    sourcePatchId: str = Field(min_length=1)
    expected_updated_at: datetime | None = None


class ImportPatchOperation(ImportReference):
    type: Literal["create", "update"]
    name: str = Field(min_length=1, max_length=128)


class ImportPerformanceOperation(BaseModel):
    type: Literal["create", "update"]
    performanceId: str | None = None
    expected_updated_at: datetime | None = None
    payload: PerformanceCreateRequest


class BundleImportPlan(BaseModel):
    requireResolved: bool = False
    checkNames: bool = False
    reusedPatches: list[ImportReference] = Field(default_factory=list, max_length=512)
    patches: list[ImportPatchOperation] = Field(default_factory=list, max_length=512)
    performance: ImportPerformanceOperation | None = None

    @model_validator(mode="after")
    def unique_targets(self):
        if len({p.id for p in self.patches}) != len(self.patches):
            raise ValueError("Import operations must have unique target IDs.")
        if (self.requireResolved or self.checkNames) and any(p.expected_updated_at is None for p in self.reusedPatches):
            raise ValueError("A reused instrument requires its revision.")
        references = [*self.patches, *self.reusedPatches]
        if len({p.sourcePatchId for p in references}) != len(references):
            raise ValueError("Import operations must have unique source IDs.")
        if {p.id for p in self.reusedPatches} & {p.id for p in self.patches}:
            raise ValueError("Cannot overwrite and reuse the same instrument.")
        return self

    def mapping(self):
        return {p.sourcePatchId: p.id for p in [*self.patches, *self.reusedPatches]}


def import_definitions(payload: object) -> list[ExportedPatchDefinition]:
    if not isinstance(payload, dict):
        return []
    raw = payload.get("patch_definitions", payload.get("patchDefinitions", []))
    if "sourcePatchId" in payload:
        raw = [payload]
    if not isinstance(raw, list):
        raise ValueError("Patch definitions must be an array.")
    definitions = [ExportedPatchDefinition.model_validate(item) for item in raw]
    if len({d.source_patch_id.strip() for d in definitions}) != len(definitions):
        raise ValueError("Patch definitions must have unique sourcePatchId values.")
    return definitions


def _check_choices(db, plan):
    # Serialize the name and revision checks with every write in this plan.
    db.execute(text("BEGIN IMMEDIATE"))
    for operation in plan.reusedPatches:
        current = db.get(PatchRecord, operation.id)
        if current is None or (operation.expected_updated_at is not None
                               and ensure_utc(current.updated_at) != ensure_utc(operation.expected_updated_at)):
            raise HTTPException(409, "A selected instrument changed. Review the import again.")
    if not (plan.requireResolved or plan.checkNames):
        return
    names = {name.strip().casefold() for name in db.scalars(select(PatchRecord.name))} if plan.patches else set()
    for operation in plan.patches:
        if operation.type == "update" and operation.expected_updated_at is None:
            raise ValueError("A patch overwrite requires its revision.")
        key = operation.name.strip().casefold()
        if operation.type == "create" and key in names:
            raise HTTPException(409, "An instrument name is already in use. Review the import again.")
        names.add(key)
    if project := plan.performance:
        if project.type == "update":
            if project.expected_updated_at is None:
                raise ValueError("A project overwrite requires its revision.")
        else:
            query = select(PerformanceRecord.name).where(PerformanceRecord.folder == project.payload.folder)
            if any(name.strip().casefold() == project.payload.name.strip().casefold() for name in db.scalars(query)):
                raise HTTPException(409, "A project name is already in use. Review the import again.")


def _embed_destination_patches(db, plan):
    config = plan.performance.payload.config
    # Embedded source identities and version parents belong to the original project.
    config.pop("patch_definitions", None)
    config.pop("patchDefinitions", None)
    config.pop("versionBase", None)
    selected = {}
    for binding in rack_bindings(config):
        identity = binding.get("patchId")
        if not isinstance(identity, str) or not identity:
            if plan.requireResolved:
                raise ValueError("Invalid destination instrument.")
            continue
        if identity not in selected:
            row = db.get(PatchRecord, identity)
            if row is None:
                if plan.requireResolved:
                    raise ValueError(f"Missing destination instrument '{identity}'.")
                continue  # Browser repair of an unresolved legacy assignment.
            if plan.requireResolved and row.is_template:
                raise ValueError(f"Template '{identity}' cannot be used in a performance.")
            selected[identity] = patch_definition(row)
        if "patchName" in binding:
            binding["patchName"] = selected[identity]["name"]
    if selected:
        config["patchDefinitions"] = list(selected.values())


def apply_import_plan(container: AppContainer, plan: BundleImportPlan, definitions: dict[str, ExportedPatchDefinition],
                      *, ids_only=False) -> dict:
    settings = container.settings
    with container.database.session() as db:
        _check_choices(db, plan)

        @contextmanager
        def transaction():
            yield db
            # Repository calls share this transaction, including reads of new rows.
            db.flush()

        patches = PatchRepository(transaction)
        patch_service = PatchService(
            patches,
            gen_asset_service=container.gen_asset_service,
            max_graph_bytes=settings.patch_graph_max_bytes,
            max_ui_layout_bytes=settings.patch_ui_layout_max_bytes,
            max_string_bytes=settings.persisted_json_string_max_bytes,
        )
        performances = PerformanceService(
            PerformanceRepository(transaction),
            patch_repository=patches,
            gen_asset_service=container.gen_asset_service,
            max_config_bytes=settings.performance_config_max_bytes,
            max_string_bytes=settings.persisted_json_string_max_bytes,
        )
        imported = []
        for operation in plan.patches:
            definition = definitions.get(operation.sourcePatchId)
            if definition is None:
                raise ValueError(f"Unknown import source '{operation.sourcePatchId}'.")
            # Keep the validated graph object. The destination request still checks metadata.
            data = dict(definition)
            data.pop("source_patch_id")
            data["name"] = operation.name
            if operation.type == "create":
                if patches.get(operation.id) is not None:
                    raise HTTPException(status_code=409, detail="Import target already exists; retry the import.")
                result = patch_service.create_patch(PatchCreateRequest.model_validate(data), patch_id=operation.id)
            else:
                data["expected_updated_at"] = operation.expected_updated_at
                result = patch_service.update_patch(operation.id, PatchUpdateRequest.model_validate(data))
            imported.append({"id": result.id} if ids_only else result.model_dump(mode="json", by_alias=True))
        performance = None
        if plan.performance:
            operation = plan.performance
            if plan.requireResolved or plan.checkNames:
                _embed_destination_patches(db, plan)
            if operation.type == "create":
                result = performances.create_performance(operation.payload)
            else:
                if not operation.performanceId:
                    raise ValueError("An update requires a performance ID.")
                update = dict(operation.payload)
                update["expected_updated_at"] = operation.expected_updated_at
                if "folder" not in operation.payload.model_fields_set:
                    update.pop("folder")
                result = performances.update_performance(operation.performanceId, PerformanceUpdateRequest.model_validate(update))
            performance = {"id": result.id} if ids_only else result.model_dump(mode="json", by_alias=True)
    return {"patches": imported, "performance": performance}
