# EBM DW — Sequencer Bass

**Navigation:** [Up](categories/bass.md) | [Previous](fm_bass.md) | [Next](psy_rotor_bass.md) | [Instruments A–Z](instrument_index.md)

Enter a sixteenth-note pattern in Perform and assign it to this bass. The instrument follows your notes. Try MIDI 28–60 and vary the velocity of every fourth step.

## Play the instrument

[Download EBM DW — Sequencer Bass](../../examples/instruments/sequencer_bass.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Increase **Accent** to make strong steps brighter. Adjust **Tone** and **Resonance** to focus the peak, then shorten **Decay** for quick steps. **Attack** and **Release** control the gaps. Add **Drive** for edge.

| Control | Range | Default |
| --- | --- | --- |
| Attack (s) | 0.001 to 0.5 | 0.003 |
| Release (s) | 0.02 to 1.5 | 0.06 |
| Tone (Hz) | 120 to 3500 | 650 |
| Resonance | 0 to 0.75 | 0.2 |
| Decay (s) | 0.03 to 0.4 | 0.11 |
| Accent | 0 to 1 | 0.65 |
| Drive | 1 to 6 | 1.3 |

![EBM DW — Sequencer Bass controls in Perform](../../screenshots/supplied/sequencer_bass_controls.png)

<!-- pagebreak -->

## Instrument graph

Pulse and saw waves combine before a ladder filter. Velocity changes the sweep on each note. A short envelope and saturation give the dry output its rhythmic definition.

![EBM DW — Sequencer Bass signal path in Instrument Design](../../screenshots/supplied/sequencer_bass_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/bass.md) | [Previous](fm_bass.md) | [Next](psy_rotor_bass.md) | [Instruments A–Z](instrument_index.md)
