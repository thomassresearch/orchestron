"""Session-local selection and preflight. Never call this on a render boundary."""

from collections import Counter
from dataclasses import replace
from threading import Lock

from backend.app.engine.singer_bus import Clip, Pages
from backend.app.models.singer import input_key
from backend.app.models.render_protocol import MAX_SINGER_LANES
from backend.app.services.compiler_singer import SLOTS
from backend.app.services.sequencer_preparation import SupersededConfigurationError
from backend.app.services.singer_phrases import RATE, phrases
from backend.app.services.singer_preparation import SingerPreparation


class SoloPlayback:
    def __init__(self, owner, bus, service=None):
        self.bus = bus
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
        selections = {s["inputKey"]: s["digest"] for s in (request.singer_takes or {}).get("selections", [])}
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
            if not self.voices:
                self.voices = self.service.client.voices()["voices"]
            settings = binding.singer or {}
            if settings.get("count", 1) != 1 or len(settings.get("voices", ())) > 1:
                raise ValueError("Solo Singer requires one voice")
            pins = {v["digest"] for v in settings.get("voices", ())}
            profile = next((v for v in self.voices if not pins or v["digest"] in pins), None)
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
                    plans.append((table, key, pad, planned))

        # Validate the entire revision before submitting the first synthesis job.
        selected = {}
        for table, key, pad, planned in plans:
            clips = []
            for phrase in planned:
                check()
                clip = self._select(phrase, selections, check)
                selected[clip.take.key] = clip.take.metadata["digest"]
                clips.append(clip)
                self.completed += 1
            table[key] = replace(pad, phrases=tuple(clips), phrase_starts=tuple(c.start for c in clips))
        check()
        config.singer_selection = tuple(selected.items())

    def _select(self, phrase, selections, check):
        key = input_key(phrase.plan)
        expected = selections.get(key)
        if expected and (self.owner, key) not in self.service.cache:
            raise ValueError(f"Selected Singer take {expected} is unavailable in this session")
        # The service also checks total syllables. Validate each word so a missing
        # nucleus cannot silently move the rest of a line to different notes.
        if key not in self.attacks and hasattr(self.service.client, "pronounce"):
            fields = ("voice", "language", "words", "lexicon", "overrides")
            result = self.service.client.pronounce({k: phrase.plan[k] for k in fields if k in phrase.plan})
            counts = Counter(row["word"] for row in result["syllables"])
            for index, count in enumerate(phrase.syllables):
                if count != counts[index]:
                    raise ValueError(f"Check syllable links for {phrase.plan['words'][index]}")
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
