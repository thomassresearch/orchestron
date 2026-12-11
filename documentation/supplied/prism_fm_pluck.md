# Prism FM Pluck

**Navigation:** [Up](categories/plucks.md) | [Previous](furnace_techno_stab.md) | [Next](categories/drums.md) | [Instruments A–Z](instrument_index.md)

Play a broken chord around MIDI 48–84 for a glassy pluck with a clear pitch. Leave the final note held to hear its bright edge fade.

## Play the instrument

[Download Prism FM Pluck](../../examples/instruments/Prism_FM_Pluck.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Raise **Color** for a stronger strike. Hold a key to judge **Decay**, then tap and release it to judge **Release**. Shortening the latter leaves more room between quick notes.

| Control | Range | Default |
| --- | --- | --- |
| Color | 0.15 to 5 | 1.2 |
| Decay (s) | 0.08 to 1.8 | 0.35 |
| Release (s) | 0.03 to 1.2 | 0.15 |

![Prism FM Pluck controls in Perform](../../screenshots/supplied/prism_fm_pluck_controls.png)

<!-- pagebreak -->

## Instrument graph

A Csound `foscili` oscillator uses a 1:3 frequency relationship. The FM brightness falls after the attack. High- and low-pass filters shape the tone before it reaches the stereo output.

![Prism FM Pluck signal path in Instrument Design](../../screenshots/supplied/prism_fm_pluck_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/plucks.md) | [Previous](furnace_techno_stab.md) | [Next](categories/drums.md) | [Instruments A–Z](instrument_index.md)
