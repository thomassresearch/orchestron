"""Session-local selection and preflight. Never call this on a render boundary."""

from collections import Counter
from dataclasses import replace
from threading import Lock
from weakref import ref

from backend.app.engine.singer_bus import Clip, Pages
from backend.app.models.singer import input_key
from backend.app.services.singer_assets import selection
from backend.app.services.singer_client import RendererError
from backend.app.models.render_protocol import MAX_SINGER_LANES
from backend.app.services.compiler_singer import SLOTS
from backend.app.services.sequencer_preparation import SupersededConfigurationError
from backend.app.services.singer_phrases import RATE, phrases
from backend.app.services.singer_preparation import SingerPreparation


class SingerWordError(ValueError):
    """Map the renderer’s word ordinal back to a stable, selectable Score note."""

    def __init__(self, phrase, index, reason):
        first = sum(phrase.syllables[:index])
        self.note = next(
            note_id
            for note_id, note in zip(phrase.note_ids, phrase.plan["notes"], strict=True)
            if note["syllable"] == first
        )
        super().__init__(f"{reason} {phrase.plan['words'][index]}")


class SoloPlayback:
    def __init__(self, owner, bus, service=None, *, assets=None, saved_only=False):
        self.bus = bus
        self.assets = assets
        self.saved_only = saved_only
        self.manifest = {}
        self.retired = {}
        self.owner = owner
        self.service = service or SingerPreparation()
        self.pages = Pages(bus.rate)
        self.attacks = {}
        self.voices = None
        self.lock = Lock()
        self.status = "idle"
        self.completed = self.total = 0
        self.closed = False

    def close(self):
        self.closed = True
        with self.lock:
            self.pages.close()
            self.service.close()

    def prepare(self, config, request, instruments, current=lambda: True):
        def check():
            if self.closed or not current():
                raise SupersededConfigurationError()

        with self.lock:
            check()
            self.status = "preparing"
            self.completed = self.total = 0
            try:
                self._attach(config, request, instruments, check)
                check()
            except SupersededConfigurationError:
                self.status = "superseded"
                raise
            except Exception:
                self.status = "failed"
                raise
            self.status = "ready"
            return config

    def _attach(self, config, request, instruments, check):
        selections = {s["inputKey"]: s for s in (request.singer_takes or {}).get("selections", [])}
        saved = self.assets.profiles(list(selections.values())) if self.assets else []
        config.singer_pages = self.pages
        plans = []
        slots = Counter()
        routes = {(a.id, a.midi_channel): a for a in instruments if a.id and a.midi_channel in self.bus.refs}
        for source in sorted(request.score_tracks, key=lambda x: x.track_id):
            ch = source.midi_channel
            binding = routes.get(config.score_bindings.get(source.track_id))
            if not binding or not any(p.vocals for p in source.pads):
                continue
            if len(config.singers) >= MAX_SINGER_LANES:
                raise ValueError("Singer page budget supports eight Score lanes per session")
            if slots[ch] >= SLOTS:
                raise ValueError(f"Singer channel {ch} exceeds {SLOTS} simultaneous Score lanes")
            settings = binding.singer or {}
            if settings.get("count", 1) != 1 or len(settings.get("voices", ())) > 1:
                raise ValueError("Solo Singer requires one voice")
            pins = {v["digest"] for v in settings.get("voices", ())}
            profile = next((v for v in saved if not pins or v["digest"] in pins), None)
            if not profile and not self.saved_only:
                if not self.voices:
                    self.voices = self.service.client.voices()["voices"]
                profile = next((v for v in self.voices if not pins or v["digest"] in pins), None)
            if profile and pins and any(profile.get(k) != value for k, value in settings["voices"][0].items()):
                profile = None
            if not profile:
                raise ValueError(f"Missing Singer voice for {source.track_id}")
            track = config.tracks[source.track_id]
            config.singers[ch, slots[ch]] = track
            slots[ch] += 1
            lyrics = {p.pad_index: p.vocals for p in source.pads if p.vocals}
            for table in (track.pads, track.transpose_variants):
                for key, pad in table.items():
                    index = key if isinstance(key, int) else key[0]
                    if index not in lyrics:
                        continue
                    planned = tuple(phrases(pad, lyrics[index], config.timing.tempo_bpm, profile))
                    self.total += len(planned)
                    plans.append((table, key, pad, planned, profile))

        if self.assets:
            planned_keys = {input_key(p.plan) for _, _, _, batch, _ in plans for p in batch}
            if self.saved_only and not planned_keys.issubset(selections):
                raise ValueError("No matching selection")
            if len(planned_keys) > 16:
                raise ValueError("Prepare at most 16 distinct solo phrases at once")
            # The reader and page queue retain Take objects until handoff. Only
            # reap their files from a later preparation, never from the audio thread.
            for path, retired in list(self.retired.items()):
                if retired() is None:
                    path.unlink(missing_ok=True)
                    del self.retired[path]
            with self.service.lock:
                for scope in list(self.service.cache):
                    owner, key = scope
                    if owner == self.owner and key not in planned_keys:
                        old = self.service.cache.pop(scope)
                        self.retired[old.path] = ref(old)
                        self.attacks.pop(key, None)
        # Validate the entire revision before submitting the first synthesis job.
        selected = {}
        for table, key, pad, planned, profile in plans:
            clips = []
            for phrase in planned:
                check()
                clip = self._select(phrase, selections, check, profile)
                selected[clip.take.key] = clip.take.metadata["digest"]
                clips.append(clip)
                self.completed += 1
            table[key] = replace(pad, phrases=tuple(clips), phrase_starts=tuple(c.start for c in clips))
        check()
        config.singer_selection = tuple(selected.items())

    def _select(self, phrase, selections, check, profile):
        key = input_key(phrase.plan)
        selected = selections.get(key)
        expected = selected["digest"] if selected else None
        if self.assets:
            with self.service.lock:
                take = self.service.cache.get((self.owner, key))
            if take is None:
                take = self.assets.restore(key, self.service.folder, selected)
                if take:
                    with self.service.lock:
                        self.service.cache[self.owner, key] = take
                    self.manifest[key] = selection(take, profile)
            if take:
                if selected and selected != selection(take, profile):
                    raise ValueError("Selected Singer take does not match")
                # A completed request can outlive the edit that submitted it.
                # Never acknowledge such a cache hit until publication succeeds.
                if key not in self.manifest:
                    self.manifest[key] = self.assets.publish(take, profile)
                return self._clip(phrase, take)
        if self.saved_only:
            raise ValueError("Missing saved audio")
        if expected and (self.owner, key) not in self.service.cache:
            raise ValueError(f"Selected Singer take {expected} is unavailable in this session")
        # The service also checks total syllables. Validate each word so a missing
        # nucleus cannot silently move the rest of a line to different notes.
        if key not in self.attacks and hasattr(self.service.client, "pronounce"):
            fields = ("voice", "language", "words", "lexicon", "overrides")
            try:
                result = self.service.client.pronounce({k: phrase.plan[k] for k in fields if k in phrase.plan})
            except RendererError as error:
                if isinstance(error.index, int) and 0 <= error.index < len(phrase.syllables):
                    raise SingerWordError(phrase, error.index, error.code) from error
                raise
            counts = Counter(row["word"] for row in result["syllables"])
            for index, count in enumerate(phrase.syllables):
                if count != counts[index]:
                    raise SingerWordError(phrase, index, "Check syllable links for")
            check()
        future = self.service.prepare(self.owner, phrase.plan)
        try:
            while True:
                check()
                try:
                    take = future.result(0.1)
                    break
                except TimeoutError:
                    if future.done():
                        raise
        finally:
            future.cancel()
        if expected and expected != take.metadata["digest"]:
            raise ValueError("Selected Singer audio does not match the verified take")
        if self.assets:
            self.manifest[key] = self.assets.publish(take, profile)
        return self._clip(phrase, take)

    def _clip(self, phrase, take):
        key = take.key
        if key not in self.attacks:
            self.attacks[key] = self.pages.read(take, 0)

        def frame(value):
            return round(value * self.bus.rate / RATE)

        return Clip(
            frame(phrase.start),
            frame(phrase.end),
            frame(phrase.trim),
            frame(take.metadata["frames"]),
            take,
            self.attacks[key],
        )
