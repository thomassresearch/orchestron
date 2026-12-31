from __future__ import annotations

import json
from pathlib import Path

import pytest

from backend.app.services.opcode_service import OpcodeService
from backend.tests.stk_test_support import STK_CONTROLLERS


@pytest.mark.parametrize("name", ["compress2", "pareq", "hsboscil", "pvscale", "ctrl7", "initc7", "stereo_capture", "granular_clouds", "swept_gate", "prepiano", "adsyn", "phasor", "mirror", "linseg_a",
    "metro", "changed2", "trigger", "timeinsts", "min", "max", "min_i", "max_i",
    "min_a", "max_a", "delay1", "samphold_a", "hrtfmove2",
    "wguide1", "cpstuni", "cpstun", "cpstmid", "cpsxpch", "cpsmidinn", "cpsmidinn_i", "cpspch", "cpspch_i",
    "cpsmidib", "cpsmidib_i",
])
def test_compress2_pareq_hsboscil_have_icons_and_complete_localized_help(name: str) -> None:
    root = Path(__file__).resolve().parents[2]
    opcode = OpcodeService(icon_prefix="/static/icons").get_opcode(name)
    assert opcode is not None
    assert (root / "backend/app" / opcode.icon.lstrip("/")).is_file()
    details = json.loads((root / "frontend/src/lib/opcodeDocDetails.json").read_text())[name]
    assert set(details["inputs"]) == {port.id for port in opcode.inputs}
    assert set(details["outputs"]) == {port.id for port in opcode.outputs}
    for text in [details["description"], *details["inputs"].values(), *details["outputs"].values()]:
        assert set(text) == {"english", "german", "french", "spanish"}
        assert all(value.strip() for value in text.values())
        assert all(text[lang] != text["english"] for lang in ("german", "french", "spanish"))
    if name == "pareq":
        assert "0 =" in details["inputs"]["imode"]["english"]
    elif name == "hsboscil":
        assert "GEN" in details["inputs"]["ioctfn"]["english"]


@pytest.mark.parametrize("name", [
    "zdf_1pole", "zdf_1pole_mode", "zdf_2pole", "zdf_2pole_mode", "zdf_ladder", "zfilter2",
])
def test_zdf_and_zfilter_catalog_has_icons_and_complete_localized_help(name: str) -> None:
    root = Path(__file__).resolve().parents[2]
    opcode = OpcodeService(icon_prefix="/static/icons").get_opcode(name)
    assert opcode is not None
    assert (root / "backend/app" / opcode.icon.lstrip("/")).is_file()
    details = json.loads((root / "frontend/src/lib/opcodeDocDetails.json").read_text())[name]
    assert set(details["inputs"]) == {port.id for port in opcode.inputs}
    assert set(details["outputs"]) == {port.id for port in opcode.outputs}
    for text in [details["description"], *details["inputs"].values(), *details["outputs"].values()]:
        assert set(text) == {"english", "german", "french", "spanish"}
        assert all(value.strip() for value in text.values())
        assert all(text[lang] != text["english"] for lang in ("german", "french", "spanish"))
    if name in {"zdf_1pole", "zdf_2pole"}:
        assert "0 =" in details["inputs"]["kmode"]["english"]
    if name == "zfilter2":
        assert "1 to 49" in details["inputs"]["in"]["english"]
        assert "not summed" in details["inputs"]["icoeffs"]["english"]


@pytest.mark.parametrize("name", ["atone", "atonek", "atonex", "instance_noise"])
def test_atone_catalog_has_icons_and_complete_localized_help(name: str) -> None:
    root = Path(__file__).resolve().parents[2]
    opcode = OpcodeService(icon_prefix="/static/icons").get_opcode(name)
    assert opcode is not None
    assert (root / "backend/app" / opcode.icon.lstrip("/")).is_file()
    details = json.loads((root / "frontend/src/lib/opcodeDocDetails.json").read_text())[name]
    assert set(details["inputs"]) == {port.id for port in opcode.inputs}
    assert set(details["outputs"]) == {port.id for port in opcode.outputs}
    for text in [details["description"], *details["inputs"].values(), *details["outputs"].values()]:
        assert set(text) == {"english", "german", "french", "spanish"}
        assert all(value.strip() for value in text.values())
        assert all(text[lang] != text["english"] for lang in ("german", "french", "spanish"))


@pytest.mark.parametrize("name", STK_CONTROLLERS)
def test_stk_catalog_has_icons_and_complete_localized_help(name: str) -> None:
    root = Path(__file__).resolve().parents[2]
    service = OpcodeService(icon_prefix="/static/icons")
    opcode = service.get_opcode(name)
    assert opcode is not None
    assert (root / "backend/app" / opcode.icon.lstrip("/")).is_file()
    expected_inputs = ["ifrequency", "iamplitude"]
    for index, (controller, _) in enumerate(STK_CONTROLLERS[name], start=1):
        expected_inputs.extend([controller, f"kv{index}"])
    assert [port.id for port in opcode.inputs] == expected_inputs
    assert opcode.template == "{asignal} " + name + " " + ", ".join("{" + port + "}" for port in expected_inputs)
    details = json.loads((root / "frontend/src/lib/opcodeDocDetails.json").read_text())[name]
    assert set(details["inputs"]) == set(expected_inputs)
    assert set(details["outputs"]) == {"asignal"}
    for index, (_, number) in enumerate(STK_CONTROLLERS[name], start=1):
        value_help = details["inputs"][f"kv{index}"]["english"]
        assert f"(controller {number})" in value_help
        assert "Leave unset" in value_help
    for text in [details["description"], *details["inputs"].values(), *details["outputs"].values()]:
        assert set(text) == {"english", "german", "french", "spanish"}
        assert all(value.strip() for value in text.values())
        assert all(text[lang] != text["english"] for lang in ("german", "french", "spanish"))


def test_opcode_service_loads_catalog_from_data_file() -> None:
    service = OpcodeService(icon_prefix="/static/icons")

    oscili = service.get_opcode("oscili")
    assert oscili is not None
    assert oscili.name == "oscili"
    assert oscili.icon == "/static/icons/oscili.svg"
    assert oscili.documentation_url == "https://csound.com/docs/manual/oscili.html"
    assert any(port.id == "freq" for port in oscili.inputs)
    assert any(port.id == "asig" for port in oscili.outputs)


def test_opcode_categories_match_loaded_catalog() -> None:
    service = OpcodeService(icon_prefix="/static/icons")

    categories = service.categories()
    opcodes = service.list_opcodes()

    assert categories
    assert sum(categories.values()) == len(opcodes)
    assert "oscillator" in categories


def test_opcode_service_loads_cross_modulation_and_tanh_entries() -> None:
    service = OpcodeService(icon_prefix="/static/icons")

    tanh = service.get_opcode("tanh")
    assert tanh is not None
    assert tanh.documentation_url == "https://csound.com/docs/manual/tanh.html"
    assert [signal_type.value for signal_type in tanh.inputs[0].accepted_signal_types] == ["a", "k", "i"]

    crossfmpmi = service.get_opcode("crossfmpmi")
    assert crossfmpmi is not None
    assert crossfmpmi.icon == "/static/icons/vco.svg"
    assert crossfmpmi.documentation_url == "https://csound.com/docs/manual/crossfm.html"
    assert [port.id for port in crossfmpmi.outputs] == ["a1", "a2"]


def test_opcode_service_loads_stereo_reverb_entries() -> None:
    service = OpcodeService(icon_prefix="/static/icons")

    freeverb = service.get_opcode("freeverb")
    assert freeverb is not None
    assert freeverb.category == "reverb"
    assert freeverb.icon == "/static/icons/reverb.svg"
    assert freeverb.documentation_url == "https://csound.com/docs/manual/freeverb.html"
    assert [port.id for port in freeverb.outputs] == ["aout_l", "aout_r"]
    assert [port.id for port in freeverb.inputs] == [
        "ain_l",
        "ain_r",
        "kroomsize",
        "khfdamp",
        "israte",
        "iskip",
    ]
    assert freeverb.inputs[4].default == "sr"
    assert freeverb.inputs[4].required is False

    reverbsc = service.get_opcode("reverbsc")
    assert reverbsc is not None
    assert reverbsc.category == "reverb"
    assert reverbsc.icon == "/static/icons/reverb.svg"
    assert reverbsc.documentation_url == "https://csound.com/docs/manual/reverbsc.html"
    assert [port.id for port in reverbsc.outputs] == ["aout_l", "aout_r"]
    assert [port.id for port in reverbsc.inputs] == [
        "ain_l",
        "ain_r",
        "kfblvl",
        "kfco",
        "israte",
        "ipitchm",
        "iskip",
    ]
    assert reverbsc.inputs[5].default == 1
    assert reverbsc.inputs[5].required is False


def test_perf_controller_has_localized_virtual_opcode_help_and_icon():
    root = Path(__file__).resolve().parents[2]
    opcode = OpcodeService(icon_prefix="/static/icons").get_opcode("perf_controller")
    assert (root / "backend/app" / opcode.icon.lstrip("/")).is_file()
    details = json.loads((root / "frontend/src/lib/opcodeDocDetails.json").read_text())["perf_controller"]
    assert details["inputs"] == {}
    for text in [details["description"], details["outputs"]["iout"]]:
        assert set(text) == {"english", "german", "french", "spanish"}
        assert all(value.strip() for value in text.values())
    assert "virtual" in details["description"]["english"].lower()


def test_midi_legato_virtual_catalog_and_localized_contract() -> None:
    root = Path(__file__).resolve().parents[2]
    opcode = OpcodeService(icon_prefix='/static/icons').get_opcode('midi_legato')
    assert opcode is not None
    assert opcode.inputs == []
    assert [(port.id, port.signal_type.value) for port in opcode.outputs] == [('kfreq', 'k'), ('kvelocity', 'k')]
    assert (root / 'backend/app' / opcode.icon.lstrip('/')).is_file()
    details = json.loads((root / 'frontend/src/lib/opcodeDocDetails.json').read_text())['midi_legato']
    for translated in [details['description'], *details['outputs'].values()]:
        assert set(translated) == {'english', 'german', 'french', 'spanish'}
        assert all(value.strip() for value in translated.values())
    assert '10 ms' in details['description']['english']
    assert 'no glide' in details['outputs']['kfreq']['english']


@pytest.mark.parametrize('name', ['mode', 'waveguide_string'])
def test_physical_guitar_catalog_help(name):
    test_atone_catalog_has_icons_and_complete_localized_help(name)
    spec = OpcodeService('/static/icons').get_opcode(name)
    if name == 'mode':
        assert spec.template == '{aout} mode {ain}, {xfreq}, {xQ}, {iskip}'
        assert not spec.inputs[-1].required
        assert spec.inputs[-1].default == 0
    else:
        assert [p.signal_type.value for p in spec.inputs] == ['a'] + ['i'] * 8 + ['k']
        assert [p.id for p in spec.outputs] == ['astring', 'abridge']


def test_gen_meta_opcode_documents_gen19_in_all_languages() -> None:
    root = Path(__file__).resolve().parents[2]
    opcode = OpcodeService("/static/icons").get_opcode("GEN")
    assert opcode.documentation_url == "https://csound.com/docs/manual/ScoreGenRef.html"
    assert "GEN19.html" in opcode.documentation_markdown
    assert "gen19" in opcode.tags
    details = json.loads((root / "frontend/src/lib/opcodeDocDetails.json").read_text())["GEN"]
    assert details["inputs"] == {}
    assert set(details["outputs"]) == {"ift"}
    for language in ("english", "german", "french", "spanish"):
        assert "GEN19.html" in details["description"][language]
        assert details["outputs"]["ift"][language]
