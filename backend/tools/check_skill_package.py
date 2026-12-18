"""Exercise both shipped creators over HTTP without importing their source packages."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from backend.tools.fixture_server import fixture_server
from integrations.build_plugin import build_archive

ROOT = Path(__file__).resolve().parents[2]
INTEGRATIONS = ROOT / "integrations"
FIXTURE = ROOT / "backend/tests/fixtures/patches/performance_controller_midi.patch.json"


def exercise(root: Path) -> None:
    with ZipFile(build_archive(INTEGRATIONS)) as archive:
        archive.extractall(root / "plugin")
    skills = root / "plugin/orchestron/skills"
    performance = skills / "orchestron-performance-creator"
    author = performance / "scripts/orchestron_cli.py"
    designer = skills / "orchestron-patch-creator/scripts/orchestron_patch_cli.py"
    work = root / "work"
    draft = work / "draft.json"

    def run(script, address, *args):
        command = [sys.executable, "-IB", script, "--json", "--api-url", f"http://{address}/api"]
        if script == author:
            command.extend(["--session-file", draft])
        raw = subprocess.check_output([*command, *args], cwd=work, text=True, timeout=90)
        return json.loads(raw)["result" if script == author else "data"]

    with fixture_server(root / "source") as source:
        subprocess.run(
            [sys.executable, INTEGRATIONS / "tests/performance_creator_acceptance.py",
             "--cli", author, "--skill", performance, "--work", work, "--api", f"http://{source}/api",
             "--patch", FIXTURE],
            cwd=root, check=True, timeout=300,
        )
        run(author, source, "edit", "abort", "--delete-runtime")
        assert run(author, source, "sessions", "list") == []
    for mode in ("midi", "score"):
        with ZipFile(work / f"{mode}.orch.zip") as bundle:
            assert bundle.testzip() is None
            assert any(path.endswith(".csd") for path in bundle.namelist())
            assert any(path.endswith(".mid") for path in bundle.namelist()) == (mode == "midi")

    native = work / "native.orch.zip"
    with ZipFile(native) as bundle:
        original = json.loads(bundle.read("performance.orch.json"))["performance"]["config"]
    with fixture_server(root / "destination") as destination:
        assert run(designer, destination, "patch", "list") == []
        args = ("performances", "import", native, "--on-conflict", "fail")
        run(author, destination, *args, "--dry-run")
        assert run(designer, destination, "patch", "list") == []
        imported = run(author, destination, *args)
        project = imported["performance"]["performanceId"]
        saved = run(author, destination, "performances", "get", project)["config"]
        for field in ("clipArrangement", "clipHistory"):
            assert saved["sequencer"][field] == original["sequencer"][field]
        run(author, destination, "edit", "begin", "--performance", project)
        assert run(author, destination, "edit", "undo")["state"]["changed"]
        assert run(author, destination, "edit", "redo")["state"]["changed"]
        run(author, destination, "edit", "validate")

        [patch] = run(designer, destination, "patch", "list")
        assert {item["patchId"] for item in saved["instruments"]} == {patch["id"]}
        assert patch["id"] != original["instruments"][0]["patchId"]
        edit = ("patch", "edit", patch["id"], "--set", "setting.default=0.35")
        plan = run(designer, destination, *edit)
        assert not plan["stateChanged"] and plan["nodes"]["changed"] == ["setting"]
        run(designer, destination, *edit, "--apply", plan["applyToken"])
        stored = run(author, destination, "patches", "get", patch["id"])
        control = next(node for node in stored["graph"]["nodes"] if node["id"] == "setting")
        assert control["params"]["default"] == 0.35
    print("Extracted plugin passed export, fresh import, history replay and graph editing.")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="orchestron-package-") as directory:
        exercise(Path(directory))
