from __future__ import annotations

import logging
from datetime import datetime, timezone

from fastapi import HTTPException

from backend.app.services.gen_asset_references import persist_asset_references

from backend.app.models.app_state import AppStateDocument, AppStateResponse, AppStateUpdateRequest
from backend.app.services.persisted_json_limits import (
    DEFAULT_APP_STATE_MAX_BYTES,
    DEFAULT_PERSISTED_JSON_STRING_MAX_BYTES,
    PersistedJsonLimitError,
    assert_persisted_json_limits,
)
from backend.app.storage.repositories.app_state_repository import AppStateRepository
from backend.app.services.arpeggiator_migration import migrate_arpeggiators
from backend.app.services.sequencer_timing_migration import migrate_sequencer_timing
from backend.app.services.master_migration import normalize_master_app_state, repository_lookup


class AppStateService:
    def __init__(
        self,
        repository: AppStateRepository,
        *,
        patch_repository=None,
        gen_asset_service=None,
        max_state_bytes: int = DEFAULT_APP_STATE_MAX_BYTES,
        max_string_bytes: int = DEFAULT_PERSISTED_JSON_STRING_MAX_BYTES,
    ):
        self._repository = repository
        self._gen_asset_service = gen_asset_service
        self._patch_lookup = repository_lookup(patch_repository)
        self._max_state_bytes = max_state_bytes
        self._max_string_bytes = max_string_bytes

    def get_last_state(self) -> AppStateResponse:
        document = self._repository.get("last")
        if not document:
            raise HTTPException(status_code=404, detail="App state not found")

        state = self._normalize_state(document.state)
        return AppStateResponse.model_construct(state=state, updated_at=document.updated_at)

    def save_last_state(self, request: AppStateUpdateRequest) -> AppStateResponse:
        created_at = self._repository.get_created_at("last")
        now = datetime.now(timezone.utc)

        self._validate_state(request.state)
        state = self._normalize_state(request.state)
        if state is not request.state:
            self._validate_state(state)
        # JsonValue validation already happened on AppStateUpdateRequest. Keep
        # this same validated tree instead of rebuilding it for every wrapper.
        document = AppStateDocument.model_construct(
            id="last",
            state=state,
            created_at=created_at or now,
            updated_at=now,
        )
        from backend.app.services.gen_asset_references import sample_manifest_from_payload
        from backend.app.services.sample_asset_service import verify_sample_assets

        def retain_missing(name):
            # Consult the prior snapshot only on a failed file lookup, under
            # the same lock as the write. Never grandfather a new binding.
            if not name.lower().endswith(".sf2"):
                return False
            previous = self._repository.get("last")
            if previous is None or not _unchanged_soundfont(state, previous.state, name):
                return False
            logging.getLogger(__name__).warning("Preserving unavailable workspace SoundFont %s", name)
            return True

        with persist_asset_references(self._gen_asset_service, state, retain_missing=retain_missing):
            assets = sample_manifest_from_payload(state)
            if assets:
                try:
                    verify_sample_assets(assets, self._gen_asset_service)
                except ValueError as err:
                    raise HTTPException(status_code=422, detail=str(err)) from err
            persisted = self._repository.upsert(document)
        return AppStateResponse.model_construct(state=persisted.state, updated_at=persisted.updated_at)

    def _normalize_state(self, state: dict) -> dict:
        try:
            normalized = normalize_master_app_state(state, self._patch_lookup)
            result = migrate_arpeggiators(normalized)
            if result is not normalized:
                result["version"] = normalized.get("version", 1)
            return migrate_sequencer_timing(result, app_state=True)
        except ValueError as err:
            raise HTTPException(status_code=422, detail=str(err)) from err

    def _validate_state(self, state: dict) -> None:
        try:
            assert_persisted_json_limits(
                value=state,
                field_name="state",
                max_document_bytes=self._max_state_bytes,
                max_string_bytes=self._max_string_bytes,
            )
        except PersistedJsonLimitError as err:
            raise HTTPException(status_code=422, detail=str(err)) from err
        except ValueError as err:
            raise HTTPException(status_code=422, detail="state must be serializable as JSON.") from err


def _unchanged_soundfont(state, previous, name):
    """Allow only existing editor bindings. All other asset consumers stay strict."""
    from backend.app.services.gen_asset_references import collect_referenced_gen_audio_stored_names_from_payload

    def bindings(snapshot):
        result = {}
        tabs = snapshot.get("instrumentTabs")
        if not isinstance(tabs, list):
            return {}
        for tab in tabs:
            if not isinstance(tab, dict) or not isinstance(tab.get("patch"), dict):
                continue
            patch = tab["patch"]
            graph = patch.get("graph")
            layout = graph.get("ui_layout") if isinstance(graph, dict) else None
            nodes = layout.get("sfload_nodes") if isinstance(layout, dict) else None
            if not isinstance(nodes, dict):
                continue
            for node, config in nodes.items():
                asset = config.get("sampleAsset") if isinstance(config, dict) else None
                if not isinstance(asset, dict) or asset.get("stored_name") != name:
                    continue
                key = (tab.get("id"), patch.get("id"), node)
                if not all(isinstance(part, str) and part for part in key) or key in result:
                    return {}
                result[key] = asset
        return result

    current = bindings(state)
    if not current:
        return False
    prior = bindings(previous)
    if any(prior.get(key) != asset for key, asset in current.items()):
        return False
    # Exclude the checked sfload nodes and reject any other use of this name.
    if name in collect_referenced_gen_audio_stored_names_from_payload({**state, "instrumentTabs": []}):
        return False
    for tab in state["instrumentTabs"]:
        patch = tab.get("patch") if isinstance(tab, dict) else None
        graph = patch.get("graph") if isinstance(patch, dict) else None
        layout = graph.get("ui_layout") if isinstance(graph, dict) else None
        if isinstance(layout, dict) and name in collect_referenced_gen_audio_stored_names_from_payload(
            {"graph": {"ui_layout": {**layout, "sfload_nodes": {}}}}
        ):
            return False
    return True
