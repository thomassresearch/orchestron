"""Read-only validation of the exact authored proposal; no session or library writes."""

from fastapi import HTTPException
from pydantic import ValidationError

from backend.app.models.export import ExportPerformanceInstrumentAssignment
from backend.app.models.performance import MasterRepairRequest
from backend.app.models.session import SessionInstrumentAssignment, SessionInstrumentValidationRequest


def validate_performance(container, body: dict) -> dict:
    try:
        if set(body) != {"config"}:
            raise ValueError("Expected only config; preparation is a separate runtime operation.")
        config = body["config"]
        container.performance_service._validate_config(config)
        config = MasterRepairRequest.model_validate(body).config
        config = container.performance_service.normalize_config(config)
        instruments = []
        for row in config.get("instruments", []):
            if isinstance(row, dict) and "audioGraph" in config:
                # An explicit graph supersedes the legacy fields in saved racks.
                row = {k: v for k, v in row.items() if k not in {"level", "effectRoutes", "effectSourceIds"}}
            binding = ExportPerformanceInstrumentAssignment.model_validate(row)
            instruments.append(SessionInstrumentAssignment.model_validate(binding, from_attributes=True))
        routing = {"instruments": [], "resolved_routes": []}
        if instruments:
            request = SessionInstrumentValidationRequest.model_validate(
                {
                    "instruments": instruments,
                    "sample_assets": config.get("sampleAssets", {}),
                    "audio_graph": config.get("audioGraph"),
                    "mixer": config.get("mixer", {}),
                }
            )
            routing = container.session_service._validate_session_instruments(request).model_dump(mode="json")
        elif config.get("audioGraph", {}).get("routes"):
            raise ValueError("Audio routes require rack instruments.")
        return {
            "valid": True,
            "config_version": config.get("version"),
            "engine_config": config.get("engineConfig"),
            "validation": {"authored": "passed", "routing": "passed", "preparation": "not_run"},
            "instrument_count": len(instruments),
            "resolved_route_count": len(routing["resolved_routes"]),
            **routing,
        }
    except (ValidationError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": "invalid_performance", "path": "config", "message": str(exc), "stateChanged": False},
        ) from exc
