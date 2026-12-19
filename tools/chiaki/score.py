"""Read a monophonic MIDI melody and fit English or German lyrics offline."""

from dataclasses import dataclass
from pathlib import Path
import re
import unicodedata

import cmudict
import mido

RATE = 44_100
HOP = 512


@dataclass(frozen=True)
class Note:
    key: int
    start: int  # absolute acoustic frames
    end: int


@dataclass(frozen=True)
class Syllable:
    onset: tuple[str, ...]
    body: tuple[str, ...]  # vowel followed by any final consonants


def read_midi(path: Path, track: int | None = None) -> tuple[list[Note], str]:
    try:
        midi = mido.MidiFile(path, charset="utf-8")
    except UnicodeDecodeError:
        midi = mido.MidiFile(path, charset="latin1")
    if midi.type == 2 or midi.ticks_per_beat <= 0:
        raise ValueError("Use a type 0 or 1 MIDI file with ticks per beat.")
    if track is not None:
        if not 0 <= track < len(midi.tracks):
            raise ValueError(f"Track {track} not found. Tracks start at 0.")
        # Keep elapsed ticks and tempo changes in the conductor track.
        for i, events in enumerate(midi.tracks):
            if i != track:
                for j, msg in enumerate(events):
                    if msg.type in ("note_on", "note_off", "lyrics"):
                        events[j] = mido.MetaMessage("text", time=msg.time)

    notes, lyrics = [], []
    seconds = 0.0
    active = None
    for msg in midi:  # mido merges the tracks and applies the tempo map
        seconds += msg.time
        if msg.type == "lyrics":
            lyrics.append(msg.text.strip())
        if msg.type not in ("note_on", "note_off"):
            continue
        frame = round(seconds * RATE / HOP)
        key = (msg.channel, msg.note)
        if msg.type == "note_on" and msg.velocity:
            if active is not None:
                raise ValueError(f"Overlapping notes at {seconds:.3f}s. Select a monophonic --track.")
            active, start = key, frame
        else:
            if key != active:
                raise ValueError(f"Unmatched note-off at {seconds:.3f}s.")
            if frame <= start:
                raise ValueError(f"Note {msg.note} is shorter than a synthesis frame.")
            notes.append(Note(msg.note, start, frame))
            active = None
    if active is not None or not notes:
        raise ValueError("The MIDI needs at least one note and matching note-offs.")
    return notes, " ".join(lyrics)


def english_pronunciations(words: set[str]) -> dict[str, list[str]]:
    # Only retain the first CMU pronunciation of the requested words.
    wanted = {w.encode("utf8") for w in words}
    lexicon = {}
    with cmudict.dict_stream() as stream:
        for line in stream:
            word, _, rest = line.partition(b" ")
            if word in wanted:
                lexicon[word.decode()] = rest.decode().partition("#")[0].lower().split()
                wanted.remove(word)
                if not wanted:
                    break
    return lexicon


def syllables(text: str, language: str = "en") -> list[Syllable | None]:
    """One syllable per note. '+' continues the previous vowel without reattacking."""
    text = unicodedata.normalize("NFC", text).replace("’", "'")
    text = re.sub(r"-\s*", "", text)
    words = [w.strip('.,!?;:"()„“”»«…').lower() for w in text.split()]
    words = [w for w in words if w]
    if not words:
        raise ValueError("Supply --lyrics or add MIDI lyrics events.")
    wanted = {w for w in words if w != "+" and not w.startswith("/")}
    if language == "de":
        from german import pronunciations

        lexicon = pronunciations(wanted)
    elif language == "en":
        lexicon = english_pronunciations(wanted)
    else:
        raise ValueError(f"Unsupported language {language!r}.")
    result = []
    for word in words:
        if word == "+":
            if not result:
                raise ValueError("A '+' needs a preceding syllable.")
            result.append(None)
            continue
        if word.startswith("/") and word.endswith("/"):
            phones = word[1:-1].split(".")
        elif word in lexicon:
            phones = lexicon[word]
        elif language == "en":
            raise ValueError(f"Unknown English word {word!r}. Use ARPAbet, e.g. /s.k.ay/ for sky.")
        else:
            raise ValueError(f"Invalid German pronunciation {word!r}. Use e.g. /n.a.xh.t/ for Nacht.")
        if language == "en":
            phones = ["ax" if p == "ah0" else p.rstrip("012") for p in phones]
        vowels = [i for i, p in enumerate(phones) if p and p[0] in "aeiou"]
        if language == "de":
            # Vocalized R is part of the preceding nucleus in "der" and "für",
            # but has its own note in "über", "Feuer" and "Bauer".
            vowels = [
                i
                for i in vowels
                if not (phones[i] == "er" and i - 1 in vowels and phones[i - 1] not in ("au", "ei", "eu"))
            ]
        if not vowels:
            raise ValueError(f"No vowel found for {word!r}.")
        # A single intervocalic consonant starts the next syllable.
        # Explicit /.../ tokens can override this.
        starts = [0] + [max(a + 1, b - 1) for a, b in zip(vowels, vowels[1:])] + [len(phones)]
        for i, vowel in enumerate(vowels):
            result.append(Syllable(tuple(phones[starts[i] : vowel]), tuple(phones[vowel : starts[i + 1]])))
    return result


@dataclass
class Group:
    key: int
    frames: int
    phones: list[str]


def phrases(groups: list[Group]):
    """Leave long gaps as digital silence. Retain room for pre-beat consonants."""
    lead = round(0.4 * RATE / HOP)
    start = 0
    phrase = []
    for group in groups:
        if group.phones[:1] == ["SP"] and group.frames * HOP >= RATE:
            if phrase:
                yield start, phrase
            start += sum(g.frames for g in phrase) + group.frames - lead
            phrase = [Group(group.key, lead, group.phones)]
        else:
            phrase.append(group)
    if phrase:
        yield start, phrase


def layout(notes: list[Note], lyrics: list[Syllable | None]) -> list[Group]:
    """Align vowels to note starts, giving consonants time before the beat."""
    if len(notes) != len(lyrics):
        raise ValueError(
            f"{len(notes)} notes but {len(lyrics)} lyric syllables. Use '+' on each extra note of a sustained syllable."
        )
    groups = []
    last = 0
    for note, lyric in zip(notes, lyrics):
        gap = note.start - last
        if gap:
            groups.append(Group(note.key, gap, ["SP"]))
        if lyric is None:
            if not groups or gap:
                raise ValueError("A '+' must follow a connected note.")
            # Keep the note for pitch but assign no new phone to it.
            groups.append(Group(note.key, note.end - note.start, []))
        else:
            onset = list(lyric.onset)
            if groups:
                prior = next(g for g in reversed(groups) if g.phones)
                if prior.frames >= len(prior.phones) + len(onset):
                    prior.phones.extend(onset)
                    onset = []
            groups.append(Group(note.key, note.end - note.start, onset + list(lyric.body)))
        last = note.end
    return groups
