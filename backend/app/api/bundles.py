from __future__ import annotations

from dataclasses import dataclass, field
from tempfile import SpooledTemporaryFile, TemporaryDirectory
from pathlib import Path
import filecmp
import shutil
from typing import BinaryIO
import zipfile

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import ValidationError
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser
from backend.app.services.persisted_json_limits import PERSISTED_JSON_REQUEST_OVERHEAD_BYTES
from backend.app.services import project_archive
from backend.app.services.bundle_streams import ImportBundleTooLargeError, json_chunks, read_json, write_json
from backend.app.storage.project_folders import FolderPath
from backend.app.services.bundle_import_service import BundleImportPlan, apply_import_plan, import_definitions

from backend.app.api.deps import get_container
from backend.app.core.container import AppContainer
from backend.app.models.export import ExportedPatchDefinition, PerformanceCsdExportRequest, PerformanceExportPayload
from backend.app.models.patch import normalize_project_engine
from backend.app.models.performance import PerformanceCreateRequest
from backend.app.models.rack_bindings import history_bindings, remap_bindings
from backend.app.services.compiler_service import CompilationError
from backend.app.services.gen_asset_references import (
    garbage_collect_audio_assets,
    sample_manifest_from_payload,
    collect_referenced_gen_audio_stored_names_from_payload,
    is_root_json_entry,
    normalize_zip_member_name,
)
from backend.app.models.sample_player import sample_asset_id, validate_authored_samples
from backend.app.services.sample_asset_service import verify_sample_asset, verify_sample_assets
from backend.app.services.gen_asset_service import GenAudioAssetQuotaExceededError
from backend.app.services.singer_export import PreparationRequired
from backend.app.services import singer_bundle
from backend.app.services.performance_export_service import PerformanceExportService
from backend.app.services.master_migration import normalize_master_bundle, repository_lookup

router = APIRouter(prefix="/bundles", tags=["bundles"])

_IMPORT_READ_CHUNK_BYTES = 1024 * 1024
_ZIP_MAGIC_PREFIXES = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")


def _strip_patch_engine_settings(payload: dict) -> None:
    """Remove obsolete instrument timing while preserving other native bundle fields."""
    graph = payload.get("graph")
    if isinstance(graph, dict):
        graph.pop("engine_config", None)
    for key in ("patch_definitions", "patchDefinitions"):
        definitions = payload.get(key)
        if isinstance(definitions, list):
            for definition in definitions:
                if isinstance(definition, dict) and isinstance(definition.get("graph"), dict):
                    definition["graph"].pop("engine_config", None)


@dataclass(slots=True)
class _ExpandedBundle:
    payload: object
    definitions: dict[str, ExportedPatchDefinition] = field(default_factory=dict)


def _normalize_import_payload(parsed: object, container: AppContainer) -> _ExpandedBundle:
    # Validate every definition before migrations or asset writes. Never silently
    # drop malformed or duplicate entries and then remap the wrong instrument.
    definitions = {d.source_patch_id: d for d in import_definitions(parsed)}
    if isinstance(parsed, dict):
        if parsed.get("format") == project_archive.FORMAT:
            raise ValueError("A project with history requires the complete ZIP archive.")
        _strip_patch_engine_settings(parsed)
        if parsed.get("format") == "orchestron.performance":
            original = parsed
            parsed = normalize_master_bundle(parsed, repository_lookup(container.patch_repository))
            if parsed is not original:
                # Migration can remove an obsolete Master. It must no longer be selectable.
                retained = {item["sourcePatchId"] for item in parsed["patch_definitions"]}
                definitions = {key: value for key, value in definitions.items() if key in retained}
            performance = parsed.get("performance")
            if not isinstance(performance, dict) or not isinstance(performance.get("config"), dict):
                raise ValueError("Native performance bundle has no configuration.")
            _strip_patch_engine_settings(performance["config"])
            config = validate_authored_samples(normalize_project_engine(performance["config"]))
            parsed = {**parsed, "performance": {**performance, "config": config}}
        elif "sampleAssets" in parsed or parsed.get("version") in (27, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44):
            parsed = validate_authored_samples(parsed)
        elif isinstance(parsed.get("audioGraph"), dict):
            parsed = container.performance_service.normalize_config(parsed)
    return _ExpandedBundle(parsed, definitions)


@router.post("/import/commit")
async def commit_import_bundle(request: Request, container: AppContainer = Depends(get_container)) -> JSONResponse:
    # The plan wraps the configuration with destination IDs and conflict choices.
    plan_limit = container.settings.bundle_import_json_max_bytes + PERSISTED_JSON_REQUEST_OVERHEAD_BYTES
    max_size = container.settings.bundle_import_max_bytes + plan_limit + 64 * 1024
    _reject_declared_oversized_import(content_length=request.headers.get("content-length"), max_size=max_size)

    async def limited_stream():
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > max_size:
                # MultiPartParser closes its temporary files on this exception.
                raise MultiPartException("Bundle import exceeds maximum request size.")
            yield chunk

    try:
        form = await MultiPartParser(
            request.headers,
            limited_stream(),
            max_files=1,
            max_fields=1,
            max_part_size=plan_limit,
        ).parse()
    except MultiPartException as err:
        raise HTTPException(status_code=413, detail=str(err)) from err
    try:
        bundle, raw_plan = form.get("bundle"), form.get("plan")
        if not isinstance(bundle, UploadFile) or not isinstance(raw_plan, str):
            raise ValueError("Import requires a bundle file and a plan.")
        if (bundle.size or 0) > container.settings.bundle_import_max_bytes:
            raise ImportBundleTooLargeError("Bundle import file exceeds maximum size.")

        def commit():
            plan = BundleImportPlan.model_validate_json(raw_plan)
            parsed = _expand_import_payload(
                payload_file=bundle.file, filename=bundle.filename, container=container, preview=True
            )
            return _commit_plan(container, bundle.file, parsed, plan)

        return await run_in_threadpool(commit)
    except (ImportBundleTooLargeError, GenAudioAssetQuotaExceededError) as err:
        raise HTTPException(status_code=413, detail=str(err)) from err
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    finally:
        await form.close()


def _commit_plan(container, source, bundle: _ExpandedBundle, plan, *, ids_only=False):
    # Asset discovery needs only node layouts. Avoid serializing every selected graph.
    selected = {"patch_definitions": [
        {"graph": {"ui_layout": bundle.definitions[p.sourcePatchId].graph.ui_layout}}
        for p in plan.patches if p.sourcePatchId in bundle.definitions
    ]}
    if plan.performance is not None:
        selected["sampleAssets"] = plan.performance.payload.config.get("sampleAssets", {})
        selected["sequencer"] = plan.performance.payload.config.get("sequencer", {})
    asset_names = collect_referenced_gen_audio_stored_names_from_payload(selected)
    # Hold asset ownership until SQLite commits; any validation, storage,
    # or commit failure removes only files created by this import.
    with container.gen_asset_service.import_batch(asset_names):
        refs = singer_bundle.collect(bundle.payload)
        if plan.performance and refs != singer_bundle.collect(plan.performance.payload.config):
            raise ValueError("Import plan changed the Singer selections.")
        if (asset_names or (refs and plan.performance)) and zipfile.is_zipfile(source):
            with zipfile.ZipFile(source) as archive:
                members = _validate_zip_import_metadata(archive=archive, container=container)
                with singer_bundle.ingest(archive, members, container, refs, preview=plan.performance is None):
                    _process_assets(archive, members, bundle.payload, container, False, asset_names)
                    return JSONResponse(apply_import_plan(container, plan, bundle.definitions, ids_only=ids_only))
        return JSONResponse(apply_import_plan(container, plan, bundle.definitions, ids_only=ids_only))


def _preview_metadata(parsed):
    if not isinstance(parsed, dict):
        return None
    if parsed.get("format") == project_archive.FORMAT:
        return parsed

    def definition(item):
        # Conflict planning needs identity and type, never graph contents.
        return {**{key: item[key] for key in (
            "sourcePatchId", "name", "isTemplate", "is_template", "alwaysOn", "always_on",
            "instrumentType", "instrument_type", "schema_version",
        ) if key in item}, "graph": {"nodes": [], "connections": [], "ui_layout": {}}}

    if "sourcePatchId" in parsed:
        return definition(parsed)
    if parsed.get("format") != "orchestron.performance" or parsed.get("version") != 1:
        return None
    performance = parsed["performance"]
    config = performance["config"]
    instruments = config.get("instruments", [])
    if not isinstance(instruments, list) or any(
        not isinstance(item, dict) or (item.get("patchId") is not None and not isinstance(item["patchId"], str))
        for item in instruments
    ):
        raise ValueError("Invalid performance rack.")
    historical = {}
    for binding in history_bindings(config):
        source = binding.get("patchId")
        if source is not None and not isinstance(source, str):
            raise ValueError("Invalid historical instrument reference.")
        if source:
            historical[source] = {"patchId": source, "patchName": binding.get("patchName")}
    rack = [{key: item.get(key) for key in ("patchId", "patchName")} for item in instruments]
    return {
        "format": parsed["format"], "version": 1,
        "performance": {"name": performance.get("name"), "description": performance.get("description"),
                        "config": {"version": config.get("version"), "instruments": rack}},
        "patch_definitions": [definition(item) for item in parsed.get("patch_definitions", parsed.get("patchDefinitions", []))],
        "historyBindings": list(historical.values()),
    }


@router.post("/import/stage")
async def stage_import(request: Request, container: AppContainer = Depends(get_container)):
    limit = container.settings.bundle_import_max_bytes
    _reject_declared_oversized_import(content_length=request.headers.get("content-length"), max_size=limit)
    source = None
    try:
        source = await _read_limited_import_body(request=request, max_size=limit)
        filename = request.headers.get("x-file-name")

        def preview():
            return _preview_metadata(_expand_import_payload(
                payload_file=source, filename=filename, container=container, preview=True
            ).payload)

        metadata = await run_in_threadpool(preview)
        token = container.staged_imports.add(source, filename)
        source = None
        return {"token": token, "preview": metadata, "revisionedPlan": 1}
    except ImportBundleTooLargeError as err:
        raise HTTPException(413, str(err)) from err
    except (ValueError, RecursionError) as err:
        raise HTTPException(400, str(err)) from err
    finally:
        if source is not None:
            source.close()


@router.delete("/import/stage", status_code=204)
def discard_import(x_import_token: str = Header(), container: AppContainer = Depends(get_container)):
    container.staged_imports.discard(x_import_token)


def _restore_plan(raw, parsed):
    if not isinstance(raw, dict):
        raise ValueError("Invalid import choices.")
    active = {}
    incomplete = False
    operation = raw.get("performance")
    if operation is not None:
        if not isinstance(operation, dict) or not isinstance(operation.get("payload"), dict):
            raise ValueError("Invalid performance choices.")
        if not isinstance(parsed, dict) or parsed.get("format") != "orchestron.performance":
            raise ValueError("Expected a native performance.")
        config = parsed["performance"]["config"]
        choices = operation["payload"]
        ids = choices.pop("patchIds", None)
        rack = config.get("instruments", [])
        if not isinstance(ids, list) or len(ids) != len(rack):
            raise ValueError("Invalid rack mapping.")
        for binding, target in zip(rack, ids):
            source = binding.get("patchId")
            if not target or not source:
                incomplete = True
            if target is None:
                continue  # Unresolved legacy browser assignments can be repaired later.
            if not isinstance(target, str):
                raise ValueError("Invalid patch ID.")
            if source and active.setdefault(source, target) != target:
                raise ValueError("Inconsistent rack mapping.")
            binding["patchId"] = target
        choices["config"] = config
    plan = BundleImportPlan.model_validate(raw)
    if plan.performance:
        mapping = plan.mapping()
        if plan.requireResolved and (incomplete or not active.keys() <= mapping.keys()):
            raise ValueError("Every rack instrument needs an explicit import decision.")
        for source, target in active.items():
            if mapping.setdefault(source, target) != target:
                raise ValueError("Invalid destination rack mapping.")
        history = history_bindings(plan.performance.payload.config)
        remap_bindings(history, mapping, require_resolved=plan.requireResolved)
    return plan


@router.post("/import/stage/commit")
async def commit_staged(request: Request, x_import_token: str = Header(),
                        container: AppContainer = Depends(get_container)):
    try:
        limit = container.settings.bundle_import_json_max_bytes + PERSISTED_JSON_REQUEST_OVERHEAD_BYTES
        with await _read_limited_import_body(request=request, max_size=limit) as body:
            source, filename = container.staged_imports.take(x_import_token)
            with source:
                def commit():
                    raw = read_json(body, limit, "Import choices exceed maximum size.")
                    parsed = _expand_import_payload(payload_file=source, filename=filename, container=container, preview=True)
                    return _commit_plan(container, source, parsed, _restore_plan(raw, parsed.payload), ids_only=True)

                return await run_in_threadpool(commit)
    except (ImportBundleTooLargeError, GenAudioAssetQuotaExceededError) as err:
        raise HTTPException(413, str(err)) from err
    except (ValueError, RecursionError) as err:
        raise HTTPException(400, str(err)) from err


@router.get("/export/project/{project_id}/vocals")
def estimate_project(project_id: str, container: AppContainer = Depends(get_container)):
    return project_archive.vocal_estimate(container, project_id)


@router.get("/export/project/{project_id}")
def export_project(project_id: str, editable_only: bool = False, container: AppContainer = Depends(get_container)) -> Response:
    output = SpooledTemporaryFile(max_size=_IMPORT_READ_CHUNK_BYTES)
    try:
        project_archive.write_archive(container, project_id, output, editable_only)
        return _archive_response(output)
    except ValueError as err:
        output.close()
        raise HTTPException(422, str(err)) from err
    except Exception:
        output.close()
        raise


@router.post("/import/project", status_code=201)
async def import_project(request: Request, folder: FolderPath, container: AppContainer = Depends(get_container)):
    limit = container.settings.bundle_import_max_bytes
    _reject_declared_oversized_import(content_length=request.headers.get("content-length"), max_size=limit)
    try:
        token = request.headers.get("x-import-token")
        source = container.staged_imports.take(token)[0] if token else await _read_limited_import_body(request=request, max_size=limit)
        with source:
            result = await run_in_threadpool(_expand_zip_import_payload, payload_file=source, container=container,
                                             project_folder=folder)
            return result.payload
    except (ImportBundleTooLargeError, GenAudioAssetQuotaExceededError) as err:
        raise HTTPException(413, str(err)) from err
    except (ValueError, RecursionError) as err:
        raise HTTPException(400, str(err)) from err


async def _native_export(request, container, build):
    # Allow formatting whitespace on input. The compact output must fit exactly.
    limit = container.settings.bundle_import_json_max_bytes + PERSISTED_JSON_REQUEST_OVERHEAD_BYTES
    _reject_declared_oversized_import(content_length=request.headers.get("content-length"), max_size=limit)
    try:
        with await _read_limited_import_body(request=request, max_size=limit) as source:
            def encode():
                payload = read_json(source, limit, "Export request exceeds maximum size.")
                if not isinstance(payload, dict):
                    raise ValueError("Expected a JSON object.")
                return build(payload, container)

            return await run_in_threadpool(encode)
    except ImportBundleTooLargeError as err:
        raise HTTPException(413, str(err)) from err
    except (ValueError, RecursionError) as err:
        raise HTTPException(422, str(err)) from err


@router.post("/export/patch")
async def export_patch_bundle(
    request: Request,
    container: AppContainer = Depends(get_container),
) -> Response:
    return await _native_export(request, container, _export_patch)


def _export_patch(payload, container):
    _strip_patch_engine_settings(payload)
    _validate_export_definitions(import_definitions(payload), container)
    return _build_export_response(
        payload=payload,
        json_entry_name="instrument.orch.instrument.json",
        container=container,
    )


@router.post("/export/performance")
async def export_performance_bundle(
    request: Request,
    editable_only: bool = False,
    container: AppContainer = Depends(get_container),
) -> Response:
    def build(payload, container):
        if editable_only:
            singer_bundle.collect(payload, editable=True)
        return _export_performance(payload, container)
    return await _native_export(request, container, build)


def _validate_export_definitions(definitions, container):
    if len(definitions) > 512:
        raise HTTPException(413, "Too many instrument definitions for one import.")
    for definition in definitions:
        container.patch_service.validate_graph(definition.graph)


def _export_performance(payload, container):
    try:
        bundle = _normalize_import_payload(payload, container)
        _validate_export_definitions(bundle.definitions.values(), container)
        payload = bundle.payload
        if payload.get("format") == "orchestron.performance":
            # A configured storage limit can be lower than the bundle limit.
            document = PerformanceCreateRequest.model_validate(payload["performance"])
            container.performance_service._validate_config(document.config)
            _preview_metadata(payload)
        manifest = sample_manifest_from_payload(payload)
        if manifest:
            PerformanceExportService.validate_sample_capabilities(PerformanceExportPayload.model_validate(payload))
            verify_sample_assets(manifest, container.gen_asset_service)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err)) from err
    return _build_export_response(
        payload=payload,
        json_entry_name="performance.orch.json",
        container=container,
    )


async def _parse_csd_export_request(
    request: Request, container: AppContainer = Depends(get_container)
) -> PerformanceCsdExportRequest:
    try:
        payload_file = await _read_limited_import_body(
            request=request, max_size=container.settings.bundle_import_json_max_bytes
        )
    except ImportBundleTooLargeError as err:
        raise HTTPException(status_code=413, detail=str(err)) from err
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    try:

        def parse():
            return PerformanceCsdExportRequest.model_validate_json(payload_file.read())

        return await run_in_threadpool(parse)
    except ValidationError as err:
        raise RequestValidationError(err.errors()) from err
    finally:
        payload_file.close()


@router.post("/export/performance-csd/prepare", status_code=202)
def prepare_performance_csd_bundle(
    request: Request,
    payload: PerformanceCsdExportRequest = Depends(_parse_csd_export_request),
    x_render_client: str = Header(min_length=16, max_length=128),
):
    try:
        return request.app.state.render_jobs.submit(
            payload, dict(format="zip", sampleRate=48000), x_render_client
        )
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/export/performance-csd")
def export_performance_csd_bundle(
    request: Request,
    payload: PerformanceCsdExportRequest = Depends(_parse_csd_export_request),
    container: AppContainer = Depends(get_container),
) -> Response:
    if key := request.headers.get("x-render-job"):
        output = request.app.state.render_jobs.consume_csd(
            key, request.headers.get("x-render-token", ""), request.headers.get("x-render-client"), payload
        )
        return _archive_response(output)
    exporter = PerformanceExportService(
        singer_assets=container.session_service.singer_assets,
        quota=container.settings.render_quota_bytes,
        compiler_service=container.compiler_service,
        gen_asset_service=container.gen_asset_service,
    )
    archive_file = SpooledTemporaryFile(max_size=1024 * 1024)
    try:
        exporter.build_performance_csd_archive(payload, output=archive_file)
    except PreparationRequired as err:
        archive_file.close()
        raise HTTPException(409, str(err), headers={"X-Singer-Preparation": "required"}) from err
    except ValueError as err:
        archive_file.close()
        raise HTTPException(status_code=400, detail=str(err)) from err
    except CompilationError as err:
        archive_file.close()
        raise HTTPException(status_code=422, detail=err.detail()) from err

    except Exception:
        archive_file.close()
        raise
    return _archive_response(archive_file)


def _archive_response(archive_file: BinaryIO, kind: str = "zip") -> StreamingResponse:
    archive_file.seek(0)

    def chunks():
        try:
            while chunk := archive_file.read(64 * 1024):
                yield chunk
        finally:
            archive_file.close()

    return StreamingResponse(
        chunks(),
        media_type=f"application/{kind}",
        headers={"X-Orchestron-Export-Format": kind},
        background=BackgroundTask(archive_file.close),
    )


@router.post("/import/expand")
async def expand_import_bundle(
    request: Request,
    x_file_name: str | None = Header(default=None, alias="X-File-Name"),
    preview: bool = False,
    container: AppContainer = Depends(get_container),
) -> StreamingResponse:
    _reject_declared_oversized_import(
        content_length=request.headers.get("content-length"),
        max_size=container.settings.bundle_import_max_bytes,
    )

    payload_file: BinaryIO | None = None
    try:
        token = request.headers.get("x-import-token")
        if token:
            payload_file, x_file_name = container.staged_imports.take(token)
        else:
            payload_file = await _read_limited_import_body(request=request, max_size=container.settings.bundle_import_max_bytes)

        def expand():
            parsed = _expand_import_payload(
                payload_file=payload_file, filename=x_file_name, container=container, preview=preview
            )
            return StreamingResponse(json_chunks(parsed.payload), media_type="application/json")

        response = await run_in_threadpool(expand)
    except ImportBundleTooLargeError as err:
        raise HTTPException(status_code=413, detail=str(err)) from err
    except GenAudioAssetQuotaExceededError as err:
        raise HTTPException(status_code=413, detail=str(err)) from err
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    finally:
        if payload_file is not None:
            payload_file.close()

    return response


def _build_export_response(
    *,
    payload: dict[str, object],
    json_entry_name: str,
    container: AppContainer,
) -> Response:
    settings = container.settings
    stored_names = sorted(collect_referenced_gen_audio_stored_names_from_payload(payload))
    refs = singer_bundle.collect(payload)
    if len(stored_names) + 1 + bool(refs) + len(singer_bundle.audio_names(refs)) > settings.bundle_import_zip_max_members:
        raise HTTPException(413, "Bundle exceeds the import member limit.")
    archive_buffer = SpooledTemporaryFile(max_size=_IMPORT_READ_CHUNK_BYTES)
    try:
        if not stored_names and not refs:
            write_json(archive_buffer, payload, min(settings.bundle_import_json_max_bytes, settings.bundle_import_max_bytes))
            return _archive_response(archive_buffer, "json")
        with zipfile.ZipFile(archive_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
            with archive.open(json_entry_name, "w") as target:
                total_size = write_json(target, payload, settings.bundle_import_json_max_bytes)
            def reserve(size):
                nonlocal total_size
                total_size += size
                if total_size > settings.bundle_import_zip_max_uncompressed_bytes:
                    raise HTTPException(413, "Bundle too large. Choose editable-only transfer.")
            singer_bundle.write(archive, container, refs, reserve)
            for stored_name in stored_names:
                source_path = container.gen_asset_service.resolve_audio_path(stored_name)
                if not source_path.exists():
                    raise ValueError(f"Referenced GEN audio asset '{stored_name}' does not exist on the backend.")
                size = source_path.stat().st_size
                total_size += size
                if size > container.gen_asset_service.max_audio_asset_bytes or total_size > settings.bundle_import_zip_max_uncompressed_bytes:
                    raise HTTPException(413, "Bundle exceeds the uncompressed import size limit.")
                archive.write(source_path, f"audio/{stored_name}")
        if archive_buffer.tell() > settings.bundle_import_max_bytes:
            raise HTTPException(413, "Bundle exceeds the import file size limit.")
        archive_buffer.seek(0)
        with zipfile.ZipFile(archive_buffer) as archive:
            _validate_zip_import_metadata(archive=archive, container=container)
        return _archive_response(archive_buffer)
    except ValueError as err:
        archive_buffer.close()
        raise HTTPException(status_code=400, detail=str(err)) from err
    except BaseException:
        archive_buffer.close()
        raise


def _expand_import_payload(
    *,
    payload_file: BinaryIO,
    filename: str | None,
    container: AppContainer,
    preview: bool = False,
    asset_names: set[str] | None = None,
) -> _ExpandedBundle:
    payload_file.seek(0)
    prefix = payload_file.read(4)
    payload_file.seek(0)
    if _looks_like_zip(prefix=prefix, filename=filename):
        return _expand_zip_import_payload(
            payload_file=payload_file, container=container, preview=preview, asset_names=asset_names
        )

    limit = container.settings.bundle_import_json_max_bytes
    payload = read_json(payload_file, limit, f"Import JSON exceeds maximum size ({limit} bytes).")
    parsed = _normalize_import_payload(payload, container)
    if singer_bundle.collect(parsed.payload):
        raise ValueError("Selected Singer takes require a ZIP with verified audio.")
    if sample_manifest_from_payload(parsed.payload):
        raise ValueError("A mapped Sample Player performance requires a ZIP with its original and playback audio.")
    return parsed


def _read_zip_json(archive, member, limit):
    try:
        with archive.open(member) as source:
            return read_json(source, limit, f"Import ZIP JSON file exceeds maximum size ({limit} bytes).",
                             size=member.file_size)
    except (RuntimeError, zipfile.BadZipFile) as err:
        raise ValueError("Invalid ZIP JSON member.") from err


def _expand_zip_import_payload(
    *, payload_file: BinaryIO, container: AppContainer, preview: bool = False, asset_names: set[str] | None = None,
    project_folder: str | None = None,
) -> _ExpandedBundle:
    payload_file.seek(0)
    try:
        archive = zipfile.ZipFile(payload_file)
    except zipfile.BadZipFile as err:
        raise ValueError("Import ZIP archive is invalid.") from err

    with archive:
        member_by_normalized_name = _validate_zip_import_metadata(archive=archive, container=container)
        json_entries = [
            member
            for normalized_name, member in member_by_normalized_name.items()
            if is_root_json_entry(normalized_name)
        ]
        if len(json_entries) != 1:
            raise ValueError("Import ZIP must contain exactly one JSON file at the archive root.")

        parsed = _read_zip_json(archive, json_entries[0], container.settings.bundle_import_json_max_bytes)

        if isinstance(parsed, dict) and parsed.get("format") == project_archive.FORMAT:
            manifest = project_archive.ProjectManifest.model_validate(parsed)
            members = member_by_normalized_name
            expected = {project_archive.MANIFEST, project_archive.WORKING}
            expected.update(project_archive.version_member(i) for i in range(len(manifest.versions)))
            names = {path[6:] for path in members if path.startswith("audio/")}
            if {p for p in members if not p.startswith("singer/")} != expected | {f"audio/{name}" for name in names}:
                raise ValueError("Project ZIP has missing or unexpected members.")
            for name in names:
                container.gen_asset_service.resolve_audio_path(name)
            max_json = container.settings.bundle_import_json_max_bytes
            if any(members[path].file_size > max_json for path in expected):
                raise ImportBundleTooLargeError("A project snapshot exceeds the JSON size limit.")
            refs = {}
            for path in expected - {project_archive.MANIFEST}:
                for key, ref in singer_bundle.collect(_read_zip_json(archive, members[path], max_json)).items():
                    if refs.setdefault(key, ref) != ref:
                        raise ValueError("Conflicting project Singer selections")
            if bool(refs) != (manifest.version == 2):
                raise ValueError("Incompatible Singer project archive")
            if project_folder is None:
                with singer_bundle.ingest(archive, members, container, refs, True):
                    pass
                if not preview:
                    raise ValueError("Choose a destination folder to import a project with history.")
                return _ExpandedBundle({"format": manifest.format, "name": manifest.working.name,
                                        "versionCount": len(manifest.versions)})

            def read_config(path):
                return _read_zip_json(archive, members[path], max_json)

            with container.gen_asset_service.import_batch(names), singer_bundle.ingest(archive, members, container, refs, False):
                _assert_zip_audio_members_fit_quota(container=container, member_by_normalized_name=members, referenced_names=names)
                for name in sorted(names):
                    _import_zip_audio_member(container=container, archive=archive, member=members[f"audio/{name}"], stored_name=name)
                return _ExpandedBundle(project_archive.import_snapshots(container, manifest, read_config, project_folder, names))
        if project_folder is not None:
            raise ValueError("Expected a project archive with version history.")

        bundle = _normalize_import_payload(parsed, container)
        # All writers acquire GEN ownership before Singer ownership.
        with (
            container.gen_asset_service.protect_references(),
            singer_bundle.ingest(archive, member_by_normalized_name, container, singer_bundle.collect(bundle.payload), preview),
        ):
            _process_assets(archive, member_by_normalized_name, bundle.payload, container, preview, asset_names)
        return bundle


def _process_assets(archive, member_by_normalized_name, parsed, container, preview, asset_names):
    referenced_names = collect_referenced_gen_audio_stored_names_from_payload(parsed)
    if asset_names is not None:
        referenced_names &= asset_names
    if not referenced_names:
        return

    for stored_name in sorted(referenced_names):
        expected_member_name = f"audio/{stored_name}"
        member = member_by_normalized_name.get(expected_member_name)
        if member is None:
            raise ValueError(f"Import ZIP is missing referenced GEN audio asset 'audio/{stored_name}'.")

    manifest = sample_manifest_from_payload(parsed)
    if preview:
        if manifest:
            _verify_sample_zip(archive, member_by_normalized_name, manifest, container)
        # Check decompression/CRC and all definitions before user confirmation.
        for stored_name in sorted(referenced_names):
            for _chunk in _iter_zip_member_chunks(
                archive=archive,
                member=member_by_normalized_name[f"audio/{stored_name}"],
                max_size=container.gen_asset_service.max_audio_asset_bytes,
                too_large_message="Audio import payload exceeds maximum size.",
            ):
                pass
    else:
        with container.gen_asset_service.import_batch(referenced_names):
            _assert_zip_audio_members_fit_quota(
                container=container,
                member_by_normalized_name=member_by_normalized_name,
                referenced_names=referenced_names,
            )
            for stored_name in sorted(referenced_names):
                member = member_by_normalized_name[f"audio/{stored_name}"]
                _import_zip_audio_member(
                    container=container, archive=archive, member=member, stored_name=stored_name
                )
            selected_manifest = {key: asset for key, asset in manifest.items()
                                 if asset.source.stored_name in referenced_names and
                                 asset.playback.stored_name in referenced_names}
            verify_sample_assets(selected_manifest, container.gen_asset_service)
            for asset in selected_manifest.values():
                container.gen_asset_service.lease_audio_asset(asset.source.stored_name)
                container.gen_asset_service.lease_audio_asset(asset.playback.stored_name)


def _reject_declared_oversized_import(*, content_length: str | None, max_size: int) -> None:
    if content_length is None:
        return
    try:
        declared_size = int(content_length)
    except ValueError:
        return
    if declared_size > max_size:
        raise HTTPException(
            status_code=413,
            detail=f"Bundle import exceeds maximum request size ({max_size} bytes).",
        )


async def _read_limited_import_body(*, request: Request, max_size: int) -> BinaryIO:
    payload_file = SpooledTemporaryFile(max_size=min(max_size, _IMPORT_READ_CHUNK_BYTES), mode="w+b")
    size = 0
    try:
        async for chunk in request.stream():
            if not chunk:
                continue
            next_size = size + len(chunk)
            if next_size > max_size:
                raise ImportBundleTooLargeError(f"Bundle import exceeds maximum request size ({max_size} bytes).")
            await run_in_threadpool(payload_file.write, chunk)
            size = next_size
        if size <= 0:
            raise ValueError("Import file is empty.")
        payload_file.seek(0)
        return payload_file
    except BaseException:
        payload_file.close()
        raise


def _validate_zip_import_metadata(
    *,
    archive: zipfile.ZipFile,
    container: AppContainer,
) -> dict[str, zipfile.ZipInfo]:
    entries = archive.infolist()
    if len(entries) > container.settings.bundle_import_zip_max_members:
        raise ImportBundleTooLargeError(
            f"Import ZIP contains too many members ({container.settings.bundle_import_zip_max_members} maximum)."
        )

    total_uncompressed_size = 0
    member_by_normalized_name: dict[str, zipfile.ZipInfo] = {}
    for member in entries:
        normalized_name = normalize_zip_member_name(member.filename)
        if not normalized_name:
            raise ValueError("Import ZIP contains an invalid member path.")
        if member.flag_bits & 0x1:
            raise ValueError("Import ZIP contains encrypted members, which are not supported.")

        total_uncompressed_size += member.file_size
        if total_uncompressed_size > container.settings.bundle_import_zip_max_uncompressed_bytes:
            raise ImportBundleTooLargeError(
                "Import ZIP exceeds maximum total uncompressed size "
                f"({container.settings.bundle_import_zip_max_uncompressed_bytes} bytes)."
            )

        if member.is_dir():
            continue
        if normalized_name in member_by_normalized_name:
            raise ValueError("Import ZIP contains duplicate member paths.")
        if is_root_json_entry(normalized_name) and member.file_size > container.settings.bundle_import_json_max_bytes:
            raise ImportBundleTooLargeError(
                f"Import ZIP JSON file exceeds maximum size ({container.settings.bundle_import_json_max_bytes} bytes)."
            )
        if (
            normalized_name.startswith("audio/")
            and member.file_size > container.gen_asset_service.max_audio_asset_bytes
        ):
            raise ImportBundleTooLargeError(
                "Audio import payload exceeds maximum size "
                f"({container.gen_asset_service.max_audio_asset_bytes} bytes)."
            )
        member_by_normalized_name[normalized_name] = member

    return member_by_normalized_name


def _import_zip_audio_member(
    *,
    container: AppContainer,
    archive: zipfile.ZipFile,
    member: zipfile.ZipInfo,
    stored_name: str,
) -> None:
    try:
        container.gen_asset_service.import_audio_chunks_with_stored_name(
            stored_name=stored_name,
            chunks=_iter_zip_member_chunks(
                archive=archive,
                member=member,
                max_size=container.gen_asset_service.max_audio_asset_bytes,
                too_large_message=(
                    "Audio import payload exceeds maximum size "
                    f"({container.gen_asset_service.max_audio_asset_bytes} bytes)."
                ),
            ),
            original_name=stored_name,
        )
    except GenAudioAssetQuotaExceededError:
        garbage_collect_audio_assets(container=container)
        container.gen_asset_service.import_audio_chunks_with_stored_name(
            stored_name=stored_name,
            chunks=_iter_zip_member_chunks(
                archive=archive,
                member=member,
                max_size=container.gen_asset_service.max_audio_asset_bytes,
                too_large_message=(
                    "Audio import payload exceeds maximum size "
                    f"({container.gen_asset_service.max_audio_asset_bytes} bytes)."
                ),
            ),
            original_name=stored_name,
        )


def _assert_zip_audio_members_fit_quota(
    *,
    container: AppContainer,
    member_by_normalized_name: dict[str, zipfile.ZipInfo],
    referenced_names: set[str],
) -> None:
    new_asset_count = 0
    new_total_bytes = 0
    for stored_name in referenced_names:
        target_path = container.gen_asset_service.resolve_audio_path(stored_name)
        if target_path.exists():
            continue
        member = member_by_normalized_name[f"audio/{stored_name}"]
        new_asset_count += 1
        new_total_bytes += member.file_size

    try:
        container.gen_asset_service.assert_new_audio_assets_can_fit(
            asset_count=new_asset_count,
            total_bytes=new_total_bytes,
            action="Audio import",
        )
    except GenAudioAssetQuotaExceededError:
        garbage_collect_audio_assets(container=container)
        container.gen_asset_service.assert_new_audio_assets_can_fit(
            asset_count=new_asset_count,
            total_bytes=new_total_bytes,
            action="Audio import",
        )


def _verify_sample_zip(archive, members, manifest, container):
    store = container.gen_asset_service
    with TemporaryDirectory(prefix="orchestron-samples-import-") as folder:
        paths = {}
        for identity, asset in manifest.items():
            if identity != sample_asset_id(asset):
                raise ValueError("Sample asset ID does not match its content.")
            for ref in (asset.source, asset.playback):
                name = ref.stored_name
                if name in paths:
                    continue
                member = members[f"audio/{name}"]
                path = Path(folder) / name
                if member.file_size != ref.size_bytes:
                    raise ValueError(f"Sample member size does not match the manifest: {name}.")
                with archive.open(member) as source, path.open("wb") as output:
                    shutil.copyfileobj(source, output, length=128 * 1024)
                existing = store.resolve_audio_path(name)
                if existing.exists() and not filecmp.cmp(existing, path, shallow=False):
                    raise ValueError(f"Sample member conflicts with managed audio: {name}.")
                paths[name] = path
            verify_sample_asset(asset, paths.__getitem__)


def _iter_zip_member_chunks(
    *,
    archive: zipfile.ZipFile,
    member: zipfile.ZipInfo,
    max_size: int,
    too_large_message: str,
):
    size = 0
    try:
        with archive.open(member, "r") as source:
            while True:
                chunk = source.read(_IMPORT_READ_CHUNK_BYTES)
                if not chunk:
                    break
                size += len(chunk)
                if size > max_size:
                    raise ImportBundleTooLargeError(too_large_message)
                yield chunk
    except NotImplementedError as err:
        raise ValueError("Import ZIP uses an unsupported compression method.") from err
    except RuntimeError as err:
        raise ValueError("Import ZIP member could not be read.") from err
    except zipfile.BadZipFile as err:
        raise ValueError("Import ZIP member is invalid.") from err


def _looks_like_zip(*, prefix: bytes, filename: str | None) -> bool:
    if any(prefix.startswith(candidate) for candidate in _ZIP_MAGIC_PREFIXES):
        return True
    if isinstance(filename, str) and filename.strip().lower().endswith(".zip"):
        return True
    return False
