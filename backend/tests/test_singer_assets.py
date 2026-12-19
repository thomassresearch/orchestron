"""The storage tests use a deterministic float WAV, never a downloaded voice."""

import hashlib
import json
import struct
from concurrent.futures import Future
from types import SimpleNamespace

import pytest

from backend.app.models.singer import input_key
from backend.app.services.singer_assets import SingerAssets
from backend.app.services.singer_phrases import compatibility
from backend.app.services.singer_preparation import Take
from backend.app.storage.db import (
    Database,
    AppStateRecord,
    PerformanceRecord,
    PerformanceVersionRecord,
    SongMaterialRecord,
)
from backend.tools.singer_playback_qualification import Signal, score

VOICE = dict(
    bankId="test",
    version="1",
    adapterRevision="test-1",
    digest="a" * 64,
    lexicon="b" * 64,
    recipe="test",
    languages={"en": "arpabet-1", "de": "marzipan-1"},
    credit="Test",
    controls=["pitchCents"],
)


class LocalSignal(Signal):
    def voices(self):
        return {"voices": [VOICE]}

    def prepare(self, owner, plan):
        frames = plan["frames"]
        data = struct.pack("<ff", 0.25, -0.25) * frames
        header = struct.pack(
            "<4sI4s4sIHHIIHH4sI",
            b"RIFF",
            36 + len(data),
            b"WAVE",
            b"fmt ",
            16,
            3,
            2,
            48000,
            384000,
            8,
            32,
            b"data",
            len(data),
        )
        key = input_key(plan)
        path = self.folder / (key + ".wav")
        path.write_bytes(header + data)
        m = dict(
            frames=frames,
            anchor=plan["notes"][0]["start"],
            digest=hashlib.sha256(data).hexdigest(),
            wavDigest=hashlib.sha256(header + data).hexdigest(),
            recipe="test",
            members=plan.get("ensemble", {}).get("count", 1),
            neural=min(4, plan.get("ensemble", {}).get("count", 1)),
            alignment=[["eh", 0, frames]],
        )
        future = Future()
        future.set_result(Take(path, key, m))
        return future


def test_compatibility_is_scoped_to_exact_override_and_profile():
    v = score("de").pads[0].vocals
    part = v["words"][0]["syllables"][0]
    part["overrides"] = [dict(alphabet="arpabet-1", phones=["ah"])]
    v["expression"] = [dict(noteId="0", tension=[[0, 1]])]
    choices = compatibility(v, VOICE)
    assert [c["control"] for c in choices] == ["phones", "tension"]
    v["compatibilityChoices"] = choices
    assert compatibility(v, VOICE) == []
    part["overrides"][0]["weights"] = [2]
    assert len(compatibility(v, VOICE)) == 1
    assert len(compatibility(v, dict(VOICE, digest="c" * 64))) == 2


def test_cold_collection_all_owners_and_verified_leases(tmp_path):
    from datetime import datetime, timezone

    database = Database("sqlite:///" + str(tmp_path / "test.db"))
    database.create_all()
    store = SingerAssets(
        SimpleNamespace(
            gen_audio_assets_dir=tmp_path,
            gen_audio_assets_max_total_bytes=1024 * 1024,
            gen_audio_assets_max_count=5,
            gen_audio_asset_gc_min_age_seconds=0,
        )
    )
    fake = LocalSignal()

    def publish(i):
        return store.publish(fake.prepare("local", dict(frames=200, notes=[dict(start=i)])).result(), VOICE)

    try:
        rows = [publish(i) for i in range(5)]
        with pytest.raises(ValueError, match="storage full"):
            publish(5)

        def record(i):
            return json.dumps(dict(history=[dict(singerTakes=dict(version=1, selections=[rows[i]]))]))

        now = datetime.now(timezone.utc)
        with database.session() as db:
            db.add_all(
                [
                    PerformanceRecord(id="a", name="a", config_json=record(0), created_at=now, updated_at=now),
                    PerformanceVersionRecord(
                        id="b",
                        performance_id="a",
                        name="b",
                        label="b",
                        label_key="b",
                        description="",
                        config_json=record(1),
                        asset_names_json="[]",
                        created_at=now,
                    ),
                    AppStateRecord(id="c", state_json=record(2), created_at=now, updated_at=now),
                    SongMaterialRecord(
                        id="d", revision=1, updated=now, digest="a" * 64, summary="{}", payload=record(3), assets="[]"
                    ),
                ]
            )
            db.commit()
        lease = store.restore(rows[4]["inputKey"], fake.folder, rows[4])
        store.collect(database)
        assert lease.path.exists()
        assert len(list(store.root.glob("*.wav"))) == 4
        for row in rows[:4]:
            assert store.restore(row["inputKey"], fake.folder, row)
        with pytest.raises(ValueError):
            store.restore(rows[0]["inputKey"], fake.folder, dict(rows[0], anchor=1))
        with pytest.raises(ValueError):
            store.restore("../../etc", fake.folder)
        store.limit = 100
        with pytest.raises(ValueError, match="storage full"):
            publish(5)
    finally:
        fake.close()
        database.engine.dispose()


def test_word_error_uses_phrase_local_note_identity():
    from backend.app.services.singer_playback import SingerWordError

    phrase = SimpleNamespace(
        syllables=(2, 1),
        note_ids=("a", "b", "hold", "target"),
        plan=dict(words=["Über", "den"], notes=[dict(syllable=i) for i in (0, 1, 1, 2)]),
    )
    error = SingerWordError(phrase, 1, "unknown_word")
    assert error.note == "target"
    assert str(error) == "unknown_word den"
