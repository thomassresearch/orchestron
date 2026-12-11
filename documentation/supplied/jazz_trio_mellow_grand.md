# Jazz Trio — Mellow Grand

**Navigation:** [Up](categories/keys.md) | [Previous](fm_organ.md) | [Next](piano_prepiano.md) | [Instruments A–Z](instrument_index.md)

Use this sampled grand for jazz chords in the middle register. Play the same voicing softly and firmly to hear the recorded attack change.

## Play the instrument

[Download Jazz Trio — Mellow Grand](../../examples/instruments/Jazz_Trio_Mellow_Grand.orch.instrument.zip) and import the complete ZIP, including its assets, in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Leave room for a bass player by omitting low roots. Try a dry passage first, then add a little [Reverb Effect](reverb_effect.md) on a send if the piano feels too close.

## Instrument graph

Csound’s `sfload` opens the included GeneralUser GS SoundFont by S. Christian Collins. `sfinstr3` selects the piano sound by note and velocity. A damped envelope and gentle low-pass filter soften the tail.

![Jazz Trio — Mellow Grand signal path in Instrument Design](../../screenshots/supplied/jazz_trio_mellow_grand_graph.png)

See the [SoundFont nodes](../instrument_design/supported_opcodes.md#soundfont) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/keys.md) | [Previous](fm_organ.md) | [Next](piano_prepiano.md) | [Instruments A–Z](instrument_index.md)
