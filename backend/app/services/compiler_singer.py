"""Singer is a host-fed phrase instrument, never a MIDI note instrument."""

from backend.app.services.compiler_common import CompilationError

SLOTS = 4
PREFIX = "__vcs_singer_"
MARKER = "; vcs-singer "
NOTE_OPS = frozenset(
    {
        "sample_player",
        "midi_legato",
        "cpsmidi",
        "ampmidi",
        "notnum",
        "midi_note",
        "midictrl",
        "ampmidicurve",
        "ampmidid",
        "veloc",
        "pchmidi",
        "octmidi",
        "adsr",
        "madsr",
        "mxadsr",
        "envlpxr",
        "linenr",
        "transegr",
        "linsegr",
        "expsegr",
        "release",
        "xtratim",
        "midinoteonkey",
        "midinoteoncps",
        "midinoteoff",
        "fm_dx7",
    }
)


def has_singer(patch):
    return any(n.opcode == "singer" for n in patch.graph.nodes)


def validate_singer_graph(graph, owners):
    sources = [n.id for n in graph.nodes if n.opcode == "singer"]
    if not sources:
        return
    if len(sources) != 1 or sources[0] in owners:
        raise CompilationError(["Use one Singer outside If and Switch cases."])
    errors = [
        f"Singer cannot use note-dependent node {n.id} ({n.opcode})." for n in graph.nodes if n.opcode in NOTE_OPS
    ]
    reached = set(sources)
    while True:
        size = len(reached)
        for link in graph.connections:
            if link.from_node_id in reached:
                reached.add(owners.get(link.to_node_id, (link.to_node_id,))[0])
        if len(reached) == size:
            break
    if not any(n.id in reached and n.opcode in {"outs", "outleta"} for n in graph.nodes):
        errors.append(f"Connect Singer {sources[0]} audio to an output.")
    if errors:
        raise CompilationError(errors)


def bindings(csd):
    return {
        int(ch): int(ref)
        for line in csd.splitlines()
        if line.startswith(MARKER)
        for ch, ref in [line[len(MARKER) :].split()]
    }


def channels(ch):
    return tuple(f"{PREFIX}{ch}_{slot}_{side}" for slot in range(SLOTS) for side in "LR")


def inputs(csd):
    return tuple((name, name) for ch in bindings(csd) for name in channels(ch))


def header(ch, ref):
    return [f"{MARKER}{ch} {ref}", *(f'chn_a "{name}", 1' for name in channels(ch))]


def node_lines(env, *, live=True):
    # A cut and a start can share a k-period. Alternate the cut channel on reuse.
    source = [
        f'SvocL sprintf "{PREFIX}%d_%d_L", p4, p5',
        f'SvocR sprintf "{PREFIX}%d_%d_R", p4, p5',
        'SvocCut sprintf "__vcs_cut_%d_%d_%d", p4, p5, p6',
        "kvocCut chnget SvocCut",
        "if kvocCut > 0 then",
        " turnoff",
        "endif",
        "avocL chnget SvocL",
        "avocR chnget SvocR",
    ] if live else [
        'SvocFile sprintf "soundin.%d", p4',
        "avocL, avocR diskin2 SvocFile, 1, 0, 0",
    ]
    return [
        *source,
        f"kvocGain portk ampdb({env['kgain_db']}), 0.005, -1",
        f"kvocWidth portk limit:k({env['kwidth']}, 0, 1), 0.005, -1",
        "avocMid = (avocL + avocR) * 0.5 * kvocGain",
        "avocSide = (avocL - avocR) * 0.5 * kvocGain * kvocWidth",
        f"{env['aleft']} = avocMid + avocSide",
        f"{env['aright']} = avocMid - avocSide",
    ]
