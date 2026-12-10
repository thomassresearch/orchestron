# Chakra Vowel Talker

**Navigation:** [Up](categories/sound_fx.md) | [Previous](bleep.md) | [Next](noise_metal_fx.md) | [Instruments A–Z](instrument_index.md)

Play short phrases around MIDI 43–76 for a synthetic talking sound. Hold the last pitch to hear the vowel change without moving to another note.

## Play the instrument

[Download Chakra Vowel Talker](../../examples/instruments/Chakra_Vowel_Talker.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Set **Space** low while adjusting **Vowel**. Increase **Talk** for faster syllables, then bring back **Space** for a dotted rhythm behind the phrase.

| Control | Range | Default |
| --- | --- | --- |
| Vowel | 0 to 1 | 0.35 |
| Talk (Hz) | 1 to 14 | 4.7 |
| Space | 0 to 1 | 0.42 |

![Chakra Vowel Talker controls in Perform](../../screenshots/supplied/chakra_vowel_talker_controls.png)

<!-- pagebreak -->

## Instrument graph

Two moving band-pass filters select vowel-like bands from a pulse wave. Some of the original pitch stays underneath. Filtered delay taps and a short reverb extend the stereo sound.

![Chakra Vowel Talker signal path in Instrument Design](../../screenshots/supplied/chakra_vowel_talker_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/sound_fx.md) | [Previous](bleep.md) | [Next](noise_metal_fx.md) | [Instruments A–Z](instrument_index.md)
