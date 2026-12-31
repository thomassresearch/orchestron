"""Yamaha DX7 VCED (one voice) and VMEM (32-voice cartridge) dumps."""

from base64 import b64decode, b64encode
from binascii import Error
from functools import cached_property
from hashlib import sha256
import json
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

DATA = Path(__file__).resolve().parents[1] / "data"
DX7 = json.loads((DATA / "dx7.json").read_text())

# Operator and pitch envelopes share the same four rates and four levels.
# Keep all seven bits for SysEx export and limit table indices during synthesis.
OP_MAX = tuple(DX7["operatorMax"])
PITCH_ENVELOPE_MAX = OP_MAX[:8]
VOICE_MAX = OP_MAX * 6 + PITCH_ENVELOPE_MAX + (31, 7, 1, 99, 99, 99, 99, 1, 5, 7, 48) + (127,) * 10
MAX_DUMP_BYTES = 4104

# Operators are stored in Yamaha wire order, OP6 first. One audible carrier.
INIT_VOICE = b64decode(DX7["initialVoice"])
DX7_PREVIEW_KEYS = tuple(f"dx7_{i}" for i in range(145))
DX7_PREVIEW_LIMITS = dict(zip(DX7_PREVIEW_KEYS, VOICE_MAX[:145], strict=True))


OP_FIELDS = (
    "rate 1", "rate 2", "rate 3", "rate 4", "level 1", "level 2", "level 3", "level 4",
    "breakpoint", "left depth", "right depth", "left curve", "right curve", "rate scaling",
    "amplitude modulation sensitivity", "velocity sensitivity", "output level", "oscillator mode",
    "coarse tuning", "fine tuning", "detune",
)
GLOBAL_FIELDS = (
    "pitch rate 1", "pitch rate 2", "pitch rate 3", "pitch rate 4",
    "pitch level 1", "pitch level 2", "pitch level 3", "pitch level 4",
    "algorithm", "feedback", "oscillator sync", "LFO speed", "LFO delay", "pitch modulation depth",
    "amplitude modulation depth", "LFO sync", "LFO waveform", "pitch modulation sensitivity", "transpose",
) + ("name",) * 10


def validate_voice(data: bytes, *, slot: int = 1) -> bytes:
    if len(data) != len(VOICE_MAX):
        raise ValueError(f"DX7 voice {slot}: expected 155 bytes, got {len(data)}.")
    for index, (value, maximum) in enumerate(zip(data, VOICE_MAX, strict=True)):
        if value > maximum:
            op, field = divmod(index, len(OP_MAX))
            label = f"OP{6 - op} {OP_FIELDS[field]}" if op < 6 else GLOBAL_FIELDS[index - 6 * len(OP_MAX)]
            raise ValueError(f"DX7 voice {slot}: {label} is {value}, maximum {maximum}.")
    return data


def node_voice(params: dict, key: str = "voice") -> bytes:
    if key not in params:
        return INIT_VOICE
    value = params[key]
    if not isinstance(value, str) or len(value) != 208:
        raise ValueError("Expected a 155-byte base64 DX7 voice.")
    try:
        return validate_voice(b64decode(value, validate=True))
    except (Error, ValueError) as exc:
        raise ValueError("Invalid DX7 voice data.") from exc


DX7_PRESETS = {
    preset["id"]: node_voice(preset)[:145]
    for preset in json.loads((DATA / "dx7-presets.json").read_text())["presets"]
}


def validate_max_release(value: str | int | float | bool) -> None:
    if isinstance(value, str):
        try:
            value = float(value)
        except ValueError:
            return  # Scalar expressions are resolved by the compiler.
    if isinstance(value, bool) or not (value == 0 or 1 <= value <= 120):
        raise ValueError("DX7 imaxrelease must be 0 (native) or 1–120 seconds.")


def _pack(voice: bytes) -> bytes:
    """Convert validated VCED parameters to one 128-byte VMEM program."""
    data = bytearray()
    for offset in range(0, 126, 21):
        op = voice[offset:offset + 21]
        data.extend(op[:11])
        data.extend((
            op[11] | op[12] << 2, op[13] | op[20] << 3, op[14] | op[15] << 2,
            op[16], op[17] | op[18] << 1, op[19],
        ))
    data.extend(voice[126:135])
    data.append(voice[135] | voice[136] << 3)
    data.extend(voice[137:141])
    data.append(voice[141] | voice[142] << 1 | voice[143] << 4)
    data.extend(voice[144:])
    return bytes(data)


def write_sysex(voices: list[bytes], *, channel: int = 0) -> bytes:
    """Write a single Yamaha DX7 voice or a complete cartridge."""
    if len(voices) not in (1, 32) or not 0 <= channel <= 15:
        raise ValueError("Expected one or 32 voices and a MIDI channel index in 0–15.")
    for slot, voice in enumerate(voices, 1):
        validate_voice(voice, slot=slot)
    single = len(voices) == 1
    header = bytes((240, 67, channel)) + (bytes((0, 1, 27)) if single else bytes((9, 32, 0)))
    data = voices[0] if single else b"".join(_pack(voice) for voice in voices)
    return header + data + bytes((-sum(data) % 128, 247))


def _unpack(data: bytes) -> bytes:
    voice = bytearray()
    for offset in range(0, 102, 17):
        op = data[offset : offset + 17]
        voice.extend(op[:11])
        voice.extend(
            (
                op[11] & 3,
                (op[11] >> 2) & 3,
                op[12] & 7,
                op[13] & 3,
                (op[13] >> 2) & 7,
                op[14],
                op[15] & 1,
                (op[15] >> 1) & 31,
                op[16],
                op[12] >> 3,
            )
        )
    voice.extend(data[102:111])
    voice.extend((data[111] & 7, (data[111] >> 3) & 1))
    voice.extend(data[112:116])
    voice.extend((data[116] & 1, (data[116] >> 1) & 7, data[116] >> 4))
    voice.extend(data[117:])
    return bytes(voice)


def read_sysex(dump: bytes) -> list[bytes]:
    if (
        len(dump) not in (163, MAX_DUMP_BYTES)
        or dump[:2] != b"\xf0\x43"
        or dump[2] > 15
        or dump[-1] != 0xF7
        or any(v > 127 for v in dump[3:-1])
    ):
        raise ValueError("Expected a Yamaha DX7 single-voice or 32-voice SysEx dump.")
    data = dump[6:-2]
    if dump[3:6] != (b"\x00\x01\x1b" if len(data) == 155 else b"\x09\x20\x00"):
        raise ValueError("Unsupported DX7 dump type or byte count.")
    if (sum(data) + dump[-2]) % 128:
        raise ValueError("Invalid DX7 SysEx checksum.")
    if len(data) == 155:
        return [validate_voice(data)]
    return [validate_voice(_unpack(data[i : i + 128]), slot=i // 128 + 1) for i in range(0, 4096, 128)]


def describe_voice(data: bytes) -> dict[str, str | int]:
    name = "".join(chr(v) if 32 <= v < 127 else " " for v in data[145:]).strip()
    return {"name": name, "algorithm": data[134] + 1, "voice": b64encode(data).decode("ascii")}


class Dx7Cartridge(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    name: str = Field(min_length=1, max_length=255)
    data: str = Field(min_length=5472, max_length=5472)

    @field_validator("name")
    @classmethod
    def validate_name(cls, name):
        if any(ord(char) < 32 or char in "/\\\x7f" for char in name):
            raise ValueError("Invalid DX7 cartridge filename.")
        return name

    @field_validator("data")
    @classmethod
    def validate_dump(cls, value):
        raw = b64decode(value, validate=True)
        if len(raw) != MAX_DUMP_BYTES:
            raise ValueError("Expected a complete 32-voice DX7 bank.")
        read_sysex(raw)
        return value

    @cached_property
    def raw(self) -> bytes:
        return b64decode(self.data)

    @cached_property
    def digest(self) -> str:
        return sha256(self.raw).hexdigest()


Dx7Banks = Annotated[dict[Annotated[str, StringConstraints(pattern=r"^(?:[1-9]|1[0-6])$")], Dx7Cartridge],
                     Field(max_length=16)]
