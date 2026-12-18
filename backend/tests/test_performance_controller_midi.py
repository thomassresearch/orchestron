"""Per-instance CC conversion, revisions, delivery and standalone audio regression."""
from io import BytesIO
import json
import shutil
import subprocess
import zipfile

import numpy as np
import pytest
from backend.app.engine.csound_worker import CsoundWorker
from backend.app.engine.midi_scheduler import EngineMidiEvent
from backend.app.engine.lane_output import LaneRouting
from backend.app.engine.performance_controllers import PerformanceControllers, ControllerRevisionConflict
from backend.app.models.session import SessionInstrumentAssignment
from backend.app.services.compiler_common import PatchInstrumentTarget
from backend.app.services.compiler_service import CompilerService
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.performance_controller_service import controller_bindings, controller_definitions, controller_midi_value
from backend.app.services.performance_export_service import CapturedMidiEvent, PerformanceExportService
from backend.tests.csound_test_support import load_patch_fixture
from backend.tests.api_test_support import _client
from backend.tests.test_api import _performance_csd_export_payload


def fixture():
    return load_patch_fixture('performance_controller_midi')


def configured(queue=None):
    patch = fixture()
    assignments = [SessionInstrumentAssignment(id=name, patch_id=patch.id, midi_channel=channel,
        performance_controller_midi_ccs={node: 21 for node in ('setting', 'count', 'enabled', 'log')})
        for name, channel in [('one', 1), ('two', 2)]]
    targets = [PatchInstrumentTarget(patch, a.midi_channel, assignment_id=a.id,
        performance_controller_midi_ccs=a.performance_controller_midi_ccs) for a in assignments]
    manifest = {t.assignment_id: controller_bindings(t, t.assignment_id) for t in targets}
    state = PerformanceControllers(queue or (lambda controls: None))
    state.configure(assignments, manifest)
    return state, assignments, targets, manifest


def cc(value, channel=1, number=21):
    return EngineMidiEvent(0, 0, 'test', bytes([0xB0 + channel - 1, number, value]))


def test_conversion_boundaries_and_quantization():
    definitions = {d.node_id: d for d in controller_definitions(fixture().graph)}
    for d in definitions.values():
        assert controller_midi_value(0, d) == d.min
        assert controller_midi_value(127, d) == d.max
    assert controller_midi_value(63, definitions['enabled']) == 0
    assert controller_midi_value(64, definitions['enabled']) == 1
    assert controller_midi_value(63.5, definitions['log']) == pytest.approx(1)
    d = definitions['count'].model_copy(update={'min': -2, 'max': -1})
    assert controller_midi_value(63.5, d) == -1


def test_instance_isolation_repeated_cc_revisions_reassignment_and_reset():
    state, assignments, _, _ = configured()
    before = state.snapshot('one')
    state.deliver([cc(127)])
    assert state.snapshot('one')['values'] == {'setting': 1, 'count': 3, 'enabled': 1, 'log': 1000}
    assert state.snapshot('two')['values'] == {}
    with pytest.raises(ControllerRevisionConflict):
        state.update('one', {'setting': .4}, revisions=before['revisions'])
    state.update('one', {'setting': .4})
    state.deliver([cc(127)])
    assert assignments[0].performance_controller_values['setting'] == .4
    assert state.snapshot('one')['initial_values'] == {'setting': .4}
    state.update('one', {'setting': None})
    assert state.snapshot('one')['midi_ccs']['setting'] == 21
    state.update('one', {}, {'setting': 22})
    state.deliver([cc(0)])
    assert 'setting' not in state.snapshot('one')['values']
    state.deliver([cc(0, number=22), cc(127, channel=2)])
    assert state.snapshot('one')['values']['setting'] == 0
    assert state.snapshot('two')['values']['setting'] == 1
    state.update('one', {}, {'setting': None})
    assert 'setting' not in state.snapshot('one')['values']


def test_live_reassignment_is_independent_of_incoming_value_revisions():
    state, _, _, _ = configured()
    before = state.snapshot('one')
    state.deliver([cc(64), cc(65), cc(66)])
    state.update('one', {}, {'setting': 22}, revisions=before['revisions'],
                 midi_revisions=before['midi_revisions'])
    assert 'setting' not in state.snapshot('one')['values']
    with pytest.raises(ControllerRevisionConflict):
        state.update('one', {}, {'setting': 23}, revisions=before['revisions'],
                     midi_revisions=before['midi_revisions'])
    state.deliver([cc(127)])
    assert 'setting' not in state.snapshot('one')['values']
    state.deliver([cc(0, number=22)])
    assert state.snapshot('one')['values']['setting'] == 0


def test_delivery_respects_lane_gating_and_multi_channel_output():
    _, assignments, _, manifest = configured()
    worker = CsoundWorker()
    worker.performance_controllers.configure(assignments, manifest)
    gate = worker._midi_scheduler.lane_output
    gate.routing = {'controller': LaneRouting((1, 2))}
    gate.apply(0, {'controller': {'mute': True, 'solo': False}})
    for channel in (1, 2):
        worker.enqueue_timestamped_midi([0xB0 + channel - 1, 21, 127], source='lane:controller')
    worker._prepare_host_midi_block(block_start_sample=0, block_end_sample=32)
    assert all(not snapshot['values'] for snapshot in worker.performance_controllers.snapshot().values())
    gate.apply(1, {})
    for channel in (1, 2):
        worker.enqueue_timestamped_midi([0xB0 + channel - 1, 21, 127], source='lane:controller')
    worker._prepare_host_midi_block(block_start_sample=0, block_end_sample=32)
    assert all(snapshot['values']['setting'] == 1 for snapshot in worker.performance_controllers.snapshot().values())
    assert bytes(worker._host_midi_buffer) == bytes([0xB0, 21, 127, 0xB1, 21, 127])


def test_export_setter_timing_uses_encoded_midi_ticks_or_exact_score_samples():
    _, _, targets, bindings = configured()
    # The two messages quantize to one MIDI tick but must retain delivery order.
    events = [CapturedMidiEvent(time_seconds=sample / 48000, sequence=index,
                               message=bytes([0xB0, 21, value]))
              for index, (sample, value) in enumerate([(481, 0), (482, 127)])]
    manifest = {'performanceControllers': bindings}
    score = PerformanceExportService._mapped_controller_lines(events, targets, manifest)
    midi = PerformanceExportService._mapped_controller_lines(events, targets, manifest, midi_tempo=137)
    assert score[0][0] == 481 / 48000
    assert score[4][0] == 482 / 48000
    tick = round(481 / 48000 * 137 * 480 / 60)
    expected = tick * round(60_000_000 / 137) / (1_000_000 * 480)
    assert all(time == expected for time, _ in midi)
    assert [float(line.split()[-1]) for _, line in midi] == [0, -3, 0, .001, 1, 3, 1, 1000]


@pytest.mark.parametrize('offset', [-1, 0, 1])
def test_sparse_score_setters_render_identical_note_initialization(monkeypatch, offset):
    from backend.app.engine.ctcsound_loader import load_ctcsound_module
    from backend.app.models.session import SessionSequencerTimingConfig
    from backend.app.services.compiler_common import CompilationProfile

    _, _, targets, _ = configured()
    for target in targets:
        target.patch.graph.engine_config.ksmps = 1
    artifact = CompilerService(OpcodeService(icon_prefix='/static/icons')).compile_patch_bundle(
        targets, midi_input='0', rtmidi_module='none', performance_input_mode='score',
        profile=CompilationProfile.OFFLINE)
    messages = [(0, [0xB0, 21, 20]), (0, [0xB0, 21, 20]), (.01, [0x90, 60, 100]),
                (.03, [0x80, 60, 0]), (.05 + offset / 48000, [0x90, 62, 100]),
                (.09, [0x80, 62, 0]), (.12, [0xB0, 21, 0])]
    messages += [(step / 1000, [0xB0, 21, step]) for step in range(11, 80)]
    messages += [(.05, [0xB0, 21, 100]), (.05, [0xB0, 21, 90])]
    events = [CapturedMidiEvent(time, bytes(message), sequence)
              for sequence, (time, message) in enumerate(messages)]
    service = PerformanceExportService(None, None)
    args = dict(events=events, targets=targets, manifest=artifact.manifest, orchestra=artifact.orc,
                duration_seconds=.15, timing=SessionSequencerTimingConfig())
    compact, _ = service._build_score_lines(**args)
    monkeypatch.setattr(PerformanceExportService, '_compact_mapped_controller_events', staticmethod(lambda events, _: events))
    original, _ = service._build_score_lines(**args)
    assert len(compact) < len(original)

    def render(lines):
        csd = '\n'.join(['<CsoundSynthesizer>', '<CsOptions>', '-n -d -m0', '</CsOptions>',
            '<CsInstruments>', artifact.orc, '</CsInstruments>', '<CsScore>', *lines,
            '</CsScore>', '</CsoundSynthesizer>'])
        cs = load_ctcsound_module().Csound()
        try:
            assert cs.compileCsdText(csd) == 0
            assert cs.start() == 0
            samples = []
            while cs.performKsmps() == 0:
                samples.append(cs.spout().copy())
            return np.array(samples)
        finally:
            cs.cleanup()
            cs.reset()
    before, after = render(original), render(compact)
    assert np.max(before) > 0
    np.testing.assert_array_equal(after, before)


@pytest.mark.parametrize('ksmps', [1, 32])
def test_native_delivery_is_due_gated_and_precedes_note_initialization(monkeypatch, ksmps):
    monkeypatch.delenv('VISUALCSOUND_FORCE_MOCK_ENGINE', raising=False)
    monkeypatch.setenv('VISUALCSOUND_AUDIO_OUTPUT_MODE', 'browser_clock')
    _, assignments, targets, manifest = configured()
    targets = targets[:1]
    targets[0].patch.graph.engine_config.ksmps = ksmps
    artifact = CompilerService(OpcodeService('/static/icons')).compile_patch_bundle(targets, '0', 'none')
    worker = CsoundWorker()
    if worker.backend != 'ctcsound':
        pytest.skip('Native Csound unavailable')
    try:
        worker.start(artifact.csd, midi_input='0', rtmidi_module='none')
        worker.performance_controllers.configure(assignments[:1], {'one': manifest['one']})
        worker.enqueue_timestamped_midi([0xB0, 21, 127], source='host', target_engine_sample=ksmps)
        worker.enqueue_timestamped_midi([0x90, 60, 100], source='host', target_engine_sample=ksmps)
        worker.render_blocks(block_count=1, target_sample_rate=48000)
        assert worker.performance_controllers.snapshot('one')['values'] == {}
        pcm = worker.render_blocks(block_count=3, target_sample_rate=48000)
        assert np.frombuffer(pcm.pcm_f32le, dtype=np.float32)[-1] == pytest.approx(1)
        worker.enqueue_timestamped_midi([0xB0, 21, 0], source='host')
        pcm = worker.render_blocks(block_count=2, target_sample_rate=48000)
        assert np.frombuffer(pcm.pcm_f32le, dtype=np.float32)[-1] == pytest.approx(0)  # held note
    finally:
        worker.stop()


def render_export(tmp_path, service, request, mode, *, rate=48000, package=None):
    from backend.app.services.audio_render import render
    from backend.app.services.sample_asset_service import _wav_format

    if mode == "audio":
        (tmp_path / "request.json").write_text(request.model_dump_json(by_alias=True))
        render({"sampleRate": rate, "maxDuration": 10, "quota": 16 * 1024 * 1024})
        wav = tmp_path / "master.wav"
    else:
        with zipfile.ZipFile(BytesIO(package or service.build_performance_csd_archive(request))) as archive:
            archive.extractall(tmp_path)
        csd = next(tmp_path.rglob("*.csd"))
        result = subprocess.run(["csound", "-m0", csd.name], cwd=csd.parent, capture_output=True, timeout=20)
        assert result.returncode == 0, result.stderr.decode()
        wav = csd.with_suffix(".wav")
    *_, offset, size = _wav_format(wav)
    return np.frombuffer(wav.read_bytes()[offset:offset + size], "<f4").reshape(-1, 2)


@pytest.mark.parametrize('mode', ['audio', 'midiFile', 'score'])
@pytest.mark.parametrize('with_mixer', [False, True])
@pytest.mark.parametrize('automation', ['manual', 'step', 'curve', 'legato'])
def test_export_mapped_cc_renders_without_client(tmp_path, monkeypatch, mode, with_mixer, automation):
    from backend.app.models.export import PerformanceCsdExportRequest
    from backend.app.services.gen_asset_service import GenAssetService

    if not shutil.which('csound'):
        pytest.skip('Native Csound unavailable')
    payload = _performance_csd_export_payload()
    payload['eventSource'] = 'score' if mode == 'score' else 'midiFile'
    exported = payload['performanceExport']
    patch = fixture()
    if automation == 'legato':
        patch.graph.nodes.extend(node for node in load_patch_fixture('midi_legato').graph.nodes if node.opcode in {'midi_legato', 'madsr'})
    exported['patch_definitions'][0]['graph'] = patch.graph.model_dump(mode='json', by_alias=True)
    config = {'version': 22, 'instruments': [{'id': 'one', 'patchId': 'patch-1', 'midiChannel': 1,
        'performanceControllerValues': {'setting': .2}, 'performanceControllerMidiCCs': {'setting': 21}}]}
    if with_mixer:
        config.update(audioGraph={'routes': [], 'masterId': '$master', 'insertOwners': {}}, mixer={'strips': {}, 'sends': {}})
    exported['performance']['config'] = config
    payload['midiControllers'] = [{'controllerNumber': 21, 'value': 127, 'targetChannels': [1]}]
    if automation == 'manual':
        payload['sequencerConfig']['controller_tracks'] = []
    else:
        track = payload['sequencerConfig']['controller_tracks'][0]
        track.update(controller_number=21, target_channels=[1])
        if automation != 'curve':
            track['controller_mode'] = 'step'
            track['pads'][0]['steps'] = [127, None, 64, None]
        notes = payload['sequencerConfig']['tracks'][0]
        notes['pads'][0]['steps'][2] = {'note': 64, 'velocity': 100}
        if automation == 'legato':
            notes['gate_ratio'] = 1
            notes['pads'][0]['steps'][1] = {'hold': True}
            track['pads'][0]['steps'][1] = 32
    request = PerformanceCsdExportRequest.model_validate(payload)
    service = PerformanceExportService(CompilerService(OpcodeService('/static/icons')), GenAssetService(tmp_path))
    monkeypatch.chdir(tmp_path)
    package = None
    if mode != 'audio':
        with _client(tmp_path) as client:
            response = client.post('/api/bundles/export/performance-csd', json=payload)
            assert response.status_code == 200, response.text
            package = response.content
            native = client.post('/api/bundles/export/performance', json=exported)
            assert native.status_code == 200
            assert json.loads(native.content)['performance']['config']['instruments'][0]['performanceControllerMidiCCs'] == {'setting': 21}
    audio = render_export(tmp_path, service, request, mode, package=package)
    if automation == 'manual':
        assert np.max(audio) == pytest.approx(1, abs=1e-5)
    else:
        if automation == 'legato':
            assert audio[round(.19 * 48000), 0] == pytest.approx(32 / 127, abs=1e-5)
        assert audio[round(.02 * 48000), 0] == pytest.approx(2 / 127 if automation == 'curve' else 1, abs=1e-5)
        assert audio[round(.27 * 48000), 0] == pytest.approx((69 if automation == 'curve' else 64) / 127, abs=1e-5)


@pytest.mark.parametrize(("mode", "rate"), [("audio", 44100), ("audio", 48000), ("midiFile", 48000), ("score", 48000)])
@pytest.mark.parametrize("mixed", [False, True])
def test_rendered_controller_ownership_across_voices_and_release(tmp_path, monkeypatch, mode, rate, mixed):
    from backend.app.models.export import PerformanceCsdExportRequest
    from backend.app.services.gen_asset_service import GenAssetService

    payload = _performance_csd_export_payload()
    payload.update(eventSource="score" if mode == "score" else "midiFile")
    graph = fixture().graph.model_dump(mode="json")
    # Left observes the knob. Right adds a separately mapped Bool to raw MIDI.
    graph["connections"] = [c for c in graph["connections"] if c["to_port_id"] != "right"]
    graph["nodes"].extend([dict(id="tail", opcode="xtratim", params={"iextradur": .2}),
                           dict(id="cc", opcode="midictrl", params={"inum": 21, "imax": 1}),
                           dict(id="cc_start", opcode="initc7", params={"ichan": 1, "ictlno": 21, "ivalue": 1}),
                           dict(id="cc_audio", opcode="upsamp"), dict(id="bool_audio", opcode="upsamp"),
                           dict(id="extra", opcode="outs")])
    def connect(source, output, target, socket):
        graph["connections"].append(dict(from_node_id=source, from_port_id=output, to_node_id=target, to_port_id=socket))
    connect("cc", "kval", "cc_audio", "ksig")
    connect("cc_audio", "aout", "output", "right")
    connect("enabled", "iout", "bool_audio", "ksig")
    connect("bool_audio", "aout", "extra", "right")
    connect("bool_audio", "aout", "extra", "left")
    if mixed:
        graph["nodes"].append(dict(id="phase", opcode="phasor"))
        connect("setting", "iout", "phase", "iphs")
    exported = payload["performanceExport"]
    exported["patch_definitions"][0]["graph"] = graph
    exported["performance"]["config"] = {"version": 22, "instruments": [{
        "id": "one", "patchId": "patch-1", "midiChannel": 1,
        "performanceControllerValues": {"setting": .2, "enabled": 0},
        "performanceControllerMidiCCs": {"setting": 21, "enabled": 21}}],
        "audioGraph": {"routes": []}, "mixer": {"strips": {"one": {"gainDb": -6.020599913279624}}}}
    # A delayed first zero takes ownership even though the raw CC could already
    # be zero. A second note runs initc7 without resetting the knob or Bool.
    timeline = [(0, 0x90, 60, 100), (.05, 0xB0, 21, 0), (.10, 0xB0, 21, 63),
                (.15, 0x90, 64, 100), (.20, 0xB0, 21, 65), (.20, 0xB0, 21, 64),
                (.25, 0x80, 60, 0), (.26, 0x80, 64, 0), (.30, 0xB0, 21, 0)]
    events = [CapturedMidiEvent(t, bytes((status, key, value)), i)
              for i, (t, status, key, value) in enumerate(timeline)]
    monkeypatch.setattr(PerformanceExportService, "_capture_offline_midi_events", lambda *a, **kw: events)
    monkeypatch.chdir(tmp_path)
    service = PerformanceExportService(CompilerService(OpcodeService("/static/icons")), GenAssetService(tmp_path))
    request = PerformanceCsdExportRequest.model_validate(payload)
    pcm = render_export(tmp_path, service, request, mode, rate=rate)
    # A repeated note's initc7 sets raw state to 127 independently of the two
    # rack overrides. Every audible value includes the strip's -6.02 dB gain.
    initial_raw = 127.5 / 127  # Csound initc7 stores the half-unit offset.
    samples = [(0.025, .2, initial_raw), (.075, .2 if mixed else 0, 0),
               (.125, .2 if mixed else 63/127, 63/127),
               (.175, .2 + 63/127 if mixed else 2*63/127, 2*initial_raw),
               (.225, 2 + (.2 + 63/127 if mixed else 2*64/127), 2*(1 + 64/127)),
               (.325, .2 + 63/127 if mixed else 0, 0)]
    for seconds, left, right in samples:
        np.testing.assert_allclose(pcm[round(seconds * rate)], [.5*left, .5*right], atol=1e-5,
                                   err_msg=f"{mode}, time {seconds}")

def test_observer_work_scales_with_changed_controls_and_reset_is_explicit():
    manifest, assignments = {}, []
    for index in range(16):
        owner = f"owner-{index}"
        nodes = {f"ctrl{k}": {"node_id": f"ctrl{k}", "channel": f"{owner}:{k}"} for k in range(64)}
        manifest[owner] = nodes
        assignments.append(SessionInstrumentAssignment(
            id=owner, patch_id="p", midi_channel=index + 1, performance_controller_midi_ccs={"ctrl0": 1},
            performance_controller_values=dict.fromkeys(nodes, .5)))
    batches = []
    state = PerformanceControllers(batches.append)
    state.configure(assignments, manifest)
    original = assignments[0].performance_controller_values
    assert state.drain() is None
    state.deliver([cc(value, number=1) for value in (0, 127, 127)])
    assert batches == [{"owner-0:0": 1}]
    assert original["ctrl0"] == .5
    delta = state.drain()
    assert delta == {"owner-0": {"live_nodes": ["ctrl0"], "initial_values": {"ctrl0": .5},
                                 "initial_revisions": {"ctrl0": 1}, "values": {"ctrl0": 1}, "midi_ccs": {"ctrl0": 1},
                                 "revisions": {"ctrl0": 4}, "midi_revisions": {"ctrl0": 1}}}
    assert len(json.dumps(delta, separators=(",", ":"))) < 250
    assert state.drain() is None
    state.update("owner-0", {"ctrl0": None}, {"ctrl0": None})
    reset = state.drain()["owner-0"]
    assert reset["removed_values"] == reset["removed_midi_ccs"] == ["ctrl0"]
    assert reset["values"] == reset["midi_ccs"] == {}
    assert len(state.snapshot("owner-0")["values"]) == 63
    assert state.snapshot("owner-1")["values"]["ctrl0"] == .5


def test_slow_observer_detects_eviction_even_if_no_other_controllers_change():
    import asyncio
    from backend.app.models.session import SessionEvent
    from backend.app.services.event_bus import SessionEventBus

    async def run():
        bus = SessionEventBus(max_subscriptions_total=2, max_subscriptions_per_session=2)
        fast, slow = await bus.subscribe("session"), await bus.subscribe("session")
        for n in range(slow.maxsize + 1):
            await bus.publish(SessionEvent(session_id="session", type="status" if n else "performance_controllers"))
            assert (await fast.next_message())["sequence"] == n + 1
        event = await slow.next_message()
        assert event["sequence"] == 2 and event["type"] == "status"
        assert (await slow.next_message())["sequence"] == 3

    asyncio.run(run())


def test_initial_revision_survives_midi_and_stop_restores_defaults():
    state, assignments, _, _ = configured()
    before = state.snapshot("one")
    event = cc(127)
    event.controller_origin = "song"
    state.deliver([event])
    snapshot = state.snapshot("one")
    assert snapshot["initial_values"] == {}
    assert set(snapshot["live_nodes"]) == {"setting", "count", "enabled", "log"}
    state.update("one", {"setting": .25}, revisions=before["revisions"], initial_revisions=before["initial_revisions"])
    with pytest.raises(ControllerRevisionConflict):
        state.update("one", {"setting": .5}, revisions=before["revisions"], initial_revisions=before["initial_revisions"])
    state.deliver([event, cc(0, channel=2)])
    state.restore()
    assert state.snapshot("one")["values"] == assignments[0].performance_controller_values == {"setting": .25}
    assert state.snapshot("two")["values"]["setting"] == 0
    assert not state.snapshot("one")["live_nodes"]
    event.controller_origin = "cleanup"
    state.deliver([event])
    assert state.snapshot("one")["values"] == {"setting": .25}


def test_effect_channel_dispatch_and_live_remapping():
    from backend.app.models.performance_controller import automatic_channels
    from backend.app.models.audio import MixerState
    from backend.tools.stereo_delay_audio import insert_graph

    effect = load_patch_fixture('autopanner')
    mapping = dict(ap_3d=20, ap_orbit=21, ap_dist_center=22)
    synth = SessionInstrumentAssignment(id='source', patch_id='synth', midi_channel=3)
    insert = SessionInstrumentAssignment(id='delay', patch_id=effect.id, midi_channel=0,
                                         performance_controller_midi_ccs=mapping)
    send = insert.model_copy(update={'id': 'return'}, deep=True)
    rack = [synth, insert, send]
    automatic = automatic_channels(rack, insert_graph(), MixerState())
    assert automatic == {'delay': 3, 'return': 16}
    insert._automatic_channel = 3
    state = PerformanceControllers(lambda values: None)
    bindings = controller_bindings(PatchInstrumentTarget(effect, 0, always_on=True), 'delay')
    state.configure(rack, {'source': {}, 'delay': bindings, 'return': bindings})
    state.deliver([cc(64, 3, 20), cc(0, 3), cc(127, 3, 22)])
    before = state.snapshot('delay')
    assert before['values'] == {'ap_3d': 1, 'ap_orbit': -1, 'ap_dist_center': 8}
    assert not state.snapshot('return')['values']
    state.update('delay', {}, controller_midi_channel=16, channel_revision=before['channel_revision'])
    assert not state.snapshot('delay')['values']
    state.deliver([cc(64, 16)])
    assert all(state.snapshot(i)['values']['ap_orbit'] == 0 for i in ('delay', 'return'))
    state.follow_mixer({'delay': 3, 'return': 11})
    assert state.snapshot('return')['resolved_controller_channel'] == 11
    assert not state.snapshot('return')['values']
    assert state.snapshot('delay')['resolved_controller_channel'] == 16
    with pytest.raises(ControllerRevisionConflict):
        state.update('delay', {}, controller_midi_channel='auto', channel_revision=before['channel_revision'])
    state.update('delay', {}, controller_midi_channel='off')
    state.deliver([cc(127, 16)])
    assert not state.snapshot('delay')['values']
    assert state.snapshot('delay')['midi_ccs'] == mapping
    state.update('delay', {}, controller_midi_channel='auto')
    assert state.snapshot('delay')['resolved_controller_channel'] == 3
    assert insert.midi_channel == send.midi_channel == 0


@pytest.mark.parametrize('mode,rate', [('audio', 44100), ('audio', 48000), ('midiFile', 48000), ('score', 48000)])
@pytest.mark.parametrize('choice,channel', [('auto', 16), (12, 12), ('off', 16)])
def test_continuous_cc_renders_in_absence_of_notes(tmp_path, monkeypatch, mode, rate, choice, channel):
    from backend.app.models.export import ExportedPatchDefinition, PerformanceCsdExportRequest
    from backend.app.services.gen_asset_service import GenAssetService
    from backend.tools.stereo_delay_audio import insert_graph, probe_source

    if not shutil.which('csound'):
        pytest.skip('Native Csound unavailable')
    payload = _performance_csd_export_payload()
    payload['eventSource'] = 'score' if mode == 'score' else 'midiFile'
    track = payload['sequencerConfig']['controller_tracks'][0]
    track.update(controller_number=21, target_channels=[channel], controller_mode='step')
    if choice == 12:
        from backend.tests.test_instrument_automation import Q, automation_wire
        track.update(clip_schedule=automation_wire(Q)['controller_tracks'][0]['clip_schedule'],
                     pad_loop_enabled=True, pad_loop_repeat=False, pad_loop_sequence=[])
        track['automation_target'] = {'instrument_id': 'delay', 'controller_node_ids': ['ap_3d']}
    track['pads'][0]['steps'] = [0, 127, 0, None]
    source, effect = probe_source(), load_patch_fixture('autopanner')
    # Opposite polarities survive Classic and cancel in the spatial mono feed.
    for node in source.graph.nodes:
        if node.opcode == 'const_a':
            node.params['value'] = .125 if node.id == 'probe_left' else -.125
    exported = payload['performanceExport']
    exported['patch_definitions'] = [
        ExportedPatchDefinition(sourcePatchId=p.id, **p.model_dump(exclude={'id'})).model_dump(mode='json', by_alias=True)
        for p in (source, effect)
    ]
    exported['performance']['config'] = dict(version=40, instruments=[
        dict(id='source', patchId=source.id, midiChannel=0),
        dict(id='delay', patchId=effect.id, midiChannel=0, performanceControllerValues={'ap_depth': 0},
             controllerMidiChannel=choice, performanceControllerMidiCCs={'ap_3d': 21}),
    ], audioGraph=insert_graph().model_dump(mode='json', by_alias=True))
    request = PerformanceCsdExportRequest.model_validate(payload)
    service = PerformanceExportService(CompilerService(OpcodeService('/icons')), GenAssetService(tmp_path))
    monkeypatch.chdir(tmp_path)
    samples = render_export(tmp_path, service, request, mode, rate=rate)
    np.testing.assert_array_equal(samples[round(.06 * rate)], [.125, -.125])
    np.testing.assert_array_equal(samples[round(.20 * rate)], [.125, -.125] if choice == 'off' else [0, 0])
    np.testing.assert_array_equal(samples[round(.35 * rate)], [.125, -.125])
