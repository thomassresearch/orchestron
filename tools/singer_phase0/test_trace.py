"""Synthetic ordered deliveries exercise the worklet counter interpretation."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from report import playback
from trace_report import analyze


class TestTrace(unittest.TestCase):
    def setUp(self):
        self.server = dict(
            rows=[[i, i, i + 3, 2, 0, 0, 0, 0, 3072, 0, i + 4] for i in (0, 90, 155)], gc=[], gaps=[], delta={}
        )
        self.client = [
            [0, 0, 0, 0, 5, 0, 3072, 0],
            [55, 2304, 3072, 0, 96, 3072, 6144, 10],
            [125, 4480, 6144, 10, 166, 6144, 9216, 12],
        ]

    def test_adjacent_quanta_and_recovery(self):
        report = analyze(self.client, self.server, 12, [])
        self.assertEqual(report["episodes"], 2)
        self.assertEqual(report["silence_ms"], 32)
        first, second = report["losses_or_injections"]
        self.assertEqual((first["callbacks"], second["callbacks"]), (10, 2))
        self.assertEqual(first["previous_buffer_ms"], 64)
        self.assertEqual(first["playable_at_send_ms"], 16)

    def test_incomplete_tail_cannot_hide_loss(self):
        self.client[-1][4:] = [0] * 4
        self.assertEqual(analyze(self.client, self.server, 10, [])["episodes"], 1)
        with self.assertRaisesRegex(AssertionError, "outside observed"):
            analyze(self.client, self.server, 12, [])

    def test_reject_bad_sequence(self):
        self.client[1][6] += 32
        with self.assertRaises(AssertionError):
            analyze(self.client, self.server, 12, [])

    def test_voice_and_initial_peak_cannot_mask_stopped_backing(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            browser = dict(read=28_800_000, sampleRate=48000, vocals=True, start=0, end=600000, underruns=0)
            (root / "prepared-browser.json").write_text(json.dumps([dict(browser, port=p) for p in ("18871", "18872")]))
            render = dict(
                start=0,
                end=600,
                backing_peak=0.09,
                backing_seconds=600,
                backing_end_step=19872,
                replay_original=False,
                vocals=True,
                rendered=28_800_000,
            )
            for peak in (0.09, 0):
                (root / "prepared-render.jsonl").write_text(
                    "\n".join(
                        json.dumps(dict(render, renderer=m, min_second_peak=peak)) for m in ("single", "parallel")
                    )
                )
                if peak:
                    playback(root, "prepared")
                else:
                    with self.assertRaises(AssertionError):
                        playback(root, "prepared")


if __name__ == "__main__":
    unittest.main()
