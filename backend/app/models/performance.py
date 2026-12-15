from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from pydantic import BaseModel, Field, JsonValue, field_validator


from backend.app.storage.project_folders import FolderPath
from backend.app.models.version_label import VersionLabel
from backend.app.models.patch import normalize_project_engine
from backend.app.models.score_validation import validate_authored_scores
from backend.app.models.sample_player import validate_authored_samples
from backend.app.models.clip_validation import validate_authored_clips


class ProjectFolderRequest(BaseModel):
    folder: FolderPath


class PerformanceBase(BaseModel):
    folder: FolderPath = ""
    name: str = Field(min_length=1, max_length=128)
    description: str = Field(default="", max_length=2_048)
    config: dict[str, JsonValue]


    @field_validator("config")
    @classmethod
    def validate_scores(cls, value):
        return validate_authored_samples(validate_authored_clips(validate_authored_scores(normalize_project_engine(value))))


class PerformanceCreateRequest(PerformanceBase):
    pass


class PerformanceUpdateRequest(BaseModel):
    folder: FolderPath | None = None
    name: str | None = Field(default=None, min_length=1, max_length=128)
    description: str | None = Field(default=None, max_length=2_048)
    config: dict[str, JsonValue] | None = None
    expected_updated_at: datetime | None = None


    @field_validator("config")
    @classmethod
    def validate_scores(cls, value):
        return validate_authored_samples(validate_authored_clips(validate_authored_scores(normalize_project_engine(value))))


class MasterRepairRequest(BaseModel):
    config: dict[str, JsonValue]


    @field_validator("config")
    @classmethod
    def validate_scores(cls, value):
        return validate_authored_samples(validate_authored_clips(validate_authored_scores(normalize_project_engine(value))))


class PerformanceResponse(PerformanceBase):
    id: str
    created_at: datetime
    updated_at: datetime


class PerformanceListItem(BaseModel):
    folder: FolderPath = ""
    id: str
    name: str
    description: str
    updated_at: datetime


class PerformanceDocument(PerformanceBase):
    id: str = Field(default_factory=lambda: str(uuid4()))
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class VersionCreateRequest(PerformanceCreateRequest):
    performance_id: str | None = Field(default=None, min_length=1, max_length=64)
    parent_id: str | None = Field(default=None, min_length=1, max_length=64)
    label: VersionLabel


class VersionRenameRequest(BaseModel):
    label: VersionLabel


class VersionSummary(BaseModel):
    id: str
    performance_id: str
    parent_id: str | None
    label: str
    created_at: datetime


class VersionDeleteResult(BaseModel):
    removed: list[str]
    parent: str | None
    previous_updated_at: datetime
    updated_at: datetime
