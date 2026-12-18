from __future__ import annotations

from fastapi.responses import JSONResponse

from fastapi import APIRouter, Depends, HTTPException, Response

from backend.app.api.deps import get_container
from backend.app.core.container import AppContainer
from backend.app.models.patch import PatchCompileRequest, PatchCreateRequest, PatchListItem, PatchResponse, PatchUpdateRequest
from backend.app.models.session import CompileArtifact
from backend.app.services.compiler_common import CompilationError, PatchInstrumentTarget
from backend.app.services.gen_asset_references import persist_asset_references
from backend.app.services.midi_service import INTERNAL_LOOPBACK_SELECTOR

router = APIRouter(prefix="/patches", tags=["patches"])


@router.post("", response_model=PatchResponse, status_code=201)
def create_patch(
    request: PatchCreateRequest,
    container: AppContainer = Depends(get_container),
) -> Response:
    return Response(
        container.patch_service.create_patch(request).model_dump_json(by_alias=True), media_type="application/json", status_code=201
    )


@router.get("", response_model=list[PatchListItem])
def list_patches(container: AppContainer = Depends(get_container)) -> Response:
    return JSONResponse([item.model_dump(mode="json", by_alias=True) for item in container.patch_service.list_patches()])


@router.post("/compile")
def compile_draft(request: PatchCompileRequest, container: AppContainer = Depends(get_container)) -> CompileArtifact:
    """Compile the exact draft without creating library entries or audio sessions."""
    patch = container.patch_service.draft(request.patch, patch_id="draft")
    target = PatchInstrumentTarget(
        patch=patch, assignment_id="rack-1", always_on=patch.always_on, midi_channel=0 if patch.always_on else 1,
    )
    try:
        with persist_asset_references(container.gen_asset_service, {"graph": {"ui_layout": patch.graph.ui_layout}}):
            return container.compiler_service.compile_patch_bundle(
                targets=[target], engine_config=request.engine_config, midi_input=INTERNAL_LOOPBACK_SELECTOR,
                rtmidi_module=container.settings.default_rtmidi_module,
            )
    except CompilationError as exc:
        raise HTTPException(status_code=422, detail=exc.detail()) from exc


@router.get("/{patch_id}", response_model=PatchResponse)
def get_patch(patch_id: str, container: AppContainer = Depends(get_container)) -> Response:
    return Response(container.patch_service.get_patch(patch_id).model_dump_json(by_alias=True), media_type="application/json")


@router.put("/{patch_id}", response_model=PatchResponse)
def update_patch(
    patch_id: str,
    request: PatchUpdateRequest,
    container: AppContainer = Depends(get_container),
) -> Response:
    return Response(
        container.patch_service.update_patch(patch_id, request).model_dump_json(by_alias=True), media_type="application/json"
    )


@router.delete("/{patch_id}", status_code=204)
def delete_patch(patch_id: str, container: AppContainer = Depends(get_container)) -> Response:
    container.patch_service.delete_patch(patch_id)
    return Response(status_code=204)
