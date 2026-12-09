# Enough and Logan

**Navigation:** [Up](../supplied/instruments.md) | [Previous](hsb_mono.md) | [Next](goa_trance_fm_lead.md)

Enough and Logan are dry, polyphonic Melody instruments adapted from
[joel / ebmtranceboy's altamax Csound project](https://ide.csound.com/editor/pXPRc5Y1vALtxqgszdhI).
Import [Enough](../../examples/instruments/Enough.orch.instrument.json) or
[Logan](../../examples/instruments/Logan.orch.instrument.json), add it to the Perform
rack, and route its Stereo Output to Master. Both graphs remain editable.

## Enough

Hold a note and listen as the bright FM tone fades to a pure sine wave over two seconds. Raise **Evolution** to stretch out the change or increase **Timbre** for a more pronounced attack. Try a stereo delay or reverb for a spacious pad.

In **Instrument Design**, follow the five native Csound `oscil3` oscillators. Four shape the tone of the final oscillator. The sound gradually softens as their influence fades.

![Enough's editable FM graph](../../screenshots/instrument_enough.jpg)

## Logan

Hold a note for five seconds to hear Logan sweep between two wave shapes. Change **Timbre** and play the note again to compare the starting tones. Shorten **Evolution** to fit the sweep into a short phrase.

![Logan's editable phase-shaping graph](../../screenshots/instrument_logan.jpg)

## Performance controls

| Control | Enough | Logan |
| --- | --- | --- |
| Timbre | Final FM-depth multiplier, 0–2; default 1 | Initial shape, 0.05–0.97; default 0.93 |
| Evolution | Multiplies modulation-envelope times, 0.25–4; default 1 | Shape sweep duration, 0.1–20 seconds; default 5 |
| Release | 0.01–3 seconds; default 0.2 | 0.01–3 seconds; default 0.5 |
| Level | Per-channel gain, 0–1; default 0.5 | Per-channel gain, 0–0.25; default 0.06 |

Settings are read when each note starts. Held notes retain their settings.
Velocity changes final loudness without changing modulation depth. For dense chords, reduce **Level** or lower the mixer strip to leave headroom. The source project's delay and reverb are not included.

## Reusable building blocks

To explore Logan’s waveform in **Instrument Design**, follow the native Csound opcodes `phasor` and `mirror`. The first creates a repeating ramp and the second folds it back at the limits. The catalog’s `linseg_a` selects the audio-rate form of Csound’s `linseg` for a smooth transition between shapes.

**Navigation:** [Up](../supplied/instruments.md) | [Previous](hsb_mono.md) | [Next](goa_trance_fm_lead.md)
