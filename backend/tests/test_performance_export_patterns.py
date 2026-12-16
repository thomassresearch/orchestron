"""Lossless reuse of generated SCORE rows, including mixed explicit events."""

import numpy as np

from backend.app.models.session import SessionSequencerTimingConfig
from backend.app.services.compiler_orchestra import OrchestraEmitter
from backend.app.services.performance_export_patterns import sequence_score_patterns
from backend.app.services.performance_export_service import PerformanceExportService
from backend.tests.test_performance_export_compaction import render


def test_native_pattern_render_preserves_voices_order_controllers_and_releases():
    # A cropped export starts halfway through a beat. In this tempo the bars
    # cannot be added in six-decimal seconds without accumulating error.
    timing = SessionSequencerTimingConfig(tempo_bpm=251, meter_numerator=2)
    lines = ["f 1 0 16384 10 1", "i 9000 0 0.000021 10 0", "i 9000 0 0.000021 10 127"]
    for bar in range(6):
        lines.append(f"; Measure {bar + 1}")
        for step in range(4, 16):
            start = (bar * 16 + step - 4) * 60 / 251 / 8
            when = PerformanceExportService._format_score_number(start)
            # Simultaneous legato and ordinary notes, shorter chord tone last.
            # Sequence numbers vary even on musically identical repeats.
            lines.extend([
                f"i 3 {when} 0.027 64 94",
                f"i 2 {when} 0.03 60 83 {100 * bar + step} 7",
                f"i 3 {when} 0.015 71 100",
            ])
            if step % 2:
                lines.extend([f"i 9000 {when} 0.000021 10 12", f"i 9000 {when} 0.000021 10 {step}"])
            if bar == 2 and step == 7:
                # This one-off note has higher p1. It must initialize after
                # both lower-numbered instruments, even in a mixed score.
                lines.append(f"i 4 {when} 0.023 42 87")
    lines.append("f 0 3")
    player, packed = sequence_score_patterns(lines, timing=timing, playback_start_step=4, rate=48000)
    assert len(player) + len("\n".join(packed)) < len("\n".join(lines))
    assert sum(line.startswith("i 8965 ") for line in packed) == 3
    assert sum(line.startswith("i 4 ") for line in packed) == 1
    assert [line for line in packed if line.startswith("; Measure ")] == [
        line for line in lines if line.startswith("; Measure ")]
    assert packed[-1] == lines[-1]
    # Make init order audible. Observe controller writes independently on the right.
    orc = "\n".join(["sr=48000", "ksmps=1", "nchnls=2", "0dbfs=1",
                     *OrchestraEmitter.score_controller_header_lines(), """
giOrder init 0
instr 2,3,4
 giOrder = (giOrder * 13 + p4) % 251
 iSerial = 0
 if p1 == 2 then
  iSerial = p6 * p7
 endif
 aNote init (giOrder + p5 + iSerial) / 10000
 aCC upsamp gk_vcs_score_cc[10] / 127
 xtratim 0.003
 outs aNote, aCC
endin"""])
    baseline = render(orc, lines)
    assert baseline.max() > 0
    np.testing.assert_array_equal(render(orc + "\n" + player, packed), baseline)


def test_pattern_fallback_keeps_one_off_off_grid_and_non_note_rows_verbatim():
    lines = ["f 1 0 16384 10 1", 'i "other" 0 1 70 30', "i 9000 0 0.000021 10 65",
             "i 1 0.0000000000 0.0000208333 10 12 0 1", "i 8983 0 12.0000000000"]
    for bar in range(5):
        lines.extend(f"i 2 {bar * 2 + n / 8:g} 0.12 42 80" for n in range(16))
    # Edited duration, unique velocity and an attack between transport ticks.
    lines.extend(["i 2 10 0.121 42 80", "i 2 10.125 0.12 42 81", "i 2 10.250001 0.12 42 80", "f 0 12"])
    player, packed = sequence_score_patterns(lines, timing=SessionSequencerTimingConfig(),
                                            playback_start_step=0, rate=48000)
    assert player
    timeline = packed[packed.index(lines[0]):]
    assert [s for s in timeline if not s.startswith("i 8966 ")] == [
        *lines[:5], *lines[5:21], *lines[-4:]]


def test_usage_ranges_keep_song_measures_and_clip_times_to_the_export():
    # Start one beat into measure 3 and stop two beats into measure 33.
    timing = SessionSequencerTimingConfig(tempo_bpm=80, meter_numerator=3)
    start = 2 * 24 + 8
    end = 32 * 24 + 16
    lines = [f"i 9000 {(bar * 24 + step - start) * 60 / 80 / 8} 0.000021 1994 {step}"
             for bar in (2, 3, 5, 32) for step in range(9, 16)]
    player, packed = sequence_score_patterns(lines, timing=timing, playback_start_step=start,
                                             playback_end_step=end, rate=48000)
    assert player
    assert [line for line in packed if line.startswith(";")] == [
        "; Pattern 0 | Channel 16, CC 74",
        ";   Measures 3-4 | 00:00-00:03",
        ";   Measure 6 | 00:06-00:08",
        ";   Measure 33 | 01:06-01:08",
    ]


def test_pattern_usage_comments_count_towards_the_space_saving():
    # Two sparse repeats save a few bytes before accounting for the usage summary.
    lines = [f"i 2 {bar * 2 + step / 8:g} 0.12 42 80" for bar in range(2) for step in range(4)]
    player, packed = sequence_score_patterns(lines, timing=SessionSequencerTimingConfig(),
                                             playback_start_step=0, rate=48000)
    assert not player
    assert packed == lines


def test_unique_and_oversized_bars_remain_explicit():
    for lines in (["i 2 0 0.2 60 100", "i 2 2 0.2 60 99"],
                  [f"i 2 {bar * 2} 0.125 {note} 85" for bar in range(4) for note in range(128)]):
        player, packed = sequence_score_patterns(lines, timing=SessionSequencerTimingConfig(),
                                                playback_start_step=0, rate=48000)
        assert not player
        assert packed == lines


def test_queue_limit_only_moves_complete_repetitions(monkeypatch):
    monkeypatch.setattr("backend.app.services.performance_export_patterns._MAX_QUEUED", 50)
    lines = [f"i 2 {n / 8:g} 0.12 42 80" for n in range(80)]
    player, packed = sequence_score_patterns(lines, timing=SessionSequencerTimingConfig(),
                                            playback_start_step=0, rate=48000)
    assert player
    assert sum(line.startswith("i 8966 ") for line in packed) == 3
    assert ";   Measures 1-3 | 00:00-00:06" in packed
    assert [line for line in packed if line.startswith("i 2 ")] == lines[48:]


def test_distinct_ticks_that_share_a_sample_are_not_reordered():
    # At 300 BPM, ticks 0 and 1 both land on the opening sample.
    lines = []
    for bar in range(4):
        lines.append(f"i 3 {bar * .8:g} 0.1 61 100")
        lines.append(f"i 2 {bar * .8 + .00001:.6f} 0.1 62 90")
        lines.extend(f"i 2 {bar * .8 + n * .05:g} 0.03 60 99" for n in range(1, 16))
    player, packed = sequence_score_patterns(lines, timing=SessionSequencerTimingConfig(tempo_bpm=300),
                                            playback_start_step=0, rate=48000)
    assert not player
    assert packed == lines
