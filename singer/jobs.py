"""One reusable, killable native worker. Only the supervisor owns leases and published results."""

from dataclasses import dataclass, field
from hashlib import sha256
import multiprocessing
from pathlib import Path
import resource
import struct
from threading import Condition, Thread
from time import monotonic, process_time
from uuid import uuid4

from .protocol import LIMITS, BUILD
from backend.app.models.singer import neural_count

TERMINAL = {"cancelled", "expired", "failed", "released"}


def infer(pipe):
    ensemble = None
    while True:
        plan, syllables, path = pipe.recv()
        start = monotonic()
        cpu = process_time()
        try:
            if ensemble is None:
                pipe.send(("stage", "warming"))
                from .engine import Engines

                from .ensemble import Ensemble, finish

                ensemble = Ensemble(Engines())
            loaded = monotonic()

            def progress(stage):
                pipe.send(("stage", stage))

            rows = plan.pop("_completed", [])
            if "ensemble" in plan:
                pcm, row = ensemble.step(plan, syllables, path, progress, len(rows))
                if pcm is None:
                    pipe.send(
                        (
                            "member",
                            dict(
                                row,
                                loadSeconds=loaded - start,
                                renderSeconds=monotonic() - loaded,
                                cpuSeconds=process_time() - cpu,
                            ),
                        )
                    )
                    continue
                pcm, meta = finish(plan, pcm, [*rows, row])
            else:
                pcm, meta = ensemble.engines[plan["voice"]].render(plan, syllables, progress)
            size = len(pcm)
            assert size == plan["frames"] * 8
            header = struct.pack(
                "<4sI4s4sIHHIIHH4sI",
                b"RIFF",
                36 + size,
                b"WAVE",
                b"fmt ",
                16,
                3,
                2,
                48000,
                384000,
                8,
                32,
                b"data",
                size,
            )
            with path.open("xb") as stream:
                stream.write(header)
                stream.write(pcm)
            pipe.send(
                (
                    "ready",
                    dict(
                        meta,
                        frames=plan["frames"],
                        anchor=plan["notes"][0]["start"],
                        channels=2,
                        sampleRate=48000,
                        bytes=44 + size,
                        digest=sha256(pcm).hexdigest(),
                        wavDigest=sha256(header + pcm).hexdigest(),
                        recipe=plan["recipe"],
                        voice=plan["voice"],
                        lexicon=plan["lexicon"],
                        members=meta.get("members", 1),
                        loadSeconds=loaded - start + sum(r["loadSeconds"] for r in rows),
                        renderSeconds=monotonic() - loaded + sum(r["renderSeconds"] for r in rows),
                        cpuSeconds=process_time() - cpu + sum(r["cpuSeconds"] for r in rows),
                        rssKiB=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                    ),
                )
            )
        except Exception:
            pipe.send(("failed", "inference_failed"))


@dataclass
class Job:
    id: str
    body: dict
    fingerprint: str
    syllables: list
    created: float
    expires: float
    deadline: float
    path: Path
    pronunciation: float
    state: str = "queued"
    stage: str = "queued"
    error: str | None = None
    result: dict | None = None
    wait: float = 0
    watchdog: float = float("inf")
    rows: list = field(default_factory=list)
    last_turn: float = 0


class Jobs:
    def __init__(self, folder, worker=infer):
        self.folder = folder
        self.condition = Condition()
        self.jobs = {}
        self.epoch = uuid4().hex
        self.active = None
        self.last_owner = None
        self.worker = worker
        self.process = None
        self.stopping = False
        self.counts = dict(ready=0, cancelled=0, failed=0, expired=0, reattached=0, released=0)
        self.thread = Thread(target=self.schedule, daemon=True)
        self.thread.start()

    def health(self):
        with self.condition:
            return dict(
                protocol=1,
                build=BUILD,
                harmony=1,
                harmonySubdivisions=1,
                harmonyMembers=1,
                harmonyExpression=1,
                epoch=self.epoch,
                counts=self.counts.copy(),
                limits=LIMITS,
                queue=sum(j.state == "queued" for j in self.jobs.values()),
                state=self.active.state
                if self.active
                else ("warm" if self.process and self.process.is_alive() else "idle"),
            )

    def status(self, j):
        return dict(
            id=j.id,
            epoch=self.epoch,
            request=j.body["request"],
            inputKey=j.body["inputKey"],
            state=j.state,
            stage=j.stage,
            leaseSeconds=LIMITS["leaseSeconds"],
            error=j.error,
            result=j.result,
            queueSeconds=j.wait,
            pronounceSeconds=j.pronunciation,
            completed=(j.result.get("members", 1) if j.result else sum(r["added"] for r in j.rows)),
            passes=len(j.rows) if not j.result else j.result.get("neural", 1),
        )

    def submit(self, body, fingerprint, syllables, elapsed):
        with self.condition:
            now = monotonic()
            self.reap(now)
            owner = body["owner"]
            used = owned = 0
            for j in self.jobs.values():
                same = owner == j.body["owner"]
                if same and j.body["request"] == body["request"]:
                    if j.fingerprint != fingerprint:
                        raise ValueError("idempotency_conflict")
                    self.counts["reattached"] += 1
                    if j.state not in TERMINAL:
                        j.expires = now + LIMITS["leaseSeconds"]
                    return self.status(j)
                if j.state not in TERMINAL:
                    used += 1
                    owned += int(same)
            if used >= LIMITS["phrases"] or owned >= LIMITS["perOwner"] or len(self.jobs) >= 128:
                raise ValueError("queue_full")
            key = uuid4().hex
            job = Job(
                key,
                body,
                fingerprint,
                syllables,
                now,
                now + LIMITS["leaseSeconds"],
                now + body["deadlineMs"] / 1000,
                self.folder / key,
                elapsed,
            )
            self.jobs[key] = job
            self.condition.notify()
            return self.status(job)

    def access(self, key, method, audio=False):
        with self.condition:
            self.reap(monotonic())
            job = self.jobs.get(key)
            if job is None:
                raise ValueError("unknown_job")
            if job.state not in TERMINAL:
                if method == "DELETE":
                    if job is self.active:
                        job.state = "cancelling"
                        self.condition.notify()
                    else:
                        self.finish(job, "released" if job.state == "ready" else "cancelled")
                else:
                    job.expires = monotonic() + LIMITS["leaseSeconds"]
            if audio:
                if job.state != "ready":
                    raise ValueError("not_ready")
                return job.path.open("rb")
            return self.status(job)

    def finish(self, j, state, error=None):
        j.path.with_suffix(".mix").unlink(missing_ok=True)
        j.rows.clear()
        j.state = j.stage = state
        j.error = error
        self.counts[state] += 1
        if state != "ready":
            j.path.unlink(missing_ok=True)
            j.expires = monotonic() + 60
            j.result = None
        # Keep only a small idempotency tombstone after termination.
        j.body = {k: j.body[k] for k in ("owner", "request", "inputKey")}
        j.syllables = []

    def stop_worker(self):
        if self.process is not None:
            if self.process.is_alive():
                self.process.kill()
            self.process.join()
            self.pipe.close()
            self.process.close()
            self.process = None

    def dispatch(self, job, now):
        self.active = job
        if self.process is None or not self.process.is_alive():
            self.stop_worker()
            ctx = multiprocessing.get_context("spawn")
            self.pipe, child = ctx.Pipe()
            process = ctx.Process(target=self.worker, args=(child,), daemon=True)
            try:
                process.start()
                self.process = process
            except OSError:
                self.pipe.close()
                raise
            finally:
                child.close()
        self.last_owner = job.body["owner"]
        job.wait += now - (job.last_turn or job.created)
        job.state = job.stage = "warming"
        job.watchdog = now + LIMITS["watchdogSeconds"]
        plan = job.body["plan"]
        if job.rows:
            plan = dict(plan, _completed=job.rows)
        self.pipe.send((plan, job.syllables, job.path))

    def reap(self, now):
        for j in list(self.jobs.values()):
            if j.state in TERMINAL:
                if j.expires <= now:
                    del self.jobs[j.id]
                continue
            expired = j.expires <= now
            if expired or j.state == "cancelling" or (j.state != "ready" and min(j.deadline, j.watchdog) <= now):
                if self.active is j:
                    self.stop_worker()
                    self.active = None
                if expired:
                    self.finish(j, "expired", "lease_expired")
                elif j.state == "cancelling":
                    self.finish(j, "cancelled")
                else:
                    self.finish(j, "failed", "deadline")

    def advance(self, now):
        self.reap(now)
        if self.active is None:
            pending = [j for j in self.jobs.values() if j.state == "queued"]
            if pending:

                def priority(j):
                    return (
                        max(0, j.body["priority"] - int((now - j.created) / 10)),
                        j.body["owner"] == self.last_owner,
                        j.last_turn or j.created,
                    )

                self.dispatch(min(pending, key=priority), now)
        j = self.active
        while j and self.pipe.poll():
            kind, data = self.pipe.recv()
            if kind == "member":
                if len(j.rows) + 1 >= neural_count(j.body["plan"]):
                    self.finish(j, "failed", "invalid_progress")
                else:
                    j.rows.append(data)
                    j.last_turn = monotonic()
                    j.watchdog = float("inf")
                    j.state = j.stage = "queued"
                self.active = None
                break
            if kind == "stage":
                j.stage = data
                j.state = data if data in ("warming", "mixing") else "rendering"
            else:
                if kind == "ready":
                    j.result = data
                    self.finish(j, "ready")
                else:
                    self.finish(j, "failed", data)
                self.active = None
                break
        if self.active and not self.process.is_alive():
            raise EOFError()

    def schedule(self):
        with self.condition:
            while not self.stopping:
                try:
                    self.advance(monotonic())
                except (EOFError, OSError, BrokenPipeError):
                    self.stop_worker()
                    if self.active:
                        self.finish(self.active, "failed", "worker_lost")
                        self.active = None
                self.condition.wait(0.02 if self.active else 1)
            self.stop_worker()

    def close(self):
        with self.condition:
            self.stopping = True
            self.condition.notify()
        self.thread.join()
