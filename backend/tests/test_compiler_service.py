from __future__ import annotations

import pytest

from backend.tests.stk_test_support import STK_CONTROLLERS
from backend.tests.csound_test_support import orc_code_lines

from backend.app.models.patch import (
    Connection,
    EngineConfig,
    MAX_GEN_TABLE_SIZE,
    NodeInstance,
    NodePosition,
    PatchDocument,
    PatchGraph,
)
from backend.app.services.compiler_common import CompilationError, SfloadGlobalRequest
from backend.app.services.compiler_orchestra import OrchestraEmitter
from backend.app.services.compiler_service import CompilerService
from backend.app.services.opcode_service import OpcodeService


def test_dx7_preset_is_selected_by_the_rack():
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture("dx7")
    compiler = CompilerService(OpcodeService("/static/icons"))
    artifact = compiler.compile_patch(patch, "0", "none")
    assert "prealloc 1, 16" in artifact.orc.splitlines()
    patch.graph.connections.append(Connection(from_node_id="velocity_scale_const", from_port_id="iout",
                                             to_node_id="dx7", to_port_id="ipreset"))
    with pytest.raises(CompilationError) as error:
        compiler.compile_patch(patch, "0", "none")
    assert any("Unknown target port 'ipreset'" in message for message in error.value.diagnostics)


@pytest.mark.parametrize("name,params,suffix", [
    ("phasor", {}, " phasor 440, 0"),
    ("phasor", {"xcps": -220, "iphs": .25}, " phasor -220, 0.25"),
    ("mirror", {"asig": .7, "klow": -.5, "khigh": .5}, " mirror 0.7, -0.5, 0.5"),
    ("linseg_a", {}, " linseg 0, 0.05, 1.0"),
    ("linseg_a", {"ia": 9, "idur1": .1, "ib": 6, "idur2": .5, "ic": 2}, " linseg 9, 0.1, 6, 0.5, 2"),
])
def test_altamax_opcode_templates_and_optional_segments(name, params, suffix):
    service = OpcodeService("/static/icons")
    output = service.get_opcode(name).outputs[0].id
    patch = PatchDocument(name="opcode probe", graph=PatchGraph(nodes=[
        NodeInstance(id="probe", opcode=name, params=params), NodeInstance(id="out", opcode="outs")],
        connections=[Connection(from_node_id="probe", from_port_id=output, to_node_id="out", to_port_id=side)
                     for side in ("left", "right")]))
    artifact = CompilerService(service).compile_patch(patch, "0", "none")
    assert any(line.strip().startswith("a_probe_") and line.endswith(suffix) for line in orc_code_lines(artifact.orc))


@pytest.mark.parametrize("opcode,port,rate,allowed", [
    ("wguide1", "xfreq", "a", True), ("wguide1", "xfreq", "k", True),
    ("wguide1", "xfreq", "i", True), ("wguide1", "kcutoff", "a", False),
    ("wguide1", "kfeedback", "a", False), ("wguide1", "asig", "k", False),
    ("samphold_a", "agate", "a", True), ("samphold_a", "agate", "k", True),
    ("samphold_a", "agate", "i", True), ("samphold_a", "asig", "k", False),
    ("samphold_a", "asig", "a", True), ("delay1", "asig", "k", False),
    ("delay1", "asig", "a", True),
    ("phasor", "xcps", "a", True), ("phasor", "xcps", "k", True), ("phasor", "xcps", "i", True),
    ("phasor", "iphs", "k", False), ("mirror", "asig", "a", True),
    ("mirror", "klow", "i", True), ("mirror", "khigh", "a", False),
    ("linseg_a", "idur1", "i", True), ("linseg_a", "idur1", "k", False),
])
def test_audio_opcode_signal_rates(opcode, port, rate, allowed):
    service = OpcodeService("/static/icons")
    patch = PatchDocument(name="rate probe", graph=PatchGraph(nodes=[
        NodeInstance(id="probe", opcode=opcode, params={"asig": .5} if opcode in {"mirror", "samphold_a", "wguide1"} else {}),
        NodeInstance(id="source", opcode="const_" + rate, params={"value": .25}),
        NodeInstance(id="out", opcode="outs")], connections=[
            Connection(from_node_id="source", from_port_id=rate + "out", to_node_id="probe", to_port_id=port),
            *[Connection(from_node_id="probe", from_port_id=service.get_opcode(opcode).outputs[0].id,
                         to_node_id="out", to_port_id=side) for side in ("left", "right")]]))
    compiler = CompilerService(service)
    if allowed:
        compiler.compile_patch(patch, "0", "none")
    else:
        with pytest.raises(CompilationError):
            compiler.compile_patch(patch, "0", "none")


def test_wguide1_uses_the_excitation_frequency_cutoff_feedback_order():
    graph = PatchGraph(nodes=[
        NodeInstance(id="air", opcode="noise"),
        NodeInstance(id="comb", opcode="wguide1", params={"xfreq": 135, "kcutoff": 5800, "kfeedback": 0.92}),
        NodeInstance(id="out", opcode="outleta", params={"sname": "left"}),
    ], connections=[
        Connection(from_node_id="air", from_port_id="aout", to_node_id="comb", to_port_id="asig"),
        Connection(from_node_id="comb", from_port_id="aout", to_node_id="out", to_port_id="asignal"),
    ])
    compiler = CompilerService(OpcodeService("/static/icons"))
    artifact = compiler.compile_patch(PatchDocument(name="Single loop", graph=graph), "0", "none")
    assert any(" wguide1 a_air_aout_" in line and line.endswith(", 135, 5800, 0.92")
               for line in orc_code_lines(artifact.orc))


def _prepiano_patch(preparations=(), params=None) -> PatchDocument:
    patch = PatchDocument(
        name="Prepared piano opcode test",
        graph=PatchGraph(
            nodes=[NodeInstance(id="piano", opcode="prepiano", params=params or {}),
                   NodeInstance(id="out", opcode="outs")],
            connections=[
                Connection(from_node_id="piano", from_port_id="al", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="piano", from_port_id="ar", to_node_id="out", to_port_id="right"),
            ],
        ),
    )
    values = {"rattles": [1, 0.6, 10, 100, 0.001], "rubbers": [1, 0.7, 50, 500, 1000]}
    for preparation in preparations:
        patch.graph.nodes.append(NodeInstance(id=preparation, opcode="GEN"))
        patch.graph.ui_layout.setdefault("gen_nodes", {})[preparation] = {
            "routineNumber": 2, "tableSize": 8, "normalize": False,
            "valueList": values[preparation],
        }
        patch.graph.connections.append(Connection(
            from_node_id=preparation, from_port_id="ift", to_node_id="piano", to_port_id=f"i{preparation}",
        ))
    return patch


@pytest.mark.parametrize("preparations", [(), ("rattles",), ("rubbers",), ("rattles", "rubbers")])
def test_prepiano_compile_defaults_and_preparation_tables(preparations) -> None:
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch(
        _prepiano_patch(preparations), midi_input="0", rtmidi_module="none",
    )
    lines = orc_code_lines(artifact.orc)
    line = next(line.strip() for line in lines if " prepiano " in line)
    outputs, arguments = line.split(" prepiano ")
    left, right = outputs.split(", ")
    assert f"outs {left}, {right}" in [line.strip() for line in lines]
    args = arguments.split(", ")
    assert args[:15] == ['60', '3', '10', '1', '3', '0.002', '2', '2', '1',
                         '5000', '-0.01', '0.09', '20', '0', '0.1']
    assert len(args) == 17
    for index, preparation in enumerate(("rattles", "rubbers"), start=15):
        if preparation in preparations:
            table_line = next(line.strip() for line in lines if f"i_{preparation}_ift" in line and " ftgen " in line)
            assert args[index] == table_line.split()[0]
            assert "ftgen 0, 0, 8, -2, 1, " in table_line
        else:
            assert args[index] == '0'


@pytest.mark.parametrize("port,rate,allowed", [
    ("ifreq", "i", True), ("ifreq", "k", False),
    ("kbcl", "i", True), ("kbcl", "k", True), ("kbcl", "a", False),
    ("kbcr", "k", True), ("kbcr", "a", False),
    ("irubbers", "k", False), ("irattles", "a", False),
])
def test_prepiano_connection_rates(port, rate, allowed) -> None:
    patch = _prepiano_patch()
    patch.graph.nodes.append(NodeInstance(id="source", opcode=f"const_{rate}", params={"value": 2}))
    patch.graph.connections.append(Connection(
        from_node_id="source", from_port_id=f"{rate}out", to_node_id="piano", to_port_id=port,
    ))
    compiler = CompilerService(OpcodeService("/static/icons"))
    if allowed:
        artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="none")
        line = next(line for line in orc_code_lines(artifact.orc) if " prepiano " in line)
        assert f"{rate}_source_{rate}out" in line
    else:
        with pytest.raises(CompilationError):
            compiler.compile_patch(patch, midi_input="0", rtmidi_module="none")


@pytest.mark.parametrize("preparations", [(), ("rattles",), ("rubbers",), ("rattles", "rubbers")])
def test_prepiano_native_stereo_audio(preparations, tmp_path) -> None:
    import shutil
    import subprocess

    import numpy as np

    csound = shutil.which("csound")
    if not csound:
        pytest.skip("Csound executable is unavailable")
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch(
        _prepiano_patch(preparations), midi_input="0", rtmidi_module="none",
    )
    path = tmp_path / "prepiano.csd"
    path.write_text("\n".join([
        "<CsoundSynthesizer>", "<CsOptions>", "-d -m0 -f -h -o prepiano.raw", "</CsOptions>",
        "<CsInstruments>", artifact.orc, "</CsInstruments>", "<CsScore>",
        "i 1 0 2", "e", "</CsScore>", "</CsoundSynthesizer>",
    ]))
    result = subprocess.run([csound, path.name], cwd=tmp_path, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
    samples = np.fromfile(tmp_path / "prepiano.raw", dtype=np.float32).reshape(-1, 2)
    assert len(samples) >= 96000
    assert np.isfinite(samples).all()
    assert np.all(np.sqrt(np.mean(samples ** 2, axis=0)) > 0.0001)
    assert np.max(np.abs(samples)) < 1


def test_wrap_csd_uses_headless_coremidi_on_macos(monkeypatch) -> None:
    monkeypatch.setattr("backend.app.services.compiler_service.sys.platform", "darwin")

    csd = CompilerService._wrap_csd("instr 1\nendin", midi_input="0", rtmidi_module="cmidi")

    assert "-+rtmidi=coremidi" in csd
    assert "-+rtmidi=cmidi" not in csd
    assert "-n" in csd
    assert "-b 128" in csd
    assert "-B512" in csd
    assert "-+rtaudio=" not in csd
    assert "-odac" not in csd


def test_wrap_csd_omits_rtaudio_on_non_macos(monkeypatch) -> None:
    monkeypatch.setattr("backend.app.services.compiler_service.sys.platform", "linux")

    csd = CompilerService._wrap_csd("instr 1\nendin", midi_input="0", rtmidi_module="alsaseq")

    assert "-+rtmidi=alsaseq" in csd
    assert "-n" in csd
    assert "-b 128" in csd
    assert "-B512" in csd
    assert "-+rtaudio=" not in csd
    assert "-odac" not in csd


def test_wrap_csd_uses_explicit_buffer_sizes(monkeypatch) -> None:
    monkeypatch.setattr("backend.app.services.compiler_service.sys.platform", "linux")

    csd = CompilerService._wrap_csd(
        "instr 1\nendin",
        midi_input="2",
        rtmidi_module="alsaseq",
        software_buffer=256,
        hardware_buffer=1024,
    )

    assert "-M2" in csd
    assert "-+rtmidi=alsaseq" in csd
    assert "-n" in csd
    assert "-b 256" in csd
    assert "-B1024" in csd


def test_compile_escapes_legacy_patch_and_node_metadata_in_orc_comments() -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    malicious_node_id = "n1\ninstr 99\nendin"
    malicious_header_node_id = "limit\ninstr 55\nendin"
    patch = PatchDocument.model_construct(
        id="patch-1\ninstr 77",
        name="Injected Patch\ninstr 88",
        description="legacy document bypasses request validation",
        schema_version=1,
        graph=PatchGraph.model_construct(
            nodes=[
                NodeInstance.model_construct(
                    id=malicious_node_id,
                    opcode="const_a",
                    params={"value": 0.2},
                    position=NodePosition(),
                ),
                NodeInstance.model_construct(
                    id=malicious_header_node_id,
                    opcode="maxalloc",
                    params={"icount": 4},
                    position=NodePosition(),
                ),
                NodeInstance(id="out", opcode="outs"),
            ],
            connections=[
                Connection.model_construct(
                    from_node_id=malicious_node_id,
                    from_port_id="aout",
                    to_node_id="out",
                    to_port_id="left",
                ),
                Connection.model_construct(
                    from_node_id=malicious_node_id,
                    from_port_id="aout",
                    to_node_id="out",
                    to_port_id="right",
                ),
            ],
            ui_layout={},
            engine_config=EngineConfig(),
        ),
    )

    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    lines = [line.strip() for line in artifact.orc.splitlines()]

    assert '; patch:"patch-1\\ninstr 77" name:"Injected Patch\\ninstr 88" channel:0' in artifact.orc
    assert '; node:"n1\\ninstr 99\\nendin" opcode:const_a' in artifact.orc
    assert '; node:"limit\\ninstr 55\\nendin" opcode:maxalloc' in artifact.orc
    assert "instr 99" not in lines
    assert "instr 88" not in lines
    assert "instr 77" not in lines
    assert "instr 55" not in lines
    assert lines.count("endin") == 1


def test_sfload_global_request_escapes_legacy_node_metadata_comment() -> None:
    lines = OrchestraEmitter.render_sfload_global_requests(
        [
            SfloadGlobalRequest(
                node_id="sf\ninstr 42\nendin",
                var_name="gi_patch_sfload_ifilhandle",
                filename="test.sf2",
            )
        ]
    )

    assert lines[0] == '; node:"sf\\ninstr 42\\nendin" opcode:sfload'
    assert all(line.strip() != "instr 42" for line in lines)
    assert all(line.strip() != "endin" for line in lines)


def test_const_s_compile_quotes_valid_value_and_feeds_string_ports() -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name="const_s compile test",
        description="const_s renders a restricted string literal",
        graph=PatchGraph(
            nodes=[
                NodeInstance(id="sig", opcode="const_a", params={"value": 0.1}),
                NodeInstance(id="label", opcode="const_s", params={"value": "left_bus"}),
                NodeInstance(id="send", opcode="outleta"),
                NodeInstance(id="out", opcode="outs"),
            ],
            connections=[
                Connection(from_node_id="sig", from_port_id="aout", to_node_id="send", to_port_id="asignal"),
                Connection(from_node_id="label", from_port_id="sout", to_node_id="send", to_port_id="sname"),
                Connection(from_node_id="sig", from_port_id="aout", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="sig", from_port_id="aout", to_node_id="out", to_port_id="right"),
            ],
        ),
    )

    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")

    assert 'S_label_sout_1 = "left_bus"' in artifact.orc
    assert "outleta S_label_sout_1, a_sig_aout_1" in artifact.orc


def test_compile_accepts_outleta_without_direct_outs() -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name="outleta-only compile test",
        description="source patch routes only to a named audio outlet",
        graph=PatchGraph(
            nodes=[
                NodeInstance(id="sig", opcode="const_a", params={"value": 0.1}),
                NodeInstance(id="label", opcode="const_s", params={"value": "left_bus"}),
                NodeInstance(id="send", opcode="outleta"),
            ],
            connections=[
                Connection(from_node_id="sig", from_port_id="aout", to_node_id="send", to_port_id="asignal"),
                Connection(from_node_id="label", from_port_id="sout", to_node_id="send", to_port_id="sname"),
            ],
        ),
    )

    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")

    assert 'S_label_sout_1 = "left_bus"' in artifact.orc
    assert "outleta S_label_sout_1, a_sig_aout_1" in artifact.orc
    assert "outs " not in artifact.orc


def test_compile_accepts_standalone_always_on_patch_without_assignment_id() -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name="standalone always-on compile test",
        description="standalone patch compilation does not need a rack routing id",
        always_on=True,
        graph=PatchGraph(
            nodes=[
                NodeInstance(id="left", opcode="inleta", params={"sname": "left"}),
                NodeInstance(id="right", opcode="inleta", params={"sname": "right"}),
                NodeInstance(id="out", opcode="outs"),
            ],
            connections=[
                Connection(from_node_id="left", from_port_id="asignal", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="right", from_port_id="asignal", to_node_id="out", to_port_id="right"),
            ],
        ),
    )

    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")

    assert 'inleta "left"' in artifact.orc
    assert 'inleta "right"' in artifact.orc


def test_compile_rejects_patch_without_outs_or_outleta() -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name="missing output compile test",
        description="patch has no direct output or named audio outlet",
        graph=PatchGraph(
            nodes=[
                NodeInstance(id="sig", opcode="const_a", params={"value": 0.1}),
            ],
        ),
    )

    with pytest.raises(CompilationError) as error:
        compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")

    assert error.value.diagnostics == ["Patch must include at least one 'outs' or 'outleta' output node."]


@pytest.mark.parametrize("value", ["", "1bad", "_bad", "Bad", "bad-name", "a" * 51, 7])
def test_const_s_rejects_invalid_values(value: object) -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name="const_s invalid test",
        description="const_s validates literal payloads",
        graph=PatchGraph(
            nodes=[
                NodeInstance(id="label", opcode="const_s", params={"value": value}),
                NodeInstance(id="sig", opcode="const_a", params={"value": 0.1}),
                NodeInstance(id="out", opcode="outs"),
            ],
            connections=[
                Connection(from_node_id="sig", from_port_id="aout", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="sig", from_port_id="aout", to_node_id="out", to_port_id="right"),
            ],
        ),
    )

    with pytest.raises(CompilationError) as err:
        compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")

    assert any("const_s node 'label' value must match" in diagnostic for diagnostic in err.value.diagnostics)


def test_compile_rejects_legacy_constructed_gen_table_size_over_limit() -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument.model_construct(
        id="patch-1",
        name="Legacy GEN table",
        description="model_construct bypasses request validation",
        schema_version=1,
        graph=PatchGraph.model_construct(
            nodes=[
                NodeInstance.model_construct(
                    id="g1",
                    opcode="GEN",
                    params={},
                    position=NodePosition(),
                ),
                NodeInstance.model_construct(
                    id="a1",
                    opcode="const_a",
                    params={"value": 0.1},
                    position=NodePosition(),
                ),
                NodeInstance.model_construct(
                    id="o1",
                    opcode="outs",
                    params={},
                    position=NodePosition(),
                ),
            ],
            connections=[
                Connection.model_construct(
                    from_node_id="a1",
                    from_port_id="aout",
                    to_node_id="o1",
                    to_port_id="left",
                ),
                Connection.model_construct(
                    from_node_id="a1",
                    from_port_id="aout",
                    to_node_id="o1",
                    to_port_id="right",
                ),
            ],
            ui_layout={
                "gen_nodes": {
                    "g1": {
                        "mode": "ftgen",
                        "tableNumber": 0,
                        "startTime": 0,
                        "tableSize": MAX_GEN_TABLE_SIZE + 1,
                        "routineNumber": 10,
                        "normalize": True,
                        "harmonicAmplitudes": [1],
                    }
                }
            },
            engine_config=EngineConfig(),
        ),
    )

    with pytest.raises(CompilationError) as err:
        compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")

    assert any("GEN tableSize cannot exceed" in diagnostic for diagnostic in err.value.diagnostics)


def test_grain3_compile_uses_correct_argument_order_and_omits_optional_tail() -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name="grain3 compile test",
        description="grain3 renders corrected syntax",
        graph=PatchGraph(
            nodes=[
                NodeInstance(
                    id="grain",
                    opcode="grain3",
                    params={
                        "kcps": 220,
                        "kphs": 0.5,
                        "kfmd": 0.25,
                        "kpmd": 0.125,
                        "kgdur": 0.04,
                        "kdens": 24,
                        "imaxovr": 64,
                        "kfn": 1,
                        "iwfn": 2,
                        "kfrpow": 0,
                        "kprpow": 0,
                    },
                ),
                NodeInstance(id="out", opcode="outs"),
            ],
            connections=[
                Connection(from_node_id="grain", from_port_id="asig", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="grain", from_port_id="asig", to_node_id="out", to_port_id="right"),
            ],
        ),
    )

    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    grain3_line = next(line.strip() for line in orc_code_lines(artifact.orc) if " grain3 " in line)

    assert "__VS_OPTIONAL_OMIT__" not in artifact.orc
    assert grain3_line == "a_grain_asig_1 grain3 220, 0.5, 0.25, 0.125, 0.04, 24, 64, 1, 2, 0, 0, 0, 0"


def test_grain2_compile_uses_manual_argument_order() -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name="grain2 compile test",
        description="grain2 renders corrected syntax",
        graph=PatchGraph(
            nodes=[
                NodeInstance(
                    id="grain",
                    opcode="grain2",
                    params={
                        "kcps": 220,
                        "kfmd": 0.25,
                        "kgdur": 0.04,
                        "iovrlp": 64,
                        "kfn": 1,
                        "iwfn": 2,
                    },
                ),
                NodeInstance(id="out", opcode="outs"),
            ],
            connections=[
                Connection(from_node_id="grain", from_port_id="asig", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="grain", from_port_id="asig", to_node_id="out", to_port_id="right"),
            ],
        ),
    )

    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    grain2_line = next(line.strip() for line in orc_code_lines(artifact.orc) if " grain2 " in line)

    assert "__VS_OPTIONAL_OMIT__" not in artifact.orc
    assert grain2_line == "a_grain_asig_1 grain2 220, 0.25, 0.04, 64, 1, 2, 0, 0, 0"


def test_tanh_compile_accepts_control_input_for_audio_output() -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name="tanh compile test",
        description="tanh renders as an audio-rate function node",
        graph=PatchGraph(
            nodes=[
                NodeInstance(id="drive", opcode="const_k", params={"value": 0.8}),
                NodeInstance(id="shape", opcode="tanh"),
                NodeInstance(id="out", opcode="outs"),
            ],
            connections=[
                Connection(from_node_id="drive", from_port_id="kout", to_node_id="shape", to_port_id="xin"),
                Connection(from_node_id="shape", from_port_id="aout", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="shape", from_port_id="aout", to_node_id="out", to_port_id="right"),
            ],
        ),
    )

    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    tanh_line = next(line.strip() for line in orc_code_lines(artifact.orc) if "tanh(" in line)

    assert tanh_line == "a_shape_aout_1 = tanh(a(k_drive_kout_1))"


@pytest.mark.parametrize("opcode_name", ["crossfmi", "crosspmi", "crossfmpmi"])
def test_cross_modulation_variants_compile_with_manual_argument_order(opcode_name: str) -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name=f"{opcode_name} compile test",
        description=f"{opcode_name} renders the crossfm-family syntax",
        graph=PatchGraph(
            nodes=[
                NodeInstance(
                    id="cross",
                    opcode=opcode_name,
                    params={
                        "xfrq1": 1,
                        "xfrq2": 1.5,
                        "xndx1": 2,
                        "xndx2": 3,
                        "kcps": 220,
                        "ifn1": 1,
                        "ifn2": 1,
                    },
                ),
                NodeInstance(id="out", opcode="outs"),
            ],
            connections=[
                Connection(from_node_id="cross", from_port_id="a1", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="cross", from_port_id="a2", to_node_id="out", to_port_id="right"),
            ],
        ),
    )

    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    cross_line = next(line.strip() for line in orc_code_lines(artifact.orc) if f" {opcode_name} " in line)

    assert "__VS_OPTIONAL_OMIT__" not in artifact.orc
    assert (
        cross_line
        == f"a_cross_a1_1, a_cross_a2_2 {opcode_name} 1, 1.5, 2, 3, 220, 1, 1, 0, 0"
    )


@pytest.mark.parametrize(
    ("opcode_name", "expected_tail"),
    [
        ("freeverb", "0.8, 0.35, sr, 0"),
        ("reverbsc", "0.85, 12000, sr, 1, 0"),
    ],
)
def test_stereo_reverbs_compile_with_manual_argument_order(opcode_name: str, expected_tail: str) -> None:
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    patch = PatchDocument(
        name=f"{opcode_name} compile test",
        description=f"{opcode_name} renders stereo reverb syntax",
        graph=PatchGraph(
            nodes=[
                NodeInstance(id="left", opcode="const_a", params={"value": 0.05}),
                NodeInstance(id="right", opcode="const_a", params={"value": 0.025}),
                NodeInstance(id="rvb", opcode=opcode_name),
                NodeInstance(id="out", opcode="outs"),
            ],
            connections=[
                Connection(from_node_id="left", from_port_id="aout", to_node_id="rvb", to_port_id="ain_l"),
                Connection(from_node_id="right", from_port_id="aout", to_node_id="rvb", to_port_id="ain_r"),
                Connection(from_node_id="rvb", from_port_id="aout_l", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="rvb", from_port_id="aout_r", to_node_id="out", to_port_id="right"),
            ],
        ),
    )

    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    reverb_line = next(line.strip() for line in orc_code_lines(artifact.orc) if f" {opcode_name} " in line)

    assert "__VS_OPTIONAL_OMIT__" not in artifact.orc
    assert (
        reverb_line
        == f"a_rvb_aout_l_3, a_rvb_aout_r_4 {opcode_name} a_left_aout_1, a_right_aout_2, {expected_tail}"
    )


def _compress2_pareq_hsboscil_patch(name: str, params: dict | None = None) -> PatchDocument:
    nodes = []
    connections = []
    layout = {}
    if name == "hsboscil":
        nodes = [NodeInstance(id="wave", opcode="GEN"), NodeInstance(id="window", opcode="GEN")]
        layout = {"gen_nodes": {
            "wave": {"routineNumber": 10, "harmonicAmplitudes": [1], "tableSize": 1024},
            "window": {"routineNumber": 19, "normalize": False, "tableSize": 1024,
                       "rawArgs": [1, 0.5, 270, 0.5]},
        }}
        connections = [Connection(from_node_id=node, from_port_id="ift", to_node_id="target", to_port_id=port)
                       for node, port in [("wave", "iwfn"), ("window", "ioctfn")]]
    else:
        nodes = [NodeInstance(id="source", opcode="oscili", params={"amp": 0.2, "freq": 440})]
        connections = [Connection(from_node_id="source", from_port_id="asig", to_node_id="target",
                                  to_port_id="aasig" if name == "compress2" else "asig")]
        if name == "compress2":
            nodes.append(NodeInstance(id="sidechain", opcode="oscili", params={"amp": 0.1, "freq": 220}))
            connections.append(Connection(from_node_id="sidechain", from_port_id="asig",
                                          to_node_id="target", to_port_id="acsig"))
    nodes.extend([NodeInstance(id="target", opcode=name, params=params or {}), NodeInstance(id="out", opcode="outs")])
    connections.extend(Connection(from_node_id="target", from_port_id="ar" if name == "compress2" else "ares",
                                  to_node_id="out", to_port_id=channel) for channel in ("left", "right"))
    return PatchDocument(name=f"{name} test", graph=PatchGraph(nodes=nodes, connections=connections, ui_layout=layout))


@pytest.mark.parametrize(("name", "params", "expected"), [
    ("compress2", {}, "a_source_asig_1, a_sidechain_asig_2, -90, -52, -30, 3, 0.01, 0.1, 0.05"),
    ("compress2", {"kthresh": -80, "kloknee": -24, "khiknee": -12, "kratio": 4,
                   "katt": 0.02, "krel": 0.2, "ilook": 0.01},
     "a_source_asig_1, a_sidechain_asig_2, -80, -24, -12, 4, 0.02, 0.2, 0.01"),
    ("pareq", {}, "a_source_asig_1, 1000, 1, 0.70710678, 0, 0"),
    ("pareq", {"iskip": 1}, "a_source_asig_1, 1000, 1, 0.70710678, 0, 1"),
    ("pareq", {"kc": 500, "kv": 0.5, "kq": 1, "imode": 2}, "a_source_asig_1, 500, 0.5, 1, 2, 0"),
    ("hsboscil", {}, "0.2, 0, 0, 220, i_wave_ift_1, i_window_ift_2, 3, 0"),
    ("hsboscil", {"iphs": 0.25}, "0.2, 0, 0, 220, i_wave_ift_1, i_window_ift_2, 3, 0.25"),
    ("hsboscil", {"kamp": 0.1, "ktone": 0.5, "kbrite": -1, "ibasfreq": 110, "ioctcnt": 5, "iphs": -1},
     "0.1, 0.5, -1, 110, i_wave_ift_1, i_window_ift_2, 5, -1"),
])
def test_compress2_pareq_hsboscil_argument_order_and_optional_defaults(name, params, expected) -> None:
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch(
        _compress2_pareq_hsboscil_patch(name, params), midi_input="0", rtmidi_module="alsaseq",
    )
    line = next(line.strip() for line in orc_code_lines(artifact.orc) if f" {name} " in line)
    assert line.split(f" {name} ", 1)[1] == expected
    assert "__VS_OPTIONAL_OMIT__" not in artifact.orc
    if name == "hsboscil":
        assert "ftgen 0, 0, 1024, -19, 1, 0.5, 270, 0.5" in artifact.orc


@pytest.mark.parametrize("source_rate", ["a", "k", "i", "S"])
@pytest.mark.parametrize(("name", "port", "accepted"), [
    ("compress2", "aasig", "a"), ("compress2", "acsig", "a"),
    *[("compress2", port, "ki") for port in ["kthresh", "kloknee", "khiknee", "kratio", "katt", "krel"]],
    ("compress2", "ilook", "i"), ("pareq", "asig", "a"),
    *[("pareq", port, "ki") for port in ["kc", "kv", "kq"]],
    ("pareq", "imode", "i"), ("pareq", "iskip", "i"),
    *[("hsboscil", port, "ki") for port in ["kamp", "ktone", "kbrite"]],
    *[("hsboscil", port, "i") for port in ["ibasfreq", "iwfn", "ioctfn", "ioctcnt", "iphs"]],
])
def test_compress2_pareq_hsboscil_connected_rates(name, port, accepted, source_rate) -> None:
    patch = _compress2_pareq_hsboscil_patch(name)
    patch.graph.nodes.insert(0, NodeInstance(id="mod", opcode=f"const_{source_rate.lower()}",
                                           params={"value": "signal" if source_rate == "S" else 1}))
    patch.graph.connections = [c for c in patch.graph.connections if (c.to_node_id, c.to_port_id) != ("target", port)]
    patch.graph.connections.append(Connection(from_node_id="mod", from_port_id=f"{source_rate.lower()}out",
                                              to_node_id="target", to_port_id=port))
    compiler = CompilerService(OpcodeService("/static/icons"))
    if source_rate not in accepted:
        with pytest.raises(CompilationError) as error:
            compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
        assert any("Signal type mismatch" in item for item in error.value.diagnostics)
    else:
        artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
        line = next(line for line in orc_code_lines(artifact.orc) if f" {name} " in line)
        assert f"{source_rate}_mod_{source_rate.lower()}out_1" in line


@pytest.mark.parametrize(("name", "port"), [
    ("compress2", "aasig"), ("compress2", "acsig"), ("pareq", "asig"), ("hsboscil", "ioctfn"),
])
def test_compress2_pareq_hsboscil_require_audio_and_octave_table(name, port) -> None:
    patch = _compress2_pareq_hsboscil_patch(name)
    patch.graph.connections = [c for c in patch.graph.connections if (c.to_node_id, c.to_port_id) != ("target", port)]
    with pytest.raises(CompilationError) as error:
        CompilerService(OpcodeService("/static/icons")).compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    assert any(port in item and "target" in item for item in error.value.diagnostics)


@pytest.mark.parametrize(("name", "params"), [
    ("compress2", {}), ("pareq", {}), ("pareq", {"imode": 1}), ("pareq", {"imode": 2}),
    ("hsboscil", {}), ("hsboscil", {"ioctcnt": 2, "iphs": 0.25}), ("hsboscil", {"ioctcnt": 10}),
])
def test_compress2_pareq_hsboscil_native_audio(name, params, tmp_path) -> None:
    import shutil
    import subprocess
    import wave

    import numpy as np

    csound = shutil.which("csound")
    if not csound:
        pytest.skip("Csound executable is unavailable")
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch(
        _compress2_pareq_hsboscil_patch(name, params), midi_input="0", rtmidi_module="alsaseq",
    )
    path = tmp_path / "opcode.csd"
    path.write_text("\n".join([
        "<CsoundSynthesizer>", "<CsOptions>", "-d -m0 -W -s -o opcode.wav", "</CsOptions>",
        "<CsInstruments>", artifact.orc, "</CsInstruments>", "<CsScore>",
        "f 1 0 16384 10 1", "i 1 0 0.3", "e", "</CsScore>", "</CsoundSynthesizer>",
    ]))
    result = subprocess.run([csound, path.name], cwd=tmp_path, capture_output=True, timeout=30)
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    with wave.open(str(tmp_path / "opcode.wav"), "rb") as audio:
        assert audio.getnchannels() == 2
        samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2").reshape(-1, 2)
    # Ignore lookahead/startup, then require audible, unclipped output on both channels.
    steady = samples[-4800:].astype(float) / 32768
    assert np.all(np.sqrt(np.mean(steady ** 2, axis=0)) > 0.001)
    assert np.max(np.abs(steady)) < 0.99


def _atone_patch(name: str, params: dict | None = None) -> PatchDocument:
    rate = "k" if name == "atonek" else "a"
    nodes = [
        NodeInstance(id="source", opcode=f"const_{rate}", params={"value": 0.2}),
        NodeInstance(id="filter", opcode=name, params=params or {}),
    ]
    connections = [Connection(
        from_node_id="source", from_port_id=f"{rate}out", to_node_id="filter", to_port_id=f"{rate}sig",
    )]
    if rate == "k":
        nodes.append(NodeInstance(id="osc", opcode="vco2", params={"kcps": 440}))
        connections.append(Connection(
            from_node_id="filter", from_port_id="kout", to_node_id="osc", to_port_id="kamp",
        ))
    nodes.append(NodeInstance(id="out", opcode="outs"))
    for channel in ("left", "right"):
        connections.append(Connection(
            from_node_id="osc" if rate == "k" else "filter",
            from_port_id="asig" if rate == "k" else "aout", to_node_id="out", to_port_id=channel,
        ))
    return PatchDocument(name=f"{name} compile test", graph=PatchGraph(nodes=nodes, connections=connections))


@pytest.mark.parametrize(
    ("name", "params", "expected_tail"),
    [
        ("atone", {}, "200, 0"),
        ("atone", {"khp": 4000, "iskip": 1}, "4000, 1"),
        ("atonek", {}, "10, 0"),
        ("atonek", {"khp": 25, "iskip": 1}, "25, 1"),
        ("atonex", {}, "200, 4, 0"),
        ("atonex", {"inumlayer": 8}, "200, 8, 0"),
        ("atonex", {"iskip": 1}, "200, 4, 1"),
        ("atonex", {"xhp": 800, "inumlayer": 2, "iskip": 1}, "800, 2, 1"),
    ],
)
def test_atone_compile_preserves_argument_order_and_optional_defaults(
    name: str, params: dict, expected_tail: str,
) -> None:
    artifact = CompilerService(OpcodeService(icon_prefix="/static/icons")).compile_patch(
        _atone_patch(name, params), midi_input="0", rtmidi_module="alsaseq",
    )
    rate = "k" if name == "atonek" else "a"
    line = next(line.strip() for line in orc_code_lines(artifact.orc) if f" {name} " in line)
    assert line == f"{rate}_filter_{rate}out_2 {name} {rate}_source_{rate}out_1, {expected_tail}"
    assert "__VS_OPTIONAL_OMIT__" not in artifact.orc


@pytest.mark.parametrize("source_rate", ["a", "k", "i"])
@pytest.mark.parametrize(
    ("name", "target_port", "accepted_rates"),
    [
        ("atone", "asig", "a"),
        ("atone", "khp", "ki"),
        ("atone", "iskip", "i"),
        ("atonek", "ksig", "ki"),
        ("atonek", "khp", "ki"),
        ("atonek", "iskip", "i"),
        ("atonex", "asig", "a"),
        ("atonex", "xhp", "aki"),
        ("atonex", "inumlayer", "i"),
        ("atonex", "iskip", "i"),
    ],
)
def test_atone_connected_inputs_enforce_manual_rates(
    name: str, target_port: str, accepted_rates: str, source_rate: str,
) -> None:
    patch = _atone_patch(name)
    patch.graph.nodes.insert(0, NodeInstance(id="mod", opcode=f"const_{source_rate}", params={"value": 1}))
    patch.graph.connections = [
        c for c in patch.graph.connections if (c.to_node_id, c.to_port_id) != ("filter", target_port)
    ]
    patch.graph.connections.append(Connection(
        from_node_id="mod", from_port_id=f"{source_rate}out", to_node_id="filter", to_port_id=target_port,
    ))
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    if source_rate not in accepted_rates:
        with pytest.raises(CompilationError) as error:
            compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
        assert any("Signal type mismatch" in diagnostic for diagnostic in error.value.diagnostics)
        return
    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    line = next(line.strip() for line in orc_code_lines(artifact.orc) if f" {name} " in line)
    assert f"{source_rate}_mod_{source_rate}out_1" in line



def _zdf_filter_patch(name: str, params: dict | None = None) -> PatchDocument:
    spec = OpcodeService(icon_prefix="/static/icons").get_opcode(name)
    assert spec is not None
    return PatchDocument(name=f"{name} test", graph=PatchGraph(
        nodes=[NodeInstance(id="source", opcode="vco2"),
               NodeInstance(id="filter", opcode=name, params=params or {}),
               NodeInstance(id="out", opcode="outs")],
        connections=[Connection(from_node_id="source", from_port_id="asig",
                                to_node_id="filter", to_port_id=spec.inputs[0].id),
                     *[Connection(from_node_id="filter", from_port_id=port.id,
                                  to_node_id="out", to_port_id="left" if index == 0 else "right")
                       for index, port in enumerate(spec.outputs)],
                     Connection(from_node_id="filter", from_port_id=spec.outputs[0].id,
                                to_node_id="out", to_port_id="right")],
    ))


@pytest.mark.parametrize(("name", "params", "outputs", "tail"), [
    ("zdf_1pole", {}, ["aout"], "1200, 0, 0"),
    ("zdf_1pole", {"istor": 1}, ["aout"], "1200, 0, 1"),
    ("zdf_1pole", {"kmode": 2}, ["aout"], "1200, 2, 0"),
    ("zdf_1pole_mode", {}, ["alp", "ahp"], "1200, 0"),
    ("zdf_1pole_mode", {"istor": 1}, ["alp", "ahp"], "1200, 1"),
    ("zdf_2pole", {}, ["aout"], "1200, 1, 0, 0"),
    ("zdf_2pole", {"istor": 1}, ["aout"], "1200, 1, 0, 1"),
    ("zdf_2pole", {"xcf": 2400, "xq": 4, "kmode": 6}, ["aout"], "2400, 4, 6, 0"),
    ("zdf_2pole_mode", {}, ["alp", "abp", "ahp"], "1200, 1, 0"),
    ("zdf_2pole_mode", {"istor": 1}, ["alp", "abp", "ahp"], "1200, 1, 1"),
    ("zdf_ladder", {}, ["aout"], "1200, 1, 0"),
    ("zdf_ladder", {"xcf": 800, "xq": 2, "istor": 1}, ["aout"], "800, 2, 1"),
    ("zfilter2", {}, ["aout"], "0, 0, 3, 2, 0.06745527, 0.13491055, 0.06745527, -1.1429805, 0.4128016"),
    ("zfilter2", {"im": 1, "in": 1, "icoeffs": "0.5, -0.5", "kdamp": 0.1, "kfreq": -0.2},
     ["aout"], "0.1, -0.2, 1, 1, 0.5, -0.5"),
    ("zfilter2", {"im": 1, "in": 1, "icoeffs": "(1 / 2), -(1 / 2)"},
     ["aout"], "0, 0, 1, 1, (1 / 2), -(1 / 2)"),
])
def test_zdf_and_zfilter_compile_argument_output_order(name, params, outputs, tail) -> None:
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch(
        _zdf_filter_patch(name, params), midi_input="0", rtmidi_module="alsaseq",
    )
    output_vars = ", ".join(f"a_filter_{port}_{index + 2}" for index, port in enumerate(outputs))
    assert f"{output_vars} {name} a_source_asig_1, {tail}" in artifact.orc
    assert "__VS_OPTIONAL_OMIT__" not in artifact.orc


@pytest.mark.parametrize("source_rate", ["a", "k", "i", "S"])
@pytest.mark.parametrize(("name", "port", "accepted"), [
    (name, port, rates)
    for name in ("zdf_1pole", "zdf_1pole_mode", "zdf_2pole", "zdf_2pole_mode", "zdf_ladder")
    for port, rates in [
        ("ain", "a"), ("xcf", "aki"), ("istor", "i"),
        *([("xq", "aki")] if name in {"zdf_2pole", "zdf_2pole_mode", "zdf_ladder"} else []),
        *([("kmode", "ki")] if name in {"zdf_1pole", "zdf_2pole"} else []),
    ]
] + [("zfilter2", port, rates) for port, rates in [
    ("asig", "a"), ("kdamp", "ki"), ("kfreq", "ki"), ("im", "i"), ("in", "i"), ("icoeffs", "i"),
]])
def test_zdf_and_zfilter_connected_rates(name, port, accepted, source_rate) -> None:
    patch = _zdf_filter_patch(name)
    patch.graph.nodes.insert(0, NodeInstance(id="mod", opcode=f"const_{source_rate.lower()}",
                                           params={"value": "signal" if source_rate == "S" else 1}))
    patch.graph.connections = [c for c in patch.graph.connections if (c.to_node_id, c.to_port_id) != ("filter", port)]
    patch.graph.connections.append(Connection(from_node_id="mod", from_port_id=f"{source_rate.lower()}out",
                                              to_node_id="filter", to_port_id=port))
    compiler = CompilerService(OpcodeService("/static/icons"))
    if source_rate not in accepted:
        with pytest.raises(CompilationError) as error:
            compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
        assert any("Signal type mismatch" in item for item in error.value.diagnostics)
    elif port == "icoeffs":
        # A single scalar source cannot fill the default five-coefficient filter.
        with pytest.raises(CompilationError) as error:
            compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
        assert any("coefficient count" in item for item in error.value.diagnostics)
    else:
        artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
        assert f"{source_rate}_mod_{source_rate.lower()}out_1" in artifact.orc


@pytest.mark.parametrize("params", [
    {"im": 0}, {"im": 52}, {"im": 1.5}, {"in": 0}, {"in": 50}, {"in": -1},
    {"icoeffs": "1, 2"}, {"icoeffs": ""}, {"icoeffs": "1,,2"},
    {"icoeffs": "1,"}, {"icoeffs": "1; exitnow, 2"}, {"icoeffs": "1\nouts 1, 1"},
    {"im": 1, "in": 2, "icoeffs": "max(1, 2), -0.5"},
    {"im": 1, "in": 1, "icoeffs": "(1, -0.5"},
    {"im": 1, "in": 1, "icoeffs": "1)+(2, -0.5"},
    {"icoeffs": ",".join(["0"] * 101)},
])
def test_zfilter2_rejects_invalid_coefficient_layout(params) -> None:
    with pytest.raises(CompilationError):
        CompilerService(OpcodeService("/static/icons")).compile_patch(
            _zdf_filter_patch("zfilter2", params), midi_input="0", rtmidi_module="alsaseq",
        )


def test_zfilter2_preserves_ordered_connected_coefficients_and_guards_dynamic_counts() -> None:
    patch = _zdf_filter_patch("zfilter2", {"im": 1, "in": 1})
    for id, value, port in [("numerator", 1, "im"), ("b0", 0.5, "icoeffs"), ("a1", -0.5, "icoeffs")]:
        patch.graph.nodes.insert(0, NodeInstance(id=id, opcode="const_i", params={"value": value}))
        patch.graph.connections.append(Connection(from_node_id=id, from_port_id="iout", to_node_id="filter", to_port_id=port))
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    line = next(line.strip() for line in orc_code_lines(artifact.orc) if " zfilter2 " in line)
    assert line.endswith("i_numerator_iout_3, 1, i_b0_iout_2, i_a1_iout_1")
    assert "== 2 then" in artifact.orc
    assert "voice stopped" in artifact.orc
    patch.graph.ui_layout = {"input_formulas": {"filter::icoeffs": {"expression": "in1 + in2"}}}
    with pytest.raises(CompilationError) as error:
        CompilerService(OpcodeService("/static/icons")).compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    assert any("ordered connections" in item for item in error.value.diagnostics)


def _stk_patch(name: str, params: dict | None = None) -> PatchDocument:
    return PatchDocument(
        name=f"{name} compile test",
        graph=PatchGraph(
            nodes=[NodeInstance(id="stk", opcode=name, params=params or {}), NodeInstance(id="out", opcode="outs")],
            connections=[
                Connection(from_node_id="stk", from_port_id="asignal", to_node_id="out", to_port_id="left"),
                Connection(from_node_id="stk", from_port_id="asignal", to_node_id="out", to_port_id="right"),
            ],
        ),
    )


@pytest.mark.parametrize("name", STK_CONTROLLERS)
def test_stk_compile_defaults_preserve_instrument_controls(name: str) -> None:
    service = OpcodeService(icon_prefix="/static/icons")
    opcode = service.get_opcode(name)
    assert opcode is not None
    # The frontend copies every non-null default into the new node's params.
    params = {port.id: port.default for port in opcode.inputs if port.default is not None}
    artifact = CompilerService(service).compile_patch(_stk_patch(name, params), midi_input="0", rtmidi_module="alsaseq")
    line = next(line.strip() for line in orc_code_lines(artifact.orc) if f" {name} " in line)
    assert line == f"a_stk_asignal_1 {name} {60 if name == 'STKDrummer' else 440}, 0.2"
    assert "__VS_OPTIONAL_OMIT__" not in artifact.orc


@pytest.mark.parametrize("name", [name for name, controllers in STK_CONTROLLERS.items() if controllers])
@pytest.mark.parametrize("selection", ["first", "last", "all"])
def test_stk_compile_independent_controller_pairs_in_manual_order(name: str, selection: str) -> None:
    controllers = STK_CONTROLLERS[name]
    pairs = list(enumerate(controllers, start=1))
    if selection == "first":
        pairs = pairs[:1]
    elif selection == "last":
        pairs = pairs[-1:]
    params = {"ifrequency": 220, "iamplitude": 0.125}
    expected = ["220", "0.125"]
    for index, (_, number) in pairs:
        # Include zero: it is an explicitly enabled control, not an omitted value.
        params[f"kv{index}"] = index - 1
        expected.extend([str(number), str(index - 1)])
    artifact = CompilerService(OpcodeService(icon_prefix="/static/icons")).compile_patch(
        _stk_patch(name, params), midi_input="0", rtmidi_module="alsaseq",
    )
    line = next(line.strip() for line in orc_code_lines(artifact.orc) if f" {name} " in line)
    assert line == f"a_stk_asignal_1 {name} " + ", ".join(expected)
    assert "__VS_OPTIONAL_OMIT__" not in artifact.orc


@pytest.mark.parametrize(
    ("source_opcode", "source_port", "target_port", "valid"),
    [
        ("const_i", "iout", "ifrequency", True),
        ("const_k", "kout", "ifrequency", False),
        ("const_a", "aout", "iamplitude", False),
        ("const_i", "iout", "kv7", True),
        ("const_k", "kout", "kv7", True),
        ("const_a", "aout", "kv7", False),
        ("const_i", "iout", "kinstr", True),
        ("const_k", "kout", "kinstr", True),
        ("const_a", "aout", "kinstr", False),
    ],
)
def test_stk_connected_inputs_enforce_init_and_control_rates(
    source_opcode: str, source_port: str, target_port: str, valid: bool,
) -> None:
    patch = _stk_patch("STKBandedWG", {"kv7": 3})
    patch.graph.nodes.insert(0, NodeInstance(id="control", opcode=source_opcode, params={"value": 16}))
    patch.graph.connections.append(Connection(
        from_node_id="control", from_port_id=source_port, to_node_id="stk", to_port_id=target_port,
    ))
    compiler = CompilerService(OpcodeService(icon_prefix="/static/icons"))
    if not valid:
        with pytest.raises(CompilationError) as error:
            compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
        assert any("Signal type mismatch" in diagnostic for diagnostic in error.value.diagnostics)
        return
    artifact = compiler.compile_patch(patch, midi_input="0", rtmidi_module="alsaseq")
    line = next(line.strip() for line in orc_code_lines(artifact.orc) if " STKBandedWG " in line)
    source_var = f"{source_port[0]}_control_{source_port}_1"
    assert source_var in line
    if target_port == "kv7":
        assert line.endswith(f", 16, {source_var}")
    elif target_port == "kinstr":
        assert line.endswith(f", {source_var}, 3")
    else:
        assert f" STKBandedWG {source_var}, 0.2, 16, 3" in line


def test_stk_controller_formula_and_override_skip_middle_pairs() -> None:
    patch = _stk_patch("STKBandedWG", {"kpress": 4, "kv1": 0})
    patch.graph.ui_layout = {"input_formulas": {"stk::kv7": {"expression": "1 + 2", "inputs": []}}}
    artifact = CompilerService(OpcodeService(icon_prefix="/static/icons")).compile_patch(
        patch, midi_input="0", rtmidi_module="alsaseq",
    )
    line = next(line.strip() for line in orc_code_lines(artifact.orc) if " STKBandedWG " in line)
    assert line == "a_stk_asignal_1 STKBandedWG 440, 0.2, 4, 0, 16, (1 + 2)"


def test_midi_legato_separates_note_collectors_from_audio_and_maxalloc() -> None:
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.app.services.compiler_common import PatchInstrumentTarget
    patch = load_patch_fixture('midi_legato')
    compiler = CompilerService(OpcodeService(icon_prefix='/static/icons'))
    artifact = compiler.compile_patch_bundle(
        [PatchInstrumentTarget(patch=patch, midi_channel=1, assignment_id='flute')],
        midi_input='0', rtmidi_module='none', performance_input_mode='score')
    assert artifact.manifest['noteInstrumentReferences'] == {'flute': '1'}
    assert artifact.manifest['instrumentReferences'] == {'flute': '2'}
    assert 'maxalloc "vcs_instr_1", 1' in artifact.orc
    assert 'maxalloc 1,' not in artifact.orc
    assert artifact.orc.index('instr 1') < artifact.orc.index('instr vcs_instr_1')
    assert 'alwayson "vcs_instr_1"' in artifact.orc
    assert 'portk' in artifact.orc and '/ 128, 0.01' in artifact.orc


def test_legato_does_not_assign_unassigned_rack_targets_to_all_channels() -> None:
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.app.services.compiler_common import PatchInstrumentTarget
    patch = load_patch_fixture('midi_legato')
    compiler = CompilerService(OpcodeService(icon_prefix='/static/icons'))
    artifact = compiler.compile_patch_bundle(
        [PatchInstrumentTarget(patch=patch, midi_channel=0, assignment_id='unassigned'),
         PatchInstrumentTarget(patch=patch, midi_channel=1, assignment_id='assigned')],
        midi_input='0', rtmidi_module='none')
    assignments = [line for line in artifact.orc.splitlines() if line.startswith('massign ')]
    assert assignments == ['massign 0, 0', 'massign 1, 3']


@pytest.mark.parametrize('mixer', [False, True])
@pytest.mark.parametrize('mode', ['midi', 'score'])
def test_waveguide_helpers_emit_once_for_multiple_voices(mixer, mode):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.app.services.compiler_common import PatchInstrumentTarget
    from backend.app.models.audio import AudioGraph, AudioRoute
    patch = load_patch_fixture('steel_string_waveguide')
    targets = [PatchInstrumentTarget(patch=patch, midi_channel=i+1, assignment_id=f'g{i}') for i in range(2)]
    routes = [AudioRoute(id=f'r{i}{side}',sourceId=f'g{i}',sourcePort=side,targetId='$output',targetPort=side)
              for i in range(2) for side in ['left','right']]
    artifact = CompilerService(OpcodeService('/static/icons')).compile_patch_bundle(
        targets, midi_input='0',rtmidi_module='none',performance_input_mode=mode,
        audio_graph=AudioGraph(routes=routes) if mixer else None)
    assert artifact.orc.count('opcode vcs_waveguide_string,') == 1
    assert artifact.orc.count('opcode vcs_wg_rail,') == 1
    assert artifact.orc.count('opcode vcs_wg_dc,') == 1
    assert artifact.orc.count(' mode ') == 24
    assert 'setksmps 1' in artifact.orc
    assert 'gk_vcs_waveguide' not in artifact.orc
    assert not any(line.strip().startswith('seed ') for line in artifact.orc.splitlines())


def test_waveguide_helper_absent_without_waveguide():
    from backend.tests.csound_test_support import load_patch_fixture
    artifact = CompilerService(OpcodeService('/static/icons')).compile_patch(
        load_patch_fixture('steel_string_guitar_polyphonic'),midi_input='0',rtmidi_module='none')
    assert 'opcode vcs_waveguide_string' not in artifact.orc


@pytest.mark.parametrize('mode', ['midi', 'score'])
def test_instance_noise_seeds_follow_rack_assignment_across_reordering(mode):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.app.services.compiler_common import PatchInstrumentTarget
    patch = load_patch_fixture('steel_string_waveguide')
    noise = next(n for n in patch.graph.nodes if n.opcode == 'noise')
    noise.opcode, noise.params = 'instance_noise', {'amp': .785}
    string = next(n for n in patch.graph.nodes if n.opcode == 'waveguide_string')
    patch.graph.connections.append(Connection(from_node_id=noise.id, from_port_id='iseed',
                                             to_node_id=string.id, to_port_id='iseed'))
    targets = [PatchInstrumentTarget(patch, channel, name) for channel, name in [(1, 'lead'), (2, 'accompaniment')]]
    compiler = CompilerService(OpcodeService('/static/icons'))
    def seeds(rack):
        orc = compiler.compile_patch_bundle(rack, '0', 'none', performance_input_mode=mode).orc
        assert orc.count(' rnd31 0.785, 0, gi_vcs_rng_') == len(rack)
        return [line for line in orc.splitlines() if line.startswith('gi_vcs_rng_') and ' init ' in line]
    lead, accompaniment = seeds(targets)
    assert lead.split()[-1] != accompaniment.split()[-1]
    assert seeds(targets[::-1]) == [accompaniment, lead]


@pytest.mark.parametrize("mode", ["ftgen", "ftgenonce"])
@pytest.mark.parametrize("normalize", [True, False])
def test_gen19_structured_partials_compile_in_csound_order(mode, normalize) -> None:
    patch = _compress2_pareq_hsboscil_patch("hsboscil")
    patch.graph.ui_layout["gen_nodes"]["window"] = {
        "routineNumber": 19, "mode": mode, "normalize": normalize, "tableSize": 1025,
        "startTime": 2,
        "gen19Partials": [
            {"partial": 0.5, "strength": -2, "phase": 270, "offset": 2},
            {"partial": 3, "strength": 0.25, "phase": -90, "offset": -0.5},
        ],
        "rawArgs": [1, 1, 0, 0],
    }
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch(
        patch, midi_input="0", rtmidi_module="alsaseq",
    )
    line = next(line.strip() for line in orc_code_lines(artifact.orc) if "i_window_ift" in line and f" {mode} " in line)
    assert line.endswith(f"{mode} 0, {2 if mode == 'ftgen' else 0}, 1025, {19 if normalize else -19}, 0.5, -2, 270, 2, 3, 0.25, -90, -0.5")


@pytest.mark.parametrize(("config", "tail"), [
    ({}, "1, 1, 0, 0"),
    ({"rawArgs": [1, 0.5, 270, 0.5]}, "1, 0.5, 270, 0.5"),
    ({"rawArgsText": "1, 1/2, 270, 0.5", "gen19Partials": None}, "1, 1/2, 270, 0.5"),
    ({"rawArgsText": "1, expr:1/2, 270, 0.5", "gen19Partials": None}, "1, 1/2, 270, 0.5"),
])
def test_gen19_defaults_and_legacy_raw_args(config, tail) -> None:
    patch = _compress2_pareq_hsboscil_patch("hsboscil")
    patch.graph.ui_layout["gen_nodes"]["window"] = {"routineNumber": 19, "tableSize": 1024, **config}
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch(
        patch, midi_input="0", rtmidi_module="alsaseq",
    )
    assert any(line.strip().endswith(f"ftgen 0, 0, 1024, 19, {tail}") for line in orc_code_lines(artifact.orc))


@pytest.mark.parametrize("mode", ["ftgen", "ftgenonce"])
@pytest.mark.parametrize(("normalize", "expected"), [(False, [3, 1, 3, 5]), (True, [0.6, 0.2, 0.6, 1])])
def test_gen19_native_table_values(mode, normalize, expected, tmp_path) -> None:
    import re
    import shutil
    import subprocess

    csound = shutil.which("csound")
    if not csound:
        pytest.skip("Csound executable is unavailable")
    patch = _compress2_pareq_hsboscil_patch("hsboscil")
    patch.graph.ui_layout["gen_nodes"]["window"] = {
        "routineNumber": 19, "mode": mode, "tableSize": 1024, "normalize": normalize,
        "gen19Partials": [
            {"partial": 1, "strength": -2, "phase": 0, "offset": 2},
            {"partial": 0.5, "strength": 0, "phase": 90, "offset": 1},
        ],
    }
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch(
        patch, midi_input="0", rtmidi_module="alsaseq",
    )
    table_line = next(line.strip() for line in orc_code_lines(artifact.orc) if "i_window_ift" in line and f" {mode} " in line)
    table_var = table_line.split()[0]
    path = tmp_path / "gen19.csd"
    path.write_text("\n".join([
        "<CsoundSynthesizer>", "<CsOptions>", "-n -d -m0", "</CsOptions>",
        "<CsInstruments>", "sr = 48000", "ksmps = 1", "nchnls = 1", "0dbfs = 1", "instr 1",
        table_line,
        *[f'iV{i} table {i * 256}, {table_var}' for i in range(4)],
        'prints "GEN19_VALUES %.6f %.6f %.6f %.6f\\n", iV0, iV1, iV2, iV3',
        "endin", "</CsInstruments>", "<CsScore>", "i 1 0 0.01", "e", "</CsScore>", "</CsoundSynthesizer>",
    ]))
    result = subprocess.run([csound, str(path)], capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
    match = re.search(r"GEN19_VALUES ([\d. -]+)", result.stdout + result.stderr)
    assert match, result.stderr
    assert [float(value) for value in match[1].split()] == pytest.approx(expected)


@pytest.mark.parametrize('params,tail', [
    ({}, '1, 0, 1, 80'),
    ({'kscal': 0.5}, '0.5, 0, 1, 80'),
    ({'kscal': 2, 'kkeepform': 1, 'kgain': 0.5, 'kcoefs': 40}, '2, 1, 0.5, 40'),
])
def test_pvscale_argument_order_and_optional_defaults(params, tail):
    patch = PatchDocument(name='Pitch test', graph=PatchGraph(nodes=[
        NodeInstance(id='source', opcode='const_a', params={'value': 0}),
        NodeInstance(id='analysis', opcode='pvsanal'),
        NodeInstance(id='shift', opcode='pvscale', params=params),
        NodeInstance(id='synth', opcode='pvsynth'),
        NodeInstance(id='out', opcode='outs'),
    ], connections=[
        Connection(from_node_id='source', from_port_id='aout', to_node_id='analysis', to_port_id='ain'),
        Connection(from_node_id='analysis', from_port_id='fsig', to_node_id='shift', to_port_id='fsigin'),
        Connection(from_node_id='shift', from_port_id='fsig', to_node_id='synth', to_port_id='fsrc'),
        *[Connection(from_node_id='synth', from_port_id='aout', to_node_id='out', to_port_id=side)
          for side in ('left', 'right')],
    ]))
    compiled = CompilerService(OpcodeService('/static/icons')).compile_patch(patch, '0', 'none')
    line = next(line for line in orc_code_lines(compiled.orc) if ' pvscale ' in line)
    assert line.split(' pvscale ')[1].split(', ', 1)[1] == tail


@pytest.mark.parametrize('mixer', [False, True])
@pytest.mark.parametrize('mode', ['midi', 'score'])
def test_capture_helpers_are_instance_local_and_emitted_once(mixer, mode):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.app.services.compiler_common import PatchInstrumentTarget
    from backend.app.models.audio import AudioGraph, AudioRoute
    patch = load_patch_fixture('granular_capture')
    targets = [PatchInstrumentTarget(patch=patch, midi_channel=0, always_on=True, assignment_id=f'g{i}',
                                    performance_controller_values={'gc_channel': i + 2}) for i in range(2)]
    routes = [AudioRoute(id=f'r{i}{side}', sourceId=f'g{i}', sourcePort=side,
                        targetId='$output', targetPort=side) for i in range(2) for side in ['left', 'right']]
    artifact = CompilerService(OpcodeService('/static/icons')).compile_patch_bundle(
        targets, midi_input='0', rtmidi_module='none', performance_input_mode=mode,
        audio_graph=AudioGraph(routes=routes) if mixer else None)
    assert artifact.orc.count('opcode vcs_stereo_capture,') == 1
    assert artifact.orc.count('opcode vcs_capture_read,') == 1
    assert artifact.orc.count(' ftgentmp ') == 4
    assert not any(line.strip().startswith('seed ') for line in artifact.orc.splitlines())
    controls = artifact.manifest['performanceControllers']
    assert controls['g0']['gc_channel']['value'] == 2
    assert controls['g1']['gc_channel']['value'] == 3
    assert controls['g0']['gc_channel']['channel'] != controls['g1']['gc_channel']['channel']


@pytest.mark.parametrize("mixer", [False, True])
@pytest.mark.parametrize("mode", ["midi", "score"])
def test_swept_gate_helper_is_emitted_once_in_all_compilation_paths(mixer, mode):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.app.services.compiler_common import PatchInstrumentTarget
    from backend.app.models.audio import AudioGraph, AudioRoute

    patch = load_patch_fixture("trance_gate")
    targets = [PatchInstrumentTarget(patch=patch, midi_channel=0, always_on=True,
                                    assignment_id=f"gate{i}", performance_controller_values={"tg_lfo_start": i + 2, "tg_stereo": i})
               for i in range(2)]
    routes = [AudioRoute(id=f"r{i}{side}", sourceId=f"gate{i}", sourcePort=side,
                        targetId="$output", targetPort=side) for i in range(2) for side in ("left", "right")]
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch_bundle(
        targets, midi_input="0", rtmidi_module="none", performance_input_mode=mode,
        audio_graph=AudioGraph(routes=routes) if mixer else None)
    assert artifact.orc.count("opcode vcs_swept_gate,") == 1
    assert artifact.orc.count(" vcs_swept_gate ") == 2
    assert "setksmps 1" in artifact.orc
    assert "kRandomPan samphold" in artifact.orc
    assert "opcode vcs_swept_gate, aa, kiiiik" in artifact.orc
    assert (" ctrl7 " in artifact.orc) == (mode == "midi")
    bindings = artifact.manifest["performanceControllers"]
    assert bindings["gate0"]["tg_lfo_start"]["channel"] != bindings["gate1"]["tg_lfo_start"]["channel"]
    assert bindings["gate0"]["tg_stereo"]["value"] == 0
    assert bindings["gate1"]["tg_stereo"]["value"] == 1
    assert bindings["gate0"]["tg_stereo"]["channel"] != bindings["gate1"]["tg_stereo"]["channel"]
    midi = [item for item in bindings["gate0"].values() if item["controller_group"] == "MIDI settings"]
    assert [(item["controller_type"], item["update_mode"]) for item in midi] == [
        ("bool", "live"), ("integer", "init"), ("integer", "init")] * 2
    original = load_patch_fixture("trance_gate_original")
    assert "vcs_swept_gate" not in CompilerService(OpcodeService("/static/icons")).compile_patch(original, "0", "none").orc


@pytest.mark.parametrize('table', [None, 0, 7])
@pytest.mark.parametrize('mode', ['midi', 'score'])
def test_ctrl7_optional_table_and_continuous_score_channel(table, mode):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tools.stereo_delay_audio import compile_probe
    patch = load_patch_fixture('granular_capture')
    reader = next(n for n in patch.graph.nodes if n.id == 'gc_midi_freeze')
    if table is not None:
        reader.params['ifn'] = table
    orc = compile_probe(patch, mode=mode).orc
    lines = [line for line in orc.splitlines() if 'k_gc_midi_freeze_kout_' in line]
    if mode == 'midi':
        line = next(line for line in lines if ' ctrl7 ' in line)
        assert line.endswith(', 0, 127' + (f', {table}' if table is not None else ''))
    else:
        line = next(line for line in lines if 'gk_vcs_score_cc' in line)
        assert 'int(limit(' in line
        assert any('table(' in candidate for candidate in lines) == (table is not None)


@pytest.mark.parametrize("mode", ["midi", "score"])
def test_stereo_moog_filter_compiles_independent_instance_settings(mode):
    from backend.app.services.compiler_common import PatchInstrumentTarget
    from backend.tests.csound_test_support import load_patch_fixture, orc_code_lines

    patch = load_patch_fixture("stereo_moog_filter")
    targets = [
        PatchInstrumentTarget(patch, 0, assignment_id=f"filter-{i}", always_on=True,
                              performance_controller_values=dict(
                                  smf_channel=i + 2, smf_cutoff=1000 * (i + 1), smf_resonance=.2 * (i + 1)))
        for i in range(2)
    ]
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch_bundle(
        targets, midi_input="0", rtmidi_module="none", performance_input_mode=mode)
    code = "\n".join(orc_code_lines(artifact.orc))
    assert code.count(" moogvcf ") == 4
    assert code.count("initc7 ") == (4 if mode == "midi" else 0)
    assert code.count("init ((1) * 127 + 0.5)") == (4 if mode == "score" else 0)
    settings = artifact.manifest["performanceControllers"]
    for i in range(2):
        assert settings[f"filter-{i}"]["smf_channel"]["value"] == i + 2
        assert settings[f"filter-{i}"]["smf_cutoff"]["value"] == 1000 * (i + 1)
    assert settings["filter-0"]["smf_cutoff"]["channel"] != settings["filter-1"]["smf_cutoff"]["channel"]


@pytest.mark.parametrize("rate", ["i", "k", "a"])
def test_adsyn_compile_rates_and_formulas(tmp_path, rate):
    from backend.tests.adsyn_test_support import ANALYSIS_FILE, adsyn_compiler, adsyn_patch
    (tmp_path / ANALYSIS_FILE.name).write_bytes(ANALYSIS_FILE.read_bytes())
    patch = adsyn_patch()
    patch.graph.nodes.append(NodeInstance(id="factor", opcode=f"const_{rate}", params={"value": 2}))
    patch.graph.connections.append(Connection(from_node_id="factor", from_port_id=f"{rate}out",
                                              to_node_id="tone", to_port_id="kfmod"))
    patch.graph.ui_layout["input_formulas"] = {"tone::ksmod": {"expression": "1 / 2", "inputs": []}}
    compiler = adsyn_compiler(tmp_path)
    if rate == "a":
        with pytest.raises(CompilationError):
            compiler.compile_patch(patch, midi_input="0", rtmidi_module="none")
    else:
        orc = compiler.compile_patch(patch, midi_input="0", rtmidi_module="none").orc
        line = next(line for line in orc_code_lines(orc) if " adsyn " in line)
        assert f"adsyn 1, {rate}_factor_{rate}out" in line
        assert '1 / 2' in line and f'"{ANALYSIS_FILE.name}"' in line
        assert orc.index("instr ") < orc.index(line) < orc.index("endin")
        assert str(tmp_path) not in orc


@pytest.mark.parametrize("config,params", [
    ({}, {}), ({"samplePath": "/private/not-an-asset.het"}, {}),
    ({"samplePath": "../secret.het"}, {}), ({}, {"ifilcod": 1}),
    ({}, {"filename": "/tmp/secret.het"}),
    ({"sampleAsset": {"stored_name": "missing.het"}}, {}),
    ({"sampleAsset": {"stored_name": "../secret.het"}}, {}),
])
def test_adsyn_rejects_missing_or_unmanaged_files(tmp_path, config, params):
    from backend.tests.adsyn_test_support import adsyn_compiler, adsyn_patch
    patch = adsyn_patch(**params)
    patch.graph.ui_layout["adsyn_nodes"]["tone"] = config
    with pytest.raises(CompilationError):
        adsyn_compiler(tmp_path).compile_patch(patch, midi_input="0", rtmidi_module="none")


@pytest.mark.parametrize("path,allowed", [("assets/tone.het", True), ("tone.het", True), ("/tmp/tone.het", False),
                                          ("assets/../tone.het", False), ("assets/soundin.1", False)])
def test_adsyn_packaged_paths_are_export_only(tmp_path, path, allowed):
    from backend.tests.adsyn_test_support import adsyn_compiler, adsyn_patch
    from backend.app.services.compiler_common import PatchInstrumentTarget
    patch = adsyn_patch()
    patch.graph.ui_layout["adsyn_nodes"]["tone"] = {"samplePath": path}
    compiler = adsyn_compiler(tmp_path)
    with pytest.raises(CompilationError):
        compiler.compile_patch(patch, midi_input="0", rtmidi_module="none")
    kwargs = dict(targets=[PatchInstrumentTarget(patch=patch, midi_channel=1)], midi_input="0",
                  rtmidi_module="none", packaged_asset_paths=frozenset({path}))
    if allowed:
        assert f'"{path}"' in compiler.compile_patch_bundle(**kwargs).orc
    else:
        with pytest.raises(CompilationError):
            compiler.compile_patch_bundle(**kwargs)


@pytest.mark.parametrize("grades, expected", [(2, [440, 660, 880]), (0, [0, 0, 0]), (6, [0, 0, 0])])
def test_tuning_nodes_read_gen02_and_guard_invalid_counts(tmp_path, grades, expected):
    import re
    import shutil
    import subprocess

    from backend.app.services.compiler_common import PatchInstrumentTarget

    csound = shutil.which("csound")
    if not csound:
        pytest.skip("Csound executable is unavailable")
    patch = PatchDocument(name="Tuning", graph=PatchGraph(
        nodes=[
            NodeInstance(id="scale", opcode="GEN"),
            NodeInstance(id="base", opcode="cpstuni", params={"index": 69}),
            NodeInstance(id="step", opcode="cpstun", params={"kindex": 70}),
            NodeInstance(id="key", opcode="cpstmid"),
            NodeInstance(id="osc", opcode="oscili", params={"ifn": -1}),
            NodeInstance(id="out", opcode="outs"),
        ],
        connections=[
            *[Connection(from_node_id="scale", from_port_id="ift", to_node_id=node, to_port_id=port)
              for node, port in [("base", "ifn"), ("step", "kfn"), ("key", "ifn")]],
            Connection(from_node_id="step", from_port_id="kcps", to_node_id="osc", to_port_id="freq"),
            *[Connection(from_node_id="osc", from_port_id="asig", to_node_id="out", to_port_id=side)
              for side in ("left", "right")],
        ],
        ui_layout={"gen_nodes": {"scale": {"routineNumber": 2, "normalize": False, "tableSize": 8,
                                            "mode": "ftgenonce", "valueList": [grades, 2, 440, 69, 1, 1.5]}}},
    ))
    artifact = CompilerService(OpcodeService("/static/icons")).compile_patch_bundle(
        [PatchInstrumentTarget(patch, 1)], "0", "none", performance_input_mode="score",
    )
    values = [re.search(rf"\b[ik]_{node}_[ik]cps_\d+\b", artifact.orc)[0] for node in ("base", "step", "key")]
    probe = 'printks "TUNING %.3f %.3f %.3f\\n", 1, ' + ", ".join(values)
    orc = tmp_path / "tuning.orc"
    before, end, after = artifact.orc.rpartition("endin")
    orc.write_text(before + probe + "\n" + end + after)
    score = tmp_path / "tuning.sco"
    score.write_text("i 1 0 0.01 71 100\ne\n")
    result = subprocess.run([csound, "-n", "-d", str(orc), str(score)], capture_output=True, text=True, timeout=10)
    assert result.returncode == 0, result.stderr
    match = re.search(r"TUNING ([\d. ]+)", result.stdout + result.stderr)
    assert match and [float(value) for value in match[1].split()] == pytest.approx(expected), result.stderr


@pytest.mark.parametrize("opcode,port,rate", [
    ("cpsmidinn", "midinn", "a"), ("cpspch_i", "pch", "k"), ("cpsmidib", "irange", "k"),
    ("cpstmid", "ifn", "k"), ("cpstuni", "ifn", "k"), ("cpstun", "kfn", "a"),
])
def test_pitch_nodes_reject_invalid_rates(opcode, port, rate):
    patch = PatchDocument(name="Pitch rates", graph=PatchGraph(
        nodes=[NodeInstance(id="source", opcode="const_" + rate), NodeInstance(id="pitch", opcode=opcode),
               NodeInstance(id="out", opcode="outs", params={"left": 0, "right": 0})],
        connections=[Connection(from_node_id="source", from_port_id=rate + "out", to_node_id="pitch", to_port_id=port)],
    ))
    with pytest.raises(CompilationError) as error:
        CompilerService(OpcodeService("/static/icons")).compile_patch(patch, "0", "none")
    assert any("Signal type mismatch" in diagnostic for diagnostic in error.value.diagnostics)


@pytest.mark.parametrize("opcode,params,statement", [
    ("cpsmidinn", {}, "= cpsmidinn(69)"),
    ("cpsmidinn_i", {"midinn": 60.5}, "= cpsmidinn(60.5)"),
    ("cpspch", {"pch": 8.11}, "= cpspch(8.11)"),
    ("cpspch_i", {}, "= cpspch(8.09)"),
    ("cpsxpch", {"ipch": 5.03, "iequal": 19, "irepeat": 3, "ibase": 2}, "cpsxpch 5.03, 19, 3, 2"),
    ("cpsmidib", {}, "cpsmidib"),
    ("cpsmidib_i", {"irange": 12}, "cpsmidib 12"),
    ("cpstuni", {"index": 65, "ifn": 12}, "cpstuni 65, 12"),
    ("cpstun", {"ktrig": 0, "kindex": 71, "kfn": 11}, "cpstun 0, 71, 11"),
    ("cpstmid", {"ifn": 10}, "cpstmid 10"),
    ("metro", {}, "metro 2, 0"),
    ("metro", {"kfreq": 5, "initphase": .25}, "metro 5, 0.25"),
    ("changed2", {}, "changed2 0"),
    ("changed2", {"kvar2": 2, "kvar3": 3, "kvar4": 4}, "changed2 0, 2, 3, 4"),
    ("trigger", {"ksig": 1, "kthreshold": .5, "kmode": 2}, "trigger 1, 0.5, 2"),
    ("timeinsts", {}, "timeinsts"),
    ("samphold", {}, "samphold 0, 1, 0, 0"),
    ("samphold_a", {"asig": .5, "ival": .1}, "samphold a(0.5), 1, 0.1, 0"),
    ("delay1", {"asig": .25}, "delay1 a(0.25), 0"),
    *[(op, {"kin3": 2}, f"{op} 0, 1, 2") for op in ("min", "max")],
    *[(op + "_i", {}, f"{op} 0, 1") for op in ("min", "max")],
    *[(op + "_a", {"ain1": 0, "ain2": 1}, f"{op} a(0), a(1)") for op in ("min", "max")],
])
def test_timing_comparison_and_pitch_opcode_statements(opcode, params, statement):
    service = OpcodeService("/static/icons")
    output = service.get_opcode(opcode).outputs[0]
    nodes = [NodeInstance(id="probe", opcode=opcode, params=params), NodeInstance(id="out", opcode="outs")]
    links = []
    source, port = "probe", output.id
    if output.signal_type != "a":
        nodes.append(NodeInstance(id="convert", opcode="k_to_a"))
        links.append(Connection(from_node_id=source, from_port_id=port, to_node_id="convert", to_port_id="kin"))
        source, port = "convert", "aout"
    links.extend(Connection(from_node_id=source, from_port_id=port, to_node_id="out", to_port_id=side)
                 for side in ("left", "right"))
    patch = PatchDocument(name="Opcode rates", graph=PatchGraph(nodes=nodes, connections=links))
    artifact = CompilerService(service).compile_patch(patch, "0", "none")
    assert f"{output.signal_type}_probe_{output.id}_1 {statement}" in [line.strip() for line in orc_code_lines(artifact.orc)]


@pytest.mark.parametrize("mixer", [False, True])
def test_clouds_private_state_and_live_controls(mixer):
    from backend.app.models.audio import AudioGraph, AudioRoute
    from backend.app.services.compiler_common import PatchInstrumentTarget
    from backend.app.services.compiler_render_resources import analyze_render_resources
    from backend.tests.csound_test_support import load_patch_fixture
    patch = load_patch_fixture("granular_clouds")
    targets = [PatchInstrumentTarget(patch, 0, assignment_id=f"g{i}", always_on=True) for i in range(2)]
    routes = [AudioRoute(id=f"r{i}{side}", sourceId=f"g{i}", sourcePort=side,
                         targetId="$output", targetPort=side) for i in range(2) for side in ("left", "right")]
    opcodes = OpcodeService("/static/icons")
    artifact = CompilerService(opcodes).compile_patch_bundle(
        targets, midi_input="0", rtmidi_module="none", audio_graph=AudioGraph(routes=routes) if mixer else None)
    assert artifact.orc.count("opcode vcs_granular_clouds,") == 1
    assert artifact.orc.count('chnget:k("vcs_cloud_bpm")') == 2
    assert "tablecopy" not in artifact.orc
    controls = artifact.manifest["performanceControllers"]
    assert controls["g0"]["cloud_mix"]["channel"] != controls["g1"]["cloud_mix"]["channel"]
    assert [key for key, item in controls["g0"].items() if item["update_mode"] != "live"] == ["cloud_buffer"]
    resources = analyze_render_resources(targets, opcodes)
    assert not resources.blockers
    assert sum(r.resource == "channel:vcs_cloud_bpm" for r in resources.accesses) == 2


@pytest.mark.parametrize("raw,expected", [
    (True, 1), (False, 0), (" -003 ", -3), ("+.25", .25), ("20.", 20.0), (10, 10),
    (2.5, 2.5), ("", None), ("1e2", None), (float("inf"), None), (float("nan"), None),
    ("9" * 400 + ".0", None),
])
def test_gen_and_score_controller_number_parsing_agree(raw, expected):
    from backend.app.models.patch import GenXYPoint, gen_number

    parsed = gen_number(raw, default=None)
    assert parsed == expected
    if expected is None:
        with pytest.raises(ValueError):
            GenXYPoint(x=raw, y=0)
        assert OrchestraEmitter._score_controller_number_from_value(raw) is None
    else:
        assert type(parsed) is type(expected)
        assert GenXYPoint(x=raw, y=0).x == expected
        assert OrchestraEmitter._score_controller_number_from_value(raw) == max(0, min(127, round(expected)))
        if isinstance(raw, str):
            assert OrchestraEmitter._gen_parse_raw_arg(raw) == expected


@pytest.mark.parametrize("rate", [44100, 48000, 32000])
def test_hrtfmove2_uses_only_bundled_spectra_at_the_engine_rate(rate):
    from backend.app.services.compiler_service import PatchInstrumentTarget
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tools.stereo_delay_audio import insert_graph, probe_source

    patch = load_patch_fixture("autopanner")
    node = next(node for node in patch.graph.nodes if node.opcode == "hrtfmove2")
    node.params.update(ifilel="/tmp/left.dat", ifiler="/tmp/right.dat", isr=96000)
    compiler = CompilerService(OpcodeService("/icons"))
    targets = [PatchInstrumentTarget(probe_source(), 0, assignment_id="source", always_on=True),
               PatchInstrumentTarget(patch, 0, assignment_id="delay", always_on=True)]
    engine = EngineConfig(sr=rate)
    plan = compiler.analyze_realtime_graph(targets, insert_graph(), engine_config=engine)
    assert not plan.blockers
    artifact = compiler.compile_patch_bundle(targets, engine_config=engine, midi_input="0",
                                              rtmidi_module="none", audio_graph=insert_graph())
    assert "/tmp/left.dat" not in artifact.orc and "/tmp/right.dat" not in artifact.orc
    if rate == 32000:
        assert " hrtfmove2 " not in artifact.orc and ".dat" not in artifact.orc
        assert any("both outputs carry the mono input" in message for message in artifact.diagnostics)
    else:
        assert artifact.orc.count(" hrtfmove2 ") == 1
        for side in ("left", "right"):
            assert f'hrtf-{rate}-{side}.dat"' in artifact.orc
        assert ", 4, 9, sr" in artifact.orc


def test_hrtfmove2_rejects_incomplete_spectra(monkeypatch, tmp_path):
    from backend.app.services import hrtf
    from backend.tests.csound_test_support import load_patch_fixture

    monkeypatch.setattr(hrtf, "HRTF_DIRECTORY", tmp_path)
    (tmp_path / "hrtf-48000-left.dat").write_bytes(b"partial")
    with pytest.raises(CompilationError) as exc:
        CompilerService(OpcodeService("/icons")).compile_patch(load_patch_fixture("autopanner"), "0", "none")
    assert "incomplete Csound HRTF data" in exc.value.diagnostics[0]
