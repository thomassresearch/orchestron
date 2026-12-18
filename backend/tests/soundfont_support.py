"""Original one-note SF2 fixture and direct-handle mixer workload."""
from math import sin, tau
from struct import pack

from backend.app.models.patch import NodeInstance, PatchGraph
from backend.tests.render_plan_support import planner_inputs
from backend.tools._parallel_render_workload import connection


def tone_bank():
    def chunk(tag, payload):
        return tag + pack("<I", len(payload)) + payload

    info = chunk(b"ifil", pack("<HH", 2, 1)) + chunk(b"isng", b"EMU8000\0") + chunk(b"INAM", b"Test\0\0")
    pcm = b"".join(pack("<h", int(8192 * sin(tau * n / 96))) for n in range(9600)) + bytes(92)
    presets = pack("<20sHHHIII", b"Tone", 0, 0, 0, 0, 0, 0) + pack("<20sHHHIII", b"EOP", 0, 0, 1, 0, 0, 0)
    bags = pack("<4H", 0, 0, 1, 0)
    instruments = pack("<20sH20sH", b"Tone", 0, b"EOI", 1)
    samples = pack("<20sIIIIIBbHH", b"Tone", 0, 9600, 48, 9552, 48000, 60, 0, 0, 1) + b"EOS" + bytes(43)
    directory = b"".join(chunk(tag, data) for tag, data in (
        (b"phdr", presets), (b"pbag", bags), (b"pmod", bytes(10)), (b"pgen", pack("<4H", 41, 0, 0, 0)),
        (b"inst", instruments), (b"ibag", bags), (b"imod", bytes(10)), (b"igen", pack("<4H", 53, 0, 0, 0)),
        (b"shdr", samples)))
    return chunk(b"RIFF", b"sfbk" + chunk(b"LIST", b"INFO" + info)
                 + chunk(b"LIST", b"sdta" + chunk(b"smpl", pcm)) + chunk(b"LIST", b"pdta" + directory))


def bank_inputs(asset):
    targets, graph, mixer = planner_inputs("two")
    for target in targets:
        if not target.midi_channel:
            continue
        target.patch.graph = PatchGraph(
            engine_config=target.patch.graph.engine_config,
            nodes=[NodeInstance(id="bank", opcode="sfload"),
                   NodeInstance(id="voice", opcode="sfinstr3", params={"xamp": .00001, "xfreq": 1}),
                   NodeInstance(id="out", opcode="outs")],
            connections=[connection("bank", "ifilhandle", "voice", "ifilhandle"),
                         connection("voice", "aleft", "out", "left"),
                         connection("voice", "aright", "out", "right")],
            ui_layout={"sfload_nodes": {"bank": {"sampleAsset": asset}},
                       "input_formulas": {"voice::ifilhandle": {"expression": "file", "inputs": [
                           {"token": "file", "from_node_id": "bank", "from_port_id": "ifilhandle"}]}}})
    return targets, graph, mixer
