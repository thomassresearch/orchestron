"""Manage project directories alongside the volume's SQLite catalog."""

import os
import unicodedata
from pathlib import Path
from typing import Annotated

from fastapi import HTTPException
from pydantic import AfterValidator
from sqlalchemy import event, text
from sqlalchemy.orm import Session


FOLDER_DB = "Orchestron.projects.sqlite3"
WORKING_COLUMNS = "id, name, description, config_json, created_at, updated_at"
VERSION_COLUMNS = "id, performance_id, parent_id, label, name, description, config_json, asset_names_json, created_at"


def validate_folder(value: str) -> str:
    if not value:
        return ""
    parts = value.split("/")
    if len(value.encode()) > 512 or len(parts) > 12 or any(
        not part or part != part.strip() or part.startswith(".") or part.endswith(".")
        or part.casefold() == FOLDER_DB.casefold() or len(part.encode()) > 100 or any(c in '\\:*?"<>|' or ord(c) < 32 for c in part)
        for part in parts
    ):
        raise ValueError("Use a relative project folder, for example Live/November.")
    return unicodedata.normalize("NFC", value)


FolderPath = Annotated[str, AfterValidator(validate_folder)]


def folder_directory(root: Path, folder: str, *, create: bool = False) -> Path:
    path = root
    for part in ["", *filter(None, folder.split("/"))]:
        path = path / part
        if path.is_symlink():
            raise HTTPException(422, "Project folders cannot be symbolic links.")
        if create:
            path.mkdir(exist_ok=True)
        if not path.is_dir():
            raise HTTPException(404, "Project folder does not exist.")
        # On case-insensitive filesystems keep a single spelling for the catalog.
        if part and not any(unicodedata.normalize("NFC", p.name) == part for p in path.parent.iterdir()):
            raise HTTPException(409, "A project folder with different capitalization already exists.")
    return path


def list_folders(root: Path) -> list[str]:
    if not root.exists():
        return [""]
    folder_directory(root, "")
    folders = []
    for path, dirs, _ in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith(".") and not (Path(path) / d).is_symlink()]
        relative = Path(path).relative_to(root)
        try:
            folders.append(validate_folder(relative.as_posix() if relative.parts else ""))
        except ValueError:
            dirs.clear()
    return sorted(folders)


def _detach_folder_databases(connection, record):
    # ATTACH lasts for the pooled connection, including after a transaction rolls back.
    if connection is not None:
        for alias in record.info.pop("project_attachments", {}).values():
            connection.execute(f"DETACH DATABASE {alias}")


def configure_project_volume(engine):
    path = engine.url.database
    if not path or path == ":memory:":
        return None
    event.listen(engine, "checkin", _detach_folder_databases)
    return Path(path).resolve().parent / "projects"


def attach_folder(db: Session, folder: str) -> str:
    root = db.info.get("project_root")
    if root is None:
        raise HTTPException(422, "Project folders require a database on a volume.")
    directory = folder_directory(root, folder)
    filename = directory / FOLDER_DB
    if filename.is_symlink():
        raise HTTPException(422, "Invalid project folder database.")
    connection = db.connection()
    attached = connection.info.setdefault("project_attachments", {})
    if folder in attached:
        return attached[folder]
    alias = f"project_folder_{len(attached)}"
    connection.execute(text(f"ATTACH DATABASE :path AS {alias}"), {"path": str(filename)})
    attached[folder] = alias
    if connection.exec_driver_sql(
        f"SELECT 1 FROM {alias}.sqlite_master WHERE type='table' AND name='performances'"
    ).scalar():
        return alias
    # A newly created (or recovered) folder database starts with every member of this folder.
    members = "SELECT id FROM main.performances WHERE folder = :folder"
    for table, columns, condition in (
        ("performances", WORKING_COLUMNS, "folder = :folder"),
        ("performance_versions", VERSION_COLUMNS, f"performance_id IN ({members})"),
    ):
        connection.execute(text(
            f"CREATE TABLE {alias}.{table} AS SELECT {columns} FROM main.{table} WHERE {condition}"
        ), {"folder": folder})
        connection.exec_driver_sql(f"CREATE UNIQUE INDEX IF NOT EXISTS {alias}.{table}_id ON {table}(id)")
    connection.exec_driver_sql(
        f"CREATE INDEX IF NOT EXISTS {alias}.version_owner ON performance_versions(performance_id)"
    )
    return alias


def store_project(db: Session, project_id: str, folder: str, *, previous: str = "", version_id: str | None = None):
    """Update folder contents in the same SQLite transaction as the volume catalog."""
    db.flush()
    params = {"id": project_id, "version": version_id}
    if previous and previous != folder:
        old = attach_folder(db, previous)
        db.execute(text(f"DELETE FROM {old}.performance_versions WHERE performance_id = :id"), params)
        db.execute(text(f"DELETE FROM {old}.performances WHERE id = :id"), params)
    if not folder:
        return
    dest = attach_folder(db, folder)
    if previous != folder or version_id is None:
        db.execute(text(f"INSERT OR REPLACE INTO {dest}.performances ({WORKING_COLUMNS}) "
                        f"SELECT {WORKING_COLUMNS} FROM main.performances WHERE id = :id"), params)
    if previous != folder or version_id:
        where = "performance_id = :id" if previous != folder else "id = :version"
        db.execute(text(f"INSERT OR REPLACE INTO {dest}.performance_versions ({VERSION_COLUMNS}) "
                        f"SELECT {VERSION_COLUMNS} FROM main.performance_versions WHERE {where}"), params)
