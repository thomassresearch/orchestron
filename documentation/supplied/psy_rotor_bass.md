# Psy Rotor Bass

**Navigation:** [Up](categories/bass.md) | [Previous](sequencer_bass.md) | [Next](rubber_core_fm_bass.md) | [Instruments A–Z](instrument_index.md)

Place short bass notes between the kicks of a four-on-the-floor rhythm. Try MIDI 28–52 and keep the notes separate to hear each new attack.

## Play the instrument

[Download Psy Rotor Bass](../../examples/instruments/Psy_Rotor_Bass.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Set **Decay** short enough for the sweep to finish between steps. **Tone** sets the low point of the sweep. Add **Drive** for a stronger edge without losing the bass pulse.

| Control | Range | Default |
| --- | --- | --- |
| Decay (s) | 0.04 to 0.25 | 0.1 |
| Tone (Hz) | 100 to 1800 | 350 |
| Drive | 1 to 5 | 1.8 |

![Psy Rotor Bass controls in Perform](../../screenshots/supplied/psy_rotor_bass_controls.png)

<!-- pagebreak -->

## Instrument graph

A saw starts at the same phase on every note. Mild saturation precedes the ladder filter, whose cutoff drops from the bright attack to the value set by Tone.

![Psy Rotor Bass signal path in Instrument Design](../../screenshots/supplied/psy_rotor_bass_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/bass.md) | [Previous](sequencer_bass.md) | [Next](rubber_core_fm_bass.md) | [Instruments A–Z](instrument_index.md)
