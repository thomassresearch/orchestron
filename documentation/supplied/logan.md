# Logan

**Navigation:** [Up](categories/pads.md) | [Previous](lillian_frances_evolving_fm_pad.md) | [Next](pad_with_vcos_and_lfos.md) | [Instruments A–Z](instrument_index.md)

[Download Logan](../../examples/instruments/Logan.orch.instrument.json), import and save it in **Instrument Design**, then add it to the rack in **Perform**. Route **Stereo Output** to **Master**. Logan is a polyphonic Melody instrument that changes the shape of a sustained tone.

## Sweep between wave shapes

Hold a note for five seconds to hear Logan sweep between two wave shapes. Change **Timbre** and play the note again to compare the starting tones. Shorten **Evolution** to fit the sweep into a short phrase.

## Performance controls

| Control | Logan |
| --- | --- |
| Timbre | Initial shape, 0.05–0.97; default 0.93 |
| Evolution | Shape sweep duration, 0.1–20 seconds; default 5 |
| Release | 0.01–3 seconds; default 0.5 |
| Level | Per-channel gain, 0–0.25; default 0.06 |

![Logan controls for the starting wave shape, sweep duration, release and level](../../screenshots/supplied/logan_controls.png)

Settings are read when each note starts. Held notes retain their settings.
Velocity changes final loudness without changing modulation depth. For dense chords, reduce **Level** or lower the mixer strip to leave headroom. The source project's delay and reverb are not included.

<!-- pagebreak -->

## Instrument graph

To explore Logan’s waveform in **Instrument Design**, follow the native Csound opcodes `phasor` and `mirror`. The first creates a repeating ramp and the second folds it back at the limits. The catalog’s `linseg_a` selects the audio-rate form of Csound’s `linseg` for a smooth transition between shapes.

![Logan's editable phase-shaping graph](../../screenshots/instrument_logan.jpg)

Logan and [Enough](enough.md) are adaptations of [joel / ebmtranceboy’s altamax Csound project](https://ide.csound.com/editor/pXPRc5Y1vALtxqgszdhI).

**Navigation:** [Up](categories/pads.md) | [Previous](lillian_frances_evolving_fm_pad.md) | [Next](pad_with_vcos_and_lfos.md) | [Instruments A–Z](instrument_index.md)
