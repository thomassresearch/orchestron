from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi.responses import JSONResponse

from fastapi import APIRouter, Depends, Response, HTTPException

from backend.app.api.deps import get_container
from backend.app.core.container import AppContainer
from backend.app.storage.project_folders import FolderPath, folder_directory, list_folders
from backend.app.models.performance import (
    ProjectFolderRequest,
    PerformanceCreateRequest,
    PerformanceListItem,
    PerformanceResponse,
    PerformanceUpdateRequest,
    MasterRepairRequest,
    VersionCreateRequest,
    VersionDeleteResult,
    VersionRenameRequest,
    VersionSummary,
)
from backend.app.services.master_migration import replace_neutral_master
from backend.app.services import performance_versions
from backend.app.services.internal_master import MASTER

router = APIRouter(prefix="/performances", tags=["performances"])


@router.get("/capabilities")
def performance_capabilities() -> dict:
    return {"protocolVersion": 1, "performanceVersions": list(range(1, 42)),
            "clipVersions": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], "validation": "authored-and-routing",
            "conditionalWrites": "expected_updated_at", "preparation": "separate-runtime",
            "features": ["clips", "transposition", "fixed-repetition-references", "linked-placements", "instrument-automation", "sample-player", "mixer-midi", "named-clip-groups", "overlapping-clip-groups", "arp-chord-lanes"],
            "runtimeSnapshot": "sequencer/config", "conditionalPreparation": "expected_generation",
            "coordinatedPreparation": "expected_generation"}


@router.post("/validate")
def validate_performance(request: dict, container: AppContainer = Depends(get_container)) -> dict:
    # A synchronous route deliberately runs all authored/routing work in the worker pool.
    from backend.app.services.performance_validation import validate_performance as validate
    return validate(container, request)


@router.post("/repair-master")
def repair_master(request: MasterRepairRequest, container: AppContainer = Depends(get_container)) -> Response:
    """Explicit, non-persisting replacement of a missing stereo Master."""
    config = request.config
    container.performance_service._validate_config(config)
    graph = config.get("audioGraph") or {}
    old = graph.get("masterId")
    if not old or old == MASTER:
        raise HTTPException(status_code=422, detail="There is no missing Master to replace.")
    binding = next((b for b in config.get("instruments", []) if b.get("id") == old), None)
    if binding and container.patch_repository.get(binding.get("patchId")):
        raise HTTPException(status_code=422, detail="The Master patch still exists.")
    for route in graph.get("routes", []):
        if route.get("sourceId") == old and route.get("sourcePort") not in {"$direct.left", "$direct.right"}:
            raise HTTPException(status_code=422, detail="Repair the missing Master's output port mapping first.")
        ports = {"$direct.left", "$direct.right"} if route.get("targetStage") == "strip" else {"left", "right"}
        if route.get("targetId") == old and route.get("targetPort") not in ports:
            raise HTTPException(status_code=422, detail="Repair the missing Master's input port mapping first.")
    result = replace_neutral_master(config, old)
    container.performance_service._validate_config(result)
    return JSONResponse(result)


@router.post("", response_model=PerformanceResponse, status_code=201)
def create_performance(
    request: PerformanceCreateRequest,
    container: AppContainer = Depends(get_container),
) -> Response:
    return Response(
        container.performance_service.create_performance(request).model_dump_json(by_alias=True),
        media_type="application/json",
        status_code=201,
    )


@router.get("", response_model=list[PerformanceListItem])
def list_performances(container: AppContainer = Depends(get_container), folder: FolderPath | None = None) -> Response:
    return JSONResponse([item.model_dump(mode="json", by_alias=True) for item in container.performance_service.list_performances(folder)])


@router.get("/folders", response_model=list[str])
def project_folders(container: AppContainer = Depends(get_container)):
    root = container.database.project_root
    return list_folders(root) if root else [""]


@router.post("/folders", response_model=list[str])
def create_project_folder(request: ProjectFolderRequest, container: AppContainer = Depends(get_container)):
    root = container.database.project_root
    if root is None:
        raise HTTPException(422, "Project folders require a database on a volume.")
    try:
        folder_directory(root, request.folder, create=True)
    except FileExistsError as exc:
        raise HTTPException(409, "A file already uses that folder name.") from exc
    return list_folders(root)


@router.get("/{performance_id}", response_model=PerformanceResponse)
def get_performance(performance_id: str, container: AppContainer = Depends(get_container)) -> Response:
    return Response(
        container.performance_service.get_performance(performance_id).model_dump_json(by_alias=True), media_type="application/json"
    )


@router.post("/{performance_id}/restore-instruments")
def restore_instruments(performance_id: str, expected_updated_at: datetime,
                        container: AppContainer = Depends(get_container)) -> dict[str, str]:
    return performance_versions.restore_working_instruments(container, performance_id, expected_updated_at)


@router.put("/{performance_id}", response_model=PerformanceResponse)
def update_performance(
    performance_id: str,
    request: PerformanceUpdateRequest,
    container: AppContainer = Depends(get_container),
) -> Response:
    return Response(
        container.performance_service.update_performance(performance_id, request).model_dump_json(by_alias=True),
        media_type="application/json",
    )


@router.delete("/{performance_id}", status_code=204)
def delete_performance(performance_id: str, container: AppContainer = Depends(get_container)) -> Response:
    container.performance_service.delete_performance(performance_id)
    return Response(status_code=204)


@router.post("/versions", response_model=VersionSummary, status_code=201)
def save_version(request: VersionCreateRequest, container: AppContainer = Depends(get_container)):
    return performance_versions.create_version(container, request)


@router.get("/{performance_id}/versions", response_model=list[VersionSummary])
def version_history(performance_id: str, container: AppContainer = Depends(get_container)):
    return performance_versions.list_versions(container, performance_id)


@router.patch("/{performance_id}/versions/{version_id}", response_model=VersionSummary)
def rename_version(performance_id: str, version_id: str, request: VersionRenameRequest,
                   container: AppContainer = Depends(get_container)):
    return performance_versions.rename_version(container, performance_id, version_id, request)


@router.get("/{performance_id}/versions/{version_id}/clips")
def version_clips(performance_id: str, version_id: str, material: bool = False, container: AppContainer = Depends(get_container)):
    return JSONResponse(performance_versions.version_clip_source(container, performance_id, version_id, material=material))


@router.post("/{performance_id}/versions/{version_id}/load", response_model=PerformanceResponse)
def load_version(performance_id: str, version_id: str, expected_updated_at: datetime | None = None,
                 container: AppContainer = Depends(get_container)):
    version = performance_versions.load_version(container, performance_id, version_id, expected_updated_at)
    return Response(version.model_dump_json(by_alias=True), media_type="application/json")


@router.delete("/{performance_id}/versions/{version_id}", response_model=VersionDeleteResult)
def delete_version(performance_id: str, version_id: str, mode: Literal["reroot", "subtree"],
                   expected_descendants: list[str], container: AppContainer = Depends(get_container)):
    return performance_versions.delete_version(container, performance_id, version_id, mode, expected_descendants)
