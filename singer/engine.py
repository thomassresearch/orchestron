"""CPU inference for CHiAKi and UFR DiffSinger ONNX bundles."""

import json
from pathlib import Path
from time import perf_counter

import numpy as np
import onnxruntime as ort
import yaml

import soxr
from dataclasses import dataclass
from backend.app.models.singer import input_key
from .install import ROOT, VERSION, DIGEST
from . import ufr
from .protocol import threads, expand_cuts

HOP, RATE = 512, 44100


@dataclass
class Group:
    key: int
    frames: int
    phones: list
    syllable: dict | None = None
    note: dict | None = None


BANK = ROOT / VERSION / "Chiaki"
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


class Engines(dict):
    """Worker-local sessions shared across all voices of the same model."""

    def __missing__(self, digest):
        if digest == DIGEST:
            self[digest] = Singer()
        elif digest in ufr.VOICES:
            engine = Singer(ufr.ROOT, shared=True)
            self.update(dict.fromkeys(ufr.VOICES, engine))
        else:
            raise KeyError(digest)
        return self[digest]


class Singer:
    def __init__(self, bank: Path = BANK, *, shared=False):
        self.shared = shared
        core = bank / "0_CORE" if shared else bank
        acoustic = core / "dsacoustic" if shared else core
        vocoder = core / "dsvocoder/nsf" if shared else core / "dsvocoder"
        cfg = yaml.safe_load((acoustic / "dsconfig.yaml").read_text())
        voc = yaml.safe_load((vocoder / "vocoder.yaml").read_text())
        for config in (cfg, voc):
            if (config["sample_rate"], config["hop_size"]) != (RATE, HOP):
                raise ValueError("Unsupported voicebank sample rate or hop size.")
        self.depth = np.asarray(cfg["max_depth"], dtype=np.float32)
        self.tokens = json.loads((acoustic / cfg["phonemes"]).read_text())
        self.languages = json.loads((acoustic / cfg["languages"]).read_text())
        ort.disable_telemetry_events()
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads()
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.inter_op_num_threads = 1
        options.add_session_config_entry("session.inter_op.allow_spinning", "0")
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.models = {}
        self.embeds = {}
        self.stage_tokens = {}

        self.options = options
        self.random_models = {}

        def load(name, path):
            if name in ("pitch", "variance", "acoustic", "vocoder"):
                self.random_models[name] = path
            else:
                self.models[name] = self._session(path)

        for stage in ("dur", "pitch", "variance", "acoustic"):
            if shared and stage == "variance":
                continue
            folder = acoustic if stage == "acoustic" else core / ("ds" + stage)
            config = yaml.safe_load((folder / "dsconfig.yaml").read_text())
            if shared:
                self.stage_tokens[stage] = json.loads((folder / config["phonemes"]).read_text())
                for digest, voice in ufr.VOICES.items():
                    embedding = ufr.embedding(bank, voice, stage)
                    self.embeds[digest, stage] = np.fromfile(embedding, dtype="<f4").reshape(1, 1, 256)
            else:
                embedding = folder / (config["speakers"][0] + ".emb")
                self.embeds[DIGEST, stage] = np.fromfile(embedding, dtype="<f4").reshape(1, 1, 384)
            if stage != "acoustic":
                load("linguistic-" + stage, folder / config["linguistic"])
            load(stage, folder / config[stage])
        if shared:
            for name in sorted({voice["vocoder"] for voice in ufr.VOICES.values()}):
                folder = core / "dsvocoder" / name
                config = yaml.safe_load((folder / "vocoder.yaml").read_text())
                load(name, folder / Path(config["model"]).name)
        else:
            load("vocoder", vocoder / voc["model"])

    def _session(self, path):
        session = ort.InferenceSession(str(path), sess_options=self.options, providers=["CPUExecutionProvider"])
        if session.get_providers() != ["CPUExecutionProvider"]:
            raise ValueError("unexpected_provider")
        return session

    def _model(self, stage, plan, solo):
        if stage in self.random_models:
            if solo:
                # ONNX random kernels own advancing state from session creation.
                # Each worker runs one job at a time, so seeding here is isolated.
                seed = input_key([plan["voice"], plan.get("takeRevision", 0), stage])
                self.models.pop(stage, None)
                ort.set_seed(int(seed[:7], 16))
                return self._session(self.random_models[stage])
            if stage not in self.models:
                self.models[stage] = self._session(self.random_models[stage])
        return self.models[stage]

    def render(self, plan, syllables, progress, *, solo=True):
        if "onset" in plan:
            syllables = [dict(s, onsetMs=s["onsetMs"] + plan["onset"][s["word"]]) for s in syllables]
        groups = layout(plan, syllables)
        # Evaluate envelopes in the unsplit time domain. A pitch target must
        # never restart a vibrato delay, a syllable, or a dynamics curve.
        controls_source = groups
        if "cuts" in plan:
            groups = layout(expand_cuts(plan), syllables)
        language = plan["language"]
        times = {}

        def run(stage, **inputs):
            progress(stage)
            start = perf_counter()
            result = self._model(stage, plan, solo).run(None, inputs)
            times[stage] = perf_counter() - start
            return result

        def speaker(stage, count):
            return np.repeat(self.embeds[plan["voice"], stage], count, axis=1)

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
        prefix = language + "/"
        symbols = [prefix + p if prefix + p in self.tokens else p for p in phones]
        for sym in symbols:
            if sym not in self.tokens:
                raise ValueError(f"Voice has no phoneme {sym!r}.")

        def encode(stage):
            table = self.stage_tokens.get(stage, self.tokens)
            return dict(
                tokens=np.array([[table[s] for s in symbols]], np.int64),
                languages=np.array(
                    [[self.languages[language] if s.startswith(prefix) else 0 for s in symbols]], np.int64
                ),
            )

        frames = sum(words)
        encoded, mask = run("linguistic-dur", **encode("dur"), word_div=np.array([counts]), word_dur=np.array([words]))
        (raw,) = run(
            "dur",
            encoder_out=encoded,
            x_masks=mask,
            ph_midi=np.array([[g.key for g in padded for _ in g.phones]]),
            spk_embed=speaker("dur", len(phones)),
        )
        lengths, alignment, warnings = fit(padded, words, raw[0], plan["frames"])
        controls = envelopes([padded[0], *controls_source, padded[-1]], frames)
        if "contour" in plan:
            contour = plan["contour"]
            controls["pitchCents"] += np.interp(np.arange(frames), np.linspace(0, frames - 1, len(contour)), contour)
        durations = np.array([lengths], np.int64)

        encoded, _ = run("linguistic-pitch", **encode("pitch"), ph_dur=durations)
        zeros = np.zeros((1, frames), np.float32)
        ones = np.ones_like(zeros)
        (pitch,) = run(
            "pitch",
            encoder_out=encoded,
            ph_dur=durations,
            **({"note_rest": np.array([[g.phones == ["SP"] for g in padded]], bool)} if self.shared else {}),
            note_midi=np.array([[g.key for g in padded]], np.float32),
            note_dur=np.array([[g.frames for g in padded]], np.int64),
            pitch=ones * 60,
            expr=ones,
            retake=np.ones((1, frames), bool),
            spk_embed=speaker("pitch", frames),
            steps=np.asarray(10, dtype=np.int64),
        )

        pitch += controls["pitchCents"] / 100
        variance = {}
        if not self.shared:
            encoded, _ = run("linguistic-variance", **encode("variance"), ph_dur=durations)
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
            breath += controls["breathiness"] * 6.0
            tension += controls["tension"] * 0.5
            variance = dict(breathiness=breath, tension=tension)
        f0 = (440.0 * np.exp2((pitch - 69.0) / 12.0)).astype(np.float32)
        (mel,) = run(
            "acoustic",
            **encode("acoustic"),
            durations=durations,
            f0=f0,
            **variance,
            gender=zeros,
            velocity=ones,
            spk_embed=speaker("acoustic", frames),
            depth=self.depth,
            steps=np.asarray(20, dtype=np.int64),
        )
        vocoder = ufr.VOICES[plan["voice"]]["vocoder"] if self.shared else "vocoder"
        (waveform,) = run(vocoder, mel=mel, f0=f0)
        if waveform.shape != (1, frames * HOP) or not np.isfinite(waveform).all():
            raise ValueError("Invalid waveform returned by DiffSinger.")
        progress("mixing")
        before = perf_counter()
        dry = waveform[0, PAD * HOP : -PAD * HOP]
        dry *= np.interp(np.arange(len(dry)) / HOP + PAD, np.arange(frames), controls["gain"])
        output = soxr.resample(dry, RATE, 48000, quality="HQ")
        samples = np.zeros(plan["frames"], dtype="<f4")
        length = min(len(samples), len(output))
        samples[:length] = output[:length]
        fade = np.linspace(0, 1, min(192, length // 2))
        samples[: len(fade)] *= fade
        samples[length - len(fade) : length] *= fade[::-1]
        if not np.isfinite(samples).all():
            raise ValueError("invalid_waveform")
        times["resampleMix"] = perf_counter() - before
        return samples.repeat(2).tobytes(), dict(stages=times, alignment=alignment, warnings=warnings)


def layout(plan, syllables):
    groups = []
    previous = -1
    position = 0
    for note in plan["notes"]:
        start, end = (round(note[k] * RATE / (48000 * HOP)) for k in ("start", "end"))
        if start > position:
            groups.append(Group(note["pitch"], start - position, ["SP"]))
        idx = note["syllable"]
        s = syllables[idx] if idx != previous else None
        groups.append(Group(note["pitch"], end - start, s["phones"] if s else [], s, note))
        position, previous = end, idx
    trailing = round(plan["frames"] * RATE / (48000 * HOP)) - position
    if trailing:
        groups.append(Group(groups[-1].key, trailing, ["SP"]))
    return groups


def fit(groups, budgets, raw, frames):
    """Move consonant time into the preceding budget while keeping MIDI vowel anchors."""
    segments = []
    warnings = []
    previous_sung = False
    previous_onset = 0
    offset = 0
    for g, budget in zip((g for g in groups if g.phones), budgets, strict=True):
        n = len(g.phones)
        values = raw[offset : offset + n]
        offset += n
        s = g.syllable
        if not s:
            previous_sung = False
            previous_onset = 0
            segments.append([budget])
            continue
        onset = s["nucleus"]
        weights = np.maximum(0.01, values) * s["weights"]
        if onset:
            prior = segments[-1]
            # Duration prediction sees the whole note including a melisma. It can
            # suggest a second of consonant on a sustained vowel. Limit the
            # unedited onset to 80 ms per phone before applying manual timing.
            tail = prior[previous_onset:]
            available = min(round(0.4 * RATE / HOP), sum(tail) - len(tail))
            if previous_sung:
                available = min(available, int(sum(tail) * 0.35))
            predicted = sum(min(v, 0.08 * RATE / HOP) * w for v, w in zip(values[:onset], s["weights"][:onset]))
            requested = max(onset, round(predicted - s["onsetMs"] * RATE / (1000 * HOP)))
            borrowed = min(requested, available)
            if borrowed != requested or (len(segments) == 1 and borrowed):
                warnings.append("clipped_onset")
            if borrowed:
                segments[-1] = prior[:previous_onset] + align(np.asarray(tail), sum(tail) - borrowed)
            lead = max(onset, borrowed)
            durations = align(weights[:onset], lead) + align(weights[onset:], budget + borrowed - lead)
        else:
            durations = align(weights, budget)
        previous_onset = onset
        previous_sung = True
        segments.append(durations)
    lengths = [n for segment in segments for n in segment]
    position = -PAD
    alignment = []
    for group, segment in zip((g for g in groups if g.phones), segments, strict=True):
        for p, duration in zip(group.phones, segment, strict=True):
            begin = position
            position += duration
            if group.syllable:
                alignment.append(
                    [
                        p,
                        max(0, round(begin * HOP * 48000 / RATE)),
                        min(frames, max(0, round(position * HOP * 48000 / RATE))),
                    ]
                )
    return lengths, alignment, warnings


def envelopes(groups, frames):
    controls = {key: np.zeros(frames, np.float32) for key in ("pitchCents", "tension", "breathiness", "gain")}
    phase = 0
    cursor = 0
    for g in groups:
        sl = slice(cursor, cursor + g.frames)
        cursor += g.frames
        if not g.note:
            controls["gain"][sl] = 1
            continue
        if g.syllable:
            phase = 0
        expr = g.note.get("expression", {})
        x = np.linspace(0, 10000, g.frames)

        def curve(key):
            if key not in expr:
                return 0
            return np.interp(x, *zip(*expr[key]))

        for key in ("pitchCents", "tension", "breathiness"):
            controls[key][sl] = curve(key)
        controls["gain"][sl] = g.note["velocity"] / 100 * 10 ** (curve("dynamicsDb") / 20)
        if v := expr.get("vibrato"):
            seconds = np.arange(g.frames) * HOP / RATE
            speed = 2 * np.pi * v["rateHz"]
            ramp = np.clip((seconds - v["delay"] * g.frames * HOP / RATE / 10000) / 0.055, 0, 1)
            controls["pitchCents"][sl] += np.sin(phase + speed * seconds) * v["depthCents"] * ramp
            phase += speed * g.frames * HOP / RATE
    for key in ("pitchCents", "tension", "breathiness"):
        controls[key] = np.convolve(controls[key], np.array([0.2, 0.6, 0.2], np.float32), mode="same")
    return controls
