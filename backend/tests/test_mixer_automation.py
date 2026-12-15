from io import BytesIO
from zipfile import ZipFile

import numpy as np
import pytest

from backend.app.models.export import PerformanceCsdExportRequest
from backend.app.services.compiler_mixer import channel
from backend.app.services.compiler_service import CompilerService
from backend.app.services.gen_asset_service import GenAssetService
from backend.app.services.mixer_automation import LiveMixerAutomation, coefficient_table
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.performance_export_service import PerformanceExportService
from backend.tests.test_api import _performance_csd_export_payload
from backend.tests.test_performance_controller_midi import cc, render_export


def mixer_request(mode, independent_channel=16):
    payload = _performance_csd_export_payload()
    payload["eventSource"] = "score" if mode == "score" else "midiFile"
    config = payload["performanceExport"]["performance"]["config"]
    config.update(version=38, instruments=[dict(id="one", patchId="patch-1", midiChannel=1)],
                  audioGraph=dict(masterId="$master", routes=[
                      dict(id=side, sourceId="one", sourcePort=f"$direct.{side}", targetId="$master",
                           targetPort=side, kind="main") for side in ("left", "right")]),
                  mixer=dict(midiChannel=independent_channel, strips={"$master": dict(gainCC=21), "one": dict(balanceCC=22)}))
    seq = payload["sequencerConfig"]
    seq["tracks"][0]["pads"][0]["steps"] = [{"note": 60}, {"hold": True}, {"hold": True}, None]
    lane = seq["controller_tracks"][0]
    lane.update(controller_mode="step", controller_number=21, target_channels=[independent_channel])
    lane["pads"][0]["steps"] = [106, 0, 106, None]
    return PerformanceCsdExportRequest.model_validate(payload)


def service(path):
    return PerformanceExportService(CompilerService(OpcodeService("/static/icons")), GenAssetService(path))


@pytest.mark.parametrize("mode", ["score", "midiFile", "audio"])
@pytest.mark.parametrize("independent_channel", [8, 16])
def test_independent_master_fade_during_held_note(tmp_path, monkeypatch, mode, independent_channel):
    request = mixer_request(mode, independent_channel)
    monkeypatch.chdir(tmp_path)
    audio = render_export(tmp_path, service(tmp_path), request, mode)
    for seconds, expected in [(0.08, .1), (.135, .05), (.18, 0), (.30, .1)]:
        np.testing.assert_allclose(audio[round(seconds * 48000)], expected, atol=.002)


@pytest.mark.parametrize("mode", ["score", "midiFile", "audio"])
@pytest.mark.parametrize("enabled", [False, True])
def test_master_cc_on_arp_input_ramps_from_first_sample(tmp_path, monkeypatch, mode, enabled):
    monkeypatch.chdir(tmp_path)
    data = mixer_request(mode).model_dump(mode="json", by_alias=True)
    config = data["sequencerConfig"]
    config["arpeggiators"] = [dict(arpeggiator_id="arp", input_channel=16, target_channel=1, enabled=enabled)]
    config["controller_tracks"][0]["pads"][0]["steps"] = [0, 106, None, None]
    audio = render_export(tmp_path, service(tmp_path), PerformanceCsdExportRequest.model_validate(data), mode)
    np.testing.assert_allclose(audio[[0, 480, 1200, 8640], 0], [.1, .05, 0, .1], atol=.002)


@pytest.mark.parametrize("mode", ["score", "midiFile"])
def test_unused_mixer_bindings_have_identical_csd(tmp_path, mode):
    request = mixer_request(mode)
    request.sequencer_config.controller_tracks.clear()
    def csd():
        with ZipFile(BytesIO(service(tmp_path).build_performance_csd_archive(request))) as z:
            return z.read(next(n for n in z.namelist() if n.endswith(".csd")))
    assigned = csd()
    config = request.performance_export.performance.config
    config.mixer.strips.clear()
    assert csd() == assigned
    assert b"vcs_mixer_ramp" not in assigned


def test_live_send_gates_pan_and_manual_edits():
    from backend.app.models.audio import MixerState
    route = dict(id="send", sourceId="voice", targetId="fx", sourcePort="L", targetPort="L", kind="send")
    manifest = dict(instanceIds=["voice", "fx", "$master"], routes=[route], edges=[], routePans={}, stripMidiChannels={"voice": 3})
    state = MixerState.model_validate(dict(midiChannel=8, strips={"voice": {"balanceCC": 42}, "fx": {"gainCC": 21},
                                                                  "$master": {"gainCC": 21}}, sends={"send": {"gainCC": 21}}))
    writes = []
    live = LiveMixerAutomation(writes.append)
    def configure():
        live.configure(manifest, state)

    configure()
    live.deliver([cc(116, 3, 21), cc(127, 3, 42), cc(0, 8, 21)])
    send = channel("route", "send", "gain")
    assert writes[-1] == {send: 1, channel("strip", "voice", "left"): 0,
                          channel("strip", "fx", "gain"): 0, channel("strip", "$master", "gain"): 0}
    count = len(writes)
    live.deliver([cc(116, 3, 21)])
    assert len(writes) == count
    state.strips["voice"].mute = True
    configure()
    live.deliver([cc(127, 3, 21)])
    assert writes[-1][send] == 0
    state.strips["voice"].mute = False
    configure()
    assert writes[-1][send] == coefficient_table("send")[127]
    state.strips["fx"].gain_db = -20
    configure()
    assert writes[-1][channel("strip", "fx", "gain")] == .1
    assert channel("strip", "$master", "gain") not in writes[-1]
    count = len(writes)
    configure()
    assert len(writes) == count
    # Explicitly touch the saved 0 dB value after MIDI has closed the fader.
    live.configure(manifest, state, touched={("$master", "gain")})
    assert writes[-1][channel("strip", "$master", "gain")] == 1
    live.deliver([cc(0, 8, 21)])
    assert writes[-1][channel("strip", "$master", "gain")] == 0


@pytest.mark.parametrize("renderer", ["single", "parallel"])
def test_master_cc_on_live_renderer(tmp_path, monkeypatch, renderer):
    from backend.tests.test_api import _client
    from backend.tests.session_parallel_support import create_session, options

    with _client(tmp_path, renderer_options=options(renderer)) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        session = create_session(client)
        base = "/api/sessions/" + session
        assert client.put(base + "/mixer", json={"strips": {"$master": {"gainCC": 21}}}).status_code == 200
        worker = client.app.state.container.session_service._sessions[session].worker
        worker.enqueue_timestamped_midi([0x90, 60, 100], source="test", target_engine_sample=0)
        worker.enqueue_timestamped_midi([0xBF, 21, 0], source="test", target_engine_sample=2048)
        worker.enqueue_timestamped_midi([0xBF, 21, 106], source="test", target_engine_sample=4096)
        pcm = worker.render_blocks(block_count=256, target_sample_rate=48000)
        samples = np.frombuffer(pcm.pcm_f32le, dtype="<f4").reshape(-1, 2)
        assert np.max(abs(samples[1024:2048])) > .0001
        assert np.max(abs(samples[3200:4096])) == 0
        assert np.max(abs(samples[5200:])) > .0001


def test_constant_manual_master_value_folds_to_authored_gain(tmp_path):
    request = mixer_request("score")
    request.sequencer_config.controller_tracks.clear()
    data = request.model_dump(mode="json", by_alias=True)
    data["midiControllers"] = [dict(controllerNumber=21, value=0, targetChannels=[16])]
    def csd():
        with ZipFile(BytesIO(service(tmp_path).build_performance_csd_archive(PerformanceCsdExportRequest.model_validate(data)))) as z:
            return z.read(next(n for n in z.namelist() if n.endswith(".csd")))
    folded = csd()
    data["performanceExport"]["performance"]["config"]["mixer"]["strips"]["$master"] = {"gainDb": None}
    # Authored mixer comments describe the saved fader in each version.
    def audio_program(csd):
        return [line for line in csd.splitlines() if not line.lstrip().startswith(b";")]
    assert audio_program(folded) == audio_program(csd())
    assert b"vcs_mixer_ramp" not in folded


@pytest.mark.parametrize("mode", ["score", "midiFile", "audio"])
def test_instrument_send_and_independent_return(tmp_path, monkeypatch, mode):
    from copy import deepcopy
    from backend.tests.test_mixer_audio import effect

    request = mixer_request(mode, independent_channel=12)
    data = request.model_dump(mode="json", by_alias=True)
    exported = data["performanceExport"]
    config = exported["performance"]["config"]
    config["mixer"] = {"midiChannel": 12, "sends": {"wet": {"gainCC": 21, "tap": "pre"}},
                       "strips": {"fx": {"gainCC": 22}, "one": {"balance": -1}}}
    fx = effect(factor=2)
    exported["patch_definitions"].append(dict(sourcePatchId="return", name="Return", alwaysOn=True,
        instrumentType="continuous", graph=fx.patch.graph.model_dump(mode="json", by_alias=True)))
    config["instruments"].append(dict(id="fx", patchId="return", midiChannel=0))
    config["audioGraph"]["routes"].extend([
        dict(id="wet", sourceId="one", targetId="fx", sourcePort="$direct.left", targetPort="left", kind="send"),
        dict(id="return", sourceId="fx", targetId="$master", sourcePort="left", targetPort="right", kind="main"),
    ])
    tracks = data["sequencerConfig"]["controller_tracks"]
    tracks[0].update(target_channels=[1])
    tracks[0]["pads"][0]["steps"] = [0, 116, None, None]
    second = deepcopy(tracks[0])
    second.update(track_id="return", target_channels=[12], controller_number=22)
    second["pads"][0]["steps"] = [106, None, 0, None]
    tracks.append(second)
    monkeypatch.chdir(tmp_path)
    pcm = render_export(tmp_path, service(tmp_path), PerformanceCsdExportRequest.model_validate(data), mode)
    # Dry stays at the left. The pre-fader send opens on the instrument channel,
    # then the independent return closes on the mixer channel.
    for seconds, wet in [(.08, 0), (.18, .2), (.30, 0)]:
        np.testing.assert_allclose(pcm[round(seconds * 48000)], [.1, wet], atol=1e-5)


def test_score_mixer_reuses_instrument_and_raw_cc_curve(tmp_path, monkeypatch):
    from backend.app.services.performance_export_service import _AssetBundleIndex
    from backend.tests.test_performance_export_splines import export_csd, render_csd, spline_payload

    monkeypatch.setattr(_AssetBundleIndex, "extract_instrument_udos", lambda self, orc, _: (orc, {}))
    payload = spline_payload()
    config = payload["performanceExport"]["performance"]["config"]
    config.update(version=38, audioGraph={"routes": []}, mixer={"strips": {"one": {"gainCC": 21}}})
    shared = export_csd(payload, tmp_path)
    del config["mixer"]["strips"]["one"]["gainCC"]
    reference = export_csd(payload, tmp_path)
    assert shared.split("<CsScore>")[1] == reference.split("<CsScore>")[1]
    assert "VcsSplineEvent" in shared
    config["mixer"]["strips"]["one"]["gainCC"] = 21
    payload["approximateControllerCurves"] = False
    exact = export_csd(payload, tmp_path)
    np.testing.assert_array_equal(render_csd(shared), render_csd(exact))


@pytest.mark.parametrize("mode", ["score", "midiFile", "audio"])
def test_skip_startup_uses_authored_level_until_first_event(tmp_path, monkeypatch, mode):
    monkeypatch.chdir(tmp_path)
    data = mixer_request(mode).model_dump(mode="json", by_alias=True)
    data["performanceExport"]["performance"]["config"]["version"] = 39
    lane = data["sequencerConfig"]["controller_tracks"][0]
    lane.update(no_startup_reset=True, reset_value=0)
    lane["pads"][0]["steps"] = [None, 0, 106, None]
    audio = render_export(tmp_path, service(tmp_path), PerformanceCsdExportRequest.model_validate(data), mode)
    np.testing.assert_allclose(audio[[3840, 8640, 14400], 0], [.1, 0, .1], atol=.002)


def test_send_initial_position_and_mixed_live_ownership():
    from backend.app.models.audio import MixerState

    route = dict(id="wet", sourceId="voice", targetId="fx", sourcePort="L", targetPort="L", kind="send")
    manifest = dict(instanceIds=["voice", "fx", "$master"], routes=[route], edges=[], routePans={}, stripMidiChannels={"voice": 3})
    mixer = MixerState.model_validate({"sends": {"wet": {"gainDb": -18, "gainCC": 21}},
                                       "strips": {"voice": {"balanceCC": 22}, "$master": {"gainCC": 21}}})
    writes = []
    live = LiveMixerAutomation(writes.append)
    live.configure(manifest, mixer)
    send = channel("route", "wet", "gain")
    initial = 10 ** (-18 / 20)
    assert live.values[send] == pytest.approx(initial)
    assert not live.snapshot()["controls"]
    event = cc(116, 3, 21)
    event.controller_origin = "song"
    live.deliver([event, cc(64, 3, 22), cc(0, 16, 21)])
    assert live.values[send] == 1
    snapshot = live.snapshot(drain=True)
    assert {row["parameter"]: row["value"] for row in snapshot["controls"]} == {"send": 0, "balance": 0, "gain": None}
    assert not live.snapshot(drain=True)
    live.restore()
    assert live.values[send] == pytest.approx(initial)
    assert len(live.snapshot()["controls"]) == 2
    assert live.snapshot()["revision"] > snapshot["revision"]
    live.deliver([event, cc(116, 3, 21)])  # identical byte, new owner
    live.restore()
    assert live.values[send] == 1
    live.restore(all_sources=True)
    assert live.values[send] == pytest.approx(initial)
    assert mixer.sends["wet"].gain_db == -18
