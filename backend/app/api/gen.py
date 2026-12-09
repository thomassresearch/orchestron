from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

from backend.app.api.deps import get_container
from backend.app.core.container import AppContainer
from backend.app.models.patch import GenNodeConfig
from backend.app.services import gen_preview

router = APIRouter(tags=["GEN"])


class Verification(BaseModel):
    config: GenNodeConfig
    resolution: int = Field(default=1024, ge=1, le=2048)

    @field_validator("config", mode="before")
    @classmethod
    def structured_only(cls, value):
        # The patch loader accepts legacy strings. Verification must never silently
        # turn an expression into a default value or drop it from a numeric list.
        def validate(item):
            if isinstance(item, dict):
                for child in item.values():
                    validate(child)
            elif isinstance(item, list):
                for child in item:
                    validate(child)
            elif isinstance(item, str) and item.strip():
                raise ValueError("Expected numeric table parameters.")

        if isinstance(value, dict):
            for key, item in value.items():
                if key not in {"mode", "displayName"}:
                    validate(item)
        return value


def _preview(operation, *args):
    if not gen_preview._slots.acquire(blocking=False):
        raise HTTPException(429, "Preview busy")
    try:
        return operation(*args)
    except TimeoutError as exc:
        raise HTTPException(504, "Preview timed out") from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, "Asset unavailable") from exc
    except (ValueError, OSError) as exc:
        raise HTTPException(422, "Preview unavailable for these parameters") from exc
    finally:
        gen_preview._slots.release()


@router.post("/gen/verify")
def verify(body: Verification):
    return _preview(gen_preview.verify, body.config, body.resolution)


@router.get("/assets/gen-audio/{stored_name}/waveform")
def waveform(stored_name: str, channel: int = Query(0, ge=0, le=32), container: AppContainer = Depends(get_container)):
    try:
        path = container.gen_asset_service.resolve_audio_path(stored_name)
    except ValueError as exc:
        raise HTTPException(422, "Invalid asset") from exc
    return _preview(gen_preview.waveform, path, channel)
