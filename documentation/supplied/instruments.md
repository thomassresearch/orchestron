# Supplied Instruments

**Navigation:** [Up](supplied.md) | [Previous](supplied.md) | [Next](../instrument_design/steel_string_waveguide.md)

These instruments respond to MIDI notes. Import and save one, add it to a performance, then use a piano roll or sequencer on its assigned channel. Each guide gives the playing behavior and controls specific to that sound.

## Instrument guides

<!-- manual-contents:start -->
- [Physical Steel-String Guitar](../instrument_design/steel_string_waveguide.md)
- [Ambient Techno Instruments](../instrument_design/ambient_techno.md)
- [HSB Mono](../instrument_design/hsb_mono.md)
- [Enough and Logan](../instrument_design/enough_and_logan.md)
- [Goa Trance FM Lead](../instrument_design/goa_trance_fm_lead.md)
<!-- manual-contents:end -->

For processors that receive audio from another instrument, see [Standard Effects](../performance/standard_effects.md).

## More instrument examples

[Almost DX7](../instrument_design/fm6_voice.md) is a dry six-operator FM instrument with 32 starter sounds and an integer preset selector. Presets 13–20 add sub, rubber, fingered, picked, fretless, slap, hollow and growling basses. Presets 25–32 range from sustained wind to metallic strikes and sci-fi signals. Its FM6 editor provides eight algorithms, per-operator ADSRs and operator-6 feedback.

[Real DX7](../instrument_design/dx7_voice.md) starts with the velocity-sensitive Tine Keys electric piano. Use its DX7 editor to choose a preset, edit a six-operator voice or import a Yamaha SysEx program.

The [Analog Drumkit](../../examples/instruments/Analog_Drumkit.orch.instrument.json) has shared
**BD snappiness** for notes 35/36, shared **Hi-hat tuning** for 42/46, and **Snare
tuning** for 38. Each defaults to **1**, preserving the original sound. Side stick
37, clap 39, electric snare 40, toms 41/43/45/47/48/50, crash 49, ride 51 and
tambourine 54 each have one individual characteristic control. New notes adopt changes.

![Analog Drumkit with its preserved controls and snappiness, tuning, decay and brightness controls](../../screenshots/analog_drumkit_breakbeat_controls.png)

![Lower controls including individual tom tuning and tambourine decay](../../screenshots/analog_drumkit_breakbeat_controls_lower.png)

### Granular Synthesis

[Download Granular Synthesis](../../examples/instruments/Granular_Synthesis.orch.instrument.json). This instrument
exposes 30 settings for its two `grain3` streams: harmonic source shaping, grain
windows, density and duration, pitch and phase scatter, random distributions,
internal motion, filters, ADSR and stereo width. Pan and level use the rack mixer.
The controls are grouped into Source, Grains, Pitch, Grain Position, Motion,
Stereo, Filter and Envelope. Settings apply to new notes; held notes continue their initialized internal modulation.
Import its native bundle in Instrument Design, then add it to a performance to explore the grouped controls.

![Granular Synthesis controller groups](../../screenshots/granular_controller_groups.png)

[Minimoog Monophonic](../../examples/instruments/Minimoog_Monophonic.orch.instrument.json) also groups its 40 controls by oscillator, modulation, noise,
filter, envelopes and performance settings. [Ambient Wavetable Cloud](../../examples/instruments/Ambient_Wavetable_Cloud.orch.instrument.json) groups its
14 controls into Wavetable, Motion, Stereo, Envelope and Output & MIDI.

**Navigation:** [Up](supplied.md) | [Previous](supplied.md) | [Next](../instrument_design/steel_string_waveguide.md)
