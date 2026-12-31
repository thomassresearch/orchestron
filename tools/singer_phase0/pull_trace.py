"""Per-refill measurements, retained in memory until the browser disconnects."""

import gc
import json
import os
from pathlib import Path
import resource
import select
import subprocess
import sys
import time


def counters():
    out = {}
    for file in ("cpu.stat", "memory.events", "memory.pressure", "cpu.pressure"):
        p = Path("/sys/fs/cgroup") / file
        if p.exists():
            for line in p.read_text().splitlines():
                fields = line.split()
                out[file + "." + fields[0]] = int(fields[-1].split("=")[-1])
    return out


def wall_ms():
    return round(time.time_ns() / 1e6, 3)


class Trace:
    def __init__(self, mode):
        self.path = Path("/trace") / (mode + "-server.json")
        self.before = counters()
        self.rows = []
        self.stall = int(os.getenv("STALL_MS", 0))
        self.gc = []
        self.gc_begin = 0
        self.scheduler = None
        self.heartbeat = subprocess.Popen([sys.executable, __file__], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        gc.callbacks.append(self.on_gc)

    def on_gc(self, phase, info):
        if phase == "start":
            self.gc_begin = wall_ms()
        elif self.gc_begin and wall_ms() - self.gc_begin >= 2:
            self.gc.append([self.gc_begin, wall_ms(), info["generation"]])

    def measure(self, fn, blocks, received):
        # Run on the persistent owner thread. schedstat is cumulative runnable wait.
        if self.scheduler is None:
            self.scheduler = open("/proc/thread-self/schedstat", "rb")
        self.scheduler.seek(0)
        wait = int(self.scheduler.read().split()[1])
        usage = resource.getrusage(resource.RUSAGE_THREAD)
        begin = wall_ms()
        cpu = time.thread_time_ns()
        injected = self.stall if len(self.rows) == 96 else 0
        if injected:
            time.sleep(injected / 1000)
        audio, ms = fn(blocks)
        end = wall_ms()
        used = (time.thread_time_ns() - cpu) / 1e6
        self.scheduler.seek(0)
        wait = (int(self.scheduler.read().split()[1]) - wait) / 1e6
        after = resource.getrusage(resource.RUSAGE_THREAD)
        self.rows.append(
            [
                received,
                begin,
                end,
                round(used, 3),
                round(wait, 3),
                after.ru_majflt - usage.ru_majflt,
                after.ru_nivcsw - usage.ru_nivcsw,
                after.ru_nvcsw - usage.ru_nvcsw,
                blocks * 32,
                injected,
            ]
        )
        return audio, ms + injected

    def finish(self):
        gc.callbacks.remove(self.on_gc)
        if self.scheduler:
            self.scheduler.close()
        delta = {k: v - self.before[k] for k, v in counters().items()}
        gaps = json.loads(self.heartbeat.communicate(b"stop", timeout=5)[0])
        self.path.write_text(json.dumps(dict(delta=delta, gc=self.gc, gaps=gaps, rows=self.rows)))


if __name__ == "__main__":
    # Separate interpreter, independent of the renderer's GIL and event loop.
    gaps = []
    last = wall_ms()
    while not select.select([sys.stdin], [], [], 0.010)[0]:
        now = wall_ms()
        if now - last >= 30:
            gaps.append([last, now])
        last = now
    print(json.dumps(gaps))
