from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, Index, Integer, String, Text, create_engine, inspect, select, text, update
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


from backend.app.models.version_label import unique_legacy_labels, version_label_key
from backend.app.storage.project_folders import configure_project_volume, store_project
from backend.app.models.instrument_type import infer_instrument_type


class Base(DeclarativeBase):
    pass


class Dx7BankRecord(Base):
    __tablename__ = "dx7_banks"

    id = Column(String(64), primary_key=True)
    name = Column(String(255), nullable=False)
    name_key = Column(String, nullable=False, unique=True)
    data = Column(Text, nullable=False)
    revision = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False)


class SongMaterialRecord(Base):
    __tablename__ = "song_materials"

    id = Column(String(64), primary_key=True)
    revision = Column(Integer, nullable=False)
    updated = Column(DateTime(timezone=True), nullable=False)
    digest = Column(String(64), nullable=False)
    summary = Column(Text, nullable=False)
    payload = Column(Text, nullable=False)
    assets = Column(Text, nullable=False)


class PatchRecord(Base):
    __tablename__ = "patches"

    id = Column(String(64), primary_key=True)
    name = Column(String(128), nullable=False)
    description = Column(Text, nullable=False, default="")
    is_template = Column(Boolean, nullable=False, default=False)
    always_on = Column(Boolean, nullable=False, default=False)
    instrument_type = Column(String(32), nullable=False, default="melody")
    schema_version = Column(Integer, nullable=False, default=1)
    graph_json = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False)


class PerformanceRecord(Base):
    __tablename__ = "performances"

    id = Column(String(64), primary_key=True)
    name = Column(String(128), nullable=False)
    folder = Column(String(512), nullable=False, default="", server_default="")
    description = Column(Text, nullable=False, default="")
    config_json = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False)


class PerformanceVersionRecord(Base):
    __tablename__ = "performance_versions"
    __table_args__ = (Index("uq_version_project_label", "performance_id", "label_key", unique=True),)

    id = Column(String(64), primary_key=True)
    performance_id = Column(String(64), nullable=False, index=True)
    parent_id = Column(String(64), nullable=True)
    label = Column(String(128), nullable=False)
    label_key = Column(String, nullable=False)
    name = Column(String(128), nullable=False)
    description = Column(Text, nullable=False)
    config_json = Column(Text, nullable=False)
    asset_names_json = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False)


class AppStateRecord(Base):
    __tablename__ = "app_state"

    id = Column(String(64), primary_key=True)
    state_json = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False)


class Database:
    def __init__(self, database_url: str) -> None:
        self.engine = create_engine(database_url, future=True, connect_args={"check_same_thread": False})
        self.project_root = configure_project_volume(self.engine)
        self.session_factory = sessionmaker(bind=self.engine, autoflush=False, autocommit=False, class_=Session,
                                            info={"project_root": self.project_root})

    def create_all(self) -> None:
        Base.metadata.create_all(self.engine)
        if "folder" not in {column["name"] for column in inspect(self.engine).get_columns("performances")}:
            with self.engine.begin() as connection:
                connection.exec_driver_sql("ALTER TABLE performances ADD COLUMN folder VARCHAR(512) NOT NULL DEFAULT ''")
        self._ensure_version_label_keys()
        self._ensure_patch_template_column()
        self._ensure_patch_always_on_column()
        self._ensure_patch_instrument_type_column()

    def _ensure_version_label_keys(self) -> None:
        version = PerformanceVersionRecord
        with self.session() as db:
            db.execute(text("BEGIN IMMEDIATE"))
            schema = inspect(db.connection())
            if any(index["name"] == "uq_version_project_label" for index in schema.get_indexes(version.__tablename__)):
                return
            if "label_key" not in {c["name"] for c in schema.get_columns(version.__tablename__)}:
                db.execute(text("ALTER TABLE performance_versions ADD COLUMN label_key TEXT NOT NULL DEFAULT ''"))
            projects = list(db.scalars(select(version.performance_id).where(version.label_key == "").distinct()))

        # Commit per project so only one volume subfolder needs to be attached at a time.
        for project in projects:
            with self.session() as db:
                db.execute(text("BEGIN IMMEDIATE"))
                rows = db.execute(select(version.id, version.label, version.label_key)
                                  .where(version.performance_id == project).order_by(version.created_at, version.id)).all()
                folder = db.scalar(select(PerformanceRecord.folder).where(PerformanceRecord.id == project))
                for row, label in zip(rows, unique_legacy_labels(row.label for row in rows)):
                    if row.label != label or row.label_key != version_label_key(label):
                        db.execute(update(version).where(version.id == row.id).values(label=label, label_key=version_label_key(label)))
                    if folder and row.label != label:
                        store_project(db, project, folder, previous=folder, version_id=row.id)
        with self.engine.begin() as connection:
            connection.exec_driver_sql("CREATE UNIQUE INDEX IF NOT EXISTS uq_version_project_label "
                                       "ON performance_versions(performance_id, label_key)")

    def _ensure_patch_template_column(self) -> None:
        self._ensure_patch_boolean_column("is_template")

    def _ensure_patch_always_on_column(self) -> None:
        self._ensure_patch_boolean_column("always_on")

    def _ensure_patch_boolean_column(self, column_name: str) -> None:
        inspector = inspect(self.engine)
        if "patches" not in inspector.get_table_names():
            return
        column_names = {column["name"] for column in inspector.get_columns("patches")}
        if column_name in column_names:
            return
        with self.engine.begin() as connection:
            connection.exec_driver_sql(f"ALTER TABLE patches ADD COLUMN {column_name} BOOLEAN NOT NULL DEFAULT 0")

    def _ensure_patch_instrument_type_column(self) -> None:
        column_names = {column["name"] for column in inspect(self.engine).get_columns("patches")}
        with self.engine.begin() as connection:
            if "instrument_type" not in column_names:
                connection.exec_driver_sql(
                    "ALTER TABLE patches ADD COLUMN instrument_type VARCHAR(32) NOT NULL DEFAULT ''"
                )
            # Empty is a migration sentinel so an interrupted backfill can resume.
            rows = connection.execute(text(
                "SELECT id, name, description, always_on FROM patches "
                "WHERE instrument_type IS NULL OR instrument_type = ''"
            )).mappings().all()
            for row in rows:
                connection.execute(
                    text("UPDATE patches SET instrument_type = :instrument_type WHERE id = :id"),
                    {"id": row["id"], "instrument_type": infer_instrument_type(
                        row["name"], row["description"], bool(row["always_on"])
                    )},
                )

    @contextmanager
    def session(self) -> Session:
        db = self.session_factory()
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)
