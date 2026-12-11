# Rubber Core FM Bass

**Navigation:** [Up](categories/bass.md) | [Previous](psy_rotor_bass.md) | [Next](synth_bass.md) | [Instruments A–Z](instrument_index.md)

Play a low riff around MIDI 28–55. Hold the final note to hear the rough attack settle into a round, steady bass tone.

## Play the instrument

[Download Rubber Core FM Bass](../../examples/instruments/Rubber_Core_FM_Bass.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Increase **Growl** for a stronger FM edge. Shorten **Decay** to reach the smooth part sooner. Open **Tone** if the attack disappears under the kick.

| Control | Range | Default |
| --- | --- | --- |
| Growl | 0.3 to 6 | 2 |
| Tone (Hz) | 150 to 3500 | 900 |
| Decay (s) | 0.08 to 1.2 | 0.25 |

![Rubber Core FM Bass controls in Perform](../../screenshots/supplied/rubber_core_fm_bass_controls.png)

<!-- pagebreak -->

## Instrument graph

A 1:2 FM pair supplies the changing harmonics. A sine oscillator reinforces the fundamental. The mixed signal passes through a ladder filter before panning.

![Rubber Core FM Bass signal path in Instrument Design](../../screenshots/supplied/rubber_core_fm_bass_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/bass.md) | [Previous](psy_rotor_bass.md) | [Next](synth_bass.md) | [Instruments A–Z](instrument_index.md)
