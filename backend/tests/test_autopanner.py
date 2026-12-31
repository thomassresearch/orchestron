"""Sample-level DSP regressions using the independent Autopanner fixture."""

import numpy as np
import pytest

from backend.tests.csound_test_support import load_patch_fixture
from backend.tools.stereo_delay_audio import SAMPLE_RATE, compile_probe, render_probe


def audition(source, seconds, *, values=None, ksmps=32, mode="midi"):
    return render_probe(compile_probe(load_patch_fixture("autopanner"), values=values,
                                      ksmps=ksmps, mode=mode), source, seconds)


@pytest.mark.parametrize("ksmps,mode", [(32, "midi"), (64, "midi"), (1, "midi"), (1, "score")])
@pytest.mark.parametrize("tempo,beats,depth", [
    (120, 4, 1), (40, 16, 1), (180, 0.125, 1), (137, 1.375, 0.63),
])
def test_sweep_matches_sample_time_oracle(ksmps, mode, tempo, beats, depth):
    period = 60 * beats / tempo
    seconds = max(0.2, period * 1.25)
    source = np.full((round(seconds * SAMPLE_RATE), 2), 0.25, dtype=np.float32)
    audio = audition(source, seconds, values=dict(ap_tempo=tempo, ap_beats=beats, ap_depth=depth),
                     ksmps=ksmps, mode=mode)
    t = np.arange(len(audio)) / SAMPLE_RATE
    wave = np.sin(2 * np.pi * t / period)
    expected = source * np.column_stack([1 - depth * (1 + wave) / 2, 1 - depth * (1 - wave) / 2])
    np.testing.assert_allclose(audio, expected, atol=2e-8)
    np.testing.assert_allclose(audio.sum(axis=1), 0.25 * (2 - depth), atol=1e-12)
    np.testing.assert_allclose(audio[0], 0.25 * (1 - depth / 2), atol=1e-12)
    assert audio[1, 1] > audio[1, 0]  # Starts centered, then moves right.


@pytest.mark.parametrize("ksmps,mode", [(32, "midi"), (64, "midi"), (1, "midi"), (1, "score")])
def test_zero_depth_is_sample_exact_stereo_bypass(ksmps, mode):
    source = np.random.default_rng(92).uniform(-0.8, 0.8, (4800, 2)).astype(np.float32)
    audio = audition(source, 0.1, values=dict(ap_depth=0), ksmps=ksmps, mode=mode)
    np.testing.assert_array_equal(audio, source)


@pytest.mark.parametrize("channel", [0, 1])
def test_channels_never_cross_and_phase_restarts(channel):
    source = np.zeros((2 * SAMPLE_RATE, 2), dtype=np.float32)
    source[:, channel] = 0.5
    first = audition(source, 2)
    second = audition(source, 2)
    np.testing.assert_array_equal(first, second)
    np.testing.assert_array_equal(first[:, 1 - channel], 0)
    assert np.max(first[:, channel]) > 0.49
    assert np.min(first[:, channel]) < 1e-8


@pytest.mark.parametrize("values", [
    {}, dict(ap_tempo=40, ap_beats=16, ap_depth=0),
    dict(ap_tempo=180, ap_beats=0.125, ap_depth=1),
])
def test_silence_extremes_gain_bounds_and_no_tail(values):
    np.testing.assert_array_equal(audition(np.zeros((64, 2)), 0.1, values=values), 0)
    source = np.random.default_rng(9).uniform(-0.8, 0.8, (4800, 2)).astype(np.float32)
    audio = audition(source, 0.2, values=values)
    assert np.isfinite(audio).all()
    assert np.all(np.abs(audio[:len(source)]) <= np.abs(source) + 1e-12)
    np.testing.assert_array_equal(audio[len(source):], 0)


def noise(seconds):
    mono = np.random.default_rng(82).normal(0, .08, (round(SAMPLE_RATE * seconds), 1))
    return np.repeat(mono, 2, axis=1).astype(np.float32)


def fixed(**changes):
    return dict(ap_3d=1, ap_orbit=0, ap_az_depth=0, ap_el_depth=0, ap_el_center=0,
                ap_dist_depth=0, ap_dist_center=1) | changes


def rms(signal):
    return np.sqrt(np.mean(signal ** 2, axis=0))


def test_default_binaural_level_matches_classic_over_full_motion_cycle():
    # At 120 BPM all four LFOs return to their starting phases after 12 seconds.
    seconds = 12
    t = np.arange(seconds * SAMPLE_RATE) / SAMPLE_RATE
    chord = sum(0.05 * np.sin(2 * np.pi * hz * t) for hz in (110, 165, 220))
    source = np.column_stack([chord + 0.04 * np.sin(2 * np.pi * hz * t) for hz in (440, 660)])
    classic = audition(source, seconds)
    spatial = audition(source, seconds, values=dict(ap_3d=1))

    # Compare total stereo energy. Distance and direction should still change each ear's level.
    delta_db = 10 * np.log10(np.mean(spatial ** 2) / np.mean(classic ** 2))
    assert abs(delta_db) < 1.5
    assert np.max(np.abs(spatial)) < 1


@pytest.mark.parametrize("ksmps,mode", [(32, "midi"), (1, "score"), (1, "midi")])
def test_binaural_direction_downmix_and_distance(ksmps, mode):
    source = noise(.2)

    def render(samples, **changes):
        return audition(samples, .2, ksmps=ksmps, mode=mode, values=fixed(**changes))

    right = render(source, ap_az_center=90)
    left = render(source, ap_az_center=-90)
    assert rms(right)[1] > 3 * rms(right)[0] > 0
    np.testing.assert_allclose(left, right[:, ::-1], atol=1e-7)
    np.testing.assert_allclose(render(source, ap_az_center=90, ap_dist_center=2), right / 2, atol=1e-7)
    np.testing.assert_allclose(render(source * [1, -1]), 0, atol=1e-12)
    assert np.max(np.abs(render(source, ap_el_center=90) - render(source))) > .01


@pytest.mark.parametrize("orbit", [-1, 1])
def test_one_second_orbit_reverses_near_ear(orbit):
    audio = audition(noise(1), 1, values=fixed(ap_az_beats=2, ap_orbit=orbit))
    for t, side in [(.25, orbit), (.75, -orbit)]:
        left, right = rms(audio[round((t-.04)*SAMPLE_RATE):round((t+.04)*SAMPLE_RATE)])
        assert (right / left) ** side > 2


def test_independent_sweep_phase_range_and_air_absorption():
    source = noise(1)
    sweep = audition(source, 1, values=fixed(ap_az_beats=2, ap_az_depth=90, ap_az_phase=90))
    assert rms(sweep[:2400])[1] > 2 * rms(sweep[:2400])[0]
    assert rms(sweep[24000:26400])[0] > 2 * rms(sweep[24000:26400])[1]
    moving = audition(source, 1, values=fixed(ap_dist_beats=2, ap_dist_center=2, ap_dist_depth=2))
    front = audition(source, 1, values=fixed())
    np.testing.assert_allclose(moving[33000:39000], front[33000:39000], atol=1e-7)
    np.testing.assert_allclose(rms(moving[11000:13000]), rms(front[11000:13000]) / 4, rtol=.02)
    far = audition(source, 1, values=fixed(ap_dist_center=8, ap_air=1))
    assert np.all(rms(far) < .8 * rms(front) / 8)
    extreme = audition(source, 1, values=fixed(ap_el_center=90, ap_el_depth=65, ap_el_beats=2))
    above = audition(source, 1, values=fixed(ap_el_center=90))
    np.testing.assert_allclose(extreme[10000:18000], above[10000:18000], atol=1e-7)
    assert not np.allclose(extreme[34000:38000], above[34000:38000])


def test_live_switch_tracks_free_running_motion_and_returns_to_exact_classic():
    source = noise(.4)
    patch = load_patch_fixture("autopanner")
    artifact = compile_probe(patch, values=dict(ap_depth=0))
    controls = artifact.manifest["performanceControllers"]["delay"]
    assert len(controls) == 18
    assert {item["update_mode"] for item in controls.values()} == {"live"}
    mode = controls["ap_3d"]["channel"]
    audio = render_probe(artifact, source, .4, control_events=[(.1, mode, 1), (.25, mode, 0)])
    spatial = audition(source, .4, values=dict(ap_3d=1))
    assert np.isfinite(audio).all()
    np.testing.assert_array_equal(audio[:4700], source[:4700])
    np.testing.assert_allclose(audio[7200:11900], spatial[7200:11900], atol=1e-7)
    np.testing.assert_array_equal(audio[14800:], source[14800:])
    assert np.max(np.abs(audio[4800:4864] - source[4800:4864])) < .1
