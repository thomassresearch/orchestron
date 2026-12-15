"""The published CLI must surface compile failures before sending a write."""

from contextlib import redirect_stderr
from io import BytesIO, StringIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from orchestron_patch.cli import orchestron_patch_cli as cli  # noqa: E402


class BackendErrorTests(unittest.TestCase):
    def test_rejected_preflight_never_posts_a_patch(self):
        for body, expected in [
            (b'{"detail":{"diagnostics":["unknown input","bad graph"]}}', "unknown input; bad graph"),
            (b'{"detail":{"message":"graph too large"}}', "graph too large"),
            (b'{"detail":"bad formula"}', "bad formula"),
            (b'{"detail":["bad asset"]}', "bad asset"),
            (b"temporarily offline", "temporarily offline"),
            (b"", "HTTP 422"),
            (b"\xff", "HTTP 422"),
        ]:
            with self.subTest(body=body), tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "test.json"
                path.write_text('{"family":"simple_osc"}')
                for debug in (False, True):
                    stream = StringIO()
                    error = HTTPError("http://testserver/api/patches/compile", 422, "Invalid", {}, BytesIO(body))
                    with patch.object(cli.request, "urlopen", side_effect=error) as send, redirect_stderr(stream):
                        flags = ["--debug"] if debug else []
                        result = cli.main(["--json", *flags, "patch", "create", str(path)])
                    self.assertEqual(result, 1)
                    send.assert_called_once()
                    request = send.call_args.args[0]
                    self.assertEqual(request.get_method(), "POST")
                    self.assertEqual(request.selector, "/api/patches/compile")
                    detail = json.loads(stream.getvalue())["error"]
                    self.assertEqual(detail["code"], "backend_http_error")
                    self.assertIn(expected, detail["message"])
                    self.assertEqual("backend" in detail, debug and body not in (b"", b"\xff"))
