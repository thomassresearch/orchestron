"""Check the platform's real file lock against a second creator process."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

SKILL = Path(__file__).resolve().parents[1] / "skills/orchestron-performance-creator"
sys.path.insert(0, str(SKILL / "src"))

from orchestron.song_session import session_lock  # noqa: E402


class DraftLockTests(unittest.TestCase):
    def test_competing_process_cannot_replace_or_backup_a_locked_draft(self):
        def begin(path, name, *, busy=False):
            result = subprocess.run(
                [sys.executable, "-IB", SKILL / "scripts/orchestron_cli.py", "--json", "--session-file", path,
                 "edit", "begin", "--new", "--offline", "--replace", "--name", name],
                cwd=path.parent, text=True, capture_output=True, timeout=30,
            )
            self.assertEqual(result.returncode, int(busy), result.stderr or result.stdout)
            if busy:
                error = json.loads(result.stderr)["error"]
                self.assertEqual(error["code"], "session_busy")
                self.assertFalse(error["stateChanged"])
                return None
            return json.loads(result.stdout)["result"]

        with TemporaryDirectory(prefix="orchestron lock ") as directory:
            draft = Path(directory) / "My song.json"
            begin(draft, "Original")
            saved = draft.read_bytes()
            with session_lock(draft):
                begin(draft, "Concurrent replacement", busy=True)
                begin(draft.with_name("Other song.json"), "Independent")
                self.assertEqual(draft.read_bytes(), saved)
                self.assertFalse(list(draft.parent.glob("*.recovery-*.json")))
            replaced = begin(draft, "Later replacement")
            self.assertEqual(json.loads(draft.read_bytes())["name"], "Later replacement")
            self.assertEqual(Path(replaced["recoveryFile"]).read_bytes(), saved)


if __name__ == "__main__":
    unittest.main()
