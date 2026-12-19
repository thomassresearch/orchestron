"""Small synthetic traces check the acceptance report without a bank or Docker."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tools.singer_qualification.report import transport


class TransportReport(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.load = [{"start": 10, "totalSeconds": 605}]
        for stage in ("backing", "idle", "prepared", "loaded"):
            vocal = stage in ("prepared", "loaded")
            client = dict(
                browser="test",
                latencySettings={"steadyLowWaterMs": 90},
                start=11000,
                end=611000,
                written=28800128,
                read=28800000,
                vocals=vocal,
                underruns=2,
                overruns=0,
            )
            (self.folder / f"{stage}-browser.json").write_text(json.dumps([client, client]))
            rows = []
            for mode in ("single", "parallel"):
                starts = list(range(0, 28800128, 480000)) if vocal else []
                if mode == "parallel" and stage == "loaded":
                    starts[-1] = starts[-2]
                rows.append(
                    json.dumps(
                        dict(
                            renderer=mode,
                            vocals=vocal,
                            backing_seconds=600,
                            min_second_peak=0.05,
                            rendered=28800128,
                            starts=starts,
                            workers=1,
                            sequencer="test",
                            events=len(starts),
                            requests=8000,
                            refill_ms=[1, 2, 3, 4],
                            misses=0,
                            sha256="test",
                        )
                    )
                )
            (self.folder / f"{stage}-render.jsonl").write_text("\n".join(rows))

    def test_counts_prefetch_and_reports_duplicates_without_hiding_underruns(self):
        result = transport(self.folder, self.load)["conditions"]
        self.assertTrue(result["prepared"]["single"]["exactStarts"])
        self.assertEqual(result["loaded"]["single"]["starts"], 61)
        self.assertFalse(result["loaded"]["parallel"]["exactStarts"])
        self.assertEqual(result["idle"]["single"]["underruns"], 2)

    def test_rejects_short_contention_window(self):
        with self.assertRaises(AssertionError):
            transport(self.folder, [dict(start=10, totalSeconds=590)])
