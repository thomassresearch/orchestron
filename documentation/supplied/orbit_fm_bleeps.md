# Orbit FM Bleeps

**Navigation:** [Up](categories/sound_fx.md) | [Previous](mycelium_stepped_bubbles.md) | [Next](psychdelic_bleep.md) | [Instruments A–Z](instrument_index.md)

Play isolated high notes for chirps that travel across the stereo field. Leave a gap long enough to hear six fading echoes.

## Play the instrument

[Download Orbit FM Bleeps](../../examples/instruments/Orbit_FM_Bleeps.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Raise **Chirp** to exaggerate the upward pitch flick at the start. Set **Echo** in milliseconds for the spacing of the repeats. **Space** controls how much of the trail you hear.

| Control | Range | Default |
| --- | --- | --- |
| Chirp | 0 to 3 | 0.8 |
| Echo (ms) | 90 to 480 | 210 |
| Space | 0 to 1 | 0.65 |

![Orbit FM Bleeps controls in Perform](../../screenshots/supplied/orbit_fm_bleeps_controls.png)

<!-- pagebreak -->

## Instrument graph

A short pitch movement bends the FM attack. The filtered voice goes through a moving panner and a series of quieter delay taps before the reverb tail.

![Orbit FM Bleeps signal path in Instrument Design](../../screenshots/supplied/orbit_fm_bleeps_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/sound_fx.md) | [Previous](mycelium_stepped_bubbles.md) | [Next](psychdelic_bleep.md) | [Instruments A–Z](instrument_index.md)
