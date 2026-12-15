"""Exercise Rust capture, serialization and handshake against a disposable Python API."""

import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time

import httpx
from websockets.sync.client import connect

from backend.tests.api_test_support import _create_running_session
from backend.tools.fixture_server import fixture_server


def observe(api, address, root):
    session = _create_running_session(api, patch_name="Bridge contract")
    uri = f"ws://{address}/ws/sessions/{session}"
    with connect(uri, proxy=None) as events, connect(uri + "/browser-clock", proxy=None) as browser:
        browser.send(json.dumps({"type": "claim_controller", "audio_context_sample_rate": 48000,
                                 "queue_low_water_frames": 2048, "queue_high_water_frames": 4096,
                                 "max_blocks_per_request": 8}))
        assert json.loads(browser.recv(timeout=5))["type"] == "stream_config"
        bound = root / "bound"
        environment = {key: value for key, value in os.environ.items() if not key.startswith("VISUALCSOUND_HOST_MIDI_")}
        environment.update(ORCHESTRON_TEST_HOST_MIDI_WS=f"ws://{address}/ws/host-midi", ORCHESTRON_TEST_BOUND=str(bound))
        command = ["cargo", "test", "--manifest-path", "host-midi-helper/Cargo.toml", "--locked",
                   "tests::python_backend", "--", "--exact", "--ignored"]
        with subprocess.Popen(command, env=environment) as helper:
            try:
                deadline = time.monotonic() + 120
                while helper.poll() is None and time.monotonic() < deadline:
                    rows = [d for d in api.get("/api/midi/inputs").json() if d["backend"] == "host_bridge"]
                    if rows:
                        break
                    time.sleep(.02)
                else:
                    raise AssertionError("Rust inventory was never accepted")
                [device] = rows
                assert device["selector"] == "port:7" and device["name"] == "Test Keys"
                api.put(f"/api/sessions/{session}/midi-input", json={"midi_input": device["id"]}).raise_for_status()
                assert json.loads(events.recv(timeout=5))["type"] == "midi_bound"
                assert not json.loads(browser.recv(timeout=5))["held"]
                bound.touch()
                received = [json.loads(events.recv(timeout=5)) for _ in range(5)]
                assert all(message["type"] == "midi_event" for message in received)
                payloads = [message["payload"] for message in received]
                assert [(p["type"], p.get("note"), p.get("controller")) for p in payloads] == [
                    ("note_on", 60, None), ("control_change", None, 74), ("note_off", 60, None),
                    ("control_change", None, 64), ("note_on", 62, None),
                ]
                assert payloads[0]["velocity"] == 100 and payloads[1]["value"] == 50
                assert all(p["channel"] == 1 and not p.get("sync_stale") for p in payloads)
                assert json.loads(browser.recv(timeout=5))["held"]
                assert not json.loads(browser.recv(timeout=5))["held"]
                assert helper.wait(timeout=10) == 0
            finally:
                if helper.poll() is None:
                    helper.terminate()
                    helper.wait(timeout=10)


def main():
    with TemporaryDirectory() as folder:
        root = Path(folder)
        with fixture_server(root, host_midi_token="test-host-token") as address:
            with httpx.Client(base_url="http://" + address, trust_env=False) as api:
                observe(api, address, root)
    print("Host MIDI bridge passed registration, hot-plug, note/CC delivery, overflow release and rejection checks.")


if __name__ == "__main__":
    main()
