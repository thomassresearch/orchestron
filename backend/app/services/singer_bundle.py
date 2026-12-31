"""Portable takes. References are musical keys, never rack IDs or filesystem paths."""

import json
from pathlib import Path
import zipfile
from contextlib import contextmanager
from tempfile import TemporaryDirectory
from time import monotonic

from fastapi import HTTPException

from backend.app.models.singer import digest, items, number, obj, require, take_manifest, text
from backend.app.services.singer_assets import selection
from backend.app.services.singer_client import MAX_FRAMES, stage, validate_alignment
from backend.app.services.singer_preparation import Take

INDEX = "singer/index.json"
PROFILE = "bankId version adapterRevision digest lexicon recipe languages controls credit"
META = "digest wavDigest frames anchor recipe alignment members"


def collect(value, *, editable=False):
    """Include dormant and reversible state. Only mutate private export copies."""
    result = {}

    def visit(node):
        if isinstance(node, dict):
            if node.get("singerTakes") is not None:
                for take in take_manifest(node["singerTakes"])["selections"]:
                    key = take["inputKey"] + "-" + take["digest"]
                    require(result.setdefault(key, take) == take, "Conflicting Singer references")
                if editable:
                    del node["singerTakes"]
            for child in node.values():
                visit(child)
        elif isinstance(node, list):
            for child in node:
                visit(child)

    visit(value)
    return {} if editable else result


def _portable(record):
    profiles = record["voice"]
    if not isinstance(profiles, list):
        profiles = [profiles]
    return dict(
        key=record["key"],
        voice=[{k: p[k] for k in (PROFILE + " terms").split() if k in p} for p in profiles],
        metadata={k: record["metadata"][k] for k in (META + " neural alignments").split() if k in record["metadata"]},
    )


def _validate(record, ref):
    obj(record, "voice metadata key")
    meta = obj(record["metadata"], META, "neural alignments")
    digest(meta["wavDigest"])
    number(meta["frames"], 1, MAX_FRAMES, True)
    number(meta["anchor"], 0, meta["frames"] - 1, True)
    number(meta["members"], 1, 32, True)
    if "neural" in meta:
        number(meta["neural"], 1, meta["members"], True)
    validate_alignment(meta["alignment"], ref["frames"])
    profiles = items(record["voice"], 4, 1)
    if "alignments" in meta:
        for rows in items(meta["alignments"], len(profiles), len(profiles)):
            validate_alignment(rows, ref["frames"])
        require(meta["alignment"] == meta["alignments"][0])
    for profile in profiles:
        obj(profile, PROFILE, "terms")
        for key in ("bankId", "version", "adapterRevision", "credit", "recipe"):
            text(profile[key], 1024)
        digest(profile["lexicon"])
        require(isinstance(profile["languages"], dict) and profile["languages"].keys() <= {"en", "de"})
        for alphabet in profile["languages"].values():
            text(alphabet)
        for control in items(profile["controls"], 32):
            text(control)
        if "terms" in profile:
            require(text(profile["terms"], 1024).startswith("https://"))
        require(profile["recipe"] == meta["recipe"])
    require(selection(Take(Path(), record["key"], meta), profiles) == ref, "Mismatched Singer take metadata")


def audio_names(refs):
    return {f"singer/{r['digest']}.wav": r["size"] + 44 for r in refs.values()}


def write(archive, container, refs, reserve):
    if not refs:
        return
    assets = container.session_service.singer_assets
    names = audio_names(refs)
    for size in names.values():
        reserve(size)
    limit = container.settings.bundle_import_json_max_bytes
    records = {}
    with assets.lock, TemporaryDirectory() as folder:
        size = 0
        for key, ref in refs.items():
            path = assets._path(ref["inputKey"], ref["digest"])
            try:
                record = _portable(assets._read(path))
                _validate(record, ref)
            except (ValueError, KeyError, TypeError, AttributeError) as exc:
                raise ValueError(
                    "Missing or damaged Singer take. Prepare vocals again or choose editable-only transfer."
                ) from exc
            size += len(json.dumps(record))
            if size > limit:
                raise HTTPException(413, "Singer index too large. Choose editable-only transfer.")
            records[key] = record
        index = json.dumps(dict(version=1, takes=records), allow_nan=False).encode()
        if (
            len(index) > limit
            or len(archive.filelist) + 1 + len(names) > container.settings.bundle_import_zip_max_members
        ):
            raise HTTPException(413, "Singer bundle exceeds import limits. Choose editable-only transfer.")
        reserve(len(index))
        archive.writestr(INDEX, index)
        for ref in refs.values():
            take = assets.restore(ref["inputKey"], folder, ref)
            name = f"singer/{ref['digest']}.wav"
            if names.pop(name, None):
                archive.write(take.path, name)
            take.path.unlink()


def verify(container, data):
    with TemporaryDirectory() as folder:
        for ref in collect(data).values():
            container.session_service.singer_assets.restore(ref["inputKey"], folder, ref).path.unlink()


@contextmanager
def ingest(archive, members, container, refs, preview):
    names = audio_names(refs)
    actual = {path for path in members if path.startswith("singer/")}
    require(actual == (set(names) | {INDEX} if refs else set()), "Missing or unexpected Singer assets")
    if not refs:
        yield
        return
    assets = container.session_service.singer_assets
    if members[INDEX].file_size > container.settings.bundle_import_json_max_bytes:
        raise HTTPException(413, "Singer index exceeds JSON limit")
    with TemporaryDirectory() as folder, assets.lock:
        pending = []
        try:
            data = obj(json.loads(archive.read(members[INDEX])), "version takes")["takes"]
            require(isinstance(data, dict) and data.keys() == refs.keys(), "Unresolved Singer references")
            files = list(assets.root.glob("*"))
            size = sum(p.stat().st_size for p in files)
            count = sum(p.suffix == ".json" for p in files)
            for key, ref in refs.items():
                record = data[key]
                _validate(record, ref)
                path = assets._path(record["key"], ref["digest"])
                if not path.exists():
                    length = len(json.dumps(record).encode())
                    size += length + ref["size"] + 44
                    count += 1
                    if length >= 512 * 1024 or size > assets.limit or count > assets.count:
                        raise HTTPException(413, "Insufficient Singer storage. Choose editable-only transfer.")
            staged = {}
            for key, ref in refs.items():
                record = data[key]
                meta = record["metadata"]
                name = f"singer/{ref['digest']}.wav"
                require(members[name].file_size == names[name])
                if name not in staged:
                    with archive.open(members[name]) as source:
                        staged[name] = stage(source, meta, folder, monotonic() + 30), meta["wavDigest"]
                audio, checksum = staged[name]
                require(meta["wavDigest"] == checksum)
                path = assets._path(record["key"], ref["digest"])
                if path.exists():
                    assets.restore(record["key"], folder, ref).path.unlink()
                    require(_portable(assets._read(path)) == record, "Conflicting local Singer metadata")
                else:
                    pending.append((path, Take(audio, record["key"], meta), record["voice"]))
        except (KeyError, TypeError, ValueError, AttributeError, RuntimeError, zipfile.BadZipFile) as exc:
            raise ValueError("Invalid Singer metadata or corrupt audio") from exc
        created = []
        try:
            if not preview:
                for path, take, voice in pending:
                    assets.publish(take, voice)
                    created.append(path)
            yield
        except BaseException:
            for path in created:
                path.unlink(missing_ok=True)
                path.with_suffix(".wav").unlink(missing_ok=True)
            raise
