from __future__ import annotations

import asyncio
from tempfile import TemporaryDirectory
from threading import Event
from pathlib import Path
from urllib.parse import unquote

from starlette.concurrency import run_in_threadpool

from fastapi import APIRouter, Depends, Header, HTTPException, Request

from backend.app.api.deps import get_container
from backend.app.core.container import AppContainer
from backend.app.models.sample_player import SampleUpload
from backend.app.models.assets import GenAudioAssetUploadResponse
from backend.app.services.gen_asset_references import collect_persisted_gen_audio_stored_names, collect_referenced_gen_audio_stored_names_from_payload
from backend.app.services.sample_asset_service import decode_sample
from backend.app.services.gen_asset_service import GenAudioAssetQuotaExceededError, GenAudioAssetTooLargeError

router = APIRouter(prefix="/assets", tags=["assets"])


@router.post("/gen-audio", response_model=GenAudioAssetUploadResponse, status_code=201)
async def upload_gen_audio_asset(
    request: Request,
    x_file_name: str | None = Header(default=None, alias="X-File-Name"),
    container: AppContainer = Depends(get_container),
) -> GenAudioAssetUploadResponse:
    await run_in_threadpool(_reject_declared_oversized_upload,
        content_length=request.headers.get("content-length"),
        container=container,
    )
    try:
        stored = await _store_audio_stream_with_gc_retry(
            container=container,
            filename=x_file_name,
            content_type=request.headers.get("content-type"),
            chunks=request.stream(),
        )
    except GenAudioAssetTooLargeError as err:
        raise HTTPException(status_code=413, detail=str(err)) from err
    except GenAudioAssetQuotaExceededError as err:
        raise HTTPException(status_code=413, detail=str(err)) from err
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err

    return GenAudioAssetUploadResponse(
        asset_id=stored.asset_id,
        original_name=stored.original_name,
        stored_name=stored.stored_name,
        content_type=stored.content_type,
        size_bytes=stored.size_bytes,
    )


@router.post("/samples", response_model=SampleUpload, status_code=201)
async def upload_sample(
    request: Request,
    x_file_name: str | None = Header(default=None, alias="X-File-Name"),
    container: AppContainer = Depends(get_container),
) -> SampleUpload:
    store = container.gen_asset_service
    with TemporaryDirectory(prefix="orchestron-sample-source-") as folder:
        path = Path(folder) / "upload"
        size = 0
        try:
            with path.open("wb") as source:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > store.max_audio_asset_bytes:
                        raise GenAudioAssetTooLargeError("Sample upload exceeds the audio asset size limit.")
                    await run_in_threadpool(source.write, chunk)
            canceled = Event()

            async def disconnect():
                # The full body has been consumed. Wait for the ASGI disconnect directly.
                # A polling cancellation scope can swallow Task.cancel() and poll forever.
                while not canceled.is_set():
                    if (await request.receive()).get("type") == "http.disconnect":
                        canceled.set()

            watcher = asyncio.create_task(disconnect())
            try:
                return await run_in_threadpool(decode_sample, path, unquote(x_file_name or ""), store, canceled=canceled,
                                               quota_retry=lambda: _run_asset_gc(container=container))
            finally:
                canceled.set()
                watcher.cancel()
                await asyncio.gather(watcher, return_exceptions=True)
        except (GenAudioAssetTooLargeError, GenAudioAssetQuotaExceededError) as err:
            raise HTTPException(status_code=413, detail=str(err)) from err
        except ValueError as err:
            raise HTTPException(status_code=400, detail=str(err)) from err


def _reject_declared_oversized_upload(*, content_length: str | None, container: AppContainer) -> None:
    if content_length is None:
        return
    try:
        declared_size = int(content_length)
    except ValueError:
        return
    try:
        container.gen_asset_service.assert_upload_can_fit_declared_size(declared_size)
    except GenAudioAssetTooLargeError as err:
        raise HTTPException(
            status_code=413,
            detail=str(err),
        ) from err
    except GenAudioAssetQuotaExceededError:
        _run_asset_gc(container=container)
        try:
            container.gen_asset_service.assert_upload_can_fit_declared_size(declared_size)
        except GenAudioAssetQuotaExceededError as err:
            raise HTTPException(status_code=413, detail=str(err)) from err


async def _store_audio_stream_with_gc_retry(
    *,
    container: AppContainer,
    filename: str | None,
    content_type: str | None,
    chunks,
):
    return await container.gen_asset_service.store_audio_stream(
        filename=filename,
        content_type=content_type,
        chunks=chunks,
        quota_retry=lambda: _run_asset_gc(container=container),
    )


def _run_asset_gc(*, container: AppContainer) -> None:
    with container.gen_asset_service.protect_references():
        referenced = collect_persisted_gen_audio_stored_names(
            patch_documents=container.patch_repository.list(),
            performance_documents=container.performance_repository.list(),
        )
        from backend.app.services.song_materials import pins
        referenced.update(pins(container.database))
        referenced.update(container.performance_repository.version_asset_names())
        recovery = container.app_state_repository.get("last")
        if recovery:
            referenced.update(collect_referenced_gen_audio_stored_names_from_payload(recovery.state))
        referenced.update(container.session_service.sample_stored_names())
        container.gen_asset_service.garbage_collect_unreferenced_assets(referenced_stored_names=referenced)
