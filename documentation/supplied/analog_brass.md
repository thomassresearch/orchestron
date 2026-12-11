# EBM DW — Analog Brass

**Navigation:** [Up](categories/ensembles.md) | [Previous](categories/ensembles.md) | [Next](choir_drone.md) | [Instruments A–Z](instrument_index.md)

Play a strong chord around MIDI 43–79 for a brass-like opening burst. Try shorter notes for rhythmic accents and longer ones for a sustained section.

## Play the instrument

[Download EBM DW — Analog Brass](../../examples/instruments/analog_brass.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Set **Attack** and **Release** for the phrasing. **Tone** sets the underlying colour. Raise **Filter Envelope** for a brighter opening and shorten **Filter Decay** for a quicker fall. Add **Detune** for thickness and **Space** for a small room sound.

| Control | Range | Default |
| --- | --- | --- |
| Attack (s) | 0.001 to 0.5 | 0.02 |
| Release (s) | 0.02 to 1.5 | 0.25 |
| Tone (Hz) | 200 to 5000 | 1500 |
| Filter Envelope (Hz) | 0 to 7000 | 3200 |
| Filter Decay (s) | 0.05 to 1.5 | 0.3 |
| Detune (cents) | 0 to 14 | 4 |
| Space | 0 to 0.5 | 0.08 |

![EBM DW — Analog Brass controls in Perform](../../screenshots/supplied/analog_brass_controls.png)

<!-- pagebreak -->

## Instrument graph

Saw waves combine before a ladder filter. A separate envelope opens the filter at the start of each note. A short delay and reverb leave a quiet tail behind the chord.

![EBM DW — Analog Brass signal path in Instrument Design](../../screenshots/supplied/analog_brass_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/ensembles.md) | [Previous](categories/ensembles.md) | [Next](choir_drone.md) | [Instruments A–Z](instrument_index.md)
