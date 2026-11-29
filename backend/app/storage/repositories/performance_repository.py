from __future__ import annotations

import json
from typing import Sequence

from sqlalchemy import delete, desc, select, text, update

from backend.app.models.performance import PerformanceDocument, PerformanceListItem
from backend.app.services.persisted_json_limits import dump_compact_json
from backend.app.storage.project_folders import store_project
from backend.app.storage.db import PerformanceRecord, PerformanceVersionRecord
from backend.app.storage.repositories.contracts import DbSessionFactory, ensure_utc


class PerformanceRepository:
    def __init__(self, db_session_factory: DbSessionFactory) -> None:
        self._db_session_factory = db_session_factory

    def create(self, document: PerformanceDocument) -> PerformanceDocument:
        with self._db_session_factory() as db:
            record = PerformanceRecord(
                id=document.id,
                folder=document.folder,
                name=document.name,
                description=document.description,
                config_json=dump_compact_json(document.config),
                created_at=document.created_at,
                updated_at=document.updated_at,
            )
            db.add(record)
            store_project(db, document.id, document.folder)
        return document

    def get(self, performance_id: str) -> PerformanceDocument | None:
        with self._db_session_factory() as db:
            record = db.get(PerformanceRecord, performance_id)
            if not record:
                return None
            return self._to_document(record)

    def list_items(self, folder: str | None = None) -> list[PerformanceListItem]:
        with self._db_session_factory() as db:
            stmt = select(PerformanceRecord.id, PerformanceRecord.name, PerformanceRecord.folder,
                PerformanceRecord.description, PerformanceRecord.updated_at)
            if folder is not None:
                stmt = stmt.where(PerformanceRecord.folder == folder)
            rows = db.execute(stmt.order_by(desc(PerformanceRecord.updated_at)))
            return [PerformanceListItem(id=row.id, name=row.name, folder=row.folder, description=row.description,
                updated_at=ensure_utc(row.updated_at)) for row in rows]

    def list(self) -> Sequence[PerformanceDocument]:
        with self._db_session_factory() as db:
            stmt = select(PerformanceRecord).order_by(desc(PerformanceRecord.updated_at))
            return [self._to_document(record) for record in db.scalars(stmt).all()]

    def update(self, performance_id: str, document: PerformanceDocument, *, folder: str | None = None) -> PerformanceDocument | None:
        with self._db_session_factory() as db:
            self._lock_writes(db)
            record = db.get(PerformanceRecord, performance_id)
            if not record:
                return None

            previous = record.folder
            if folder is not None:
                record.folder = folder
            record.name = document.name
            record.description = document.description
            record.config_json = dump_compact_json(document.config)
            record.updated_at = document.updated_at
            store_project(db, performance_id, record.folder, previous=previous)
            return self._to_document(record)

    def delete(self, performance_id: str) -> bool:
        with self._db_session_factory() as db:
            self._lock_writes(db)
            record = db.get(PerformanceRecord, performance_id)
            if not record:
                return False
            db.execute(delete(PerformanceVersionRecord).where(PerformanceVersionRecord.performance_id == performance_id))
            store_project(db, performance_id, "", previous=record.folder)
            db.delete(record)
        return True

    def version_asset_names(self) -> set[str]:
        names = set()
        with self._db_session_factory() as db:
            for encoded in db.scalars(select(PerformanceVersionRecord.asset_names_json)):
                names.update(json.loads(encoded))
        return names

    def update_if_current(self, performance_id: str, document: PerformanceDocument, expected_updated_at, *, folder: str | None = None) -> bool:
        """Compare and replace in one SQL statement, including across worker processes."""
        with self._db_session_factory() as db:
            self._lock_writes(db)
            previous = db.scalar(select(PerformanceRecord.folder).where(PerformanceRecord.id == performance_id))
            if previous is None:
                return False
            document.folder = folder if folder is not None else previous
            result = db.execute(update(PerformanceRecord).where(
                PerformanceRecord.id == performance_id,
                PerformanceRecord.updated_at == expected_updated_at,
            ).values(folder=document.folder, name=document.name, description=document.description,
                     config_json=dump_compact_json(document.config), updated_at=document.updated_at))
            if result.rowcount == 1:
                store_project(db, performance_id, document.folder, previous=previous)
                return True
            return False

    @staticmethod
    def _lock_writes(db):
        if not db.connection().connection.driver_connection.in_transaction:
            db.execute(text("BEGIN IMMEDIATE"))

    @staticmethod
    def _to_document(record: PerformanceRecord) -> PerformanceDocument:
        return PerformanceDocument(
            id=record.id,
            folder=record.folder,
            name=record.name,
            description=record.description,
            config=json.loads(record.config_json),
            created_at=ensure_utc(record.created_at),
            updated_at=ensure_utc(record.updated_at),
        )
