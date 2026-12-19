"""Offline word lookup and G2P decoding for OpenUtau's German Marzipan pack."""

from zipfile import ZipFile

import numpy as np
import onnxruntime as ort

import cmudict
import json
from .protocol import PROFILE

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


class Lexicon:
    """The inventory and lexical adapter are independent of acoustic session loading."""

    def __init__(self, root, tokens, profile):
        inventory = {}
        for language in profile["languages"]:
            inventory[language] = {
                p.split("/")[-1]: idx
                for p, idx in tokens.items()
                if p.startswith(language + "/") or p in ("hh", "cl", "vf")
            }
        self.profile = dict(profile, inventory=inventory)
        self.lexicons = {"en": {}, "de": {}}
        with cmudict.dict_stream() as stream:
            for line in stream:
                word, _, rest = line.decode().partition(" ")
                phones = ["ax" if p == "ah0" else p.rstrip("012") for p in rest.partition("#")[0].lower().split()]
                self.lexicons["en"].setdefault(word, phones)
        ort.disable_telemetry_events()
        for name in ("g2p-de-marzipan.zip", "g2p-de.zip"):
            with ZipFile(root / name) as archive:
                if name == "g2p-de-marzipan.zip":
                    opts = ort.SessionOptions()
                    opts.intra_op_num_threads = 1
                    opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
                    self.g2p = ort.InferenceSession(archive.read("g2p.onnx"), opts, providers=["CPUExecutionProvider"])
                for line in archive.read("dict.txt").decode("utf-8-sig").splitlines():
                    word, _, raw = line.partition("  ")
                    phones = raw.split()
                    if name == "g2p-de.zip":
                        phones = [TO_MARZIPAN.get(p, p) for p in phones]
                    if phones and all(p in inventory["de"] for p in phones):
                        self.lexicons["de"].setdefault(word, phones)

    def lookup(self, language, words):
        vocab = self.lexicons[language]
        result = {w: vocab[w] for w in words if w in vocab}
        if language == "de":
            unknown = words - result.keys()
            if sum(map(len, unknown)) > 512:
                raise ValueError("prediction_limit")
            for w in unknown:
                if all(c in LETTERS for c in w):
                    try:
                        result[w] = predict(w, self.g2p)
                    except ValueError:
                        continue
        return result

    def nuclei(self, language, phones):
        vowels = [i for i, p in enumerate(phones) if p[0] in "aeiou"]
        if language == "de":
            vowels = [
                i
                for i in vowels
                if not (phones[i] == "er" and i - 1 in vowels and phones[i - 1] not in ("au", "ei", "eu"))
            ]
        return vowels


class Chiaki(Lexicon):
    def __init__(self, root):
        super().__init__(root, json.loads((root / "Chiaki/files/phonemes.json").read_text()), PROFILE)
