# Enough

**Navigation:** [Up](categories/pads.md) | [Previous](ebm_dw_dark_pwm_pad.md) | [Next](fm_pad.md) | [Instruments A–Z](instrument_index.md)

[Download Enough](../../examples/instruments/Enough.orch.instrument.json), import and save it in **Instrument Design**, then add it to the rack in **Perform**. Route **Stereo Output** to **Master**. Enough is a polyphonic Melody instrument with a bright attack that softens as you hold a note.

## Shape the FM attack

Hold a note and listen as the bright FM tone fades to a pure sine wave over two seconds. Raise **Evolution** to stretch out the change or increase **Timbre** for a more pronounced attack. Try a stereo delay or reverb for a spacious pad.

## Performance controls

| Control | Enough |
| --- | --- |
| Timbre | Final FM-depth multiplier, 0–2; default 1 |
| Evolution | Multiplies modulation-envelope times, 0.25–4; default 1 |
| Release | 0.01–3 seconds; default 0.2 |
| Level | Per-channel gain, 0–1; default 0.5 |

![Enough controls for FM timbre, evolution, release and level](../../screenshots/supplied/enough_controls.png)

Settings are read when each note starts. Held notes retain their settings.
Velocity changes final loudness without changing modulation depth. For dense chords, reduce **Level** or lower the mixer strip to leave headroom. The source project's delay and reverb are not included.

Enough and [Logan](logan.md) are adaptations of [joel / ebmtranceboy’s altamax Csound project](https://ide.csound.com/editor/pXPRc5Y1vALtxqgszdhI).

<!-- pagebreak -->

## Instrument graph

In **Instrument Design**, follow the five native Csound `oscil3` oscillators. Four shape the tone of the final oscillator. The sound gradually softens as their influence fades.

![Enough's editable FM graph](../../screenshots/instrument_enough.jpg)

**Navigation:** [Up](categories/pads.md) | [Previous](ebm_dw_dark_pwm_pad.md) | [Next](fm_pad.md) | [Instruments A–Z](instrument_index.md)
