"""Only use against a disposable, otherwise idle renderer. Run via app container stdin."""

import json
from pathlib import Path
from time import monotonic, sleep
from uuid import uuid4

from backend.app.models.singer import input_key, ensemble_plan
from backend.app.services.singer_client import SingerClient, RendererError
from backend.tools.singer_qualification import phrase


def request(plan, owner):
    return dict(
        protocol=1, owner=owner, request=uuid4().hex, inputKey=input_key(plan), plan=plan, priority=1, deadlineMs=120000
    )


def wait(client, job, condition):
    start = monotonic()
    while monotonic() - start < 90:
        row = client.job(job)
        if condition(row):
            return row
        sleep(0.1)
    raise TimeoutError(row["state"])


def main():
    client = SingerClient()
    first = client.health()
    fixture = json.loads(Path("backend/tests/fixtures/singer/phrases.json").read_text())["en"]
    profile = client.voices()["voices"][0]
    part = phrase(client, fixture, "en", profile)
    pin = {k: profile[k] for k in ("bankId", "digest", "version", "adapterRevision")}
    plan = ensemble_plan([part], dict(version=1, voices=[pin], mode="independent", count=32, seed=779))
    body = request(plan, "chorus")
    active = client.submit(body)["id"]
    assert SingerClient().submit(body)["id"] == active
    queued = [client.submit(request(part, f"other{i}"))["id"] for i in range(first["limits"]["phrases"] - 1)]
    try:
        client.submit(request(part, "overflow"))
    except RendererError as exc:
        assert exc.code == "queue_full"
    else:
        raise AssertionError("accepted excess work")
    for job in queued:
        assert client.job(job, release=True)["state"] == "cancelled"
    partial = wait(client, active, lambda row: row["completed"] > 0)
    assert 0 < partial["completed"] < 32 and not partial["result"]
    client.job(active, release=True)
    row = wait(client, active, lambda row: row["state"] == "cancelled")
    assert not row["result"]
    print("queue bound, reconnect, partial cancellation passed", flush=True)

    # Operator kills only the inference child while this job is rendering.
    crash = client.submit(request(part, "crash"))["id"]
    wait(client, crash, lambda row: row["state"] == "rendering")
    print("worker ready", flush=True)
    failed = wait(client, crash, lambda row: row["state"] in ("failed", "ready"))
    assert failed["error"] == "worker_lost" and not failed["result"], failed["state"]

    probe = client.submit(request(part, "recovery"))["id"]
    ready = wait(client, probe, lambda row: row["state"] == "ready")
    assert ready["epoch"] == first["epoch"]
    with client._open("GET", "jobs/" + probe + "/audio") as stream:
        length = stream.length
        size = 0
        while data := stream.read(65536):
            size += len(data)
            sleep(0.02)
        assert size == length == ready["result"]["bytes"]
    assert client.job(probe, release=True)["state"] == "released"
    expiry = client.submit(request(part, "expiry"))["id"]
    sleep(first["limits"]["leaseSeconds"] + 2)
    assert client.job(expiry)["state"] == "expired"
    health = client.health()
    assert health["epoch"] == first["epoch"] and not health["queue"]
    print(json.dumps(health["counts"]))


if __name__ == "__main__":
    main()
