"""DX7 file conversion and the shared, revisioned cartridge library."""
from datetime import datetime
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from backend.app.api.deps import get_container
from backend.app.core.container import AppContainer
from backend.app.models.dx7 import Dx7Cartridge, node_voice, write_sysex
from backend.app.storage.db import Dx7BankRecord as Bank, utcnow

router = APIRouter(prefix="/opcodes/fm_dx7", tags=["opcodes"])


class DumpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    voices: list[Annotated[str, StringConstraints(min_length=208, max_length=208)]] = Field(min_length=1, max_length=32)
    channel: int = Field(default=0, ge=0, le=15, strict=True)


@router.post("/sysex", response_class=Response)
def export_dump(body: DumpRequest):
    try:
        raw = write_sysex([node_voice({"voice": voice}) for voice in body.voices], channel=body.channel)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return Response(raw, media_type="application/octet-stream")


class LibraryBank(Dx7Cartridge):
    @field_validator("name")
    @classmethod
    def trim_name(cls, name: str) -> str:
        if not name.strip():
            raise ValueError("Name required.")
        return name.strip()


class BankInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    revision: int
    created_at: datetime
    updated_at: datetime


class BankDocument(BankInfo):
    data: str


@router.get("/banks")
def list_banks(container: AppContainer = Depends(get_container)) -> list[BankInfo]:
    with container.database.session() as db:
        rows = db.execute(select(Bank.id, Bank.name, Bank.revision, Bank.created_at, Bank.updated_at).order_by(Bank.name_key))
        return [BankInfo.model_validate(row) for row in rows]


@router.get("/banks/{bank_id}")
def get_bank(bank_id: str, container: AppContainer = Depends(get_container)) -> BankDocument:
    with container.database.session() as db:
        row = db.get(Bank, bank_id)
        if row is None:
            raise HTTPException(404, "DX7 bank not found.")
        return BankDocument.model_validate(row)


def _save(container: AppContainer, body: LibraryBank, bank_id: str, revision: int | None) -> BankDocument:
    now = utcnow()
    fields = dict(name=body.name, name_key=body.name.casefold(), data=body.data, updated_at=now)
    try:
        with container.database.session() as db:
            if revision is None:
                db.add(Bank(id=bank_id, created_at=now, revision=1, **fields))
                db.flush()
            else:
                result = db.execute(update(Bank).where(Bank.id == bank_id, Bank.revision == revision)
                                    .values(**fields, revision=revision + 1))
                if not result.rowcount:
                    raise HTTPException(409, "DX7 bank changed or was deleted. Reload the library.")
            return BankDocument.model_validate(db.get(Bank, bank_id))
    except IntegrityError as exc:
        raise HTTPException(409, "A DX7 bank with that name already exists.") from exc


@router.post("/banks", status_code=201)
def create_bank(body: LibraryBank, container: AppContainer = Depends(get_container)) -> BankDocument:
    return _save(container, body, uuid4().hex, None)


@router.put("/banks/{bank_id}")
def update_bank(bank_id: str, body: LibraryBank, revision: int = Query(ge=1),
                container: AppContainer = Depends(get_container)) -> BankDocument:
    return _save(container, body, bank_id, revision)


@router.delete("/banks/{bank_id}", status_code=204)
def delete_bank(bank_id: str, revision: int = Query(ge=1), container: AppContainer = Depends(get_container)):
    with container.database.session() as db:
        result = db.execute(delete(Bank).where(Bank.id == bank_id, Bank.revision == revision))
        if not result.rowcount:
            raise HTTPException(409, "DX7 bank changed or was deleted. Reload the library.")
    return Response(status_code=204)
