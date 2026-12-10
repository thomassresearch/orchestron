# E-Guitar — Warm Electric

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](categories/guitars_winds.md) | [Next](steel_string_independent_plucks.md) | [Instruments A–Z](instrument_index.md)

Play picked lines from E2 to B5. A short key press still leaves the string ringing. Hold a note beyond half a second to bring in the delayed vibrato, then release it to let the vibrato fade.

## Play the instrument

[Download E-Guitar — Warm Electric](../../examples/instruments/E-Guitar_Warm_Electric.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**. Start with the strip level low. This export has five times the final signal gain of the alternate export below.

## Performance controls

Set **Pick strength** for the contact sound. Use **Pickup colour** and **Tone** for brightness, then add **Amp drive**. **String decay** sets the overall ring and **Decay at B4** shortens higher notes. Try **Palm mute** and **Tail length** on repeated picks. Balance **Stereo width** and **Output** last. If chords overload playback, shorten the decay and use fewer simultaneous notes.

| Control | Range | Default |
| --- | --- | --- |
| Pickup colour | 0.08 to 0.42 | 0.28 |
| Tone (Hz) | 700 to 5000 | 4200 |
| Amp drive (dB) | 0 to 18 | 0 |
| String decay | 1 to 12 | 9 |
| Palm mute | 0 to 1 | 0 |
| Stereo width | 0 to 0.6 | 0.36 |
| Tail length | 0.04 to 0.8 | 0.16 |
| Output (dB) | -18 to 0 | -6 |
| Pick strength | 0 to 2 | 1 |
| Decay at B4 (factor) | 0.25 to 1 | 0.5 |

![E-Guitar — Warm Electric controls in Perform](../../screenshots/supplied/e_guitar_warm_electric_controls.png)

<!-- pagebreak -->

## Instrument graph

A bank of oscillators builds the string’s partials. A short noise burst supplies pick contact. Each pitch has its own decay, followed by filtering, drive and a short stereo delay. The final gain formula differs between the two exports.

![E-Guitar — Warm Electric signal path in Instrument Design](../../screenshots/supplied/e_guitar_warm_electric_graph.png)

See the [oscillator nodes](../instrument_design/supported_opcodes.md#oscillator) in the Opcode and Building Block Reference.

<!-- pagebreak -->

## Alternate export

[Download E_Guitar](../../examples/instruments/E_Guitar.orch.instrument.json). Both files use the same library name. Choose a different name during import to keep both versions.

This version has a lower output level. The controls and wiring match, but the final mix omits the fivefold gain before the panner. Level-match the two rack strips before comparing tone.

![E-Guitar — Warm Electric controls in the alternate export](../../screenshots/supplied/e_guitar_controls.png)

Follow the final signal into the panner to compare the output gain formulas.

![E-Guitar — Warm Electric alternate export graph](../../screenshots/supplied/e_guitar_graph.png)

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](categories/guitars_winds.md) | [Next](steel_string_independent_plucks.md) | [Instruments A–Z](instrument_index.md)
