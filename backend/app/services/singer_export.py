"""Observe the offline clock, then materialize only permitted dry phrase intervals."""

from collections import defaultdict
from dataclasses import dataclass
from hashlib import file_digest, sha256
from pathlib import Path
import shutil
import struct
import subprocess
from uuid import uuid4

import numpy as np

from backend.app.models.export import OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS as MAX_EVENTS
from backend.app.models.singer import active_singer, input_key, neural_count, require, take_manifest
from backend.app.services.singer_layers import edit_index, musical_layout, needs_guide
from backend.app.services.compiler_mixer import OUTPUT, ResolvedMixerGraph, _reachable, open_mixer_routes
from backend.app.services.compiler_singer import has_singer
from backend.app.services.singer_assets import selection
from backend.app.services.singer_client import RendererError
from backend.app.services.singer_voicing import resolve_guide, SingerReferenceError
from backend.app.services.singer_harmony import HarmonyRangeError
from backend.app.services.singer_phrases import RATE, phrase_groups
from backend.app.services.singer_playback import (
    SingerWordError, phrase_errors, plan_score_section, resolve_roster, score_location, validate_words,
)
from backend.app.services.singer_preparation import SingerPreparation


class PreparationRequired(ValueError):
    pass


@dataclass
class Span:
    track: str
    pad: object
    origin: int
    start: int
    end: int


def permitted_pcm(path, offset, frames):
    with path.open("rb") as stream:
        stream.seek(44 + 8 * offset)
        audio = np.fromfile(stream, dtype="<f4", count=frames * 2).reshape(frames, 2)
    fade = np.linspace(0.0, 1.0, RATE // 500)[:frames, None]
    audio[: len(fade)] *= fade
    audio[-len(fade) :] *= fade[::-1]
    return audio.tobytes()


def stereo_wave_header(rate, frames):
    size = frames * 8
    return struct.pack(
        "<4sI4s4sIHHIIHH4sI", b"RIFF", size + 36, b"WAVE", b"fmt ", 16, 3, 2, rate, rate * 8, 8, 32, b"data", size
    )


class SingerEncodingError(ValueError):
    pass


# Use a seekable output so FFmpeg can finalize frame counts and MP3 gapless metadata.
_ENCODERS = {
    "flac": ("FLAC 24-bit", ["-c:a", "flac", "-sample_fmt", "s32", "-bits_per_raw_sample", "24", "-f", "flac"]),
    "opus": ("Ogg Opus 160 kbps", ["-c:a", "libopus", "-b:a", "160k", "-f", "ogg"]),
    "mp3": ("MP3 256 kbps", ["-c:a", "libmp3lame", "-b:a", "256k", "-f", "mp3"]),
}


def write_phrase(path: Path, pcm: bytes, audio_format: str) -> str:
    if audio_format == "wav":
        path.write_bytes(stereo_wave_header(RATE, len(pcm) // 8) + pcm)
        return ""
    label, options = _ENCODERS[audio_format]
    if audio_format == "flac" and np.max(np.abs(np.frombuffer(pcm, dtype="<f4"))) > 1:
        raise SingerEncodingError("Singer audio exceeds full scale. Choose WAV to preserve the peaks.")
    try:
        subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-n", "-f", "f32le", "-ar", str(RATE), "-ac", "2",
             "-i", "pipe:0", *options, str(path)],
            input=pcm, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=30,
        )
        with path.open("rb") as stream:
            return " · file SHA-256 " + file_digest(stream, "sha256").hexdigest()
    except (OSError, subprocess.SubprocessError) as exc:
        raise SingerEncodingError(
            f"Could not encode Singer audio as {label}. Choose WAV or check FFmpeg encoder support on the server."
        ) from exc


class SingerTimeline:
    def __init__(self, request, targets, config, *, exchange):
        self.targets = {t.assignment_id: n for n, t in enumerate(targets, 1) if has_singer(t.patch)}
        self.bindings = {b.id: b for b in config.instruments if b.id in self.targets}
        self.silent = set()
        if self.targets and config.audio_graph is not None:
            graph = ResolvedMixerGraph(targets, config.audio_graph, live_bypass=False)
            opened = open_mixer_routes(graph.manifest(), config.mixer)
            blocked = {"route:" + r.id for r in graph.routes if r.id not in opened}
            self.silent = {
                identity
                for identity in self.targets
                if OUTPUT not in _reachable("patch:" + identity, graph.adjacency, blocked=blocked)
            }
        self.exchange = exchange
        self.channels = {t.midi_channel for t in targets if not has_singer(t.patch)}
        seq = self.sequencer = request.sequencer_config
        arp = {a.input_channel for a in seq.arpeggiators}
        self.tracks = {}
        for t in seq.score_tracks:
            b = self.bindings.get(t.instrument_id)
            if b and b.midi_channel == t.midi_channel and t.midi_channel not in arp:
                self.tracks[t.track_id] = t
        self.occupied = self.channels | arp | {t.midi_channel for t in [*seq.tracks, *seq.score_tracks]}
        if config.singer_takes and seq.singer_takes and config.singer_takes != seq.singer_takes:
            raise ValueError("Singer selections changed. Export the same snapshot again.")
        manifest = config.singer_takes or seq.singer_takes
        self.selections = {r["inputKey"]: r for r in take_manifest(manifest)["selections"]} if manifest else {}
        self.tempo = seq.timing.tempo_bpm
        self.spans = []
        self.current = {}
        self.lyrics = {}
        self.offsets = {}
        self.warnings = set()
        self.notes = []
        self.locations = {}

    def attach(self, runtime):
        self.runtime = runtime
        config = runtime._ensure_config()
        self.scale = config.timing.transport_subunit_duration_seconds * RATE
        self.active = {}
        self.config = config
        for identity, source in self.tracks.items():
            if source.instrument_id in self.silent:
                continue
            track = config.tracks[identity]
            self.active[identity] = track
            vocals = {p.pad_index: p for p in source.pads if p.vocals}
            for table in (track.pads, track.transpose_variants):
                for key, pad in table.items():
                    self.offsets[identity, id(pad)] = (0, 0) if isinstance(key, int) else key[1]
                    self.lyrics[identity, id(pad)] = vocals.get(key if isinstance(key, int) else key[0])

    def observe(self, seconds):
        # Before step_offline advances to the next boundary. A step can span many subunits.
        runtime = self.runtime
        now = runtime._absolute_subunit
        at = round(seconds * RATE)
        for identity, track in self.active.items():
            pad = runtime._active_pad_runtime(track) if track.enabled else None
            if pad is None or not self.lyrics.get((identity, id(pad))):
                self.current.pop(identity, None)
                continue
            origin = at - round(runtime._local_transport_offset_for(track, now) * self.scale)
            last = self.current.get(identity)
            if last is None or last.pad is not pad or abs(last.origin - origin) > 1:
                require(len(self.spans) < MAX_EVENTS, "Too many Singer intervals")
                self.current[identity] = Span(identity, pad, origin, at, at)
                self.spans.append(self.current[identity])

    def advance(self, seconds):
        for span in self.current.values():
            span.end = round(seconds * RATE)

    def route(self, events):
        # Isolate exchange notes before the shared-pitch gate, without moving CCs.
        sources = {"lane:" + identity for identity in self.tracks}
        remap = {}
        result = []
        for event in events:
            if event.source in sources and event.message[0] & 240 in (128, 144):
                if not self.exchange:
                    continue
                ch = (event.message[0] & 15) + 1
                if ch in self.channels:
                    if ch not in remap:
                        free = set(range(1, 17)) - self.occupied
                        require(free, "No free Singer exchange channel. Free a channel or use SCORE.")
                        remap[ch] = min(free)
                        self.occupied.add(remap[ch])
                        self.notes.append(f"Singer exchange notes move from channel {ch} to {remap[ch]}.")
                    event.message = bytes([(event.message[0] & 240) + remap[ch] - 1]) + event.message[1:]
            result.append(event)
        return result

    def _plan(self, assets, service, infer, budget, event_count, audio_format):
        saved = assets.profiles(list(self.selections.values())) if assets else []
        installed = None
        plans = {}
        guides = {}
        ranges = defaultdict(list)
        for span in self.spans:
            ranges[span.track, id(span.pad)].append((span.start - span.origin, span.end - span.origin))
        events = defaultdict(list)
        slices = set()
        bytes_needed = 0
        for span in self.spans:
            track = self.tracks[span.track]
            binding = self.bindings[track.instrument_id]
            token = (span.track, id(span.pad))
            if token not in plans:
                # Grouping and note duration are independent of the bank. Rests,
                # including windows after the last word, need no installation.
                settings = active_singer(binding.singer or {})
                lyric = self.lyrics[token]
                edits = edit_index(musical_layout(binding.singer or {}, track.instrument_id), lyric.vocals, track.instrument_id)
                groups = [
                    g
                    for g in phrase_groups(span.pad, lyric.vocals, self.tempo, edits=edits)
                    if any(start < g[1] and end > g[0] for start, end in ranges[token])
                ]
                if not groups:
                    plans[token] = []
                    continue
                if token not in guides:
                    guides[token] = (resolve_guide(settings, track, self.sequencer, self.config)
                                     if needs_guide(settings, track, [lyric]) else None)
                profiles = resolve_roster(settings, saved)
                if not profiles:
                    if not infer:
                        raise PreparationRequired(f"Prepare Singer vocals for Score {span.track} before exporting.")
                    if installed is None:
                        installed = service.client.voices()["voices"]
                    profiles = resolve_roster(settings, installed)
                require(profiles, f"Install the pinned Singer voice for {span.track} and prepare vocals.")
                plans[token] = [
                    (input_key(p.plan), p, profiles)
                    for p in plan_score_section(
                        track, self.lyrics[token], span.pad, self.tempo, profiles, binding.singer or {}, groups=groups,
                        original=self.active[span.track].pads[self.lyrics[token].pad_index], pair=self.offsets[token],
                        guide=guides[token],
                    )
                ]
            for key, phrase, profiles in plans[token]:
                start = max(span.start, span.origin + phrase.start)
                end = min(span.end, span.origin + phrase.end)
                if start >= end:
                    continue
                offset = start - span.origin - phrase.start + phrase.trim
                if offset or end < span.origin + phrase.end:
                    self.warnings.add(f"Score {span.track} cuts a Singer phrase. Allow more time around consonants.")
                event_count += 1
                require(event_count <= MAX_EVENTS, "Too many Singer events")
                if (key, offset, end - start) not in slices:
                    slices.add((key, offset, end - start))
                    # Container headers and padding can dominate very short compressed cuts.
                    overhead = 44 if audio_format == "wav" else 16 * 1024
                    bytes_needed += (end - start) * 8 + overhead
                events[key].append((binding.id, start, end, offset))
                self.locations.setdefault(key, (phrase, profiles, score_location(track, self.lyrics[token])))
        pending = [p.plan for k, (p, _, _) in self.locations.items() if k not in self.selections]
        require(len(events) <= 4096 and sum(map(neural_count, pending)) <= 4096, "Shorten the Singer export range.")
        if events:
            scratch = max(p.plan["frames"] for p, _, _ in self.locations.values()) * 8 + 44
            require(bytes_needed * 2 + scratch <= budget, "Singer export exceeds temporary storage. Shorten the range.")
        return events

    def render(self, assets, folder, reserve_filecode, references, *, infer, budget, event_count, audio_format="wav"):
        if not self.spans:
            return [], {}
        service = SingerPreparation(directory=folder) if infer else None
        owner = str(uuid4())
        lines = []
        aliases = {}
        files = {}
        credits = set()
        label = self.spans[0].track
        folder = Path(folder)
        try:
            events = self._plan(
                assets, service, infer, min(budget, shutil.disk_usage(folder).free), event_count, audio_format
            )
            if events and audio_format != "wav":
                format_name, _ = _ENCODERS[audio_format]
                self.notes.append(
                    f"Singer audio uses {format_name}. Csound needs libsndfile with this decoder. "
                    "If unavailable, export again with WAV. PCM hashes refer to the audio before encoding."
                )
            # Verify selected recordings before spending CPU on missing ones.
            ordered = sorted(events, key=lambda k: k not in self.selections)
            for key in ordered:
                occurrences = events[key]
                phrase, profiles, label = self.locations[key]
                ref = self.selections.get(key)
                if ref:
                    require(assets is not None, "Missing managed Singer storage")
                    take = assets.restore(key, folder, ref)
                    require(selection(take, profiles) == ref, "Selected Singer voice differs")
                elif infer:
                    with phrase_errors(phrase, label):
                        indices = validate_words(service.client, phrase, lambda: None, label)
                        take = service.prepare(owner, phrase.plan, priority=2, syllable_indices=indices).result()
                else:
                    raise PreparationRequired(f"Prepare Singer vocals for {label} before exporting.")
                require(
                    take.metadata["members"] == phrase.plan.get("ensemble", {}).get("count", 1),
                    "Incomplete Singer ensemble",
                )
                require(
                    take.metadata["frames"] == phrase.plan["frames"]
                    and take.metadata["anchor"] == phrase.plan["notes"][0]["start"],
                    "Singer timing mismatch",
                )
                for profile in profiles:
                    credits.add(
                        f"{profile['credit']} · {profile['bankId']} {profile['version']} {profile.get('terms', '')}".rstrip()
                    )
                offsets = {}
                for identity, start, end, offset in occurrences:
                    frames = end - start
                    if (offset, frames) not in offsets:
                        pcm = permitted_pcm(take.path, offset, frames)
                        checksum = sha256(pcm).hexdigest()
                        if checksum not in aliases:
                            alias = reserve_filecode()
                            name = f"soundin.{alias}"
                            aliases[checksum] = alias
                            path = folder / name
                            file_hash = write_phrase(path, pcm, audio_format)
                            files[name] = path
                            self.notes.append(f"{name} · {frames} frames · PCM SHA-256 {checksum}{file_hash}")
                        offsets[offset, frames] = aliases[checksum]
                    refnum = references.get(identity, self.targets[identity])
                    lines.append(
                        (start / RATE, f"i {refnum} {start / RATE:.12f} {frames / RATE:.12f} {offsets[offset, frames]}")
                    )
                if ref:
                    take.path.unlink()
                else:
                    service.discard(owner, key)
            self.notes.extend(sorted(credits))
            return sorted(lines), files
        except (PreparationRequired, SingerEncodingError, SingerWordError, HarmonyRangeError, SingerReferenceError):
            raise
        except (RendererError, ValueError, TimeoutError) as exc:
            raise ValueError(f"Singer {label} · {exc}. Check the voice installation and prepare vocals again.") from exc
        finally:
            if service is not None:
                service.close()
