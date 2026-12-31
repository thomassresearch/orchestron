"""Correlate worklet loss with ordered PCM deliveries in the phase 0 test only."""

import json
from pathlib import Path
from statistics import mean, median
import sys

from report import overlap, playback, read_rows, stats


def read(path):
    return json.loads(path.read_text())


def ms(value):
    return round(value, 3)


def describe_gaps(gaps):
    return dict(count=len(gaps), longest_ms=ms(max((end - start for start, end in gaps), default=0)))


def analyze(client, server, underruns, host_gaps):
    """One delivered chunk separates two distinct episodes of starvation.

    Every pull in this test publishes 3072 frames (24 whole quanta). A deficient
    quantum therefore has exactly 128 silent frames. Check both assumptions.
    """
    rows = server["rows"]
    completed = sum(bool(row[4]) for row in client)
    assert 2 <= completed <= len(rows)
    assert all(not row[4] for row in client[completed:])
    total = 0
    losses = []
    slowest = max(range(1, completed), key=lambda i: rows[i][2] - rows[i][1])
    slow = {}
    for i in range(completed):
        sent, read_at_send, written, _, ready, consumed, published, count = client[i]
        received, begin, end, cpu, wait, faults, _, _, frames, injected, sent_back = rows[i]
        assert frames == 3072 and published == (i + 1) * frames
        assert consumed % 128 == 0 and read_at_send <= consumed <= published
        assert count >= total and ready >= sent
        if i == 0:
            assert not count
            continue
        previous, prev_read, prev_write, _ = client[i - 1][4:]
        callbacks = count - total
        total = count
        interval = ready - previous
        render = end - begin
        if callbacks or injected or i == slowest:
            event = dict(
                pull=i + 1,
                ready_epoch_ms=ms(ready),
                received_epoch_ms=received,
                callbacks=callbacks,
                previous_buffer_ms=ms((prev_write - prev_read) / 48),
                playable_at_send_ms=ms((written - read_at_send) / 48),
                ahead_in_flight_ms=ms((prev_write - written) / 48),
                sent_after_previous_ms=ms(sent - previous),
                delivery_interval_ms=ms(interval),
                prior_render_ms=[ms(r[2] - r[1]) for r in rows[max(i - 3, 0) : i]],
                turnaround_ms=ms(ready - sent),
                executor_wait_ms=ms(begin - received),
                render_ms=ms(render),
                injected_ms=injected,
                owner_cpu_ms=cpu,
                owner_runnable_wait_ms=wait,
                owner_major_faults=faults,
                send_ms=ms(sent_back - end),
                gc_ms=ms(sum(max(0, min(sent_back, b) - max(received, a)) for a, b, _ in server["gc"])),
                vm_tick_gap=describe_gaps([(a, b) for a, b in server["gaps"] if a < sent_back and b > received]),
                host_tick_gap=describe_gaps([(a, b) for a, b in host_gaps if a < ready and b > previous]),
            )
            if i == slowest:
                slow = event
            if callbacks or injected:
                losses.append(event)
    assert total == underruns, "loss outside observed deliveries"
    return dict(
        delivered=completed,
        median_playable_at_send_ms=ms(median((r[2] - r[1]) / 48 for r in client[:completed] if r[1] > 0)),
        render_mean_by_minute_ms=[
            ms(mean(r[2] - r[1] for r in rows[round(start * 48_000 / 3072) : round((start + 60) * 48_000 / 3072)]))
            for start in range(0, (completed * 3072 // 48_000 // 60) * 60, 60)
        ],
        episodes=sum(row["callbacks"] > 0 for row in losses),
        silence_ms=ms(underruns * 128 / 48),
        slowest_delivered_after_first=slow,
        losses_or_injections=losses,
        cgroup=server["delta"],
        owner_major_faults=sum(row[5] for row in rows),
        vm_gaps_epoch_ms=server["gaps"],
        vm_tick_gaps=describe_gaps(server["gaps"]),
        gc_max_ms=ms(max((b - a for a, b, _ in server["gc"]), default=0)),
    )


def summarize(directory):
    (path,) = directory.glob("*-browser.json")
    name = path.name.removesuffix("-browser.json")
    pair = read(path)
    assert pair[0]["latencySettings"] == pair[1]["latencySettings"]
    host = read(directory / "host-gaps.json")
    injection = directory.name in ("inject", "protected")
    render, start, end = playback(directory, name, seconds=15 if injection else 600)
    out = dict(
        condition=name,
        browser=pair[0]["browser"],
        settings=pair[0]["latencySettings"],
        host_tick_gaps=describe_gaps(host),
        host_gaps_epoch_ms=host,
        playback=render,
    )
    for r in render:
        mode = r["renderer"]
        server = read(directory / f"{mode}-server.json")
        if directory.name.startswith(("steady-", "buffer-")):
            assert r["backing_end_step"] == 19872 and not r["replay_original"]
        if directory.name.startswith("buffer-"):
            assert out["settings"]["steadyLowWaterMs"] == 300 and out["settings"]["steadyHighWaterMs"] == 600
        assert r["requests"] == len(server["rows"])
        r.update(analyze(read(directory / f"{mode}-client.json"), server, r["underruns"], host))
        assert sum(row[9] for row in server["rows"]) == (250 if injection else 0)
    if name in ("idle", "paused", "resident"):
        a, b = [read(directory / (p + ".json")) for p in ("before", "after")]
        assert a["time_s"] <= min(r["start"] for r in render) and b["time_s"] >= max(r["end"] for r in render)
        assert a["active"] == b["active"] == "de"

        def usage(row):
            return int(dict(line.split() for line in row["cgroup_cpu"].splitlines())["usage_usec"])

        out["resident"] = dict(
            elapsed_s=b["time_s"] - a["time_s"],
            process_cpu_ms=ms(1000 * (b["cpu_s"] - a["cpu_s"])),
            cgroup_cpu_ms=(usage(b) - usage(a)) / 1000,
            before=a,
            after=b,
        )
    if name in ("loaded", "limited"):
        busy = 0
        for language in ("en", "de"):
            status, *rows = read_rows(directory / f"{name}-{language}.jsonl")
            assert status["arch"] == "aarch64" and rows[0]["cold"] and all(not row["cold"] for row in rows[1:])
            assert all(r["threads"] == (2 if name == "limited" else 4) and r["language"] == language for r in rows)
            sample = overlap(rows[1:33] if name == "loaded" else rows[1:], start, end)
            assert len(sample) >= (30 if name == "loaded" else 10)
            out[language] = {
                k: stats([r for r in sample if r["duration"] == k])
                for k in dict.fromkeys(r["duration"] for r in sample)
            }
            busy += sum(max(0, min(end, r["end_epoch"]) - max(start, r["end_epoch"] - r["wall_s"])) for r in rows)
        assert 0.95 <= busy / (end - start) <= 1.001
        out["coverage"] = dict(client_busy_s=busy, simultaneous_s=end - start)
    return out


if __name__ == "__main__":
    results = {Path(arg).name: summarize(Path(arg)) for arg in sys.argv[1:]}
    assert len({r["sha256"] for run in results.values() for r in run["playback"]}) == 1
    print(json.dumps(results, allow_nan=False, indent=2, sort_keys=True))
