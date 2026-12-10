# Bleep

**Navigation:** [Up](categories/sound_fx.md) | [Previous](astral_laser_zaps.md) | [Next](chakra_vowel_talker.md) | [Instruments A–Z](instrument_index.md)

Use a single sustained note for a narrow electronic whistle that moves from side to side. Alternate held notes with short taps in the same register.

## Play the instrument

[Download Bleep](../../examples/instruments/Bleep.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Listen on headphones. For a slower movement, clone the patch and reduce the rate of the oscillator connected to the pan position. Keep the pitch oscillator unchanged.

## Instrument graph

The amplitude envelope shapes a Csound `vco2` oscillator. The resonant filter `resonx` picks out a narrow band. A separate low-frequency oscillator moves `pan2` between the two outputs.

![Bleep signal path in Instrument Design](../../screenshots/supplied/bleep_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/sound_fx.md) | [Previous](astral_laser_zaps.md) | [Next](chakra_vowel_talker.md) | [Instruments A–Z](instrument_index.md)
