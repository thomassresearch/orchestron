from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Mapping, Sequence

from sqlalchemy import desc, select, text, update

from backend.app.models.instrument_type import infer_instrument_type
from backend.app.models.patch import PatchDocument
from backend.app.services.persisted_json_limits import dump_compact_json
from backend.app.storage.db import PatchRecord
from backend.app.storage.repositories.contracts import DbSessionFactory, ensure_utc


class PatchRepository:
    def __init__(self, db_session_factory: DbSessionFactory) -> None:
        self._db_session_factory = db_session_factory

    def create(self, document: PatchDocument) -> PatchDocument:
        with self._db_session_factory() as db:
            record = PatchRecord(
                id=document.id,
                name=document.name,
                description=document.description,
                is_template=document.is_template,
                always_on=document.always_on,
                instrument_type=document.instrument_type,
                schema_version=document.schema_version,
                graph_json=dump_compact_json(document.graph.model_dump(mode="json")),
                created_at=document.created_at,
                updated_at=document.updated_at,
            )
            db.add(record)
        return document

    def get(self, patch_id: str) -> PatchDocument | None:
        with self._db_session_factory() as db:
            record = db.get(PatchRecord, patch_id)
            if not record:
                return None
            return self._to_document(record)

    def list(self) -> Sequence[PatchDocument]:
        with self._db_session_factory() as db:
            stmt = select(PatchRecord).order_by(desc(PatchRecord.updated_at))
            return [self._to_document(record) for record in db.scalars(stmt).all()]

    def catalog_changes(self, known: Mapping[str, datetime]) -> tuple[list[str], list[PatchDocument]]:
        """Read the ordered revision index and changed graphs in the same snapshot."""
        with self._db_session_factory() as db:
            if not db.in_transaction() and db.get_bind().dialect.name == "sqlite":
                db.execute(text("BEGIN"))
            query = select(PatchRecord.id, PatchRecord.updated_at).order_by(
                desc(PatchRecord.updated_at), PatchRecord.id
            )
            ids, changed = [], []
            for patch_id, revision in db.execute(query):
                ids.append(patch_id)
                if known.get(patch_id) != ensure_utc(revision):
                    changed.append(patch_id)
            documents = []
            # Leave headroom for the parameter limit in older SQLite builds.
            for start in range(0, len(changed), 500):
                rows = select(PatchRecord).where(PatchRecord.id.in_(changed[start:start + 500]))
                documents.extend(self._to_document(row) for row in db.scalars(rows))
            return ids, documents

    def update(
        self, patch_id: str, document: PatchDocument, *, expected_updated_at: datetime | None = None,
    ) -> PatchDocument | None:
        statement = update(PatchRecord).where(PatchRecord.id == patch_id)
        if expected_updated_at is not None:
            revision = ensure_utc(expected_updated_at).astimezone(timezone.utc)
            statement = statement.where(PatchRecord.updated_at == revision)
        with self._db_session_factory() as db:
            result = db.execute(statement.values(
                name=document.name, description=document.description, is_template=document.is_template,
                always_on=document.always_on, instrument_type=document.instrument_type,
                schema_version=document.schema_version,
                graph_json=dump_compact_json(document.graph.model_dump(mode="json")),
                updated_at=document.updated_at,
            ))
            return document if result.rowcount == 1 else None

    def delete(self, patch_id: str) -> bool:
        with self._db_session_factory() as db:
            record = db.get(PatchRecord, patch_id)
            if not record:
                return False
            db.delete(record)
        return True

    @staticmethod
    def _to_document(record: PatchRecord) -> PatchDocument:
        return PatchDocument(
            id=record.id,
            name=record.name,
            description=record.description,
            is_template=bool(record.is_template),
            always_on=bool(record.always_on),
            instrument_type=record.instrument_type or infer_instrument_type(
                record.name, record.description, bool(record.always_on)
            ),
            schema_version=record.schema_version,
            graph=json.loads(record.graph_json),
            created_at=ensure_utc(record.created_at),
            updated_at=ensure_utc(record.updated_at),
        )
