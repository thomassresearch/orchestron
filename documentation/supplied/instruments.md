# Supplied Instruments

**Navigation:** [Up](supplied.md) | [Previous](supplied.md) | [Next](almost_dx7.md)

These instruments respond to MIDI notes. Import and save one, add it to a performance, then use a piano roll or sequencer on its assigned channel. Each guide gives the playing behavior and controls specific to that sound.

## Instrument guides

<!-- manual-contents:start -->
- [Almost DX7](almost_dx7.md)
- [Real DX7](real_dx7.md)
- [Legato Guitar and Tenor Saxophone](legato_instruments.md)
- [Physical Steel-String Guitar](../instrument_design/steel_string_waveguide.md)
- [Ambient Techno Instruments](../instrument_design/ambient_techno.md)
- [HSB Mono](../instrument_design/hsb_mono.md)
- [Enough and Logan](../instrument_design/enough_and_logan.md)
- [Goa Trance FM Lead](../instrument_design/goa_trance_fm_lead.md)
<!-- manual-contents:end -->

For processors that receive audio from another instrument, see [Standard Effects](../performance/standard_effects.md).

## More instrument examples

For a sampler, import the [Sample Player instrument](../../examples/instruments/Sample_Player.orch.instrument.json) and [assign samples in Perform](../performance/sample_player.md). Each rack instance has its own note map.

### Analog Drumkit

The [Analog Drumkit](../../examples/instruments/Analog_Drumkit.orch.instrument.json) can be played on its assigned MIDI channel in Perform. Route Stereo Output to Master. The kit has shared
**BD snappiness** for notes 35/36, shared **Hi-hat tuning** for 42/46, and **Snare
tuning** for 38. Each defaults to **1**, preserving the original sound. Side stick
37, clap 39, electric snare 40, toms 41/43/45/47/48/50, crash 49, ride 51 and
tambourine 54 each have one individual characteristic control. New notes adopt changes.

![Analog Drumkit with its preserved controls and snappiness, tuning, decay and brightness controls](../../screenshots/analog_drumkit_breakbeat_controls.png)

![Lower controls including individual tom tuning and tambourine decay](../../screenshots/analog_drumkit_breakbeat_controls_lower.png)

### Granular Synthesis

[Download Granular Synthesis](../../examples/instruments/Granular_Synthesis.orch.instrument.json). The instrument uses two instances of the native Csound opcode `grain3` to create overlapping streams of grains. Its 30 settings cover harmonic source shaping, grain
windows, density and duration, pitch and phase scatter, random distributions,
internal motion, filters, ADSR and stereo width. Pan and level use the rack mixer.
The controls are grouped into Source, Grains, Pitch, Grain Position, Motion,
Stereo, Filter and Envelope. Settings apply to new notes; held notes continue their initialized internal modulation.
Import its native bundle in Instrument Design, then add it to a performance to explore the grouped controls.

![Granular Synthesis controller groups](../../screenshots/granular_controller_groups.png)

[Minimoog Monophonic](../../examples/instruments/Minimoog_Monophonic.orch.instrument.json) also groups its 40 controls by oscillator, modulation, noise,
filter, envelopes and performance settings. [Ambient Wavetable Cloud](../../examples/instruments/Ambient_Wavetable_Cloud.orch.instrument.json) groups its
14 controls into Wavetable, Motion, Stereo, Envelope and Output & MIDI.

**Navigation:** [Up](supplied.md) | [Previous](supplied.md) | [Next](almost_dx7.md)
