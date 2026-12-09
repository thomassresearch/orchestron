"""One silent, short-lived Csound instance. No patch, assets or live engine."""

import ctypes
import json
import sys

import numpy as np


def envelope(data, resolution):
    size = len(data)
    starts = np.arange(min(size, resolution)) * size // min(size, resolution)
    return np.stack((np.minimum.reduceat(data, starts), np.maximum.reduceat(data, starts)), axis=1).tolist()


def render(size, routine, args, resolution):
    from backend.app.engine.ctcsound_loader import _load_direct_ctcsound_module

    module = _load_direct_ctcsound_module()
    cs = module.Csound()
    program = f"""<CsoundSynthesizer>
<CsOptions>
-n -d -m0
</CsOptions>
<CsInstruments>
sr = 48000
ksmps = 32
0dbfs = 1
giTable ftgen 1, 0, {size}, {routine}, {", ".join(map(str, args))}
</CsInstruments>
<CsScore>
f 0 0.01
</CsScore>
</CsoundSynthesizer>
"""
    if cs.compileCsdText(program) or cs.start():
        raise ValueError("Table generation failed")
    lib = module.libcsound
    lib.csoundGetSizeOfMYFLT.argtypes = []
    lib.csoundGetSizeOfMYFLT.restype = ctypes.c_int
    scalar = ctypes.c_double if lib.csoundGetSizeOfMYFLT() == 8 else ctypes.c_float
    pointer = ctypes.POINTER(scalar)()
    get = lib.csoundGetTable
    get.argtypes = [ctypes.c_void_p, ctypes.POINTER(type(pointer)), ctypes.c_int]
    get.restype = ctypes.c_int
    length = get(cs.cs, ctypes.byref(pointer), 1)
    if not pointer or not 0 < length <= size:
        raise ValueError("Invalid table")
    data = np.ctypeslib.as_array(pointer, shape=(length,))
    if not np.isfinite(data).all():
        raise ValueError("Non-finite table")
    return dict(
        length=length,
        minimum=float(data.min()),
        maximum=float(data.max()),
        buckets=envelope(data, resolution),
        diagnostics=[],
    )


if __name__ == "__main__":
    print(json.dumps(render(**json.load(sys.stdin)), allow_nan=False))
