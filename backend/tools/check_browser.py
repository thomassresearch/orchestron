"""Production frontend and complete bootstrap against a disposable local API."""

import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from backend.tests.api_test_support import _audio_source_patch_payload
from backend.tools.fixture_server import fixture_server

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"


def exercise(dist):
    with TemporaryDirectory(prefix="orchestron-browser-") as temp:
        with fixture_server(Path(temp), frontend_dist=dist) as address:
            source = _audio_source_patch_payload(name="Quiet Stereo")
            source["graph"]["nodes"][0]["params"]["value"] = 0
            (worker,) = (Path(dist) / "assets").glob("markov.worker-*.js")
            subprocess.run(
                ["node", "tests/browser/acceptance.mjs", address, "/client/assets/" + worker.name],
                input=json.dumps(source),
                text=True,
                cwd=FRONTEND,
                check=True,
                timeout=180,
            )


def main():
    with TemporaryDirectory(prefix="orchestron-build-") as dist:
        # Use the same template alias and example isolation guard as the unit suite.
        subprocess.run(
            ["node", "node_modules/vite/bin/vite.js", "build", "--config", "vitest.config.ts",
             "--outDir", dist, "--logLevel", "warn"],
            cwd=FRONTEND,
            check=True,
        )
        exercise(dist)


if __name__ == "__main__":
    main()
