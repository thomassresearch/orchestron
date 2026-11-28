"""Measured branch placement for the single-process DX7 qualification prototype."""

import math
import os
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from backend.app.engine.render_capacity import detect_render_capacity
from backend.app.models.render_protocol import RendererPolicy
from backend.app.services.render_partition_plan import plan_render_partitions

MAX_RENDER_LANES = 12  # includes the coordinator, which also runs DSP
WINDOW = 24
STARTUP_SAVING_FRACTION = 0.90


def render_cpus(affinity, effective_cpus, requested):
    count = min(MAX_RENDER_LANES, requested, max(1, math.floor(effective_cpus)))
    return sorted(affinity)[:count]


def available_render_cpus(requested):
    affinity = os.sched_getaffinity(0)
    capacity = detect_render_capacity(affinity=affinity)
    return render_cpus(affinity, capacity.effective_cpus if capacity.known else 1, requested)


def startup_groups(plan, branch_ids, lane_limit):
    """Seed whole branches from old-planner weights while reserving capacity for runtime splits."""
    partitions = {p.id: p for p in plan.partitions}
    work = {stage.id: stage.estimated_work for stage in plan.graph.stages}
    weights = [sum(work[stage] for stage in partitions[name].stages) for name in branch_ids]
    serial = sum(weights)
    limit = min(lane_limit, len(branch_ids))
    if limit == 1:
        return [list(range(len(branch_ids)))], weights

    def load(group):
        return sum(weights[i] for i in group)

    minimum = min(3, limit)
    candidates = []
    for count in range(minimum, limit + 1):
        # The process planner reserves an extra slot for the downstream mix.
        # In this prototype the main thread runs it after joining all upstream lanes.
        proposal = plan
        if count < len(branch_ids):
            proposal = plan_render_partitions(plan.graph, policy=RendererPolicy(mode="auto", max_workers=count + 1))
        if proposal.layout != "coarse":
            raise ValueError("Startup grouping requires independent upstream partitions")
        owner = {stage: p.id for p in proposal.partitions for stage in p.stages}
        groups = {}
        for branch, name in enumerate(branch_ids):
            destinations = {owner[stage] for stage in partitions[name].stages}
            if len(destinations) != 1 or "downstream" in destinations:
                raise ValueError("Startup grouping must preserve each independent native instance")
            groups.setdefault(destinations.pop(), []).append(branch)
        # The old planner can stop at a cost plateau before using all the requested bins.
        # Peel whole independent instances until both startup helpers have work.
        lanes = list(groups.values())

        while len(lanes) < minimum:
            source = max((group for group in lanes if len(group) > 1), key=load)
            branch = max(source, key=weights.__getitem__)
            source.remove(branch)
            lanes.append([branch])
        # Leave the lightest group on the main thread, which also dispatches and joins.
        lanes.sort(key=load)
        peak = load(lanes[-1])
        candidates.append((lanes, serial - peak))
    # The mix is common to every candidate and cancels from the predicted saving.
    best_saving = max(saving for _, saving in candidates)
    # Reserve a slot for measured growth whenever the initial minimum permits it.
    initial_limit = max(minimum, limit - 1)
    eligible = sorted((row for row in candidates if len(row[0]) <= initial_limit), key=lambda row: len(row[0]))
    target = min(STARTUP_SAVING_FRACTION * best_saving, max(saving for _, saving in eligible))
    return next(lanes for lanes, saving in eligible if saving >= target), weights


def choose_split(costs, groups, mix, overhead):
    """Simulate splitting one branch from any serial group, retaining coincident attacks."""
    loads = np.array([costs[:, group].sum(axis=1) for group in groups])
    baseline = np.percentile(loads.max(axis=0) + mix, 95)
    best, best_time = None, baseline
    for lane, group in enumerate(groups):
        if len(group) < 2:
            continue
        others = np.delete(loads, lane, axis=0)
        busy = others.max(axis=0) if len(others) else np.zeros(len(costs))
        for branch in sorted(group, key=lambda b: costs[:, b].mean(), reverse=True):
            projected = np.maximum.reduce((loads[lane] - costs[:, branch], busy, costs[:, branch]))
            p95 = np.percentile(projected + mix, 95)
            if p95 < best_time:
                best, best_time = (lane, branch), p95
    gain = baseline - best_time
    return (best if gain > overhead else None), float(gain)


class AdaptiveWorkers:
    def __init__(self, stack, cpus, upstream, steps, budget, initial_groups):
        branches = sorted(branch for group in initial_groups for branch in group)
        if len(initial_groups) > len(cpus) or not all(initial_groups) or branches != list(range(len(upstream))):
            raise ValueError("Each branch needs exactly one owner within the render CPU limit")
        self.upstream = upstream
        self.steps = steps
        self.budget = budget
        self.lanes = []
        self.groups = [group.copy() for group in initial_groups]
        self.history = deque(maxlen=2 * WINDOW)
        self.high_windows = 0
        self.promotions = []
        self.overlaps = 0
        # Every lane after the first needs a branch. Leave one branch on the main thread.
        for cpu in cpus[1 : len(upstream)]:
            pool = stack.enter_context(ThreadPoolExecutor(1, initializer=os.sched_setaffinity, initargs=(0, {cpu})))
            if pool.submit(os.sched_getaffinity, 0).result() != {cpu}:
                raise RuntimeError("Failed to pin helper")
            self.lanes.append(pool)

    def _render_group(self, group, slot, events, spans, thread_costs):
        for branch in group:
            start = time.perf_counter_ns()
            if thread_costs is not None:
                cpu_start = time.thread_time_ns()
            self.upstream[branch][1].render(slot, self.steps, events)
            spans[branch] = (start, time.perf_counter_ns())
            if thread_costs is not None:
                thread_costs[branch] = time.thread_time_ns() - cpu_start

    def render(self, slot, events, *, trace=None):
        # The static and measured layouts both assign each spans entry and each
        # native Csound handle exactly once. observe() runs after this barrier.
        spans = [None] * len(self.upstream)
        thread_costs = [0] * len(spans) if trace is not None else None
        main, *helpers = self.groups
        futures = [
            pool.submit(self._render_group, group, slot, events, spans, thread_costs)
            for pool, group in zip(self.lanes, helpers)
        ]
        self._render_group(main, slot, events, spans, thread_costs)
        for future in futures:
            future.result()
        start, end = spans[main[0]][0], spans[main[-1]][1]
        self.overlaps += any(max(start, spans[group[0]][0]) < min(end, spans[group[-1]][1]) for group in helpers)
        if trace is not None:
            trace["branches"] = [(start, end, cpu) for (start, end), cpu in zip(spans, thread_costs, strict=True)]
        return [end - start for start, end in spans]

    def observe(self, batch, total, costs, mix):
        if len(self.groups) >= len(self.lanes) + 1:
            return
        self.history.append((total, costs, mix))
        if (batch + 1) % WINDOW:
            return
        totals, branches, mixes = zip(*self.history, strict=True)
        pressure = float(np.percentile(totals[-WINDOW:], 95))
        self.high_windows = self.high_windows + 1 if pressure >= 0.75 * self.budget else 0
        if self.high_windows < 2:
            return
        costs = np.asarray(branches)
        # Charge at least the observed median coordination overhead for another dispatch.
        critical = np.maximum.reduce([costs[:, group].sum(axis=1) for group in self.groups])
        overhead = max(0, np.median(np.asarray(totals) - mixes - critical))
        split, gain = choose_split(costs, self.groups, np.asarray(mixes), overhead)
        if split is None:
            return
        lane, branch = split
        self.promotions.append(
            dict(
                batch=batch + 1,
                branch=self.upstream[branch][0],
                from_lane=lane,
                to_lane=len(self.groups),
                pressure_ns=pressure,
                projected_gain_ns=gain,
                measured_overhead_ns=float(overhead),
                branch_p95_ns={
                    name: float(p95)
                    for (name, _), p95 in zip(self.upstream, np.percentile(costs, 95, axis=0), strict=True)
                },
            )
        )
        self.groups[lane].remove(branch)
        self.groups.append([branch])
        self.history.clear()
        self.high_windows = 0
