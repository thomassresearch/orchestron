"""Native stereo mixer probes with independent, versioned instrument data."""

import numpy as np
import pytest

from backend.tests.csound_test_support import load_patch_fixture
from backend.tools.granular_clouds_audio import render_clouds

SR = 48000


def render(x, events=(), **settings):
    values = dict(mix=100, gain=0, reverb=0, variation=0, spread=0, amplitude=0,
                  spray=0, position=0, jitter=0, reverse=0)
    return render_clouds(load_patch_fixture("granular_clouds"), x, events, **(values | settings))


def tone(seconds=2):
    t = np.arange(round(SR * seconds)) / SR
    return .1 * np.column_stack((np.sin(2*np.pi*400*t), np.sin(2*np.pi*700*t)))


def rms(x):
    return np.mean(x*x)**.5


@pytest.mark.parametrize("ksmps,mode", [(1, "score"), (1, "midi"), (32, "midi"), (64, "score"), (128, "midi")])
def test_continuous_stereo_dry_and_silence(ksmps, mode):
    x = tone(.25)
    np.testing.assert_allclose(render(x, mix=0, ksmps=ksmps, mode=mode), x, atol=5e-9)
    np.testing.assert_array_equal(render(x*0, ksmps=ksmps, mode=mode, reverb=100), 0)
    y = render(x, ksmps=ksmps, mode=mode, density=40, size=50)
    assert rms(y[6000:]) > .03


def test_freeze_survives_wrap_and_release_resumes_recording():
    x = tone(4)
    x[SR//2:] = 0
    y = render(x, [(.4, "freeze", 1), (3.5, "freeze", 0)], buffer=.25, auto=0, density=40)
    assert rms(y[3*SR:int(3.5*SR)]) > .03
    assert np.max(abs(y[-4000:])) == 0


def test_phrase_excludes_silence_longer_than_buffer_and_recovers():
    x = tone(2)
    x[SR//2:int(1.6*SR)] = 0
    y = render(x, buffer=.25, silence=400, duration=.5, fade=.2, density=40)
    assert rms(y[SR:SR+4000]) > .03
    assert 0 < rms(y[64000:66000]) < .03
    assert np.max(abs(y[68000:76000])) == 0
    assert rms(y[-6000:]) > .03


def test_manual_trigger_is_edge_sensitive_and_freeze_overrides_timeout():
    x = tone()
    y = render(x, [(.4, "trigger", 1), (.9, "trigger", 1), (1, "trigger", 0),
                   (1.1, "trigger", 1), (1.2, "freeze", 1)], auto=0, duration=.3, fade=.1)
    assert np.max(abs(y[38000:52000])) == 0
    assert rms(y[-8000:]) > .02


@pytest.mark.parametrize("window", [0, 1, 2])
def test_overlap_and_parameter_changes_have_bounded_seams(window):
    x = np.full((SR*4, 2), .125)
    y = render(x, [(.6, "size", 500), (.8, "reverse", 100), (1, "freeze", 1),
                   (1.3, "wet", -100), (1.5, "freeze", 0), (2, "wet", 100),
                   (3, "pitch", 24)], density=100, window=window, buffer=.25)
    assert np.isfinite(y).all() and abs(y).max() <= .125001
    assert abs(np.diff(y[SR//2:], axis=0)).max() < .001
    assert y[70000, 0] > .12 and y[70000, 1] < .0001
    assert y[-1, 1] > .12 and y[-1, 0] < .0001


def test_independent_pan_and_wet_reverb():
    x = tone()
    dry = render(x, mix=0, dry=-100, wet=100, reverb=100)
    np.testing.assert_allclose(dry[:, 0], x[:, 0], atol=5e-9)
    np.testing.assert_array_equal(dry[:, 1], 0)
    wet = render(x, wet=100, dry=-100, reverb=100)
    np.testing.assert_array_equal(wet[:, 0], 0)
    assert rms(wet[SR:, 1]) > .001


@pytest.mark.parametrize("scale,pitch,expected", [(0, 12, 12), (6, 3.4, 4), (7, -8.6, -9), (2, 6.8, 7)])
def test_quantised_grain_pitch(scale, pitch, expected):
    y = render(tone(), pitch=pitch, scale=scale, size=450, density=2)
    section = y[50000:69000, 0]
    peak = np.argmax(abs(np.fft.rfft(section * np.hanning(len(section)), n=SR)))
    assert abs(peak - 400 * 2**(expected/12)) <= 2


def test_reverse_reads_a_ramp_backwards():
    x = np.repeat((np.arange(SR)/SR)[:, None], 2, axis=1)
    for reverse, sign in [(0, 1), (100, -1)]:
        y = render(x, density=2, window=2, size=200, reverse=reverse)
        assert (y[30000, 0] - y[28000, 0]) * sign > .03


def test_sync_follows_performance_bpm_and_jitter_keeps_time():
    x = np.full((2*SR, 2), .1)
    for jitter in (0, 50):
        y = render(x, [(0, "bpm", 120), (1, "bpm", 60)], size=10, sync=1, division=2, jitter=jitter)
        starts = np.flatnonzero(np.diff((y[:, 0] > .001).astype(int)) == 1)
        assert 14 <= sum(starts < SR) <= 17
        assert 7 <= sum(starts >= SR) <= 9
        if not jitter:
            assert np.median(np.diff(starts[starts >= SR])) == 6000


def test_seeded_extremes_remain_finite_across_wrap():
    x = tone(4)
    options = dict(density=100, size=500, position=100, jitter=100, variation=24, reverse=50,
                   amplitude=100, spray=100, spread=100, buffer=.25, reverb=20)
    y = render(x, **options)
    assert np.isfinite(y).all() and .001 < rms(y[-SR:]) < .15
    np.testing.assert_array_equal(y, render(x, **options))


def test_partitioned_tempo_and_freeze_match_single_engine():
    from dataclasses import replace

    from backend.app.models.render_protocol import RendererPolicy
    from backend.app.services.compiler_service import CompilerService
    from backend.app.services.opcode_service import OpcodeService
    from backend.app.services.render_partition_plan import plan_render_partitions
    from backend.tests.render_plan_support import planner_inputs, synthetic_costs
    from backend.tools._sequential_partition_probe import compare_sequential

    targets, graph, mixer = planner_inputs("bypass")
    patch = load_patch_fixture("granular_clouds")
    targets = [replace(target, patch=patch, performance_controller_values={"cloud_sync": 1, "cloud_mix": 100})
               if target.assignment_id in {"insert0", "masterInsert"} else target for target in targets]
    compiler = CompilerService(OpcodeService("/static/icons"))
    dependency = compiler.analyze_realtime_graph(targets, graph)
    plan = plan_render_partitions(dependency, policy=RendererPolicy(mode="parallel", max_workers=4),
                                  costs=synthetic_costs(dependency), sample_bytes=8)
    compilation = compiler.compile_realtime_partitions(targets, graph, mixer, plan)
    binding = compilation.canonical.manifest["performanceControllers"]["insert0"]["cloud_freeze"]
    assert any("vcs_cloud_bpm" in program.controls for program in compilation.programs)
    result = compare_sequential(compilation, plan, frames=24000, events=[(0, (144, 60, 100))],
                                controls=[(0, "vcs_cloud_bpm", 150), (9000, binding["channel"], 1),
                                          (12000, "vcs_cloud_bpm", 90)])
    assert rms(result.canonical) > 1e-6
    np.testing.assert_allclose(result.canonical, result.partitioned, atol=1e-9)
