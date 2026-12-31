"""CPU inference for the unmodified CHiAKi v1.8.1 DiffSinger ONNX bundle."""

import json
from pathlib import Path
from time import perf_counter

import numpy as np
import onnxruntime as ort
import yaml

from score import Group, HOP, RATE, phrases

BANK = Path(__file__).resolve().parent / "output" / "Chiaki"
PAD = 8  # silence for the models at both ends, removed before export


def align(weights: np.ndarray, frames: int) -> list[int]:
    """Round cumulative phone boundaries without changing the word duration."""
    if frames < len(weights):
        raise ValueError(f"Too few frames ({frames}) for {len(weights)} phonemes.")
    weights = np.maximum(weights, 0.01)
    edges = np.rint(weights.cumsum() / weights.sum() * frames).astype(int)
    result = []
    pos = 0
    for i, edge in enumerate(edges):
        end = min(max(pos + 1, int(edge)), frames - (len(edges) - 1 - i))
        result.append(end - pos)
        pos = end
    return result


class Singer:
    def __init__(self, threads: int, bank: Path = BANK, *, language: str = "en"):
        if not (bank / "dsconfig.yaml").is_file():
            raise ValueError(f"Missing CHiAKi under {bank}. Run fetch_voice.py once.")
        cfg = yaml.safe_load((bank / "dsconfig.yaml").read_text())
        voc = yaml.safe_load((bank / "dsvocoder/vocoder.yaml").read_text())
        for config in (cfg, voc):
            if (config["sample_rate"], config["hop_size"]) != (RATE, HOP):
                raise ValueError("Unsupported voicebank sample rate or hop size.")
        self.depth = np.asarray(cfg["max_depth"], dtype=np.float32)
        self.tokens = json.loads((bank / cfg["phonemes"]).read_text())
        self.language = language
        self.language_id = json.loads((bank / cfg["languages"]).read_text())[language]
        ort.disable_telemetry_events()
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.models = {}
        self.embeds = {}

        def load(name, path):
            self.models[name] = ort.InferenceSession(
                str(path), sess_options=options, providers=["CPUExecutionProvider"]
            )

        for stage in ("dur", "pitch", "variance", "acoustic"):
            folder = bank if stage == "acoustic" else bank / ("ds" + stage)
            config = yaml.safe_load((folder / "dsconfig.yaml").read_text())
            embedding = folder / (config["speakers"][0] + ".emb")
            self.embeds[stage] = np.fromfile(embedding, dtype="<f4").reshape(1, 1, 384)
            if stage != "acoustic":
                load("linguistic-" + stage, folder / config["linguistic"])
            load(stage, folder / config[stage])
        load("vocoder", bank / "dsvocoder" / voc["model"])

    def render(self, groups: list[Group]) -> tuple[np.ndarray, dict[str, float]]:
        audio = np.zeros(sum(g.frames for g in groups) * HOP, dtype=np.float32)
        totals = {}
        for start, phrase in phrases(groups):
            samples, times = self._phrase(phrase)
            # Taper boundaries, including scores starting on a voiced frame.
            fade = np.linspace(0, 1, round(RATE * 0.004))
            samples[: len(fade)] *= fade
            samples[-len(fade) :] *= fade[::-1]
            audio[start * HOP : start * HOP + len(samples)] = samples
            for stage, elapsed in times.items():
                totals[stage] = totals.get(stage, 0) + elapsed
        return audio, totals

    def _phrase(self, groups: list[Group]) -> tuple[np.ndarray, dict[str, float]]:
        times = {}

        def run(stage, **inputs):
            start = perf_counter()
            result = self.models[stage].run(None, inputs)
            times[stage] = perf_counter() - start
            return result

        def speaker(stage, count):
            return np.repeat(self.embeds[stage], count, axis=1)

        # Melismas have multiple pitch targets sharing one duration budget.
        padded = [Group(groups[0].key, PAD, ["SP"]), *groups, Group(groups[-1].key, PAD, ["SP"])]
        words, counts, phones = [], [], []
        for g in padded:
            if g.phones:
                counts.append(len(g.phones))
                words.append(g.frames)
                phones.extend(g.phones)
            else:
                words[-1] += g.frames
        prefix = self.language + "/"
        symbols = [p if p in ("hh", "SP", "cl", "vf") else prefix + p for p in phones]
        for sym in symbols:
            if sym not in self.tokens:
                raise ValueError(f"CHiAKi has no phoneme {sym!r}.")
        tokens = dict(
            tokens=np.array([[self.tokens[s] for s in symbols]], np.int64),
            languages=np.array([[self.language_id if s.startswith(prefix) else 0 for s in symbols]], np.int64),
        )
        frames = sum(words)
        encoded, mask = run("linguistic-dur", **tokens, word_div=np.array([counts]), word_dur=np.array([words]))
        (raw,) = run(
            "dur",
            encoder_out=encoded,
            x_masks=mask,
            ph_midi=np.array([[g.key for g in padded for _ in g.phones]]),
            spk_embed=speaker("dur", len(phones)),
        )
        lengths = []
        for count, budget in zip(counts, words, strict=True):
            offset = len(lengths)
            lengths.extend(align(raw[0, offset : offset + count], budget))
        durations = np.array([lengths], np.int64)

        encoded, _ = run("linguistic-pitch", **tokens, ph_dur=durations)
        zeros = np.zeros((1, frames), np.float32)
        ones = np.ones_like(zeros)
        (pitch,) = run(
            "pitch",
            encoder_out=encoded,
            ph_dur=durations,
            note_midi=np.array([[g.key for g in padded]], np.float32),
            note_dur=np.array([[g.frames for g in padded]], np.int64),
            pitch=ones * 60,
            expr=ones,
            retake=np.ones((1, frames), bool),
            spk_embed=speaker("pitch", frames),
            steps=np.asarray(10, dtype=np.int64),
        )

        encoded, _ = run("linguistic-variance", **tokens, ph_dur=durations)
        breath, tension = run(
            "variance",
            encoder_out=encoded,
            ph_dur=durations,
            pitch=pitch,
            breathiness=zeros,
            tension=zeros,
            retake=np.ones((1, frames, 2), bool),
            spk_embed=speaker("variance", frames),
            steps=np.asarray(40, dtype=np.int64),
        )
        f0 = (440.0 * np.exp2((pitch - 69.0) / 12.0)).astype(np.float32)
        (mel,) = run(
            "acoustic",
            **tokens,
            durations=durations,
            f0=f0,
            tension=tension,
            breathiness=breath,
            gender=zeros,
            velocity=ones,
            spk_embed=speaker("acoustic", frames),
            depth=self.depth,
            steps=np.asarray(20, dtype=np.int64),
        )
        (waveform,) = run("vocoder", mel=mel, f0=f0)
        if waveform.shape != (1, frames * HOP) or not np.isfinite(waveform).all():
            raise ValueError("Invalid waveform returned by CHiAKi.")
        return waveform[0, PAD * HOP : -PAD * HOP], times
