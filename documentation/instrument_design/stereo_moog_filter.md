# Stereo Moog Filter

**Navigation:** [Up](../supplied/categories/filters_eq.md) | [Previous](../supplied/stereo_highpass_filter.md) | [Next](stereo_auto_wah_wah.md) | [Effects A–Z](../supplied/effect_index.md)

**Stereo Moog Filter** is a Continuous stereo resonant low-pass effect. Import and
save the [native instrument](../../examples/instruments/Stereo_Moog_Filter.orch.instrument.json),
then add it as an instrument-strip or Master insert. Its grouped Stereo Input and
Stereo Output preserve separate left and right audio; both channels share the
same cutoff and resonance settings. No MIDI notes are required.

Each input passes through a smooth `tanh` limiter before filtering. Quiet signals
change very little. Loud chords saturate gradually as the limited signal approaches
±1. For a cleaner sound, reduce the level at the source. The strip fader comes
after the insert, so it cannot change how hard the filter is driven.

## Performance settings

| Setting | Range | Default |
| --- | --- | --- |
| Cutoff (Hz) | 20–20,000, logarithmic | 1,000 |
| Resonance | 0–1, linear | 0.3 |
| MIDI Control Channel | 1–16, rounded | 16 |

These settings belong to each rack instance. Controls marked **Live** respond during playback; restart the rack for settings marked **Requires restart**. The effect is fully processed, with no additional output gain, dry/wet
blend or smoothing. Use the mixer strip for output level. Resonance near 1 can
self-oscillate, so leave headroom.

<!-- pagebreak -->

![Stereo Moog Filter cutoff, resonance and control channel](../../screenshots/supplied/stereo_moog_filter_controls.png)

## MIDI control

| Controller | Effective value |
| --- | --- |
| CC20 | Cutoff × CC20 / 127 |
| CC21 | Resonance × CC21 / 127 |

The factors are bounded to 0–1. A value of 127 uses the full performance setting,
64 uses approximately 50.39%, and 0 produces an exact zero factor. The cutoff
knob's logarithmic scale does not change the linear MIDI multiplier. For example,
Cutoff 4,000 Hz and CC20 64 produce about 2,015.75 Hz.

MIDI changes take effect at the next engine control block for both channels
together. A cutoff of zero blocks new input, while the filter's existing state
continues to decay nonlinearly; it is not an instant output mute. Raising CC20
reopens the filter.

Starting the instrument initializes CC20 and CC21 to maximum, so the performance
settings work immediately without a MIDI controller. Later MIDI values replace
that initialization. In Controller Sequencers select the effect's MIDI channel,
use CC20 or CC21, and set **Reset Value 127** to return to the selected performance
setting when the lane stops. Empty steps hold the preceding value.

**Shared channel behavior:** MIDI state is shared by channel and CC, including
startup initialization. Instances on the same channel respond together; starting
one resets these two CCs for other receivers. Channel 16/CC20–21 also overlap
Granular Capture's default Stutter and Freeze switches. Assign different MIDI
Control Channels when using the effects independently.

<!-- pagebreak -->

## Graph and exports

Two native [moogvcf](https://csound.com/docs/manual/moogvcf.html) nodes process the
audio channels. Two [ctrl7](https://csound.com/docs/manual/ctrl7.html) nodes supply
normalized live factors, and two [initc7](https://csound.com/docs/manual/initc7.html)
nodes set their starting values. Each channel responds to the same two MIDI controls.

![Stereo Moog Filter graph in Instrument Design](../../screenshots/stereo_moog_filter_graph.png)

Native instrument and performance exports preserve the graph and instance
settings. MIDI and SCORE exports include the starting controller values and automation. Their timing can differ by one control block.

Open the imported instrument in Instrument Design to inspect its two filter paths.

**Navigation:** [Up](../supplied/categories/filters_eq.md) | [Previous](../supplied/stereo_highpass_filter.md) | [Next](stereo_auto_wah_wah.md) | [Effects A–Z](../supplied/effect_index.md)
