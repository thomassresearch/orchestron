"""Library identity and retained assets for cross-performance transfers."""

import json
from hashlib import sha256

from sqlalchemy import select

from backend.app.services.performance_versions import patch_definition, restore_version_patch
from backend.app.storage.db import PatchRecord, SongMaterialRecord


def sound_key(definition):
    graph = definition["graph"]
    nodes = [{k: v for k, v in node.items() if k != "position"} for node in graph.get("nodes", [])]
    canonical = json.dumps(
        [definition["instrumentType"], definition["alwaysOn"], definition["schema_version"], {**graph, "nodes": nodes}],
        sort_keys=True,
        separators=(",", ":"),
    )
    return sha256(canonical.encode()).digest()


def pins(database):
    with database.session() as db:
        return {name for raw in db.scalars(select(SongMaterialRecord.assets)) for name in json.loads(raw)}


def resolve_definitions(db, definitions, requested):
    """Index digests only. Identical definitions share one historical library copy."""
    if not definitions:
        return {}
    library = {}
    for patch in db.scalars(
        select(PatchRecord).where(PatchRecord.is_template.is_(False)).execution_options(yield_per=32)
    ):
        library.setdefault(sound_key(patch_definition(patch)), []).append(patch.id)
    for definition in definitions:
        digest = sound_key(definition)
        if digest not in library and definition["sourcePatchId"] in requested:
            library[digest] = [restore_version_patch(db, definition)]
    db.commit()
    return {
        d["sourcePatchId"]: sorted(
            library.get(sound_key(d), []), key=lambda identity: (identity != d["sourcePatchId"], identity)
        )
        for d in definitions
    }
