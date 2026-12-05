"""Exact local-grid CC pulses shared by playback and offline event budgets."""
from __future__ import annotations


def gate_events(cells, count: int, duration: int, percent: int, reset: int) -> tuple[tuple[int, int], ...]:
    events = []
    for index, value in enumerate(cells[:count]):
        if value is None or value == "hold":
            continue
        end = index
        while end + 1 < min(count, len(cells)) and cells[end + 1] == "hold":
            end += 1
        events.append((index * duration // count, value))
        events.append(((100 * end + percent) * duration // (100 * count), reset))
    return tuple(events)
