"""No bank, Docker, network or production imports required for this protocol check."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import probe


class TestSocket(unittest.TestCase):
    def test_fake(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
            path = Path(tmp) / "test.sock"
            for _ in range(2):  # stale socket on restart
                server = subprocess.Popen(
                    [sys.executable, str(Path(probe.__file__)), "serve", "1", "fake"],
                    env={**os.environ, "SOCKET": str(path)},
                )
                try:
                    with patch.object(probe, "SOCKET", path):
                        self.assertEqual(probe.request("status")[0]["mode"], "0o660")
                        row, data = probe.request("en 1.5")
                        self.assertEqual(row["provider"], "synthetic")
                        self.assertEqual(len(data), 72000 * 8)
                        stereo = np.frombuffer(data, "<f4").reshape(-1, 2)
                        self.assertEqual(stereo[7, 0], 0.5)
                        self.assertEqual(stereo[17, 1], -0.25)
                        with self.assertRaisesRegex(RuntimeError, "unknown fixture"):
                            probe.request("de 2000")
                        self.assertEqual(data, probe.request("de 1.5")[1])
                finally:
                    server.terminate()
                    server.wait(timeout=5)


if __name__ == "__main__":
    unittest.main()
