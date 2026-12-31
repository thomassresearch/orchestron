"""Installation-wide immutable musical fragments and their patch snapshots."""

import json
from hashlib import sha256
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import load_only

from backend.app.services import singer_bundle
from backend.app.api.deps import get_container
from backend.app.core.container import AppContainer
from backend.app.models.song_material import Capture, Metadata, Resolve, validate_fragment
from backend.app.services.gen_asset_references import (
    collect_referenced_gen_audio_stored_names_from_payload,
    persist_asset_references,
)
from backend.app.services.performance_versions import patch_definition
from backend.app.services.persisted_json_limits import assert_persisted_json_limits, dump_compact_json
from backend.app.services.song_materials import resolve_definitions
from backend.app.storage.db import PatchRecord, PerformanceVersionRecord, SongMaterialRecord, utcnow

router = APIRouter(prefix="/song-materials", tags=["song materials"])
Container = Annotated[AppContainer, Depends(get_container)]


def verify_takes(container, data):
    try:
        singer_bundle.verify(container, data)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


def read(db, key, revision=None):
    row = db.get(SongMaterialRecord, key)
    if not row:
        raise HTTPException(404, "Material not found")
    if revision is not None and row.revision != revision:
        raise HTTPException(409, "Material changed")
    return row


def summary(row):
    return {**json.loads(row.summary), "id": row.id, "revision": row.revision}


@router.get("")
def browse(container: Container, q: str = "", offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=200)):
    with container.database.session() as db:
        query = (
            select(SongMaterialRecord)
            .options(load_only(SongMaterialRecord.id, SongMaterialRecord.revision, SongMaterialRecord.summary))
            .order_by(SongMaterialRecord.updated.desc(), SongMaterialRecord.id)
        )
        if q:
            query = query.where(SongMaterialRecord.summary.icontains(q, autoescape=True))
        return [summary(row) for row in db.scalars(query.offset(offset).limit(limit))]


@router.post("", status_code=201)
def save(request: Capture, container: Container):
    data = request.model_dump(mode="json")
    digest = sha256(dump_compact_json(data).encode()).hexdigest()
    key = str(request.operationId)
    try:
        validate_fragment(request)
        lanes = request.content["lanes"]
        ids = [lane["id"] for lane in lanes]
        if (
            not isinstance(request.content["length"], int)
            or request.content["length"] <= 0
            or len(set(ids)) != len(ids)
            or ids != [item["device"]["id"] for item in request.devices]
        ):
            raise ValueError()
        for lane, item in zip(lanes, request.devices):
            if (
                lane["source"] not in ("sequencer", "score", "drummer", "arpeggiator", "controller")
                or lane["source"] != item["lane"]["source"]
                or lane["id"] != item["lane"]["id"]
                or not lane["clips"]
                or not isinstance(lane["definitions"], list)
            ):
                raise ValueError()
        bindings = [b["binding"] for rack in request.racks for b in rack["bindings"]]
        patch_ids = {b["patchId"] for b in bindings}
        if len(bindings) > 64 or len({b["id"] for b in bindings}) != len(bindings):
            raise ValueError()
    except (KeyError, TypeError, ValueError, AttributeError):
        raise HTTPException(422, "Invalid material references") from None
    with container.gen_asset_service.protect_references(), container.database.session() as db:
        existing = db.get(SongMaterialRecord, key)
        if existing:
            if existing.digest != digest:
                raise HTTPException(409, "Operation ID already used")
            return summary(existing)
        if request.checkpoint:
            version = db.get(PerformanceVersionRecord, request.checkpoint)
            if not version:
                raise HTTPException(404, "Checkpoint not found")
            definitions = json.loads(version.config_json).get("patchDefinitions", [])
        else:
            definitions = [
                patch_definition(p) for p in db.scalars(select(PatchRecord).where(PatchRecord.id.in_(patch_ids)))
            ]
        definitions = [d for d in definitions if d["sourcePatchId"] in patch_ids and not d["isTemplate"]]
        if len(definitions) != len(patch_ids):
            raise HTTPException(422, "Missing instrument definition")
        data["patchDefinitions"] = definitions
        if not request.checkpoint:
            for patch in definitions:
                expected = request.patchRevisions.get(patch["sourcePatchId"])
                if expected:
                    current = db.get(PatchRecord, patch["sourcePatchId"]).updated_at
                    if expected.replace(tzinfo=None) != current.replace(tzinfo=None):
                        raise HTTPException(409, "Source instrument changed")
        try:
            assert_persisted_json_limits(
                value=data,
                field_name="material",
                max_document_bytes=container.settings.performance_config_max_bytes,
                max_string_bytes=container.settings.persisted_json_string_max_bytes,
            )
        except ValueError as exc:
            raise HTTPException(413, str(exc)) from exc
        container.performance_service.verify_samples(data)
        verify_takes(container, data)
        with persist_asset_references(container.gen_asset_service, data):
            info = {
                **request.model_dump(include=set(Metadata.model_fields)),
                "source": request.source,
                "meter": request.meter,
                "preview": [[[clip["start"], clip["length"]] for clip in lane["clips"][:48]] for lane in lanes[:12]],
                "bpm": request.bpm,
                "length": request.content["length"],
                "tracks": len(lanes),
                "playable": bool(bindings) and any(lane["source"] in ("sequencer", "score", "drummer") for lane in lanes),
                "sounds": [d["name"] for d in definitions],
            }
            row = SongMaterialRecord(
                id=key,
                revision=1,
                updated=utcnow(),
                digest=digest,
                summary=dump_compact_json(info),
                payload=dump_compact_json(data),
                assets=json.dumps(sorted(collect_referenced_gen_audio_stored_names_from_payload(data))),
            )
            db.add(row)
            db.commit()
            return summary(row)


@router.get("/{key}")
def fetch(key: str, container: Container):
    with container.database.session() as db:
        row = read(db, key)
        return {**json.loads(row.payload), **summary(row)}


@router.patch("/{key}")
def edit(key: str, metadata: Metadata, revision: int, container: Container):
    with container.gen_asset_service.protect_references(), container.database.session() as db:
        row = read(db, key, revision)
        row.summary = dump_compact_json({**json.loads(row.summary), **metadata.model_dump()})
        row.revision += 1
        row.updated = utcnow()
        db.commit()
        return summary(row)


@router.delete("/{key}")
def remove(key: str, revision: int, container: Container):
    with container.gen_asset_service.protect_references(), container.database.session() as db:
        db.delete(read(db, key, revision))
        db.commit()
        return {"id": key}


@router.post("/{key}/resolve")
def resolve(key: str, request: Resolve, container: Container):
    with container.gen_asset_service.protect_references(), container.database.session() as db:
        data = json.loads(read(db, key, request.revision).payload)
        with persist_asset_references(container.gen_asset_service, data):
            container.performance_service.verify_samples(data)
            verify_takes(container, data)
        return resolve_definitions(db, data["patchDefinitions"], set(request.requested))
