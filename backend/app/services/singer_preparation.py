"""Bounded owner-local phrase preparation. Never run on a render or refill thread."""

from concurrent.futures import Future, ThreadPoolExecutor
from copy import deepcopy
from dataclasses import dataclass, field
from pathlib import Path
import hashlib
import json
import os
import re
import tempfile
from threading import Event, RLock
from time import monotonic
from uuid import uuid4

from backend.app.models.singer import input_key, require, neural_count
from .singer_client import SingerClient, RendererError, MAX_REQUEST, MAX_FRAMES, validate_result


@dataclass(frozen=True)
class Take:
    path: Path
    key: str
    metadata: dict


@dataclass
class Work:
    body: dict
    deadline: float
    listeners: set = field(default_factory=set)
    stop: Event = field(default_factory=Event)
    completed: int = 0


class SingerPreparation:
    """A trusted caller supplies the owner from its session, never from the phrase.

    The private spool belongs to this coordinator. Consumers copy verified takes
    before discarding them. SingerAssets owns durable project audio.
    """

    def __init__(self, client=None, *, directory=None):
        self.client = client or SingerClient()
        self.lock = RLock()
        self.pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="singer")
        self.spool = tempfile.TemporaryDirectory(prefix="singer-", dir=directory)
        self.folder = Path(self.spool.name)
        self.active = {}
        self.cache = {}
        self.closed = False

    def close(self):
        with self.lock:
            self.closed = True
            for work in self.active.values():
                work.stop.set()
        self.pool.shutdown()
        self.spool.cleanup()

    def discard(self, owner, key):
        with self.lock:
            take = self.cache.pop((owner, key), None)
            if take:
                take.path.unlink(missing_ok=True)

    def progress(self, owner, key):
        with self.lock:
            work = self.active.get((owner, key))
            return work.completed if work else 0

    def prepare(self, owner, plan, *, priority=1, timeout=None, syllable_indices=None):
        limit = 120 * neural_count(plan)
        if timeout is None:
            timeout = limit
        require(
            isinstance(owner, str) and owner and 0 < timeout <= limit and type(priority) is int and 0 <= priority <= 3
        )
        require(type(plan["frames"]) is int and 0 < plan["frames"] <= MAX_FRAMES and 1 <= len(plan["notes"]) <= 256)
        plan = deepcopy(plan)
        # Selections must remain discoverable without a running dictionary.
        # The private renderer verifies the actual resolved score separately.
        key = input_key(plan)
        if syllable_indices is not None:
            for part in (plan, *plan.get("alternates", ())):
                for note, index in zip(part["notes"], syllable_indices, strict=True):
                    note["syllable"] = index
        require(len(json.dumps(plan, ensure_ascii=False, allow_nan=False).encode()) <= MAX_REQUEST)
        scope = (owner, key)
        future = Future()
        with self.lock:
            if self.closed:
                raise RendererError("closed")
            if scope in self.cache:
                future.set_result(self.cache[scope])
                return future
            previous = self.active.get(scope)
            if previous is not None and not previous.stop.is_set():
                work = previous
                work.listeners.add(future)
            else:
                if previous is None:
                    if len(self.active) >= 8 or sum(o == owner for o, _ in self.active) >= 2:
                        raise RendererError("queue_full")
                    if len(self.cache) + len(self.active) >= 16:
                        raise RendererError("storage_full")
                body = dict(
                    protocol=1,
                    owner=hashlib.sha256(owner.encode()).hexdigest(),
                    request=uuid4().hex,
                    inputKey=input_key(plan) if syllable_indices is not None else key,
                    plan=plan,
                    priority=priority,
                    deadlineMs=max(1, int(timeout * 1000)),
                )
                work = Work(body, monotonic() + timeout, {future})
                self.active[scope] = work
                if previous is None:
                    self.pool.submit(self._run, scope, work)

            def detach(f):
                if f.cancelled():
                    with self.lock:
                        work.listeners.discard(f)
                        if not work.listeners:
                            work.stop.set()

            future.add_done_callback(detach)
        return future

    def _run(self, scope, work):
        while True:
            error = None
            try:
                take = self._render(scope, work)
            except Exception as exc:
                error = exc if isinstance(exc, RendererError) else RendererError("invalid_response")
            with self.lock:
                # A cancelled job has no listeners. Reuse its slot only after
                # remote cleanup, picking up the latest replacement for this key.
                if self.active[scope] is not work:
                    work = self.active[scope]
                    continue
                self.active.pop(scope)
                listeners = list(work.listeners)
                break
        for future in listeners:
            if future.set_running_or_notify_cancel():
                if error:
                    future.set_exception(error)
                else:
                    future.set_result(take)

    def _render(self, scope, work):
        temp = None
        try:
            for attempt in range(2):
                try:
                    temp, metadata = self._fetch(work, allow_reattach=not attempt)
                    break
                except RendererError as exc:
                    if attempt or exc.code not in ("unavailable", "stale_epoch", "unknown_job"):
                        raise
                    # A released job remains an idempotency tombstone on its old
                    # supervisor. Only a new attempt gets a fresh request ID.
                    if exc.code in ("stale_epoch", "unknown_job"):
                        work.body["request"] = uuid4().hex
                    work.stop.wait(0.25)
            with self.lock:
                self._current(work)
                path = self.folder / (uuid4().hex + ".wav")
                os.link(temp, path)
                take = Take(path, scope[1], metadata)
                self.cache[scope] = take
                return take
        finally:
            if temp:
                temp.unlink(missing_ok=True)

    def _current(self, work):
        if work.stop.is_set():
            raise RendererError("cancelled")
        if monotonic() >= work.deadline:
            raise RendererError("deadline")

    def _fetch(self, work, *, allow_reattach):
        self._current(work)
        client = self.client
        health = client.health()
        plan = work.body["plan"]
        sections = plan.get("ensemble", {}).get("sections", ())
        if any("expressions" in s for s in sections) and health.get("harmonyExpression") != 1:
            raise RendererError("harmony_renderer_update_required")
        if ("cuts" in plan or any("variants" in s for s in sections)) and health.get("harmonyMembers") != 1:
            raise RendererError("harmony_renderer_update_required")
        if "sections" in work.body["plan"].get("ensemble", {}) and health.get("harmony") != 1:
            raise RendererError("harmony_renderer_update_required")
        if any("cuts" in s for s in work.body["plan"].get("ensemble", {}).get("sections", ())) \
                and health.get("harmonySubdivisions") != 1:
            raise RendererError("harmony_renderer_update_required")
        epoch = health["epoch"]
        body = work.body
        # A dropped POST response can be reattached with exactly the same request.
        try:
            record = client.submit(body)
        except RendererError as exc:
            if exc.code != "unavailable":
                raise
            self._current(work)
            record = client.submit(body)
        release = True
        remote = record["id"]
        require(isinstance(remote, str) and re.fullmatch("[a-f0-9]{32}", remote))
        temp = None
        try:
            while True:
                self._current(work)
                if epoch != record["epoch"]:
                    raise RendererError("stale_epoch")
                require(
                    record["request"] == body["request"]
                    and record["inputKey"] == body["inputKey"]
                    and record["id"] == remote
                )
                completed = record.get("completed", 0)
                require(type(completed) is int and 0 <= completed <= body["plan"].get("ensemble", {}).get("count", 1))
                work.completed = completed
                if record["state"] == "ready":
                    metadata = validate_result(record, body)
                    begin = monotonic()
                    for attempt in range(2):
                        try:
                            temp = client.download(remote, metadata, self.folder, work.deadline)
                            break
                        except RendererError as exc:
                            if exc.code != "unavailable" or attempt:
                                raise
                            self._current(work)
                    if client.health()["epoch"] != epoch:
                        raise RendererError("stale_epoch")
                    metadata["transferSeconds"] = monotonic() - begin
                    metadata["queueSeconds"] = record["queueSeconds"]
                    metadata["pronounceSeconds"] = record["pronounceSeconds"]
                    return temp, metadata
                if record["state"] in ("cancelled", "expired", "failed"):
                    raise RendererError(record["error"] or record["state"])
                require(record["state"] in ("queued", "warming", "rendering", "mixing", "cancelling"))
                work.stop.wait(min(0.1, max(0, work.deadline - monotonic())))
                self._current(work)
                record = client.job(remote)
        except BaseException as error:
            # Keep the lease across a transport failure so an identical POST
            # reattaches to the same in-flight inference or ready result.
            if allow_reattach and isinstance(error, RendererError) and error.code == "unavailable":
                release = False
            if temp:
                temp.unlink(missing_ok=True)
            raise
        finally:
            if release:
                try:
                    client.job(remote, release=True)
                except RendererError:
                    pass
