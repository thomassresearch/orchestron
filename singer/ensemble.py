"""CPU choir DSP. Each scheduler turn renders at most one neural performance."""

from collections import OrderedDict
from hashlib import sha256
from time import perf_counter

import numpy as np

from backend.app.models.singer import bank_plans, input_key, neural_count, section_sources


def assignments(plan):
    """Map each singer to a neural source in that singer's bank, cycling within a bank."""
    group = plan["ensemble"]
    banks = len(group["voices"])
    passes = neural_count(plan)
    for i in range(group["count"]):
        bank = i % banks
        sources = range(bank, passes, banks)
        yield sources[(i // banks) % len(sources)]


def render_sources(group):
    for index, section in enumerate(group["sections"]):
        for bank, member, peers, line in section_sources(group["mode"], section):
            yield index, bank, member, peers, line


def sources(group):
    for index, bank, member, peers, _ in render_sources(group):
        yield index, bank, member, peers


def variation(part, group, i):
    # PCG64 is local to one member. Changing the target size never rerolls earlier members.
    seed = input_key([group["seed"], part.get("takeRevision", 0), part["voice"], i])
    rng = np.random.Generator(np.random.PCG64(int(seed[:16], 16)))
    return dict(
        level=float(rng.uniform(-1, 1)) * group["levelSpreadDb"],
        timing=float(rng.uniform(-1, 1)) * group["timingSpreadMs"],
        pitch=rng.uniform(-group["pitchSpreadCents"], group["pitchSpreadCents"], 2 + part["frames"] // 14400).tolist(),
        onset=rng.uniform(-group["timingSpreadMs"], group["timingSpreadMs"], len(part["words"])).tolist(),
    )


def doubled(samples, variation):
    """A variable fractional delay. Integrate a slow detune contour, keeping the release in place."""
    cents = np.asarray(variation["pitch"])
    rate = np.exp2(cents / 1200)
    steps = np.linspace(0, len(samples) - 1, len(rate))
    drift = np.r_[0, np.cumsum(((rate[1:] + rate[:-1]) * 0.5 - 1) * np.diff(steps))]
    drift -= np.linspace(0, drift[-1], len(drift))
    drift += variation["timing"] * 48
    x = np.arange(len(samples))
    edge = np.minimum(np.minimum(x, len(samples) - 1 - x) / 9600, 1)
    offset = np.interp(x, steps, np.clip(drift, -2400, 2400))
    return np.interp(x + edge * offset, x, samples)


class Ensemble:
    """A worker-local LRU of mono neural performances. Only complete mixes leave the renderer."""

    def __init__(self, engines, budget=96 << 20):
        self.engines = engines
        self.cache = OrderedDict()
        self.budget = budget
        self.used = 0

    def step(self, plan, syllables, path, progress, i):
        g = plan["ensemble"]
        sections = g.get("sections")
        if sections:
            index, bank, member, targets, line = list(render_sources(g))[i]
            section = sections[index]
            count = len(section["banks"])
            base = bank_plans(plan)[bank]
            part = dict(base, notes=[dict(n, pitch=p) for n, p in zip(base["notes"], line["pitches"], strict=True)])
            for entry in section.get("expressions", ()):
                if entry["bank"] == bank:
                    for row in entry["notes"]:
                        note = part["notes"][row["index"]]
                        if row["expression"]:
                            note["expression"] = row["expression"]
                        else:
                            note.pop("expression", None)
            if "cuts" in line:
                part["cuts"] = line["cuts"]
            level = section["levelDb"]
            identity = [index, member] if len(sections) > 1 else member
        else:
            bank = i % len(g["voices"])
            part = bank_plans(plan)[bank]
            count = g["count"]
            member = identity = i
            targets = [j for j, source in enumerate(assignments(plan)) if source == i]
            level = 0
        var = variation(part, g, identity)
        # Level and pan are downstream of synthesis. Key includes adapter and recipe identities.
        performance = dict(part, contour=var["pitch"], onset=var["onset"])
        key = input_key([performance, g["voices"][bank], identity, g["seed"]])
        hit = key in self.cache
        if hit:
            samples, metadata = self.cache.pop(key)
        else:
            engine = self.engines[part["voice"]]
            pcm, metadata = engine.render(performance, syllables[bank], progress, solo=False)
            samples = np.frombuffer(pcm, "<f4").reshape(part["frames"], 2)[:, 0].copy()
            while self.cache and (self.used + samples.nbytes > self.budget or len(self.cache) >= 64):
                self.used -= self.cache.popitem(last=False)[1][0].nbytes
            self.used += samples.nbytes
        self.cache[key] = (samples, metadata)
        progress("mixing")
        begin = perf_counter()
        # A single float32 scratch pair per interleaved job, never N stereo files.
        scratch = path.with_suffix(".mix")
        mix = np.memmap(scratch, dtype="<f4", mode="r+" if i else "w+", shape=(part["frames"], 2))
        members = 0
        for j in targets:
            members += 1
            settings = variation(part, g, [index, j] if sections and len(sections) > 1 else j)
            audio = samples if member == j else doubled(samples, settings)
            # Symmetric equal-power field. Odd ensembles retain a centre voice.
            position = (j / (count - 1) - 0.5) * 1.6 if count > 1 else 0
            angle = (1 + position) * np.pi / 4
            gain = 10 ** ((settings["level"] + level) / 20)
            mix[:, 0] += audio * (np.sqrt(2) * np.cos(angle) * gain)
            mix[:, 1] += audio * (np.sqrt(2) * np.sin(angle) * gain)
        meta = dict(
            metadata,
            bank=bank,
            cacheHit=hit,
            sourceDigest=sha256(samples).hexdigest(),
            added=members,
            stages={} if hit else metadata["stages"],
        )
        last = i + 1 == neural_count(plan)
        raw = mix.tobytes() if last else None
        del mix
        meta["mixSeconds"] = perf_counter() - begin
        return raw, meta


def finish(plan, pcm, rows):
    g = plan["ensemble"]
    size = g["count"]
    unique = len({r["sourceDigest"] for r in rows})
    warnings = sorted({w for r in rows for w in r["warnings"]})
    coherent = not g["pitchSpreadCents"] and not g["timingSpreadMs"]
    if unique < len(rows) or (unique < size and coherent):
        warnings.append("duplicate_members")
    # Fixed law, no audio-dependent peak normalisation. Fully coherent copies scale by 1/N.
    gain = size**-0.68
    if coherent or unique < len(rows):
        gain = unique**0.32 / size
    output = np.frombuffer(pcm, "<f4") * np.float32(gain)
    if not np.isfinite(output).all() or sum(r["added"] for r in rows) != size:
        raise ValueError("incomplete_mix")
    stages = {}
    for row in rows:
        for key, value in row["stages"].items():
            stages[key] = stages.get(key, 0) + value
    stages["ensembleMix"] = sum(r["mixSeconds"] for r in rows)
    return output.tobytes(), dict(
        warnings=warnings,
        stages=stages,
        alignment=rows[0]["alignment"],
        alignments=[next(r["alignment"] for r in rows if r["bank"] == b) for b in range(len(g["voices"]))],
        profiles=[v["digest"] for v in g["voices"]],
        members=size,
        neural=len(rows),
        cacheHits=sum(r["cacheHit"] for r in rows),
        sourceDigests=[r["sourceDigest"] for r in rows],
    )
