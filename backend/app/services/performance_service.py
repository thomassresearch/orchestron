from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from fastapi import HTTPException

from backend.app.services.gen_asset_references import persist_asset_references

from backend.app.models.performance import (
    PerformanceCreateRequest,
    PerformanceDocument,
    PerformanceListItem,
    PerformanceResponse,
    PerformanceUpdateRequest,
)
from backend.app.services.persisted_json_limits import (
    DEFAULT_PERFORMANCE_CONFIG_MAX_BYTES,
    DEFAULT_PERSISTED_JSON_STRING_MAX_BYTES,
    PersistedJsonLimitError,
    assert_persisted_json_limits,
)
from backend.app.storage.repositories.performance_repository import PerformanceRepository
from backend.app.services.arpeggiator_migration import migrate_arpeggiators
from backend.app.services.sequencer_timing_migration import migrate_sequencer_timing
from backend.app.services.master_migration import normalize_master_config, repository_lookup


class PerformanceService:
    def __init__(
        self,
        repository: PerformanceRepository,
        *,
        patch_repository=None,
        gen_asset_service=None,
        max_config_bytes: int = DEFAULT_PERFORMANCE_CONFIG_MAX_BYTES,
        max_string_bytes: int = DEFAULT_PERSISTED_JSON_STRING_MAX_BYTES,
    ):
        self._repository = repository
        self._gen_asset_service = gen_asset_service
        self._patch_lookup = repository_lookup(patch_repository)
        self._max_config_bytes = max_config_bytes
        self._max_string_bytes = max_string_bytes

    def create_performance(self, request: PerformanceCreateRequest) -> PerformanceResponse:
        now = datetime.now(timezone.utc)
        self._validate_config(request.config)
        document = PerformanceDocument(
            id=str(uuid4()),
            name=request.name,
            folder=request.folder,
            description=request.description,
            config=self.normalize_config(request.config),
            created_at=now,
            updated_at=now,
        )
        with persist_asset_references(self._gen_asset_service, document.config):
            self.verify_samples(document.config)
            self._repository.create(document)
        return PerformanceResponse.model_validate(document.model_dump())

    def get_performance(self, performance_id: str) -> PerformanceResponse:
        document = self._repository.get(performance_id)
        if not document:
            raise HTTPException(status_code=404, detail=f"Performance '{performance_id}' not found")
        document = document.model_copy(update={"config": self.normalize_config(document.config)})
        return PerformanceResponse.model_validate(document.model_dump())

    def list_performances(self, folder: str | None = None) -> list[PerformanceListItem]:
        return self._repository.list_items(folder)

    def update_performance(self, performance_id: str, request: PerformanceUpdateRequest) -> PerformanceResponse:
        existing = self._repository.get(performance_id)
        if not existing:
            raise HTTPException(status_code=404, detail=f"Performance '{performance_id}' not found")

        updated = PerformanceDocument(
            id=existing.id,
            folder=request.folder if request.folder is not None else existing.folder,
            name=request.name if request.name is not None else existing.name,
            description=request.description if request.description is not None else existing.description,
            config=self.normalize_config(request.config if request.config is not None else existing.config),
            created_at=existing.created_at,
            updated_at=datetime.now(timezone.utc),
        )

        self._validate_config(updated.config)
        with persist_asset_references(self._gen_asset_service, updated.config):
            self.verify_samples(updated.config)
            if request.expected_updated_at is not None:
                if not self._repository.update_if_current(performance_id, updated, request.expected_updated_at, folder=request.folder):
                    raise HTTPException(status_code=409, detail="Performance changed since it was opened. Reload before committing.")
                return PerformanceResponse.model_validate(updated.model_dump())
            persisted = self._repository.update(performance_id, updated, folder=request.folder)
        if not persisted:
            raise HTTPException(status_code=404, detail=f"Performance '{performance_id}' not found")

        return PerformanceResponse.model_validate(persisted.model_dump())

    def delete_performance(self, performance_id: str) -> None:
        deleted = self._repository.delete(performance_id)
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Performance '{performance_id}' not found")

    def _validate_config(self, config: dict) -> None:
        try:
            assert_persisted_json_limits(
                value=config,
                field_name="config",
                max_document_bytes=self._max_config_bytes,
                max_string_bytes=self._max_string_bytes,
            )
        except PersistedJsonLimitError as err:
            raise HTTPException(status_code=422, detail=str(err)) from err
        except ValueError as err:
            raise HTTPException(status_code=422, detail="config must be serializable as JSON.") from err

    def verify_samples(self, config: dict) -> None:
        from backend.app.services.gen_asset_references import sample_manifest_from_payload
        from backend.app.services.sample_asset_service import verify_sample_assets

        assets = sample_manifest_from_payload(config)
        if not assets:
            return
        try:
            verify_sample_assets(assets, self._gen_asset_service)
        except ValueError as err:
            raise HTTPException(status_code=422, detail=str(err)) from err

    def normalize_config(self, config: dict) -> dict:
        self._validate_config(config)
        try:
            result = migrate_sequencer_timing(migrate_arpeggiators(normalize_master_config(config, self._patch_lookup)))
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        self._validate_config(result)
        return result
