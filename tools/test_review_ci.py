"""Exercise the PR filters and reports with only the runner's standard library."""

from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tools import review_ci as ci


class SelectionTests(unittest.TestCase):
    def test_build_and_shared_sources_run_every_consumer(self):
        for path in ("Makefile", "backend/app/api/app_state.py", "backend/tests/fixtures/patches/shared.json",
                     ".github/workflows/application.yml", "uv.lock", "tools/review_ci.py", "Dockerfile"):
            with self.subTest(path=path):
                self.assertEqual(ci.select([path]), list(ci.SUITES))

    def test_client_and_host_contracts(self):
        for path in ("frontend/src/App.tsx", ".nvmrc", "examples/instruments/template/analog_drumkit.patch.json"):
            with self.subTest(path=path):
                self.assertEqual(ci.select([path]), ["frontend", "skills", "browser"])
        self.assertEqual(ci.select(["host-midi-helper/src/main.rs"]), ["host-midi"])
        self.assertEqual(ci.select(["backend/tools/fixture_server.py"]), ["backend", "skills", "browser", "host-midi"])
        for path in ("integrations/skills/orchestron-patch-creator/references/examples.md",
                     "integrations/tests/test_plugin_package.py", "tools/sync_skill_commands.py"):
            with self.subTest(path=path):
                self.assertEqual(ci.select([path]), ["skills"])

    def test_performance_creator_checks_native_windows_draft_locks(self):
        for path in ("integrations/skills/orchestron-performance-creator/src/orchestron/song_session.py",
                     "integrations/skills/orchestron-performance-creator/uv.lock",
                     "integrations/tests/test_draft_lock.py"):
            with self.subTest(path=path):
                self.assertEqual(ci.select([path]), ["skills", "windows-drafts"])

    def test_stable_union_and_documentation(self):
        self.assertEqual(ci.select(["README.md", "documentation/manual.json", ""]), [])
        self.assertEqual(ci.select(["host-midi-helper/Cargo.lock", "integrations/plugin.json",
                                    "host-midi-helper/README.md"]), ["skills", "host-midi"])


class ReportTests(unittest.TestCase):
    def test_zero_context_hunks(self):
        changes = ci.edited_lines(
            "diff --git a/one b/one\n--- a/one\n+++ b/one\n@@ -1 +1,2 @@\n-old\n+first\n+second\n"
            "@@ -20 +21 @@ fn\n-foo\n+++ b/fake\n@@ -35,2 +35,0 @@\n-delete\n-me\n"
            "diff --git a/new file b/new file\n--- /dev/null\n+++ b/new file\t\n@@ -0,0 +1 @@\n+new\n"
            "diff --git a/gone b/gone\n--- a/gone\n+++ /dev/null\n@@ -1 +0,0 @@\n-bye\n"
        )
        self.assertEqual(changes, {"one": {1, 2, 21}, "new file": {1}})

    def summary(self, suite, edits, counts):
        with redirect_stdout(StringIO()) as output:
            ci.report(suite, edits, counts)
        return output.getvalue()

    def test_python_keeps_exit_arcs_and_ignores_unchanged_origins(self):
        file = "backend/app/one.py"
        with TemporaryDirectory() as folder:
            path = Path(folder)
            (path / "backend.json").write_text(json.dumps({"files": {file: {
                "executed_branches": [[1, 2], [1, 3], [3, 5]], "missing_branches": [[3, -1], [7, 8]],
            }}}))
            counts = ci.branch_counts("backend", path)
        output = self.summary("backend", {file: {3}, "backend/tests/test_foo.py": {1},
                                         "backend/app/lost.py": {1}}, counts)
        self.assertIn("1/2 (50.0%)", output)
        self.assertIn("backend/app/lost.py", output)
        self.assertNotIn("test_foo.py", output)

    def test_v8_ignores_unedited_arms_and_counts_dash_and_zero_as_misses(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)
            (path / "frontend").mkdir()
            (path / "frontend/lcov.info").write_text(
                "TN:\nSF:src/one.ts\nBRDA:2,0,0,1\nBRDA:4,1,0,-\nBRDA:4,1,1,0\nBRDA:4,1,2,10\nend_of_record\n"
                "SF:src/two.ts\nBRDA:4,1,0,20\nend_of_record\n"
            )
            counts = ci.branch_counts("frontend", path)
        output = self.summary("frontend", {"frontend/src/one.ts": {4}}, counts)
        self.assertIn("1/3 (33.3%)", output)
        self.assertNotIn("two.ts", output)
        self.assertIn("No measured", self.summary("frontend", {}, counts))
