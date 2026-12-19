"""Offline word lookup and G2P decoding for OpenUtau's German Marzipan pack."""

from pathlib import Path
from zipfile import ZipFile

import numpy as np
import onnxruntime as ort

FOLDER = Path(__file__).resolve().parent / "output"

# The pinned model has 34 input IDs including four reserved ones. Its last
# four letters are ä, ö, ü, ß. Inserting ë would shift ß outside the embedding.
LETTERS = {c: i for i, c in enumerate("abcdefghijklmnopqrstuvwxyzäöüß", start=4)}
PHONES = (
    "a er eh e ih i uh u oh o ueh ue oeh oe ex ei au eu w j p t k f s sh ch "
    "xh h pf ts tsh th m n ng b d g v z l r dsh zh rh rr rx dh q vf cl"
).split()

# OpenUtau's larger German lexicon uses a different alphabet. Convert it to
# the Marzipan symbols the bank accepts. Here 'ih' is the long i in 'Lied'.
TO_MARZIPAN = {
    "aa": "a",
    "ae": "e",
    "ah": "a",
    "ao": "o",
    "aw": "au",
    "ax": "ex",
    "ay": "ei",
    "cc": "ch",
    "ch": "tsh",
    "ee": "eh",
    "eh": "e",
    "ex": "er",
    "hh": "h",
    "ih": "i",
    "iy": "ih",
    "jh": "dsh",
    "ohh": "oeh",
    "ooh": "oh",
    "oy": "eu",
    "rr": "r",
    "ue": "ueh",
    "uh": "u",
    "uw": "uh",
    "x": "xh",
    "y": "j",
    "yy": "ue",
}


def predict(word: str, model: ort.InferenceSession) -> list[str]:
    """Decode one word. The transducer either emits a phone or advances one letter."""
    try:
        src = np.array([[LETTERS[c] for c in word]], dtype=np.int32)
    except KeyError as exc:
        raise ValueError(f"Unsupported letter in {word!r}. Spell it out or supply /phonemes/.") from exc
    cursor = np.zeros(1, dtype=np.int32)
    history = [2]
    result = []
    while cursor[0] < len(word):
        tgt = np.array([history], dtype=np.int32)
        (output,) = model.run(None, {"src": src, "tgt": tgt, "t": cursor})
        token = int(output[0])
        if token == 2:
            cursor[0] += 1
        elif 4 <= token < 4 + len(PHONES) and len(history) < 48:
            result.append(PHONES[token - 4])
            history.append(token)
        else:
            raise ValueError(f"Couldn't pronounce {word!r}. Try shorter words or /phonemes/.")
    return ["r" if p == "rh" else p for p in result]


def lookup(pack: Path, wanted: set[str]) -> dict[str, list[str]]:
    if not pack.is_file():
        raise ValueError("Missing German pronunciation pack. Run fetch_voice.py --german-only once.")
    entries = {}
    with ZipFile(pack) as archive:
        for line in archive.read("dict.txt").decode("utf-8-sig").splitlines():
            word, _, phones = line.partition("  ")
            if word in wanted:
                entries.setdefault(word, phones.split())
    return entries


def pronunciations(words: set[str]) -> dict[str, list[str]]:
    if not words:
        return {}
    pack = FOLDER / "g2p-de-marzipan.zip"
    # Fall through to the second lexicon for entries outside the voice's
    # alphabet (e.g. the nonstandard "ai" in the first spelling of "welch").
    entries = {word: phones for word, phones in lookup(pack, words).items() if all(p in PHONES for p in phones)}
    if missing := words - entries.keys():
        for word, phones in lookup(FOLDER / "g2p-de.zip", missing).items():
            entries[word] = [TO_MARZIPAN.get(p, p) for p in phones]
    if missing := words - entries.keys():
        ort.disable_telemetry_events()
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        with ZipFile(pack) as archive:
            model = ort.InferenceSession(
                archive.read("g2p.onnx"), sess_options=options, providers=["CPUExecutionProvider"]
            )
        for word in sorted(missing):
            entries[word] = predict(word, model)
    return entries
