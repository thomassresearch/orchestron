"""Stateless pitch preview. No pronunciation service, audio jobs or installed models."""

from fractions import Fraction

from backend.app.models.singer import active_singer, input_key, section_sources
from backend.app.services.clip_transposition import variant
from backend.app.services.score_sequencer import vocal_attacks
from backend.app.services.singer_harmony import layout
from backend.app.services.singer_layers import edit_index, musical_layout, needs_guide, part_id, plan_harmony, source_bounds
from backend.app.services.singer_phrases import LyricMappingError, Phrase, RATE, TICKS, phrase_groups
from backend.app.services.singer_voicing import resolve_guide


def preview(wire, config, singer, pair, revision):
    track = wire.score_tracks[0]
    source = track.pads[0]
    original = config.tracks[track.track_id].pads[source.pad_index]
    settings = active_singer(singer)
    h = musical_layout(singer, track.instrument_id)
    profiles, rows = layout(settings)
    if not rows:
        rows = [[i % len(profiles) for i in range(singer.get("count", 1))]]
    lyrics = source.vocals or {"words": []}
    edits = edit_index(h, lyrics, track.instrument_id)
    bounds = source_bounds(source, track.timing)
    tempo = wire.timing.tempo_bpm
    provisional = False
    try:
        groups = list(phrase_groups(original, lyrics, tempo, edits=edits))
    except LyricMappingError:
        provisional = True
        attacks = sorted(vocal_attacks(original, lyrics).values(), key=lambda n: n.start)
        if any(a.end > b.start for a, b in zip(attacks, attacks[1:])):
            raise ValueError("choose_melody") from None
        words = [dict(text="ah", syllables=[dict(id=n.id, noteIds=[n.id])]) for n in attacks]
        groups = list(phrase_groups(original, dict(lyrics, words=words), tempo, edits=edits))
    guide = None
    if h.get("reference") and (not source.vocals or needs_guide(settings, track, [source])):
        guide = resolve_guide(settings, track, wire, config)
    scale = Fraction(60 * RATE, TICKS * tempo)

    costs = []

    def project(shift):
        pad = variant(original, shift)
        result = []
        for number, (start, end, origin, group) in enumerate(groups):
            notes, ids, words, counts = [], [], [], []
            ordinal = 0
            for word, entries in group:
                words.append(word["text"])
                counts.append(len(word["syllables"]))
                for idx, note in entries:
                    if note.id not in pad.score_by_id:
                        raise ValueError("transposition_range")
                    ids.append(note.id)
                    notes.append(dict(start=round(note.start * scale) - origin, end=round(note.end * scale) - origin,
                                      pitch=pad.score_by_id[note.id].pitch, syllable=ordinal + idx))
                ordinal += counts[-1]
            phrase = Phrase(start, end, start - origin, tuple(ids), dict(notes=notes, words=words), tuple(counts))
            spans = []
            sections = plan_harmony(pad, phrase, h, rows, original, shift, guide, profiles, tempo, edits, bounds, spans)
            if shift == pair:
                costs.append(sum(1 for section in sections for _ in section_sources(settings.get("mode", "hybrid"), section)))
            for span in spans:
                span["phrase"] = number
            result.extend(spans)
        return result

    spans = project((0, 0))
    if pair != (0, 0):
        for span, sounding in zip(spans, project(pair), strict=True):
            span.update(soundingPitch=sounding["pitch"], warnings=sounding["warnings"])
    # Every span is self-contained so consumers can clip the view without
    # mistaking the last visible segment for the end of the parent note.
    ends = {}
    for span in reversed(spans):
        key = span["partId"], span.get("memberId"), span["noteId"]
        span["end"] = ends.get(key, [1, 1])
        ends[key] = span["start"]
    # Include the selected occurrence in the revision fingerprint, even for two
    # patterns whose note names and pitches happen to agree.
    fingerprint = input_key([track.track_id, track.instrument_id, source.pad_index, source.pattern_id,
                             list(pair), tempo, provisional, spans])
    return dict(revision=revision, fingerprint=fingerprint, spans=spans, provisional=provisional,
                trackId=track.track_id, patternId=source.pattern_id, padIndex=source.pad_index,
                lineupId=h.get("lineupId", track.instrument_id), transpose=list(pair),
                passes=costs,
                parts=[dict(partId=part_id(p, i), members=p["slots"], banks=[profiles[b]["bankId"] for b in rows[i]])
                       for i, p in enumerate(h["parts"])])
