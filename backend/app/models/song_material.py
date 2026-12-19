"""A clip section plus the authored device settings needed to reproduce it."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from backend.app.models.clip_validation import SOURCE_KEYS, latest_document_version, validate_authored_clips
from backend.app.models.sample_player import validate_authored_samples

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]


class Metadata(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name
    notes: str = Field(default="", max_length=4096)
    tags: list[Name] = Field(default_factory=list, max_length=32)


class Capture(Metadata):
    operationId: UUID
    version: Literal[1]
    source: str = Field(max_length=256)
    patterns: bool = False
    meter: tuple[int, int] = (4, 4)
    patchRevisions: dict[str, datetime] = Field(default_factory=dict, max_length=64)
    checkpoint: str | None = None
    bpm: float = Field(gt=0, le=1000)
    content: dict
    devices: list[dict] = Field(min_length=1, max_length=128)
    racks: list[dict] = Field(max_length=64)
    singerTakes: dict | None = Field(default=None, exclude_if=lambda value: value is None)
    sampleAssets: dict = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list, max_length=128)


class Resolve(BaseModel):
    revision: int
    requested: list[str] = Field(default_factory=list, max_length=64, alias="register")


def validate_fragment(request: Capture):
    """Reuse the performance reader for window bounds, nested references and payloads."""
    content = request.content
    lanes = []
    model = {"version": content["version"], "revision": 0, "end": content["length"], "lanes": lanes}
    if "clipGroups" in content:
        model["clipGroups"] = content["clipGroups"]
    sequencer = {"clipArrangement": model}
    bindings = [item["binding"] for rack in request.racks for item in rack["bindings"]]
    from backend.app.models.audio import AudioGraph, MixerState

    for rack in request.racks:
        ids = {row["binding"]["id"] for row in rack["bindings"]}
        if rack["ownerId"] not in ids or set(rack.get("insertOwners", {})) != ids - {rack["ownerId"]}:
            raise ValueError("Invalid insert ownership")
        graph = AudioGraph(
            routes=[row["route"] for row in rack.get("routes", [])], insertOwners=rack.get("insertOwners", {})
        )
        if any(owner != rack["ownerId"] for owner in graph.insert_owners.values()):
            raise ValueError("External insert owner")
        if any(r.source_id not in ids or r.target_id not in ids | {"$master", "$output"} for r in graph.routes):
            raise ValueError("External route")
        MixerState.model_validate(rack.get("mixer", {}))
    if request.patterns and bindings:
        raise ValueError("Unexpected instruments")
    for item, source in zip(request.devices, content["lanes"], strict=True):
        lane = {
            "id": source["id"],
            "source": source["source"],
            "definitions": source["definitions"],
            "clips": source["clips"],
            "cycleTicks": None,
        }
        if source.get("profiles"):
            lane["transposeProfiles"] = source["profiles"]
        lanes.append(lane)
        sequencer.setdefault(SOURCE_KEYS[lane["source"]], []).append(item["device"])
    doc = {
        "version": latest_document_version(False),
        "sequencer": sequencer,
        "instruments": bindings,
        "sampleAssets": request.sampleAssets,
    }
    if request.singerTakes is not None:
        if request.patterns:
            raise ValueError("Music-only material cannot carry Singer takes.")
        doc["singerTakes"] = request.singerTakes
    validate_authored_clips(doc)
    if validate_authored_samples(doc)["sampleAssets"] != request.sampleAssets:
        raise ValueError("Unexpected sample references")
