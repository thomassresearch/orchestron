# Stereo Highpass Filter

**Navigation:** [Up](categories/filters_eq.md) | [Previous](../instrument_design/parametric_equalizer.md) | [Next](../instrument_design/stereo_moog_filter.md) | [Effects A–Z](effect_index.md)

Use this Continuous stereo insert to clear low frequencies from a pad, guitar or effects return. Put it on the part that competes with the bass and kick. Leave the bass and drum strips unfiltered.

1. If the filter is missing from your library, [download Stereo Highpass Filter](../../examples/instruments/Stereo_Highpass_Filter.orch.instrument.json) and choose **Instrument Design → File → Import**.
2. Stop the instruments. In **Perform → Mix → Routing**, choose **＋ Add insert → Stereo Highpass Filter** on the pad strip. The insert returns the fully filtered stereo signal to the strip. It needs no MIDI notes or separate dry route.
3. Play the pad with the bass and drums. In **Mix → Mixer**, select the pad and open **Instrument controls**. Raise **Cutoff** until the chord starts to lose body, then lower it slightly. Compare with **Bypass** while the whole mix plays.

## Live controls

| Control | Range | Default |
| --- | --- | --- |
| Cutoff (Hz) | 20–2,000 Hz, logarithmic | 120 Hz |
| 24 dB/oct | Off for 12 dB/oct, On for 24 dB/oct | Off |

<p align="center">
  <img src="../../screenshots/supplied/stereo_highpass_filter_controls.png" alt="Stereo Highpass Filter inserted on Ambient Wavetable Cloud with Cutoff at 120 Hz and 24 dB/oct off" width="390" />
</p>

Both controls follow your movements during playback. Each insert has its own settings. Use [MIDI CC assignments](../performance/performance_controllers.md#receive-midi-cc-in-a-performance) to automate either control.

<!-- pagebreak -->

## Choosing the slope

If the pad still masks the kick, turn on **24 dB/oct** before raising the cutoff further. At 120 Hz, the gentler slope reduces a 60 Hz tone by 12.3 dB and the steeper slope by 24.6 dB. Both change the level at 500 Hz by less than 0.03 dB.

![Measured response at a 120 Hz cutoff, with the steeper slope removing twice as many decibels at 60 Hz](../../screenshots/supplied/stereo_highpass_filter_response.png)

## Instrument Design graph

Left and right stay separate from **Stereo Input** to **Stereo Output**. Each channel passes through one or two Csound [zdf_2pole high-pass stages](../instrument_design/filters_and_equalization.md#zdf-filters). The Csound `ntrpol` nodes crossfade between the two slopes.

![The two high-pass paths share a cutoff and a slope switch but keep separate left and right audio outputs](../../screenshots/supplied/stereo_highpass_filter_graph.png)

The two Orchestron [performance controllers](../instrument_design/performance_controls.md) drive both channels together. Csound’s `linseg` and `portk` nodes apply the saved settings at startup and smooth later adjustments.

**Navigation:** [Up](categories/filters_eq.md) | [Previous](../instrument_design/parametric_equalizer.md) | [Next](../instrument_design/stereo_moog_filter.md) | [Effects A–Z](effect_index.md)
