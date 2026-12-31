"""Run with .venv/bin/python checks.py. German lookup tests use the local packs."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import wave

import mido
import numpy as np

from score import HOP, RATE, Note, layout, phrases, read_midi, syllables
from singer import align

HERE = Path(__file__).resolve().parent


class ScoreTests(unittest.TestCase):
    def test_track_selection_and_tempo_inside_note(self):
        midi = mido.MidiFile(ticks_per_beat=480)
        tempo = midi.add_track()
        tempo.append(mido.MetaMessage("set_tempo", tempo=1_000_000, time=480))
        for key in (60, 72):
            melody = midi.add_track()
            melody.append(mido.Message("note_on", note=key))
            melody.append(mido.Message("note_on", note=key, velocity=0, time=960))
        with TemporaryDirectory() as folder:
            path = Path(folder) / "tempo.mid"
            midi.save(path)
            with self.assertRaisesRegex(ValueError, "Overlapping"):
                read_midi(path)
            notes, _ = read_midi(path, track=2)
            self.assertEqual(notes, [Note(72, 0, round(1.5 * RATE / HOP))])

    def test_demo_lyrics_and_continuation(self):
        notes, lyrics = read_midi(HERE / "demo.mid")
        self.assertEqual(syllables(lyrics), syllables((HERE / "lyrics.txt").read_text()))
        groups = layout(notes, syllables(lyrics))
        self.assertEqual(groups[-2].phones, ["ay"])
        self.assertEqual(groups[-1].phones, [])
        self.assertEqual(sum(g.frames for g in groups), notes[-1].end)

    def test_pronunciation_and_mismatches(self):
        self.assertEqual(syllables("/s.k.ay/"), syllables("Sky!"))
        self.assertEqual(len(syllables("Hello")), 2)
        with self.assertRaisesRegex(ValueError, "Unknown English"):
            syllables("zzxqj")
        with self.assertRaisesRegex(ValueError, "syllables"):
            layout([Note(60, 0, 30)], syllables("Hello"))
        with self.assertRaisesRegex(ValueError, "connected"):
            layout([Note(60, 0, 20), Note(62, 25, 50)], syllables("sky +"))

    def test_long_pauses_preserve_note_times(self):
        notes = [Note(60, 150, 200), Note(62, 400, 500)]
        parts = list(phrases(layout(notes, syllables("let go"))))
        self.assertEqual(len(parts), 2)
        for (start, groups), note in zip(parts, notes, strict=True):
            self.assertEqual(start + groups[0].frames, note.start)
            self.assertEqual(start + sum(g.frames for g in groups), note.end)

    def test_alignment_keeps_short_consonants(self):
        result = align(np.array([0.0, 100.0, 0.1]), 10)
        self.assertEqual(result, [1, 8, 1])
        with self.assertRaisesRegex(ValueError, "Too few"):
            align(np.ones(3), 2)

    def test_midi_lyric_encodings(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "words.mid"
            for encoding in ("utf-8", "latin1"):
                midi = mido.MidiFile(charset=encoding)
                track = midi.add_track()
                track.append(mido.MetaMessage("lyrics", text="Grüße"))
                track.append(mido.Message("note_on", note=60))
                track.append(mido.Message("note_off", note=60, time=480))
                midi.save(path)
                self.assertEqual(read_midi(path)[1], "Grüße")


@unittest.skipUnless(
    all((HERE / "output" / pack).is_file() for pack in ("g2p-de.zip", "g2p-de-marzipan.zip")),
    "Run fetch_voice.py --german-only for the German language packs",
)
class GermanTests(unittest.TestCase):
    def test_demo_lyrics(self):
        notes, embedded = read_midi(HERE / "demo-de.mid")
        text = (HERE / "lyrics-de.txt").read_text(encoding="utf-8")
        syll = syllables(text, "de")
        self.assertEqual(syllables(embedded, "de"), syll)
        self.assertEqual(len(syll), 14)
        self.assertIsNone(syll[-1])
        self.assertEqual(sum(g.frames for g in layout(notes, syll)), notes[-1].end)

    def test_umlauts_and_syllable_counts(self):
        self.assertEqual(syllables("Schön!", "de"), syllables("/sh.oeh.n/", "de"))
        self.assertEqual(syllables("Gru\u0308ße", "de"), syllables("Grüße", "de"))
        self.assertEqual(len(syllables("Für dich geht der Mond auf.", "de")), 6)
        self.assertEqual(len(syllables("Über Häuser, Bäume, Feuer", "de")), 8)
        self.assertEqual(syllables("Nacht", "de"), syllables("/n.a.xh.t/", "de"))

    def test_secondary_dictionary_and_neural_fallback(self):
        self.assertEqual(syllables("Schnee", "de"), syllables("/sh.n.eh/", "de"))
        # "Sommergrüße" is absent from both lexicons. Exercise the ONNX
        # encoder's final two letter IDs for ü and ß.
        self.assertEqual(syllables("Sommergrüße", "de"), syllables("/z.o.m.er.g.r.ueh.s.ex/", "de"))
        with self.assertRaisesRegex(ValueError, "Unsupported letter"):
            syllables("xyz123!", "de")


class DemoTests(unittest.TestCase):
    def test_exported_audio(self):
        self.check_audio("demo")

    def test_german_audio(self):
        self.check_audio("demo-de")

    def check_audio(self, name):
        notes, _ = read_midi(HERE / f"{name}.mid")
        with wave.open(str(HERE / f"{name}.wav"), "rb") as wav:
            self.assertEqual(wav.getparams()[:3], (1, 2, RATE))
            self.assertEqual(wav.getnframes(), notes[-1].end * HOP)
            audio = np.frombuffer(wav.readframes(wav.getnframes()), "<i2") / 32768.0
        self.assertTrue(0.5 < np.max(np.abs(audio)) < 1)
        left, right = max(zip(notes, notes[1:]), key=lambda pair: pair[1].start - pair[0].end)
        rest = audio[(left.end + 6) * HOP : (right.start - 16) * HOP]
        self.assertLess(np.max(np.abs(rest)), 0.01)

        # Estimate the actual sung pitch from the WAV, independently of model
        # outputs. Use the voiced center of each syllable, away from its coda.
        for note in notes:
            pitches = []
            for fraction in np.linspace(0.16, 0.56, 7):
                center = round((note.start + (note.end - note.start) * fraction) * HOP)
                frame = audio[center - 1536 : center + 1536] * np.hanning(3072)
                ac = np.correlate(frame, frame, "full")[len(frame) - 1 :]
                lag = np.argmax(ac[70:190]) + 70  # demo range, about 230–630 Hz
                if ac[lag] > 0.5 * ac[0]:
                    pitches.append(69 + 12 * np.log2(RATE / (440 * lag)))
            self.assertTrue(pitches, f"Missing voicing for {note}")
            self.assertAlmostEqual(float(np.median(pitches)), note.key, delta=0.75)


if __name__ == "__main__":
    unittest.main()
