"""Internal empty and MIDI block codec, bound to a validated epoch's bootstrap.

The bootstrap digest identifies the partition, plan, artifact, engine format and
complete batch bus layout. Sequence determines both slot and generation; a bounded
step count specifies the interval without changing synthesis ksmps. This avoids
repeating those immutable fields as JSON for every control block. Mixed control
blocks and lifecycle/error messages retain the validated protocol models.
Publication still requires the existing semaphore release/acquire fence.
"""
from __future__ import annotations

import struct
from typing import Annotated, NamedTuple

from pydantic import Field, TypeAdapter

from backend.app.models.render_protocol import MidiDelivery, validate_midi_interval

RENDER_MAGIC = b"RBL2"
MIDI_MAGIC = b"MBL2"
DONE_MAGIC = b"DBL2"
MIDI_DONE_MAGIC = b"MDL2"
BLOCK = struct.Struct("<4s32sQQQI")

MidiBlock = Annotated[tuple[MidiDelivery, ...], Field(max_length=16384)]
_MIDI = TypeAdapter(Annotated[tuple[MidiBlock, ...], Field(max_length=1024)])


class MidiStep(NamedTuple):
    midi: tuple[MidiDelivery, ...]
    controls: tuple = ()
    samples: tuple = ()


def encode_midi(inputs, sample, frames):
    """Broadcast one payload, retaining empty k-periods and clamped event order."""
    blocks = tuple(entry.midi for entry in inputs)
    for index, events in enumerate(blocks):
        if events:
            validate_midi_interval(events, sample + index * frames, frames)
    return _MIDI.dump_json(blocks)


class SteadyBlockCodec:
    def __init__(self, bootstrap_hash):
        self.token = bytes.fromhex(bootstrap_hash)
        if len(self.token) != 32:
            raise ValueError("Invalid block bootstrap digest.")

    def render(self, sequence, sample, revision, blocks=1):
        # pack rejects negative/out-of-range counters before any dispatch.
        return BLOCK.pack(RENDER_MAGIC, self.token, sequence, sample, revision, blocks)

    def render_midi(self, sequence, sample, revision, blocks, payload):
        return BLOCK.pack(MIDI_MAGIC, self.token, sequence, sample, revision, blocks) + payload

    def decode_midi(self, data, *, sequence, sample, revision, frames, max_blocks):
        received, count = self.validate(data[:BLOCK.size], sequence=sequence, sample=sample,
                                        revision=revision, max_blocks=max_blocks, expected_magic=MIDI_MAGIC)
        rows = _MIDI.validate_json(data[BLOCK.size:], strict=True)
        if received != revision or len(rows) != count:
            raise ValueError("Compact MIDI batch revision/count mismatch.")
        for index, events in enumerate(rows):
            if events:
                validate_midi_interval(events, sample + index * frames, frames)
        return tuple(MidiStep(events) for events in rows)

    def validate(self, data, *, sequence, sample, revision, max_blocks=1, expected_magic=RENDER_MAGIC):
        if len(data) != BLOCK.size:
            raise ValueError("Invalid compact block length.")
        magic, token, received_sequence, received_sample, received_revision, blocks = BLOCK.unpack(data)
        if (magic != expected_magic or token != self.token or received_sequence != sequence
                or received_sample != sample or received_revision < revision or not 1 <= blocks <= max_blocks):
            raise ValueError("Compact block sequence/range/revision/ownership mismatch.")
        return received_revision, blocks

    @staticmethod
    def done(data):
        magic = MIDI_DONE_MAGIC if data.startswith(MIDI_MAGIC) else DONE_MAGIC
        return magic + data[4:BLOCK.size]
