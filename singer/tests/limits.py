"""Run on stdin inside the isolated app container with the real model service available."""

from pathlib import Path
import json
from time import monotonic, sleep
from uuid import uuid4

from backend.app.services.singer_preparation import SingerPreparation
from backend.app.services.singer_client import RendererError
from backend.app.models.singer import input_key
from backend.tools.singer_qualification import phrase


def check():
    service = SingerPreparation()
    try:
        fixture = json.loads(Path("backend/tests/fixtures/singer/phrases.json").read_text())["en"]
        client = service.client
        plan = phrase(client, fixture, "en", client.voices()["voices"][0])
        length = plan["frames"]
        plan["words"] *= 2
        plan["notes"] += [
            dict(n, start=length + n["start"], end=length + n["end"], syllable=n["syllable"] + 12)
            for n in plan["notes"]
        ]
        plan["frames"] = 960000

        def request(p):
            return dict(
                protocol=1,
                owner="limit-test",
                request=uuid4().hex,
                inputKey=input_key(p),
                plan=p,
                priority=1,
                deadlineMs=120000,
            )

        try:
            client.submit(request(dict(plan, frames=960001)))
        except RendererError as error:
            assert error.code == "invalid_singer"
        else:
            raise AssertionError("accepted oversized phrase")
        job = client.submit(request(plan))
        deadline = monotonic() + 20
        while client.job(job["id"])["state"] != "rendering":
            assert monotonic() < deadline
            sleep(0.05)
        before = monotonic()
        cancelled = client.job(job["id"], release=True)
        while cancelled["state"] == "cancelling":
            assert monotonic() < deadline
            sleep(0.02)
            cancelled = client.job(job["id"])
        assert cancelled["state"] == "cancelled"
        latency = monotonic() - before
        before = monotonic()
        take = service.prepare("limit-test", plan).result(125)
        assert take.path.stat().st_size == 7680044
        print(
            json.dumps(
                dict(
                    cancelSeconds=latency,
                    restartAndRenderSeconds=monotonic() - before,
                    frames=take.metadata["frames"],
                    workerPeakKiB=take.metadata["rssKiB"],
                )
            )
        )
    finally:
        service.close()


check()
