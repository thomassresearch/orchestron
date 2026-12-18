"""Factor exact, repeated bars out of a generated Csound SCORE timeline."""

from collections import defaultdict
from dataclasses import dataclass
import re

from backend.app.models.sequencer_constants import TRANSPORT_SUBUNITS_PER_BEAT, TRANSPORT_SUBUNITS_PER_STEP
from backend.app.models.session import SessionSequencerTimingConfig
from backend.app.services.compiler_orchestra import SCORE_CONTROLLER_INSTRUMENT_REF

# Below the spline and linear curve helpers. Private storage avoids allocating
# function table numbers that might already belong to a patch or its assets.
_DEFINE = 8965
_LAST_PLAYER = 8982  # One per MIDI instrument (at most 16) plus raw CC.
_CC = int(SCORE_CONTROLLER_INSTRUMENT_REF)
# Bound both score p-fields and the queue built by event_i at initialization.
_MAX_ROWS = 100
_MAX_QUEUED = 8192

# Only the exporter's six-decimal note, legato collector and raw CC rows.
# Samples, mapped setters and curve helpers have different fields/precision.
_NUMBER = r"\d+(?:\.\d{1,6})?"
_ROW = re.compile(rf"i (\d+) ({_NUMBER}) ({_NUMBER}) (\d+) (\d+)(?: (\d+) (\d+))?")


@dataclass(slots=True)
class _Event:
    line: int
    sample: int
    tick: int
    duration: str
    key: str
    value: str
    sequence: str | None
    channel: str | None


def _player(size: int, ticks_per_second: int, players: set[int]) -> str:
    # All players initialize at zero. Round absolute start times once, exactly
    # like _format_score_number. Adding rounded bar lengths would drift.
    return f"""; SCORE patterns in transport ticks ({ticks_per_second} per second)
gi_vcs_patterns[] init {size}
; Define: address, instrument, channel (0 unless legato), row count, [offset duration key value]...
instr {_DEFINE}
 iN = 0
 while iN < 3 + 4*p7 do
  iVal pindex 5+iN
  gi_vcs_patterns[p4+iN] = iVal
  iN += 1
 od
endin
; Play: address, start tick, optional legato sequence numbers
instr {",".join(map(str, sorted(players)))}
 iDest = gi_vcs_patterns[p4]
 iChannel = gi_vcs_patterns[p4+1]
 iRow = 0
 while iRow < gi_vcs_patterns[p4+2] do
  iPos = p4+3+4*iRow
  iStart = round((p5+gi_vcs_patterns[iPos])*1000000/{ticks_per_second})/1000000
  iDur = gi_vcs_patterns[iPos+1]
  iKey = gi_vcs_patterns[iPos+2]
  iVal = gi_vcs_patterns[iPos+3]
  if iChannel > 0 then
   iSeq pindex 6+iRow
   event_i "i", iDest, iStart, iDur, iKey, iVal, iSeq, iChannel
  else
   event_i "i", iDest, iStart, iDur, iKey, iVal
  endif
  iRow += 1
 od
endin"""


def _exact_tick(seconds: float, ticks_per_second: int) -> int | None:
    """Accept only transport ticks that reproduce the printed p2 exactly."""
    tick = round(seconds * ticks_per_second)
    micros, remainder = divmod(tick * 1_000_000, ticks_per_second)
    # Python formatting and Csound round() need not agree at a halfway point.
    if 2 * remainder == ticks_per_second:
        return None
    rounded = micros + int(2 * remainder > ticks_per_second)
    return tick if rounded == round(seconds * 1_000_000) else None


def _group_bars(bars: dict[int, list[_Event]], explicit: set[int]):
    groups = defaultdict(list)
    for base, rows in bars.items():
        if (len(rows) > _MAX_ROWS or any(row.sample in explicit for row in rows)
                or len({row.channel for row in rows}) != 1):
            explicit.update(row.sample for row in rows)
            continue
        # The score sorter breaks ties at equal p2 and p1 by ascending p3.
        rows.sort(key=lambda row: (row.tick, float(row.duration)))
        body = tuple((row.tick - base, row.duration, row.key, row.value) for row in rows)
        groups[rows[0].channel, body].append((base, rows))
    return groups


def _usage_ranges(
    bases: list[int], *, origin: int, width: int, ticks_per_second: int, export_end: int | None,
) -> list[str]:
    """Group adjacent placements by master bar, clipping only the elapsed times."""
    def timestamp(tick: int) -> str:
        if export_end is not None:
            tick = min(tick, export_end)
        minutes, seconds = divmod(max(0, tick) // ticks_per_second, 60)
        return f"{minutes:02d}:{seconds:02d}"

    # Each end is the boundary after the final bar, even for a sparse pattern.
    runs: list[tuple[int, int]] = []
    for base in sorted(bases):
        if runs and runs[-1][1] == base:
            runs[-1] = (runs[-1][0], base + width)
        else:
            runs.append((base, base + width))

    comments = []
    for start, end in runs:
        first = (origin + start) // width + 1
        last = (origin + end) // width
        measures = f"Measure {first}" if first == last else f"Measures {first}-{last}"
        comments.append(f";   {measures} | {timestamp(start)}-{timestamp(end)}")
    return comments


def sequence_score_patterns(
    lines: list[str], *, timing: SessionSequencerTimingConfig, playback_start_step: int, rate: int,
    playback_end_step: int | None = None,
) -> tuple[str, list[str]]:
    """Return an optional orchestra suffix and score, keeping unmatched rows inline."""
    ticks_per_second = timing.tempo_bpm * (TRANSPORT_SUBUNITS_PER_BEAT // 60)
    width = timing.meter_numerator * TRANSPORT_SUBUNITS_PER_BEAT
    origin = playback_start_step * TRANSPORT_SUBUNITS_PER_STEP
    export_end = None if playback_end_step is None else playback_end_step * TRANSPORT_SUBUNITS_PER_STEP - origin
    lanes = defaultdict(lambda: defaultdict(list))
    explicit = set()
    previous_sample = previous_tick = None
    for index, line in enumerate(lines):
        if not line.startswith("i "):
            continue
        match = _ROW.fullmatch(line)
        if not match:
            # Other generated rows stay explicit. Guard simultaneous starts
            # even for named instruments and higher-precision sample triggers.
            start = re.match(r'i (?:"[^"]+"|\d+) (\d+(?:\.\d+)?) ', line)
            if not start:
                return "", lines
            explicit.add(round(float(start[1]) * rate))
            continue
        dest, onset, duration, key, value, sequence, channel = match.groups()
        instrument = int(dest)
        if _DEFINE <= instrument <= _LAST_PLAYER:
            return "", lines
        seconds = float(onset)
        sample = round(seconds * rate)
        tick = _exact_tick(seconds, ticks_per_second)
        startup_cc = instrument == _CC and sample == 0
        if tick is None or startup_cc or (instrument > _LAST_PLAYER and instrument != _CC):
            explicit.add(sample)
            continue
        # Two distinct score times can round to the same sample at fast
        # tempos. Instrument order alone cannot reproduce their time order.
        if sample == previous_sample and tick != previous_tick:
            explicit.add(sample)
        previous_sample, previous_tick = sample, tick
        base = (origin + tick) // width * width - origin
        lane = instrument, key if instrument == _CC else ""
        lanes[lane][base].append(_Event(index, sample, tick, duration, key, value, sequence, channel))

    # Assign distinct instrument numbers in destination order. Csound can
    # reorder simultaneous score lines with identical p1, p2 and p3.
    destinations = sorted({instrument for instrument, _ in lanes})
    if len(destinations) > _LAST_PLAYER - _DEFINE:
        return "", lines
    player_numbers = {dest: _DEFINE + 1 + i for i, dest in enumerate(destinations)}
    players = set()
    placements = {}
    definitions = []
    removed = set()
    size = 0
    # Csound initializes static score notes before queued ones on a shared
    # sample. Work backwards so a higher-numbered explicit note always keeps
    # the earlier notes on that sample explicit too.
    for (instrument, cc_index), bars in sorted(lanes.items(), reverse=True):
        player = player_numbers[instrument]
        destination = f"Instrument {instrument}"
        if instrument == _CC:
            midi_channel, controller = divmod(int(cc_index), 128)
            destination = f"Channel {midi_channel + 1}, CC {controller}"
        for (channel, body), repeats in _group_bars(bars, explicit).items():
            capacity = (_MAX_QUEUED - len(removed)) // len(body)
            if min(capacity, len(repeats)) < 2:
                explicit.update(row.sample for _, rows in repeats for row in rows)
                continue
            if len(repeats) > capacity:
                explicit.update(row.sample for _, rows in repeats[capacity:] for row in rows)
                repeats = repeats[:capacity]

            data = " ".join(str(value) for row in body for value in row)
            definition = [
                "",
                f"; Pattern {size} | {destination}",
                *_usage_ranges([base for base, _ in repeats], origin=origin, width=width,
                               ticks_per_second=ticks_per_second, export_end=export_end),
                f"i {_DEFINE} 0 0 {size} {instrument} {channel or 0} {len(body)} {data}",
            ]
            launches = {}
            for base, rows in repeats:
                # Legato collectors use the original per-attack sequence to
                # resolve priority. These numbers belong to the placement.
                serials = "".join(f" {row.sequence}" for row in rows if row.sequence)
                launches[rows[0].line] = f"i {player} 0 0 {size} {base}{serials}"
            indices = [row.line for _, rows in repeats for row in rows]
            cost = sum(len(s) + 1 for s in definition) + sum(len(s) + 1 for s in launches.values())
            if cost >= sum(len(lines[i]) + 1 for i in indices):
                explicit.update(row.sample for _, rows in repeats for row in rows)
                continue
            definitions.extend(definition)
            players.add(player)
            placements.update(launches)
            removed.update(indices)
            size += 3 + 4 * len(body)

    if not definitions:
        return "", lines
    result = [*definitions, ""]
    for index, line in enumerate(lines):
        if index in placements:
            result.append(placements[index])
        elif index not in removed:
            result.append(line)
    return _player(size, ticks_per_second, players), result
