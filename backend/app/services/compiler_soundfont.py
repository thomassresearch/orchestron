"""SoundFont ownership and native allocation estimates for whole-instrument plans."""
from __future__ import annotations

import os
from pathlib import Path
import struct

from backend.app.services.compiler_formula import resolve_input_expression


# SF2 preset directory record widths, in bytes. Index fields are unsigned words.
_RECORD_SIZE = {b"phdr": 38, b"pbag": 4, b"pgen": 4, b"inst": 22, b"ibag": 4, b"igen": 4, b"shdr": 46}


def local_soundfont_handle(node, context, layout, variables):
    """Accept a cable or identity formula, never a numeric or computed handle."""
    links = context.inbound_index.get((node.id, "ifilhandle"), ())
    if len(links) != 1:
        return False
    source = links[0].from_node_id
    return (context.compiled_nodes[source].spec.name == "sfload"
            and resolve_input_expression(layout, node.id, "ifilhandle", links, variables)
            == variables[source, "ifilhandle"])


def _chunks(stream, end):
    # Only inspect RIFF headers and the small preset directory. Skip PCM entirely.
    for _ in range(128):
        if stream.tell() == end:
            return
        tag, size = struct.unpack("<4sI", stream.read(8))
        stop = stream.tell() + size
        if stop + size % 2 > end:
            raise ValueError("Invalid SoundFont chunk size")
        yield tag, size
        stream.seek(stop + size % 2)
    raise ValueError("Too many SoundFont chunks")


def _directory(stream, end):
    records = {}
    samples = False
    for tag, length in _chunks(stream, end):
        if tag != b"LIST" or length < 4:
            continue
        kind = stream.read(4)
        if kind not in (b"pdta", b"sdta"):
            continue
        for name, size in _chunks(stream, stream.tell() + length - 4):
            if kind == b"sdta":
                samples |= name == b"smpl" and size > 0
            elif name in _RECORD_SIZE:
                count, remainder = divmod(size, _RECORD_SIZE[name])
                if name in records or remainder or not 1 <= count <= 65536:
                    raise ValueError("Unsupported SoundFont directory")
                records[name] = stream.read(size)
    if not samples or records.keys() != _RECORD_SIZE.keys():
        raise ValueError("Incomplete SoundFont")
    return records


def _generator_counts(headers, bags, generators, fmt):
    offsets = [index for index, in struct.iter_unpack(fmt, headers)]
    starts = [index for index, in struct.iter_unpack("<H2x", bags)]
    if (len(offsets) < 2 or offsets != sorted(offsets) or offsets[-1] >= len(starts)
            or starts != sorted(starts) or starts[-1] * 4 > len(generators)):
        raise ValueError("Invalid SoundFont directory offsets")
    return [starts[b] - starts[a] for a, b in zip(offsets, offsets[1:])]


def soundfont_memory(path: Path) -> int:
    """Reserve the file plus Csound sfont.c's expanded preset and instrument data.

    Every preset reference can duplicate all splits of its instrument. Bound
    splits by generator count (each split requires a sampleID generator).
    """
    with path.open("rb") as stream:
        size = os.fstat(stream.fileno()).st_size
        riff, length, kind = struct.unpack("<4sI4s", stream.read(12))
        if riff != b"RIFF" or kind != b"sfbk" or length + 8 != size:
            raise ValueError("Invalid SoundFont header")
        data = _directory(stream, size)
    if data[b"phdr"][-38:-35] != b"EOP" or data[b"inst"][-22:-19] != b"EOI":
        raise ValueError("Missing SoundFont terminal record")
    presets = _generator_counts(data[b"phdr"], data[b"pbag"], data[b"pgen"], "<24xH12x")
    bounds = _generator_counts(data[b"inst"], data[b"ibag"], data[b"igen"], "<20xH")
    entries = len(bounds) + len(presets) + sum(bounds)
    for op, index in struct.iter_unpack("<HH", data[b"pgen"]):
        if op == 41:  # SF2 instrument generator
            if index >= len(bounds):
                raise ValueError("Unknown SoundFont instrument")
            entries += 1 + bounds[index]
    # Reserve space for native structs, alignment and allocator overhead.
    return size * 2 + entries * 512 + 1024**2


def managed_bank(asset, service, cache):
    """Resolve immutable managed names, ignoring client-supplied byte counts."""
    stored = asset.get("stored_name") if isinstance(asset, dict) else None
    if not isinstance(stored, str):
        return None
    try:
        path = service.resolve_audio_path(stored)
        if path not in cache:
            cache[path] = soundfont_memory(path)
    except (OSError, ValueError, struct.error):
        return None
    return "soundfont:" + path.name, cache[path]
