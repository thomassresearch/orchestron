"""Installation-local Singer takes. Collect only at cold start, before any draft or session leases."""

import json
import logging
import os
from pathlib import Path
from threading import RLock
from time import monotonic, time
from uuid import uuid4

from sqlalchemy import select

from backend.app.models.singer import digest, require, take_manifest
from backend.app.services.singer_client import stage
from backend.app.services.singer_preparation import Take
from backend.app.storage.db import AppStateRecord, PerformanceRecord, PerformanceVersionRecord, SongMaterialRecord


def selection(take, voice):
    profiles = voice if isinstance(voice, list) else [voice]
    m = take.metadata
    return dict(
        inputKey=take.key,
        digest=m["digest"],
        frames=m["frames"],
        anchor=m["anchor"],
        size=m["frames"] * 8,
        format="f32le-stereo-48000",
        credit=" · ".join(p["credit"] for p in profiles),
        recipe=dict(version=1, build=m["recipe"], profiles=[p["digest"] for p in profiles]),
    )


def references(value):
    if isinstance(value, list):
        for child in value:
            yield from references(child)
    elif isinstance(value, dict):
        if "inputKey" in value and "digest" in value:
            yield f"{value['inputKey']}-{value['digest']}"
        for child in value.values():
            yield from references(child)


class SingerAssets:
    """The manifest is the commit marker. A session always reads a private verified copy."""

    def __init__(self, settings):
        self.root = Path(settings.gen_audio_assets_dir) / "singer"
        self.limit = settings.gen_audio_assets_max_total_bytes
        self.count = settings.gen_audio_assets_max_count
        self.age = settings.gen_audio_asset_gc_min_age_seconds
        self.lock = RLock()

    def collect(self, database):
        if not self.root.is_dir():
            return
        try:
            live = set()
            with database.session() as db:
                for column in (
                    PerformanceRecord.config_json,
                    PerformanceVersionRecord.config_json,
                    AppStateRecord.state_json,
                    SongMaterialRecord.payload,
                ):
                    for payload in db.scalars(
                        select(column).where(column.contains("inputKey")).execution_options(yield_per=1)
                    ):
                        live.update(references(json.loads(payload)))
            cutoff = time() - self.age
            for path in self.root.iterdir():
                if path.stem not in live and path.is_file() and path.stat().st_mtime < cutoff:
                    path.unlink()
        except Exception:
            logging.getLogger(__name__).warning("Skipping Singer collection", exc_info=True)

    def profiles(self, selections):
        voices = {}
        for item in reversed(selections):
            if all(p in voices for p in item["recipe"]["profiles"]):
                continue
            path = self._path(item["inputKey"], item["digest"])
            if path.exists():
                try:
                    voice = self._read(path)["voice"]
                    profiles = voice if isinstance(voice, list) else [voice]
                    require([p["digest"] for p in profiles] == item["recipe"]["profiles"])
                    for p in profiles:
                        voices.setdefault(p["digest"], p)
                except (KeyError, TypeError, ValueError):
                    # A corrupt dormant take must not prevent repairing other words.
                    continue
        return list(voices.values())

    def _path(self, key, identity):
        return self.root / f"{digest(key)}-{digest(identity)}.json"

    @staticmethod
    def _read(path):
        try:
            require(path.stat().st_size < 512 * 1024)
            return json.loads(path.read_text())
        except (OSError, ValueError) as error:
            raise ValueError("Unreadable Singer take") from error

    def restore(self, key, folder, selected=None, *, identity=None):
        with self.lock:
            if selected or identity is not None:
                path = self._path(key, selected["digest"] if selected else identity)
            else:
                path = next(self.root.glob(digest(key) + "-*.json"), None)
                if path is None:
                    return None
            try:
                data = self._read(path)
                m = data["metadata"]
                require(path == self._path(key, m["digest"]) and data["key"] == key)
                item = selection(Take(path, key, m), data["voice"])
                require(not selected or item == selected, "Selected Singer manifest does not match")
                with path.with_suffix(".wav").open("rb") as source:
                    temp = stage(source, m, folder, monotonic() + 10)
                return Take(temp, key, m)
            except (KeyError, OSError, ValueError, TypeError) as error:
                if selected:
                    raise ValueError(
                        "Selected Singer take missing or corrupt. Choose a new take to render again."
                    ) from error
                return None

    def publish(self, take, voice):
        item = selection(take, voice)
        take_manifest(dict(version=1, selections=[item]))
        path = self._path(take.key, item["digest"])
        with self.lock:
            self.root.mkdir(parents=True, exist_ok=True)
            files = list(self.root.iterdir())
            payload = json.dumps(dict(key=take.key, metadata=take.metadata, voice=voice), allow_nan=False).encode()
            size = sum(f.stat().st_size for f in files if f.stem != path.stem)
            require(
                len(payload) < 512 * 1024
                and size + len(payload) + take.path.stat().st_size <= self.limit
                and (path.exists() or sum(f.suffix == ".json" for f in files) < self.count),
                "Singer storage full",
            )
            with take.path.open("rb") as source:
                audio = stage(source, take.metadata, self.root, monotonic() + 10)
            temp = self.root / (uuid4().hex + ".part")
            try:
                temp.write_bytes(payload)
                os.replace(audio, path.with_suffix(".wav"))
                os.replace(temp, path)
            finally:
                temp.unlink(missing_ok=True)
                audio.unlink(missing_ok=True)
        return item
