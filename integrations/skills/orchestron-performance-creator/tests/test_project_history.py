"""Exercise CLI requests against the app's real project API on a temporary volume."""

from io import BytesIO
from pathlib import Path
import json
from urllib.error import HTTPError

import pytest

from backend.tests.api_test_support import _client
from orchestron.cli import orchestron_cli as cli


def test_project_folders_checkpoints_branches_and_archive(tmp_path, monkeypatch, capsys):
    session = tmp_path / "draft.json"
    archive = tmp_path / "tree.zip"

    def run(*args, success=True):
        code = cli.main(["--api-url", "http://testserver/api", "--json", "--session-file", str(session), *args])
        output = capsys.readouterr()
        assert code == (0 if success else 1), output
        return json.loads(output.out)["result"] if success else json.loads(output.err)["error"]

    with _client(tmp_path) as backend:
        def send(req, timeout):
            response = backend.request(req.get_method(),
                                       req.full_url, headers=dict(req.header_items()), content=req.data)
            if response.is_error:
                raise HTTPError(req.full_url, response.status_code, response.reason_phrase,
                                response.headers, BytesIO(response.content))
            return BytesIO(response.content)

        monkeypatch.setattr(cli.request, "urlopen", send)
        folder = "Sets/A & B"
        run("performances", "folders", "create", folder)
        assert folder in run("performances", "folders", "list")
        run("edit", "begin", "--new", "--arranger", "clips", "--name", "Song", "--folder", folder)
        root = run("edit", "versions", "save", "Original")
        project = root["performance_id"]
        assert [p["id"] for p in run("performances", "list", "--folder", folder)] == [project]
        run("edit", "commit")
        left = run("edit", "versions", "save", "Left")
        assert left["parent_id"] == root["id"]
        run("edit", "begin", "--replace", "--performance", "Song", "--folder", folder, "--version", "original")
        right = run("edit", "versions", "save", "Right")
        assert right["parent_id"] == root["id"]
        run("edit", "versions", "branch", "Left")
        leaf = run("edit", "versions", "save", "Encore")
        assert leaf["parent_id"] == left["id"]
        run("edit", "versions", "rename", right["id"], "Alternate")
        run("edit", "commit", "--folder", "")
        run("edit", "begin", "--performance", project, "--version", "Original")
        backend.put("/api/performances/" + project, json={"description": "New working copy"}).raise_for_status()
        assert "409" in run("edit", "commit", success=False)["message"]
        run("performances", "export-tree", project, "--output", str(archive))
        assert run("performances", "export-tree", project, "--output", str(archive), success=False)["code"] == "output_exists"
        restored = run("performances", "import-tree", str(archive), "--folder", folder)
        assert restored["id"] != project and restored["folder"] == folder
        assert run("edit", "begin", "--performance", restored["id"], success=False)["code"] == "edit_session_in_use"
        replaced = run("edit", "begin", "--replace", "--performance", restored["id"])
        assert json.loads(Path(replaced["recoveryFile"]).read_text())["performanceId"] == project
        assert json.loads(session.read_text())["description"] == "New working copy"
        tree = run("edit", "versions", "list")
        labels = {v["id"]: v["label"] for v in tree}
        assert {v["label"]: labels.get(v["parent_id"]) for v in tree} == {
            "Original": None, "Left": "Original", "Alternate": "Original", "Encore": "Left",
        }
        assert "409" in run("edit", "versions", "delete", "Left", "--mode", "subtree", success=False)["message"]
        encore = next(v["id"] for v in tree if v["label"] == "Encore")
        run("edit", "versions", "delete", "Left", "--mode", "reroot", "--expected-descendants", encore)
        run("edit", "versions", "delete", "Encore", "--mode", "subtree")
        assert {v["label"] for v in run("edit", "versions", "list")} == {"Original", "Alternate"}


@pytest.mark.parametrize("other_writer", [False, True])
def test_delete_current_checkpoint_then_commit(library, run_cli, draft, other_writer):
    from backend.tests.api_test_support import _create_basic_patch

    patch = _create_basic_patch(library)
    run_cli("edit", "begin", "--new", "--name", "From checkpoint")
    run_cli("edit", "add-instrument", "--patch", patch, "--channel", "1")
    version = run_cli("edit", "versions", "save", "Root")
    path = "/api/performances/" + version["performance_id"]
    before = library.get(path).json()
    if other_writer:
        library.put(path, json={"description": "Other writer", "expected_updated_at": before["updated_at"]}).raise_for_status()
    run_cli("edit", "versions", "delete", "Root", "--mode", "reroot")
    after = library.get(path).json()
    session = json.loads(draft.read_text())
    assert "versionBase" not in session["config"] and "versionBase" not in after["config"]
    if other_writer:
        assert session["baseUpdatedAt"] == before["updated_at"]
        assert "409" in run_cli("edit", "commit", error="backend_http_error")["message"]
        assert library.get(path).json()["description"] == "Other writer"
    else:
        assert session["baseUpdatedAt"] == after["updated_at"]
        assert run_cli("edit", "commit")["performanceId"] == version["performance_id"]
