# Mycelium Stepped Bubbles

**Navigation:** [Up](categories/sound_fx.md) | [Previous](event_horizon_riser.md) | [Next](orbit_fm_bleeps.md) | [Instruments A–Z](instrument_index.md)

Hold one note to create a bubbling sequence of pitch and tone changes. Use a second, higher note to layer a different colour over the pattern.

## Play the instrument

[Download Mycelium Stepped Bubbles](../../examples/instruments/Mycelium_Stepped_Bubbles.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Set **Steps** for the speed in cycles per second. Turn **Mutation** down for a more restrained pattern, then increase it to hear the jumps. Lower **Space** to make individual steps clearer.

| Control | Range | Default |
| --- | --- | --- |
| Steps (Hz) | 2 to 24 | 7 |
| Mutation | 0 to 1 | 0.55 |
| Space | 0 to 1 | 0.5 |

![Mycelium Stepped Bubbles controls in Perform](../../screenshots/supplied/mycelium_stepped_bubbles_controls.png)

<!-- pagebreak -->

## Instrument graph

Two free-running slow oscillators create a repeating stepped pattern. They move pitch and filter cutoff around an FM source. The stereo echoes and reverb soften the edges of each step.

![Mycelium Stepped Bubbles signal path in Instrument Design](../../screenshots/supplied/mycelium_stepped_bubbles_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/sound_fx.md) | [Previous](event_horizon_riser.md) | [Next](orbit_fm_bleeps.md) | [Instruments A–Z](instrument_index.md)
