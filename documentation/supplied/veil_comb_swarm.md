# Veil · Comb Swarm

**Navigation:** [Up](categories/pads.md) | [Previous](undertow_motion_pad.md) | [Next](categories/keys.md) | [Instruments A–Z](instrument_index.md)

Hold one low key to turn a breath of noise into a pitched drone. Six resonators emphasize different harmonics. The odd harmonics lean left and the even ones lean right.

## Play the instrument

[Download Veil · Comb Swarm](../../examples/instruments/Veil_Comb_Swarm.orch.instrument.json) and choose **Instrument Design → File → Import**. With the engine stopped, choose **Perform → Mix → Rack → Add instrument/effect → Drones → Veil · Comb Swarm**. Route Stereo Output to Master.

Hold **C2** (MIDI 36) for four seconds with **Feedback** at 0.55. Repeat at 0.99. Listen for narrow ringing tones emerging from the noise. The patch reduces the noise feeding the loops as feedback rises, so the second note can be quieter. Release the key to fade the drone out.

## Performance controls

All four controls respond while you hold a note. Try raising **Spread** slowly with **Feedback** near its maximum.

| Control | Range | Default | What to listen for |
| --- | --- | --- | --- |
| Overtones | 0 to 1 | 0.35 | Moves the noise bands from low harmonics towards a bright hiss. |
| Spread | 0 to 1 | 0.35 | Detunes the upper resonators by up to 40 cents in either direction. |
| Feedback | 0.55 to 0.99 | 0.72 | Higher values let the tuned loops ring longer. |
| Formant | 0 to 1 | 0.45 | Moves three broad peaks together to change the vowel colour. |

![Overtones, Spread, Feedback and Formant in the Perform rack](../../screenshots/supplied/veil_comb_swarm_controls.png)

<!-- pagebreak -->

## Instrument graph

Three single-layer `resonx` filters shape the noise. Six native Csound [wguide1 loops](../instrument_design/physical_modeling.md#tune-a-delay-loop) follow the first six harmonics of the key with a one-sample tuning correction. The two stereo mixes pass through soft saturation and separate banks of band-pass filters. MIDI velocity and the note envelope shape both outputs.

![Three noise filters feed six wguide1 nodes and a formant bank on each stereo channel](../../screenshots/supplied/veil_comb_swarm_graph.png)

Adapted from [NebulaePD veil.instr, bank 2 voice 5](https://github.com/uglifruit/nebulae-unbound/blob/a85d81723ec880683729ab8a6faa1b48da923c20/instr/veil.instr#L625-L665). Copyright (c) 2026 NebulaePD contributors. The export includes the MIT license.

**Navigation:** [Up](categories/pads.md) | [Previous](undertow_motion_pad.md) | [Next](categories/keys.md) | [Instruments A–Z](instrument_index.md)
