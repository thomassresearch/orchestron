"""Session-local selection and preflight. Never call this on a render boundary."""

from collections import Counter
from contextlib import contextmanager
from dataclasses import replace
from threading import Lock
from weakref import ref

from backend.app.engine.singer_bus import Clip, Pages
from backend.app.models.singer import active_singer, input_key, ensemble_plan, bank_plans
from backend.app.services.singer_assets import selection
from backend.app.services.singer_expression import part_layers, section_expressions
from backend.app.services.singer_layers import edit_index, musical_layout, needs_guide, plan_harmony, source_bounds
from backend.app.services.singer_harmony import HarmonyRangeError, layout
from backend.app.services.singer_voicing import resolve_guide, SingerReferenceError
from backend.app.services.singer_client import RendererError
from backend.app.models.render_protocol import MAX_SINGER_LANES
from backend.app.services.compiler_singer import SLOTS
from backend.app.services.sequencer_preparation import SupersededConfigurationError
from backend.app.services.singer_phrases import RATE, TICKS, phrase_groups, phrases
from backend.app.services.singer_preparation import SingerPreparation


def score_location(track, pad):
    pattern = pad.pattern_name or f"#{pad.pad_index + 1}"
    return f"{track.track_name or track.track_id} · {pattern}"


_TIMING_ERRORS = {
    "short_note": "Note too short",
    "short_syllable": "Syllable too short",
    "invalid_continuation": "Invalid syllable continuation",
}


class SingerWordError(ValueError):
    """Map the renderer’s word ordinal back to a stable, selectable Score note."""

    def __init__(self, phrase, index, reason, *, note_index=None, location=""):
        if note_index is None:
            first = sum(phrase.syllables[:index])
            note_index = next(i for i, n in enumerate(phrase.plan["notes"]) if n["syllable"] == first)
        self.note = phrase.note_ids[note_index]
        word = phrase.plan["words"][index]
        detail = f"{word} · {_TIMING_ERRORS[reason]} ({reason})" if reason in _TIMING_ERRORS else f"{reason} {word}"
        super().__init__(f"{location} · {detail}" if location else detail)


@contextmanager
def phrase_errors(phrase, location):
    """Pronunciation reports word indices, timing reports rendered segment indices."""
    try:
        yield
    except RendererError as error:
        i = error.index
        if error.code not in _TIMING_ERRORS or type(i) is not int or not 0 <= i < len(phrase.note_ids):
            raise
        syllable = phrase.plan["notes"][i]["syllable"]
        for word, count in enumerate(phrase.syllables):
            if syllable < count:
                raise SingerWordError(phrase, word, error.code, note_index=i, location=location) from error
            syllable -= count
        raise


def resolve_roster(settings, profiles):
    """Resolve participating profiles in order of first use. Never substitute another installed revision."""
    pins, _ = layout(settings)
    if not pins:
        return profiles[:1]
    found = []
    for pin in pins:
        match = next((p for p in profiles if all(p.get(k) == v for k, v in pin.items())), None)
        if not match:
            return []
        found.append(match)
    return found


def plan_section(pad, lyrics, tempo, profiles, settings, *, groups=None, original=None, pair=(0, 0), guide=None,
                 owner=None, bounds=None):
    h = musical_layout(settings or {}, owner)
    settings = active_singer(settings) if settings else settings
    _, rows = layout(settings or {})
    edits = edit_index(h, lyrics, owner)
    if not rows and edits.members:
        rows = [[i % len(profiles) for i in range(settings.get("count", 1))]]
    if rows and groups is None:
        groups = tuple(phrase_groups(pad, lyrics, tempo, edits=edits))

    layers = part_layers(lyrics, h)

    def bank_phrases(index, profile, layer):
        try:
            yield from phrases(pad, lyrics, tempo, profile, groups=groups, layers=(layer,) if layer else ())
        except ValueError as error:
            if not rows:
                raise
            affected = ", ".join(str(i + 1) for i, row in enumerate(rows) if index in row)
            raise ValueError(f"Harmony {affected} · {profile['bankId']} · {error}") from error

    # Multiple sections can use the same model with different expression.
    # Share the unmodified generator, and compile each distinct part/bank just once.
    streams = {}
    first = {}
    assignments = []
    for part, banks in zip(h["parts"], rows or [range(len(profiles))], strict=True):
        layer = layers.get(part["partId"])
        by_bank = {}
        for bank in sorted(set(banks)):
            key = (bank, part["partId"] if layer else None)
            if key not in streams:
                streams[key] = bank_phrases(bank, profiles[bank], layer)
            first.setdefault(bank, key)
            by_bank[bank] = key
        assignments.append(by_bank)

    for batch in zip(*streams.values(), strict=True):
        lines = dict(zip(streams, batch, strict=True))
        parts = [lines[first[i]] for i in range(len(profiles))]
        main = parts[0]
        if settings:
            sections = plan_harmony(pad, main, h, rows, original or pad, pair,
                                    guide, profiles, tempo, edits, bounds or {}) if rows else None
            plans = [p.plan for p in parts]
            if sections and layers:
                section_expressions(plans, sections, [
                    {bank: lines[key].plan for bank, key in row.items()} for row in assignments
                ])
            if sections and len(sections) == 1:
                plan = ensemble_plan(plans, settings)
                if "variants" in sections[0]:
                    if "ensemble" in plan:
                        plan["ensemble"]["sections"] = sections
                    else:
                        line = sections[0]["variants"][0]
                        plan = dict(plan, notes=[dict(n, pitch=p) for n, p in zip(plan["notes"], line["pitches"], strict=True)])
                        if "cuts" in line:
                            plan["cuts"] = line["cuts"]
            else:
                plan = ensemble_plan(plans, settings, sections=sections)
            main = replace(main, plan=plan)
        yield main


def plan_score_section(track, source, pad, tempo, profiles, settings, *, original, pair, groups=None, guide=None):
    """Use the authored Score location for diagnostics in both playback and export."""
    try:
        return tuple(plan_section(
            pad, source.vocals, tempo, profiles, settings, original=original, pair=pair, groups=groups, guide=guide,
            owner=track.instrument_id, bounds=source_bounds(source, track.timing),
        ))
    except SingerReferenceError:
        raise
    except HarmonyRangeError as error:
        note = next(n for n in source.notes if n.id == error.note)
        timing = track.timing
        beats = note.start_ticks * timing.meter_denominator / (4 * TICKS)
        bar, beat = divmod(beats, timing.meter_numerator)
        error.args = (f"{score_location(track, source)} · bar {int(bar) + 1}, beat {beat + 1:g} · {error}",)
        raise
    except ValueError as error:
        raise ValueError(f"{score_location(track, source)} · {error}") from error


def validate_words(client, phrase, check, location):
    """Resolve automatic held words only when every voice agrees on one syllable per note."""
    expected = None
    manual = set()
    group = phrase.plan.get("ensemble", {})
    for bank, part in enumerate(bank_plans(phrase.plan)):
        voice_location = location
        if "sections" in group:
            parts = ", ".join(str(i + 1) for i, s in enumerate(group["sections"]) if bank in s["banks"])
            voice_location = f"{location} · Harmony {parts} · {group['voices'][bank]['bankId']}"
        manual.update(row["word"] for row in part.get("overrides", ()))
        fields = ("voice", "language", "words", "lexicon", "overrides")
        try:
            result = client.pronounce({k: part[k] for k in fields if k in part})
        except RendererError as error:
            if isinstance(error.index, int) and 0 <= error.index < len(phrase.syllables):
                raise SingerWordError(phrase, error.index, error.code, location=voice_location) from error
            raise
        check()
        counts = Counter(row["word"] for row in result["syllables"])
        current = tuple(counts[i] for i in range(len(phrase.syllables)))
        if expected is not None and current != expected:
            index = next(i for i, n in enumerate(current) if n != expected[i])
            raise SingerWordError(phrase, index, "Voices disagree on syllables for", location=voice_location)
        expected = current
    if expected == phrase.syllables:
        return None

    # Keep the exact boundaries, pitches and expression. Only promote a hold
    # to an attack inside its own word. Never borrow notes from a neighbour.
    lengths = Counter(note["syllable"] for note in phrase.plan["notes"])
    indices = []
    original = resolved = 0
    for index, (linked, spoken) in enumerate(zip(phrase.syllables, expected, strict=True)):
        if linked == spoken:
            for offset in range(linked):
                indices.extend([resolved + offset] * lengths[original + offset])
        elif linked == 1 and spoken == lengths[original] and index not in manual:
            indices.extend(range(resolved, resolved + spoken))
        else:
            raise SingerWordError(phrase, index, "Check syllable links for", location=location)
        original += linked
        resolved += spoken
    return indices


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
        self.notify = lambda done, total: None
        self.member_completed = self.member_total = 0

    def progress(self, done, total):
        self.member_completed = done
        self.notify(done, total)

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
            self.member_completed = self.member_total = 0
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
            settings = active_singer(binding.singer or {})
            guide = (resolve_guide(settings, source, request, config)
                     if needs_guide(settings, source, source.pads) else None)
            profile = resolve_roster(settings, saved)
            if not profile and not self.saved_only:
                if not self.voices:
                    self.voices = self.service.client.voices()["voices"]
                profile = resolve_roster(settings, self.voices)
            if not profile:
                if "harmony" in settings:
                    pins, rows = layout(settings)
                    for bank, pin in enumerate(pins):
                        if not resolve_roster({"voices": [pin]}, self.voices if not self.saved_only else saved):
                            affected = ", ".join(str(i + 1) for i, row in enumerate(rows) if bank in row)
                            raise ValueError(f"Missing Singer voice {pin['bankId']} {pin['version']} "
                                             f"for {source.track_id} · Harmony {affected}")
                raise ValueError(f"Missing Singer voice for {source.track_id}")
            track = config.tracks[source.track_id]
            track.is_singer = True
            config.singers[ch, slots[ch]] = track
            slots[ch] += 1
            lyrics = {p.pad_index: p for p in source.pads if p.vocals}
            for table in (track.pads, track.transpose_variants):
                for key, pad in table.items():
                    index = key if isinstance(key, int) else key[0]
                    if index not in lyrics:
                        continue
                    location = score_location(source, lyrics[index])
                    planned = plan_score_section(
                        source, lyrics[index], pad, config.timing.tempo_bpm, profile, binding.singer or {},
                        original=track.pads[index], pair=(0, 0) if isinstance(key, int) else key[1], guide=guide,
                    )
                    self.total += len(planned)
                    plans.append((table, key, pad, planned, profile, location))

        if self.assets:
            planned_keys = {input_key(p.plan) for _, _, _, batch, _, _ in plans for p in batch}
            if self.saved_only and not planned_keys.issubset(selections):
                raise ValueError("No matching selection")
            if len(planned_keys) > 16:
                raise ValueError("Prepare at most 16 distinct Singer phrases at once")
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
        self.member_total = sum(
            p.plan.get("ensemble", {}).get("count", 1) for _, _, _, batch, _, _ in plans for p in batch
        )
        self.member_done = 0
        self.progress(0, self.member_total)
        selected = {}
        for table, key, pad, planned, profile, location in plans:
            clips = []
            for phrase in planned:
                check()
                with phrase_errors(phrase, location):
                    clip = self._select(phrase, selections, check, profile, location)
                selected[clip.take.key] = clip.take.metadata["digest"]
                clips.append(clip)
                self.completed += 1
                self.member_done += phrase.plan.get("ensemble", {}).get("count", 1)
                self.progress(self.member_done, self.member_total)
            table[key] = replace(pad, phrases=tuple(clips), phrase_starts=tuple(c.start for c in clips))
        check()
        config.singer_selection = tuple(selected.items())

    def _select(self, phrase, selections, check, profile, location):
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
            indices = validate_words(self.service.client, phrase, check, location)
            future = self.service.prepare(self.owner, phrase.plan, syllable_indices=indices)
        else:
            future = self.service.prepare(self.owner, phrase.plan)
        try:
            while True:
                check()
                try:
                    take = future.result(0.1)
                    break
                except TimeoutError:
                    if "ensemble" in phrase.plan:
                        self.progress(self.member_done + self.service.progress(self.owner, key), self.member_total)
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
