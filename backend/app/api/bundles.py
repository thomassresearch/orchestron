from __future__ import annotations

import json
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
from backend.app.services.persisted_json_limits import dump_compact_json
from backend.app.services import project_archive
from backend.app.storage.project_folders import FolderPath
from backend.app.services.bundle_import_service import BundleImportPlan, apply_import_plan, import_definitions

from backend.app.api.deps import get_container
from backend.app.core.container import AppContainer
from backend.app.models.export import PerformanceCsdExportRequest, PerformanceExportPayload
from backend.app.models.patch import normalize_project_engine
from backend.app.services.compiler_service import CompilationError
from backend.app.services.gen_asset_references import (
    sample_manifest_from_payload,
    collect_referenced_gen_audio_stored_names_from_payload,
    is_root_json_entry,
    normalize_zip_member_name,
)
from backend.app.api.assets import _run_asset_gc
from backend.app.models.sample_player import sample_asset_id, validate_authored_samples
from backend.app.services.sample_asset_service import verify_sample_asset, verify_sample_assets
from backend.app.services.gen_asset_service import GenAudioAssetQuotaExceededError
from backend.app.services.performance_export_service import PerformanceExportService
from backend.app.services.master_migration import normalize_master_bundle, repository_lookup

router = APIRouter(prefix="/bundles", tags=["bundles"])

_IMPORT_READ_CHUNK_BYTES = 1024 * 1024
_ZIP_MAGIC_PREFIXES = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")


class ImportBundleTooLargeError(ValueError):
    pass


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


def _normalize_import_payload(parsed: object, container: AppContainer) -> object:
    # Validate every definition before migrations or asset writes. Never silently
    # drop malformed or duplicate entries and then remap the wrong instrument.
    import_definitions(parsed)
    if isinstance(parsed, dict):
        if parsed.get("format") == project_archive.FORMAT:
            raise ValueError("A project with history requires the complete ZIP archive.")
        _strip_patch_engine_settings(parsed)
        if parsed.get("format") == "orchestron.performance":
            parsed = normalize_master_bundle(parsed, repository_lookup(container.patch_repository))
            performance = parsed.get("performance")
            if not isinstance(performance, dict) or not isinstance(performance.get("config"), dict):
                raise ValueError("Native performance bundle has no configuration.")
            _strip_patch_engine_settings(performance["config"])
            config = validate_authored_samples(normalize_project_engine(performance["config"]))
            parsed = {**parsed, "performance": {**performance, "config": config}}
        elif "sampleAssets" in parsed or parsed.get("version") in (27, 29, 30, 31, 32, 33, 34, 35, 36, 37):
            parsed = validate_authored_samples(parsed)
        elif isinstance(parsed.get("audioGraph"), dict):
            parsed = container.performance_service.normalize_config(parsed)
    return parsed


@router.post("/import/commit")
async def commit_import_bundle(request: Request, container: AppContainer = Depends(get_container)) -> JSONResponse:
    max_size = container.settings.bundle_import_max_bytes + container.settings.bundle_import_json_max_bytes + 64 * 1024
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
            max_part_size=container.settings.bundle_import_json_max_bytes,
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
            selected_ids = {p.sourcePatchId for p in plan.patches}
            selected = {
                "patch_definitions": [
                    d.model_dump(mode="json") for d in import_definitions(parsed) if d.source_patch_id in selected_ids
                ]
            }
            if plan.performance is not None:
                selected["sampleAssets"] = plan.performance.payload.config.get("sampleAssets", {})
                selected["sequencer"] = plan.performance.payload.config.get("sequencer", {})
            asset_names = collect_referenced_gen_audio_stored_names_from_payload(selected)
            # Hold asset ownership until SQLite commits; any validation, storage,
            # or commit failure removes only files created by this import.
            with container.gen_asset_service.import_batch(asset_names):
                _expand_import_payload(
                    payload_file=bundle.file, filename=bundle.filename, container=container, asset_names=asset_names
                )
                return JSONResponse(apply_import_plan(container, plan, parsed))

        return await run_in_threadpool(commit)
    except (ImportBundleTooLargeError, GenAudioAssetQuotaExceededError) as err:
        raise HTTPException(status_code=413, detail=str(err)) from err
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    finally:
        await form.close()


@router.get("/export/project/{project_id}")
def export_project(project_id: str, container: AppContainer = Depends(get_container)) -> Response:
    output = SpooledTemporaryFile(max_size=_IMPORT_READ_CHUNK_BYTES)
    try:
        project_archive.write_archive(container, project_id, output)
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
        with await _read_limited_import_body(request=request, max_size=limit) as source:
            return await run_in_threadpool(_expand_zip_import_payload, payload_file=source, container=container,
                                           project_folder=folder)
    except (ImportBundleTooLargeError, GenAudioAssetQuotaExceededError) as err:
        raise HTTPException(413, str(err)) from err
    except (ValueError, RecursionError) as err:
        raise HTTPException(400, str(err)) from err


@router.post("/export/patch")
def export_patch_bundle(
    payload: dict[str, object],
    container: AppContainer = Depends(get_container),
) -> Response:
    _strip_patch_engine_settings(payload)
    return _build_export_response(
        payload=payload,
        json_entry_name="instrument.orch.instrument.json",
        container=container,
    )


@router.post("/export/performance")
def export_performance_bundle(
    payload: dict[str, object],
    container: AppContainer = Depends(get_container),
) -> Response:
    try:
        payload = _normalize_import_payload(payload, container)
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


@router.post("/export/performance-csd")
def export_performance_csd_bundle(
    payload: PerformanceCsdExportRequest = Depends(_parse_csd_export_request),
    container: AppContainer = Depends(get_container),
) -> Response:
    exporter = PerformanceExportService(
        compiler_service=container.compiler_service,
        gen_asset_service=container.gen_asset_service,
    )
    archive_file = SpooledTemporaryFile(max_size=1024 * 1024)
    try:
        exporter.build_performance_csd_archive(payload, output=archive_file)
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


def _archive_response(archive_file: BinaryIO) -> StreamingResponse:
    archive_file.seek(0)

    def chunks():
        try:
            while chunk := archive_file.read(64 * 1024):
                yield chunk
        finally:
            archive_file.close()

    return StreamingResponse(
        chunks(),
        media_type="application/zip",
        headers={"X-Orchestron-Export-Format": "zip"},
        background=BackgroundTask(archive_file.close),
    )


@router.post("/import/expand")
async def expand_import_bundle(
    request: Request,
    x_file_name: str | None = Header(default=None, alias="X-File-Name"),
    preview: bool = False,
    container: AppContainer = Depends(get_container),
) -> JSONResponse:
    _reject_declared_oversized_import(
        content_length=request.headers.get("content-length"),
        max_size=container.settings.bundle_import_max_bytes,
    )

    payload_file: BinaryIO | None = None
    try:
        payload_file = await _read_limited_import_body(
            request=request,
            max_size=container.settings.bundle_import_max_bytes,
        )

        def expand():
            parsed = _expand_import_payload(
                payload_file=payload_file, filename=x_file_name, container=container, preview=preview
            )
            return JSONResponse(content=parsed)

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
    try:
        json_bytes = dump_compact_json(payload).encode("utf-8")
    except ValueError as err:
        raise HTTPException(422, "Bundle must contain valid UTF-8 JSON.") from err
    if len(json_bytes) > settings.bundle_import_json_max_bytes:
        raise HTTPException(413, "Bundle JSON exceeds the import size limit.")
    stored_names = sorted(collect_referenced_gen_audio_stored_names_from_payload(payload))
    if not stored_names:
        if len(json_bytes) > settings.bundle_import_max_bytes:
            raise HTTPException(413, "Bundle exceeds the import file size limit.")
        return Response(
            content=json_bytes,
            media_type="application/json",
            headers={"X-Orchestron-Export-Format": "json"},
        )

    if len(stored_names) + 1 > settings.bundle_import_zip_max_members:
        raise HTTPException(413, "Bundle exceeds the import member limit.")
    total_size = len(json_bytes)
    archive_buffer = SpooledTemporaryFile(max_size=1024 * 1024)
    try:
        with zipfile.ZipFile(archive_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr(json_entry_name, json_bytes)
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
    except ValueError as err:
        archive_buffer.close()
        raise HTTPException(status_code=400, detail=str(err)) from err
    except Exception:
        archive_buffer.close()
        raise
    return _archive_response(archive_buffer)


def _expand_import_payload(
    *,
    payload_file: BinaryIO,
    filename: str | None,
    container: AppContainer,
    preview: bool = False,
    asset_names: set[str] | None = None,
) -> object:
    payload_file.seek(0)
    prefix = payload_file.read(4)
    payload_file.seek(0)
    if _looks_like_zip(prefix=prefix, filename=filename):
        return _expand_zip_import_payload(
            payload_file=payload_file, container=container, preview=preview, asset_names=asset_names
        )

    try:
        payload = _read_limited_file_bytes(
            payload_file,
            max_size=container.settings.bundle_import_json_max_bytes,
            too_large_message=(
                f"Import JSON exceeds maximum size ({container.settings.bundle_import_json_max_bytes} bytes)."
            ),
        )
        decoded = payload.decode("utf-8")
    except UnicodeDecodeError as err:
        raise ValueError("Import file is neither valid UTF-8 JSON nor a ZIP archive.") from err
    try:
        parsed = _normalize_import_payload(json.loads(decoded), container)
        if sample_manifest_from_payload(parsed):
            raise ValueError("A mapped Sample Player performance requires a ZIP with its original and playback audio.")
        return parsed
    except json.JSONDecodeError as err:
        raise ValueError(f"Import JSON could not be parsed: {err.msg}") from err


def _expand_zip_import_payload(
    *, payload_file: BinaryIO, container: AppContainer, preview: bool = False, asset_names: set[str] | None = None,
    project_folder: str | None = None,
) -> object:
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

        try:
            json_payload = _read_zip_member_bytes(
                archive=archive,
                member=json_entries[0],
                max_size=container.settings.bundle_import_json_max_bytes,
                too_large_message=(
                    "Import ZIP JSON file exceeds maximum size "
                    f"({container.settings.bundle_import_json_max_bytes} bytes)."
                ),
            )
            parsed = json.loads(json_payload.decode("utf-8"))
        except UnicodeDecodeError as err:
            raise ValueError("Import ZIP JSON file must be UTF-8 encoded.") from err
        except json.JSONDecodeError as err:
            raise ValueError(f"Import ZIP JSON could not be parsed: {err.msg}") from err

        if isinstance(parsed, dict) and parsed.get("format") == project_archive.FORMAT:
            manifest = project_archive.ProjectManifest.model_validate(parsed)
            members = member_by_normalized_name
            expected = {project_archive.MANIFEST, project_archive.WORKING}
            expected.update(project_archive.version_member(i) for i in range(len(manifest.versions)))
            names = {path[6:] for path in members if path.startswith("audio/")}
            if set(members) != expected | {f"audio/{name}" for name in names}:
                raise ValueError("Project ZIP has missing or unexpected members.")
            for name in names:
                container.gen_asset_service.resolve_audio_path(name)
            max_json = container.settings.bundle_import_json_max_bytes
            if any(members[path].file_size > max_json for path in expected):
                raise ImportBundleTooLargeError("A project snapshot exceeds the JSON size limit.")
            if project_folder is None:
                if not preview:
                    raise ValueError("Choose a destination folder to import a project with history.")
                return {"format": manifest.format, "name": manifest.working.name, "versionCount": len(manifest.versions)}

            def read_config(path):
                raw = _read_zip_member_bytes(archive=archive, member=members[path], max_size=max_json,
                                             too_large_message="Project snapshot exceeds the JSON size limit.")
                return json.loads(raw.decode("utf-8"))

            with container.gen_asset_service.import_batch(names):
                _assert_zip_audio_members_fit_quota(container=container, member_by_normalized_name=members, referenced_names=names)
                for name in sorted(names):
                    _import_zip_audio_member(container=container, archive=archive, member=members[f"audio/{name}"], stored_name=name)
                return project_archive.import_snapshots(container, manifest, read_config, project_folder, names)
        if project_folder is not None:
            raise ValueError("Expected a project archive with version history.")

        parsed = _normalize_import_payload(parsed, container)
        referenced_names = collect_referenced_gen_audio_stored_names_from_payload(parsed)
        if asset_names is not None:
            referenced_names &= asset_names
        if not referenced_names:
            return parsed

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

        return parsed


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
    except Exception:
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
        _run_asset_gc(container=container)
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
        _run_asset_gc(container=container)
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


def _read_limited_file_bytes(
    file_obj: BinaryIO,
    *,
    max_size: int,
    too_large_message: str,
) -> bytes:
    chunks: list[bytes] = []
    size = 0
    while True:
        chunk = file_obj.read(_IMPORT_READ_CHUNK_BYTES)
        if not chunk:
            break
        size += len(chunk)
        if size > max_size:
            raise ImportBundleTooLargeError(too_large_message)
        chunks.append(chunk)
    return b"".join(chunks)


def _read_zip_member_bytes(
    *,
    archive: zipfile.ZipFile,
    member: zipfile.ZipInfo,
    max_size: int,
    too_large_message: str,
) -> bytes:
    return b"".join(
        _iter_zip_member_chunks(
            archive=archive,
            member=member,
            max_size=max_size,
            too_large_message=too_large_message,
        )
    )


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
