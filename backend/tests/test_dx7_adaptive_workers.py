"""Prototype placement invariants independent of host speed and Csound availability."""

from contextlib import ExitStack
from threading import local

import numpy as np
import pytest

from backend.tools import dx7_adaptive_workers as adaptive


@pytest.mark.parametrize(
    ("affinity", "capacity", "requested", "expected"),
    [
        (range(32), 32, 64, 12),
        (range(8), 2.9, 12, 2),
        ({3, 9}, 8, 12, 2),
        (range(12), 12, 3, 3),
        (range(4), 0.5, 12, 1),
    ],
)
def test_total_lanes_respect_cpu_quota_affinity_and_user_limit(affinity, capacity, requested, expected):
    assert adaptive.render_cpus(affinity, capacity, requested) == sorted(affinity)[:expected]


def test_no_promotion_when_helper_already_blocks_mix_or_cost_exceeds_savings():
    costs = np.tile([10, 4, 2], (48, 1))
    mix = np.ones(len(costs))
    assert adaptive.choose_split(costs, [[1, 2], [0]], mix, 0)[0] is None
    assert adaptive.choose_split(costs, [[0, 1, 2]], mix, 7)[0] is None


def test_two_sustained_windows_per_promotion_and_one_owner_per_branch(monkeypatch):
    pinned = local()
    monkeypatch.setattr(adaptive.os, "sched_setaffinity", lambda _, mask: setattr(pinned, "mask", mask), raising=False)
    monkeypatch.setattr(adaptive.os, "sched_getaffinity", lambda _: pinned.mask, raising=False)
    with ExitStack() as stack:
        workers = adaptive.AdaptiveWorkers(
            stack, [0, 1, 2], [(str(i), None) for i in range(4)], 16, 100, [[0, 1, 2, 3]]
        )
        # A high window followed by a quiet one must reset the pressure timer.
        for batch in range(4 * adaptive.WINDOW):
            costs = [40, 30, 21, 8] if batch // adaptive.WINDOW != 1 else [2, 2, 2, 2]
            workers.observe(batch, sum(costs) + 1, costs, 1)
        assert [(p["batch"], p["branch"]) for p in workers.promotions] == [(96, "0")]
        # The main thread now carries three branches. The second helper should take
        # the newly busy branch after another two windows, with a one-lane main still active.
        for batch in range(96, 168):
            workers.observe(batch, 94, [12, 60, 22, 10], 2)
        assert [(p["batch"], p["branch"]) for p in workers.promotions] == [(96, "0"), (144, "1")]
        assert workers.groups == [[2, 3], [0], [1]]


def _fixture_plan(branches, *, heavy=False):
    from backend.app.models.audio import AudioGraph
    from backend.app.models.render_protocol import RendererPolicy
    from backend.app.services.compiler_common import PatchInstrumentTarget
    from backend.app.services.compiler_service import CompilerService
    from backend.app.services.opcode_service import OpcodeService
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture("dx7")
    targets = [PatchInstrumentTarget(patch, i + 1, f"source{i}") for i in range(branches)]
    routes = [
        dict(id=t.assignment_id + side, sourceId=t.assignment_id, sourcePort=side, targetId="$master", targetPort=side)
        for t in targets
        for side in ("left", "right")
    ]
    graph = CompilerService(OpcodeService("/static/icons")).analyze_realtime_graph(
        targets, AudioGraph(masterId="$master", routes=routes)
    )
    if heavy:
        from dataclasses import replace

        graph = replace(
            graph,
            stages=tuple(
                replace(stage, estimated_work=10 * stage.estimated_work) if stage.id == "patch:source0" else stage
                for stage in graph.stages
            ),
        )
    full = adaptive.plan_render_partitions(graph, policy=RendererPolicy(mode="auto", max_workers=12))
    upstream = [p for p in full.partitions if p.id != "downstream"]
    return full, upstream


@pytest.mark.parametrize(
    ("branches", "cpus", "lane_count"),
    [
        (6, 1, 1),
        (6, 2, 2),
        (6, 3, 3),
        (6, 4, 3),
        (6, 12, 3),
        (5, 12, 3),  # keep capacity for demand when only full spreading would meet the startup target
        (8, 12, 4),  # the same weights on a larger rack justify a third startup helper
    ],
)
def test_old_planner_seeds_from_stage_work_and_leaves_room_to_split(branches, cpus, lane_count):
    full, upstream = _fixture_plan(branches)
    groups, weights = adaptive.startup_groups(full, [p.id for p in upstream], cpus)
    assert len(upstream) == branches
    assert len(groups) == lane_count
    assert sorted(branch for group in groups for branch in group) == list(range(branches))
    assert weights == [sum(s.estimated_work for s in full.graph.stages if s.id in p.stages) for p in upstream]
    if branches == 2 * lane_count:
        assert all(len(group) == 2 for group in groups)


def test_dominant_old_planner_weight_reduces_starting_count_for_same_rack():
    full, upstream = _fixture_plan(8, heavy=True)
    groups, weights = adaptive.startup_groups(full, [p.id for p in upstream], 12)
    assert len(groups) == 3
    assert [weights.index(max(weights))] in groups


def test_rack_weight_distribution_justifies_isolating_the_two_largest_branches():
    from dataclasses import replace
    from backend.app.models.render_protocol import RendererPolicy

    full, upstream = _fixture_plan(6)
    stages = {stage.id: stage for stage in full.graph.stages}
    # Give six independent fixture branches the aggregate weights of the measured
    # rack, preserving per-strip and routing costs from the actual compiler.
    for partition, total in zip(upstream, [352, 344, 265, 196, 156, 33], strict=True):
        patch = next(s for s in partition.stages if stages[s].kind == "patch")
        companions = sum(stages[s].estimated_work for s in partition.stages if s != patch)
        stages[patch] = replace(stages[patch], estimated_work=total - companions)
    graph = replace(full.graph, stages=tuple(stages.values()))
    plan = adaptive.plan_render_partitions(graph, policy=RendererPolicy(mode="auto", max_workers=12))
    names = [p.id for p in plan.partitions if p.id != "downstream"]
    groups, weights = adaptive.startup_groups(plan, names, 12)
    assert sorted(sorted(weights[i] for i in group) for group in groups) == [[33, 265], [156, 196], [344], [352]]
    limited, _ = adaptive.startup_groups(plan, names, 4)
    assert len(limited) == 3  # keep the fourth lane available for a measured split


@pytest.mark.parametrize("groups", [[[0, 1], [1, 2]], [[0], [1]], [[0, 1, 2], []], [[0], [1], [2]]])
def test_invalid_startup_ownership_rejected_before_launch(groups):
    with ExitStack() as stack, pytest.raises(ValueError, match="exactly one owner"):
        adaptive.AdaptiveWorkers(stack, [0, 1], [(str(i), None) for i in range(3)], 16, 100, groups)


def test_startup_helpers_render_first_batch_and_split_busy_helper(monkeypatch):
    from threading import get_ident

    pinned = local()
    monkeypatch.setattr(adaptive.os, "sched_setaffinity", lambda _, mask: setattr(pinned, "mask", mask), raising=False)
    monkeypatch.setattr(adaptive.os, "sched_getaffinity", lambda _: pinned.mask, raising=False)

    class Branch:
        def __init__(self):
            self.calls = []

        def render(self, slot, steps, events):
            self.calls.append(get_ident())

    upstream = [(str(i), Branch()) for i in range(6)]
    initial = [[0, 1], [2, 3], [4, 5]]
    with ExitStack() as stack:
        workers = adaptive.AdaptiveWorkers(stack, [0, 1, 2, 3], upstream, 16, 100, initial)
        trace = {}
        workers.render(0, None, trace=trace)
        assert len(trace["branches"]) == len(upstream)
        assert all(start <= end and cpu >= 0 for start, end, cpu in trace["branches"])
        owners = [branch.calls[0] for _, branch in upstream]
        assert owners[0] == owners[1] == get_ident()
        assert owners[2] == owners[3] and owners[4] == owners[5] and len(set(owners)) == 3
        for batch in range(2 * adaptive.WINDOW):
            workers.observe(batch, 86, [5, 5, 50, 34, 15, 15], 1)
        assert workers.groups == [[0, 1], [3], [4, 5], [2]]
        assert initial == [[0, 1], [2, 3], [4, 5]]
        assert workers.promotions[0]["batch"] == 48 and workers.promotions[0]["from_lane"] == 1
        workers.render(1, None)
        assert all(len(branch.calls) == 2 for _, branch in upstream)
        assert upstream[2][1].calls[1] not in owners
        assert all(branch.calls[0] == branch.calls[1] for i, (_, branch) in enumerate(upstream) if i != 2)


def test_browser_records_midi_at_first_unsealed_batch_and_checks_after_consumption(tmp_path, monkeypatch):
    from threading import get_ident

    from fastapi.testclient import TestClient

    from backend.tools import benchmark_dx7_browser as browser

    finished = []
    owners = set()
    monkeypatch.setattr(browser, "BATCHES", 4)

    def render(args, result, *, live_messages, capture):
        for batch in range(4):
            owners.add(get_ident())
            capture[batch].fill(len(live_messages.get(batch, ())))
            yield capture[batch].astype(np.float32)
        owners.add(get_ident())
        finished.append(args.mode)
        result.update(mode=args.mode, pcm_sha256="same")

    monkeypatch.setattr(browser, "render_batches", render)
    app = browser.browser_app(tmp_path / "performance", tmp_path / "events", tmp_path, tmp_path)
    with (
        TestClient(app) as client,
        client.websocket_connect(
            "/pcm?mode=adaptive&keys=4&manual=true&channel=7", headers={"Origin": "http://testserver"}
        ) as ws,
    ):

        def request(blocks):
            ws.send_json({"type": "request_render", "block_count": blocks, "request_id": "test"})
            assert ws.receive_json()["target_frame_count"] == blocks * browser.BLOCK
            return np.frombuffer(ws.receive_bytes(), dtype=np.float32).reshape(-1, 2)

        assert not np.any(request(1))
        assert client.post("/result").status_code == 409
        for _ in range(64):
            for kind in ("note_on", "note_off"):
                ws.send_json({"type": "manual_midi", "midi": {"type": kind, "channel": 7, "note": 60, "velocity": 96}})
        remainder = request(63)
        assert np.all(remainder[:240] == 0)
        assert np.all(remainder[240:496] == 128)
        assert not finished
        result = client.post("/result").json()
        assert finished == ["adaptive", "combined"]
        assert len(owners) == 1
        assert len(result["keyboard_midi"]) == 128
        assert {msg[0] for _, msg in result["keyboard_midi"]} == {0x86, 0x96}
        assert {sample for sample, _ in result["keyboard_midi"]} == {256}
        assert client.post("/result").json() == result
        assert finished == ["adaptive", "combined"]


def test_voice_helper_switches_execution_ownership_after_measured_overrun(monkeypatch):
    from threading import Event, get_ident

    from backend.app.engine import voice_workers as voices

    pinned = local()
    monkeypatch.setattr(voices.os, "sched_setaffinity", lambda _, mask: setattr(pinned, "mask", mask), raising=False)
    monkeypatch.setattr(voices.os, "sched_getaffinity", lambda _: pinned.mask, raising=False)
    monkeypatch.setattr(voices, "voice_programs", lambda *_: ("allocator", ["even", "odd"], 10))
    tables = {}
    monkeypatch.setattr(
        voices, "_table", lambda instance, number, size: tables.setdefault((instance, number), np.zeros(size))
    )
    calls = {name: [] for name in ("allocator", "even", "odd")}
    odd_started = Event()
    even_finished = Event()

    class Loop:
        def __init__(self, name):
            self.name = name

        def render(self, slot, steps, events):
            calls[self.name].append(get_ident())
            if self.name == "allocator":
                assert tables["allocator", voices.AUDIO_TABLES[0]][0] == slot + 1
                assert tables["allocator", voices.AUDIO_TABLES[1]][0] == slot + 1
                tables["allocator", voices.OWNER_TABLE][:2] = (-1, 2) if slot == 0 else (3, 2)
                return
            index = ("even", "odd").index(self.name)
            assert tuple(tables[self.name, voices.OWNER_TABLE][:2]) == ((0, 0) if slot == 0 else (0, 2))
            tables[self.name, voices.AUDIO_TABLES[index]][0] = slot + 1
            if slot == 1:
                if index == 1:
                    odd_started.set()
                    assert even_finished.wait(2)
                else:
                    assert odd_started.wait(2)
                    even_finished.set()

    from types import SimpleNamespace
    from backend.app.services.compiler_voice_independence import VoiceKernel

    program = SimpleNamespace(voice_kernel=VoiceKernel(6, "DX7", "dx7", "keyboard"))
    with ExitStack() as stack:
        pair = voices.VoiceWorkers(stack, program, lambda name: (Loop(name), name), 16, 16, 1, 11)
        pair.render(0, 16, None)
        assert pair.stats["activation_batch"] == 1
        assert calls["odd"] == calls["even"] == [get_ident()]
        pair.render(1, 16, None)
        assert calls["even"] == calls["allocator"] == [get_ident(), get_ident()]
        assert calls["odd"][1] != get_ident()
        assert pair.stats["overlap_batches"] == 1
        assert pair.stats["scratch_claims"] == 3
        assert pair.stats["reused_rows"] == 1
        assert pair.stats["peak_rows"] == 2


def test_long_trial_repeats_arrangement_and_holds_anchor_across_all_chords(tmp_path):
    import json

    from backend.tools.benchmark_threaded_dx7 import KEY_UP, LONG_KEY_UP, arranged_events

    path = tmp_path / "events.json"
    path.write_text(json.dumps([[0, [0x90, 60, 80]], [KEY_UP, [0x80, 60, 0]], [KEY_UP, [0x90, 61, 80]]]))
    events = arranged_events(path, 8, True, LONG_KEY_UP)
    assert [sample for sample, msg in events if msg == [0x90, 60, 80]] == [0, KEY_UP, 2 * KEY_UP, 3 * KEY_UP]
    assert [sample for sample, msg in events if msg == [0x90, 61, 80]] == [LONG_KEY_UP]
    assert [sample for sample, msg in events if msg[:2] in ([0x95, 43], [0x85, 43])] == [0, LONG_KEY_UP]
    assert sum(msg[0] == 0x95 for _, msg in events) == sum(msg[0] == 0x85 for _, msg in events) == 897


def test_allocator_stalls_and_thread_descheduling_cannot_alone_activate_a_voice_helper():
    from collections import deque
    from backend.app.engine.voice_workers import VoiceWorkers

    worker = VoiceWorkers.__new__(VoiceWorkers)
    worker.budget, worker.debt, worker.high = 100, 0, 0
    worker.window = deque(maxlen=adaptive.WINDOW)
    worker.stats = {"activation_batch": None}
    for i in range(2 * adaptive.WINDOW):
        worker.batch = i + 1
        # Periodic allocator/dispatch stalls, two inexpensive voice banks.
        worker.observe(500 if i % 3 == 0 else 20, 5, 4)
    assert worker.stats["activation_batch"] is None
    for i in range(2 * adaptive.WINDOW):
        worker.batch += 1
        worker.observe(90, 42, 40)
    assert worker.stats["activation_batch"] == 4 * adaptive.WINDOW
    assert worker.stats["trigger"] == "two high bank CPU p95 windows"


def test_voice_pressure_interpolates_the_inclusive_95th_percentile():
    from collections import deque
    from backend.app.engine.voice_workers import VoiceWorkers

    worker = VoiceWorkers.__new__(VoiceWorkers)
    worker.budget, worker.debt, worker.high = 100, 0, 0
    worker.stats = {"activation_batch": None}
    worker.window = deque(maxlen=adaptive.WINDOW)
    worker.batch = 0
    # At 24 samples the linear p95 lies 85% of the way from row 22 to 23.
    # Two peaks at 55 yield 54.25, two at 56 yield 55.1.
    for peak, high in [(55, 0), (56, 1), (56, 2)]:
        for load in [50] * (adaptive.WINDOW - 2) + [peak, peak]:
            worker.batch += 1
            worker.observe(load, 25, load - 25)
        assert worker.high == high
    assert worker.stats["activation_batch"] == 3 * adaptive.WINDOW


def test_certified_partitions_release_and_reuse_only_extra_slots_after_sustained_low_load(monkeypatch):
    from threading import BoundedSemaphore
    from types import SimpleNamespace
    from backend.app.engine import voice_workers as voice

    monkeypatch.setattr(voice, "voice_programs", lambda *args: ("output", ["even", "odd"], 8))
    monkeypatch.setattr(voice, "_table", lambda instance, table, size: np.zeros(size))
    program = SimpleNamespace(voice_kernel=SimpleNamespace(kind="outlets", patch_name="patch", channel=1))
    loop = SimpleNamespace(render=lambda *args: None)
    slots = [(None, BoundedSemaphore(1)) for _ in range(2)]
    with ExitStack() as stack:
        banks = [voice.VoiceWorkers(stack, program, lambda spec: (loop, None), 10, 1, 10_000_000,
                    None, helper_slots=slots, counters=voice.VoiceBankCounters(), trace=False) for _ in range(3)]
        owner, other, waiting = banks
        for bank in banks:
            bank.frames = 100
            bank.stats["activation_batch"] = 1
            bank._claim_helper()
        assert [bank.counters.activation_sample for bank in banks] == [100, 100, 0]
        assert waiting.permit is None and waiting.stats["activation_batch"] is None

        def window(load):
            # At 1 kHz, these uneven partial pulls span 250 ms of audio.
            for frames in (10, 4, 6, 5) * 10:
                owner.frames += frames
                owner._observe_split(frames, round(frames * 1_000_000 * load))

        for _ in range(7):
            window(0.09)
        window(0.10)  # Exactly the boundary interrupts the whole low-load streak.
        for _ in range(7):
            window(0.09)
        assert owner.permit is slots[0][1] and owner.counters.release_sample == 0
        waiting.frames = owner.frames + 250
        waiting.stats["activation_batch"] = 2
        waiting._claim_helper()  # The owner is just finishing its last quiet window.
        window(0.09)
        assert owner.permit is None and owner.counters.release_sample == 4100
        assert owner.stats["activation_batch"] is None and not owner.window
        assert other.permit is slots[1][1]

        # Supply a fresh promotion signal on every eligible serial observation.
        def demand(bank):
            monkeypatch.setattr(bank, "observe", lambda *args: bank.stats.update(activation_batch=bank.batch))

        demand(waiting)
        demand(owner)
        for _ in range(24):
            waiting.render(0, 10, None)
            owner.render(0, 10, None)
        assert waiting.permit is None and owner.permit is None
        waiting.render(0, 10, None)
        owner.render(0, 10, None)
        assert waiting.permit is slots[0][1] and waiting.counters.activation_sample == 4350
        assert owner.permit is None and owner.counters.activation_sample == 100
        assert other.permit is slots[1][1]

        # A 20% tail normally retains the slot. A stale failed claim cannot
        # evict it, but persistent demand from another partition can.
        assert waiting.counters.waiting_until == 0
        owner, waiting = waiting, owner
        owner.peers = (waiting.counters,)
        for _ in range(10):
            window(0.20)
        assert owner.permit is slots[0][1] and owner.low_frames == 0
        for i in range(8):
            waiting.frames = owner.frames
            waiting._claim_helper()
            assert waiting.counters.waiting_until > owner.frames + 250
            assert owner.permit is slots[0][1]
            window(0.20)
        assert owner.permit is None
        assert owner.counters.release_sample == 4350 + 18 * 250
        assert other.permit is slots[1][1]
