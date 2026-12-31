"""Check the downloadable file and disposable overrides without starting Docker containers."""

import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from tools.singer_qualification.rehearse import Pair


@unittest.skipUnless(shutil.which("docker"), "Docker Compose required")
class ReleaseCompose(unittest.TestCase):
    def test_single_file_install(self):
        with TemporaryDirectory() as folder:
            shutil.copyfile("docker-compose.release.yaml", Path(folder) / "compose.yaml")
            env = {k: v for k, v in os.environ.items() if not k.startswith(("COMPOSE_", "SINGER_", "ORCHESTRON_"))}
            config = json.loads(
                subprocess.check_output(["docker", "compose", "config", "--format", "json"], cwd=folder, env=env)
            )

        services = config["services"]
        self.assertEqual(set(services), {"orchestron", "singer"})
        for name, service in services.items():
            image = "orchestron" if name == "orchestron" else "orchestron-singer"
            self.assertEqual(service["image"], f"ghcr.io/thomassresearch/{image}:latest")
            self.assertEqual(service["pull_policy"], "always")
            self.assertNotIn("build", service)
        self.assertEqual(config["volumes"]["orchestron_data"]["name"], "orchestron_data")
        self.assertEqual({name for name, v in config["volumes"].items() if v.get("external")}, {"orchestron_data"})
        mounts = {v["target"]: v["source"] for v in services["orchestron"]["volumes"]}
        self.assertEqual(mounts["/app/backend/data"], "orchestron_data")
        self.assertEqual(services["orchestron"]["ports"][0]["host_ip"], "127.0.0.1")
        singer = services["singer"]
        self.assertEqual(singer["network_mode"], "none")
        self.assertEqual(
            {v["source"]: v.get("read_only", False) for v in singer["volumes"]},
            {"singer_models": True, "singer_ipc": False},
        )
        (installer,) = singer["pre_start"]
        self.assertEqual(installer["environment"]["SINGER_INSTALL_MODULE"], "singer.provision")
        self.assertEqual(installer["network_mode"], "bridge")
        (mount,) = installer["volumes"]
        self.assertEqual(mount["source"], "singer_models")
        self.assertFalse(mount.get("read_only"))

    def test_rehearsal_never_mounts_the_live_library(self):
        pair = Pair(SimpleNamespace(repository="orch-check", candidate="candidate"))
        config = json.loads(pair.compose("--profile", "setup", "config", "--format", "json"))
        for name, volume in config["volumes"].items():
            self.assertEqual(volume["name"], f"{pair.project}_{name}")
            self.assertFalse(volume.get("external"))
        services = config["services"]
        self.assertEqual(services["orchestron"]["image"], "orch-check:candidate")
        self.assertFalse(services["orchestron"]["ports"][0].get("published"))
        self.assertFalse(services["singer"].get("pre_start"))
        for name in ("singer", "singer-install"):
            self.assertEqual(services[name]["image"], "orch-check-singer:candidate")
            self.assertEqual(services[name]["network_mode"], "none")
