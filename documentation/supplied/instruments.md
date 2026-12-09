# Supplied Instruments

**Navigation:** [Up](supplied.md) | [Previous](supplied.md) | [Next](almost_dx7.md)

These instruments respond to MIDI notes. Import and save one, add it to a performance, then use a piano roll or sequencer on its assigned channel. Each guide gives the playing behavior and controls specific to that sound.

In **Perform**, select the patch in **Compact rack** and choose **Instrument controls**. To follow the signal paths shown in these guides, open the saved patch in **Instrument Design** and choose **Fit**. Zoom in to read individual ports.

## Instrument guides

<!-- manual-contents:start -->
- [Almost DX7](almost_dx7.md)
- [Real DX7](real_dx7.md)
- [Legato Guitar and Tenor Saxophone](legato_instruments.md)
- [Physical Steel-String Guitar](../instrument_design/steel_string_waveguide.md)
- [Ambient Techno Instruments](../instrument_design/ambient_techno.md)
- [HSB Mono](../instrument_design/hsb_mono.md)
- [Enough](enough.md)
- [Logan](logan.md)
- [Goa Trance FM Lead](../instrument_design/goa_trance_fm_lead.md)
- [Analog Drumkit](analog_drumkit.md)
- [Granular Synthesis](granular_synthesis.md)
<!-- manual-contents:end -->

For processors that receive audio from another instrument, see [Standard Effects](../performance/standard_effects.md).

## More instrument examples

### Sample Player

For a sampler, import the [Sample Player instrument](../../examples/instruments/Sample_Player.orch.instrument.json) and [assign samples in Perform](../performance/sample_player.md). Each rack instance has its own note map.

Open **Samples** and assign a recording to a key. Play that key, then try an unassigned one to hear the difference.

![Sample Player note assignments and preview controls](../../screenshots/perform-workspace-mix-samples.png)

The [Sample Player virtual opcode](../instrument_design/sample_player_node.md) sends both channels of the selected recording straight to Stereo Output.

![Sample Player node wired to the left and right outputs](../../screenshots/supplied/sample_player_graph.png)

### Minimoog Monophonic

Import and save [Minimoog Monophonic](../../examples/instruments/Minimoog_Monophonic.orch.instrument.json) in **Instrument Design** and add it to the rack. The instrument groups its 40 controls by oscillator, modulation, noise,
filter, envelopes and performance settings. Try a sustained bass note and change the filter cutoff between notes to hear how it softens the upper harmonics.

![Minimoog Monophonic oscillator, noise, filter and envelope groups](../../screenshots/supplied/minimoog_monophonic_controls.png)

The [legato node](../instrument_design/midi_legato.md) connects notes in a phrase. Follow the oscillators and noise source into the ladder filter, then the amplitude envelope and stereo output.

![Minimoog Monophonic oscillator bank feeding the filter and output](../../screenshots/supplied/minimoog_monophonic_graph.png)

**Navigation:** [Up](supplied.md) | [Previous](supplied.md) | [Next](almost_dx7.md)
