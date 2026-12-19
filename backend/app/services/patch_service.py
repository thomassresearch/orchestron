from __future__ import annotations

from backend.app.services.static_midi import midi_inputs
from backend.app.services.performance_controller_service import controller_definitions

from datetime import datetime, timezone
from threading import Lock
from uuid import uuid4

from fastapi import HTTPException

from backend.app.services.gen_asset_references import persist_asset_references

from backend.app.models.instrument_type import infer_instrument_type
from backend.app.models.patch import (
    PatchCreateRequest,
    PatchDocument,
    PatchGraph,
    PatchListItem,
    PatchResponse,
    PatchUpdateRequest,
)
from backend.app.services.persisted_json_limits import (
    DEFAULT_PATCH_GRAPH_MAX_BYTES,
    DEFAULT_PATCH_UI_LAYOUT_MAX_BYTES,
    DEFAULT_PERSISTED_JSON_STRING_MAX_BYTES,
    PersistedJsonLimitError,
    assert_persisted_json_limits,
)
from backend.app.services.audio_port_names import audio_port_names
from backend.app.storage.repositories.patch_repository import PatchRepository



class PatchService:
    def __init__(
        self,
        repository: PatchRepository,
        *,
        gen_asset_service,
        max_graph_bytes: int = DEFAULT_PATCH_GRAPH_MAX_BYTES,
        max_ui_layout_bytes: int = DEFAULT_PATCH_UI_LAYOUT_MAX_BYTES,
        max_string_bytes: int = DEFAULT_PERSISTED_JSON_STRING_MAX_BYTES,
    ):
        self._repository = repository
        # The opcode catalog and schema are fixed for this application lifetime.
        # Cache only projections, never private previews or full graphs.
        self._catalog: dict[str, PatchListItem] = {}
        self._catalog_lock = Lock()
        self._gen_asset_service = gen_asset_service
        self._max_graph_bytes = max_graph_bytes
        self._max_ui_layout_bytes = max_ui_layout_bytes
        self._max_string_bytes = max_string_bytes

    def draft(self, request: PatchCreateRequest, *, patch_id: str | None = None) -> PatchDocument:
        now = datetime.now(timezone.utc)
        self.validate_graph(request.graph)
        return PatchDocument(
            id=patch_id or str(uuid4()),
            name=request.name,
            description=request.description,
            is_template=request.is_template,
            always_on=request.always_on,
            instrument_type=request.instrument_type,
            schema_version=request.schema_version,
            graph=request.graph,
            created_at=now,
            updated_at=now,
        )

    def create_patch(self, request: PatchCreateRequest, *, patch_id: str | None = None) -> PatchResponse:
        document = self.draft(request, patch_id=patch_id)
        with persist_asset_references(self._gen_asset_service, {"graph": {"ui_layout": document.graph.ui_layout}}):
            self._repository.create(document)
        return self._response(document)

    def get_patch(self, patch_id: str) -> PatchResponse:
        document = self._repository.get(patch_id)
        if not document:
            raise HTTPException(status_code=404, detail=f"Patch '{patch_id}' not found")
        return self._response(document)

    def get_patch_document(self, patch_id: str) -> PatchDocument:
        document = self._repository.get(patch_id)
        if not document:
            raise HTTPException(status_code=404, detail=f"Patch '{patch_id}' not found")
        return document

    def list_patches(self) -> list[PatchListItem]:
        with self._catalog_lock:
            ids, changed = self._repository.catalog_changes(
                {key: item.updated_at for key, item in self._catalog.items()}
            )
            self._catalog.update((doc.id, self._list_item(doc)) for doc in changed)
            self._catalog = {key: self._catalog[key] for key in ids}
            return list(self._catalog.values())

    @staticmethod
    def _list_item(document: PatchDocument) -> PatchListItem:
        return PatchListItem(
            midi_inputs=midi_inputs(document.graph),
            performance_controllers=controller_definitions(document.graph, strict=False),
            id=document.id,
            name=document.name,
            description=document.description,
            is_template=document.is_template,
            always_on=document.always_on,
            instrument_type=document.instrument_type,
            audio_interface=document.graph.audio_interface,
            has_singer=any(node.opcode == "singer" for node in document.graph.nodes),
            has_sample_player=any(node.opcode == "sample_player" for node in document.graph.nodes),
            has_direct_output=any(node.opcode == "outs" for node in document.graph.nodes),
            audio_inlet_names=audio_port_names(document.graph, opcode="inleta"),
            audio_outlet_names=audio_port_names(document.graph, opcode="outleta"),
            schema_version=document.schema_version,
            updated_at=document.updated_at,
        )

    def update_patch(self, patch_id: str, request: PatchUpdateRequest) -> PatchResponse:
        existing = self._repository.get(patch_id)
        if not existing:
            raise HTTPException(status_code=404, detail=f"Patch '{patch_id}' not found")

        instrument_type = request.instrument_type or existing.instrument_type
        if request.instrument_type is None and request.always_on is not None:
            if request.always_on:
                instrument_type = "continuous"
            elif existing.instrument_type == "continuous":
                instrument_type = infer_instrument_type(
                    request.name if request.name is not None else existing.name,
                    request.description if request.description is not None else existing.description,
                )

        updated = PatchDocument(
            instrument_type=instrument_type,
            id=existing.id,
            name=request.name if request.name is not None else existing.name,
            description=request.description if request.description is not None else existing.description,
            is_template=request.is_template if request.is_template is not None else existing.is_template,
            always_on=request.always_on if request.always_on is not None else existing.always_on,
            schema_version=max(existing.schema_version, request.schema_version or 1),
            graph=request.graph if request.graph is not None else existing.graph,
            created_at=existing.created_at,
            updated_at=datetime.now(timezone.utc),
        )

        self.validate_graph(updated.graph)
        with persist_asset_references(self._gen_asset_service, {"graph": {"ui_layout": updated.graph.ui_layout}}):
            persisted = self._repository.update(patch_id, updated, expected_updated_at=request.expected_updated_at)
        if not persisted and request.expected_updated_at is not None:
            raise HTTPException(status_code=409, detail="Instrument changed. Reload it before applying this edit.")
        if not persisted:
            raise HTTPException(status_code=404, detail=f"Patch '{patch_id}' not found")

        return self._response(persisted)

    @staticmethod
    def _response(document: PatchDocument) -> PatchResponse:
        return PatchResponse(**document.model_dump(), midi_inputs=midi_inputs(document.graph),
                             performance_controllers=controller_definitions(document.graph, strict=False))

    def delete_patch(self, patch_id: str) -> None:
        deleted = self._repository.delete(patch_id)
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Patch '{patch_id}' not found")

    def validate_graph(self, graph: PatchGraph) -> None:
        try:
            assert_persisted_json_limits(
                value=graph.ui_layout,
                field_name="graph.ui_layout",
                max_document_bytes=self._max_ui_layout_bytes,
                max_string_bytes=self._max_string_bytes,
            )
            assert_persisted_json_limits(
                value=graph.model_dump(mode="json"),
                field_name="graph",
                max_document_bytes=self._max_graph_bytes,
                max_string_bytes=self._max_string_bytes,
            )
        except PersistedJsonLimitError as err:
            raise HTTPException(status_code=422, detail=str(err)) from err
        except ValueError as err:
            raise HTTPException(status_code=422, detail="graph must be serializable as JSON.") from err
