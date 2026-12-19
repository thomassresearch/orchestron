"""Run on stdin inside a provisioned Singer container. No inference or network required."""

from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from singer.engine import Group, fit, envelopes
from singer.install import ROOT, VERSION, install
from singer.lexicon import Chiaki
from singer.protocol import PROFILE, pronunciation


def check():
    adapter = Chiaki(ROOT / VERSION)

    def preview(lang, words, **extra):
        return pronunciation(
            dict(language=lang, words=words, voice=PROFILE["digest"], lexicon=PROFILE["lexicon"], **extra), adapter
        )

    assert len(preview("de", ["Über", "den", "Dächern"])) == 5
    assert len(preview("de", ["Sommerwindlied"])) >= 3
    assert len(preview("en", ["across"])) == 2
    try:
        preview("en", ["zzyzxq"])
    except ValueError as error:
        assert str(error) == "unknown_word:0"
    else:
        raise AssertionError("missing diagnosis")
    override = dict(word=0, phones=["d", "i", "ch"], alphabet="marzipan-1", weights=[1, 2, 1], onsetMs=-50)
    syll = preview("de", ["dich"], overrides=[override])[0]
    assert syll["nucleus"] == 1 and syll["manual"]
    try:
        preview("en", ["dich"], overrides=[override])
    except ValueError as error:
        assert str(error) == "unsupported_alphabet"
    else:
        raise AssertionError("cross-alphabet substitution")
    groups = [Group(60, 20, ["SP"]), Group(60, 20, syll["phones"], syll), Group(64, 50, syll["phones"], syll)]
    durations, alignment, _ = fit(groups, [20, 20, 50], np.ones(7) * 100, 50000)
    assert sum(durations) == 90 and all(d >= 1 for d in durations)
    # The following attack can take at most 35% of the 20-hop vowel and coda.
    assert sum(durations[2:4]) == 13 and durations[2] > durations[3]
    assert alignment[1][1] == round(12 * 512 * 48000 / 44100)
    groups[1].note = dict(
        velocity=50, expression=dict(dynamicsDb=[[0, -6]], tension=[[0, -1], [10000, 1]], pitchCents=[[0, 77]])
    )
    controls = envelopes(groups, 90)
    assert np.isclose(controls["gain"][25], 0.5 * 10 ** (-6 / 20))
    assert controls["tension"][22] < 0 < controls["tension"][38]
    assert np.isclose(controls["pitchCents"][30], 77)
    with TemporaryDirectory() as scratch:
        # The installed model volume is read-only. A bad archive can only touch staging.
        folder = Path(scratch)
        (folder / "previous").touch()
        from unittest.mock import patch
        from io import BytesIO

        with patch("singer.install.urlopen", return_value=BytesIO(b"broken")):
            try:
                install(folder, False)
            except ValueError:
                pass
            else:
                raise AssertionError("bad archive accepted")
        assert list(folder.iterdir()) == [folder / "previous"]
    print("Lexicons, overrides, continuation budgets, expression and rollback passed")


check()
