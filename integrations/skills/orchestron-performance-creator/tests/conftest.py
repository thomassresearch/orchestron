"""Exercise the packaged CLI against an isolated real API without a listening port."""

from contextlib import contextmanager
from io import BytesIO
import json
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib import request

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "orchestron-patch-creator" / "src"))


@pytest.fixture
def library(tmp_path, monkeypatch):
    with local_library(tmp_path, monkeypatch) as client:
        yield client


@contextmanager
def local_library(tmp_path, monkeypatch):
    from backend.tests.api_test_support import _client

    with _client(tmp_path) as client:
        def send(req, timeout=None):
            assert req.host == "testserver"
            response = client.request(req.get_method(), req.selector, content=req.data, headers=dict(req.header_items()))
            body = BytesIO(response.content)
            if response.is_error:
                raise HTTPError(req.full_url, response.status_code, response.reason_phrase, response.headers, body)
            body.headers = response.headers
            body.status = response.status_code
            return body

        monkeypatch.setattr(request, "urlopen", send)
        yield client


@pytest.fixture
def draft(tmp_path):
    return tmp_path / "draft.json"


@pytest.fixture
def run_cli(draft, capsys):
    from orchestron.cli import orchestron_cli as cli

    def run(*args, error=None, url="http://testserver/api", session=draft):
        code = cli.main(["--api-url", url, "--json", "--session-file", str(session), *map(str, args)])
        output = capsys.readouterr()
        assert code == (1 if error else 0), output.err or output.out
        if error:
            value = json.loads(output.err)["error"]
            assert value["code"] == error, value
            return value
        return json.loads(output.out)["result"]
    return run


@pytest.fixture
def patch_cli(library, capsys):
    from orchestron_patch.cli import orchestron_patch_cli as pc

    def invoke(*args, error=None):
        code = pc.main(["--api-url", "http://testserver/api", "--json", *map(str, args)])
        output = capsys.readouterr()
        assert code == (1 if error else 0), output.err or output.out
        if error:
            problem = json.loads(output.err)["error"]
            assert problem["code"] == error, problem
            return problem
        return json.loads(output.out)["data"]
    return invoke
