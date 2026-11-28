"""Branch-aware structural estimates; resource ownership still covers every case."""
from collections import Counter
from hashlib import sha256

from backend.app.models.dx7 import DX7_PRESETS, node_voice, read_sysex


# Native dry four-note chord changes at 48 kHz / ksmps=16. See tools/dx7/README.md.
# Key on the 145 synthesis bytes so patch names, cartridge slots and rack order are irrelevant.
DX7_ATTACK_BATCH_US = {
    "f49678893a0561c5c9c3a548314ac4ec64092e0b21fdcddce72adf40d4bdde78": 4100,  # Hollow Bass
    "c054e3f6c4f8eee40649ea0e916ba0cfe0603ee2673c0df739965e413f6f86b1": 5500,  # TIMPANI
    "f751b16089751e513e9f5c4fdc6c5d502bc4a89e0476e5c3f74cb316015210c3": 3000,  # Analog-DX7
    "cfa26f7dd57463db0ed47d64ffcde3c62b6e9c4b61d13d39761c31e94314b8d9": 1800,  # SYN.BRA. 1
    "8f48566cae24603fa9858de32b1a2391d213ec91710427afb776752bf8ca0708": 5400,  # Twilight Keys
}
DX7_UNKNOWN_ATTACK_US = 6600


def dx7_startup_work(node, target, controllers):
    selection = {binding["dx7_role"]: int(binding["value"]) for binding in controllers.values()
                 if binding.get("dx7_role")}
    program = selection["program"]
    if program:
        bank = target.dx7_banks.get(str(selection["bank"]))
        voice = read_sysex(bank.raw)[program - 1] if bank else DX7_PRESETS[program]
    elif node.id in target.fm6_preview:
        # Audition may edit the voice while this plan is running.
        return (DX7_UNKNOWN_ATTACK_US + 15) // 16
    else:
        voice = node_voice(node.params)
    digest = sha256(voice[:145]).hexdigest()
    # Sixteen reference k-blocks per measured 256-frame batch. Use the rounded
    # reference microseconds as relative weights alongside the structural costs.
    return (DX7_ATTACK_BATCH_US.get(digest, DX7_UNKNOWN_ATTACK_US) + 15) // 16


def estimate_patch_work(graph, resources, *, node_weights=None):
    """Common DSP plus the heaviest selectable case of each independent block.

    If/Switch choose exactly one case per note. Different notes may overlap, so
    use the maximum case, never an average or the currently selected MIDI note.
    The model currently forbids nested blocks; each root block can run alongside
    every other root block and their maxima must therefore be summed.
    """
    work = Counter(r.node for r in resources if r.scope == "voice")
    for node, weight in (node_weights or {}).items():
        work[node] = weight
    conditional = set()
    selected_work = 0
    for block in graph.control_flow.values():
        for case in block.cases:
            conditional.update(case.node_ids)
        selected_work += max(sum(work[node] for node in case.node_ids) for case in block.cases)
    return 1 + sum(value for node, value in work.items() if node not in conditional) + selected_work
