# Standard Effects

**Navigation:** [Up](../supplied/supplied.md) | [Previous](../supplied/granular_synthesis.md) | [Next](../supplied/stereo_chorus.md)

Each supplied effect is a complete Continuous instrument with an editable graph. Import and save it in Instrument Design, then add it in Perform. For individual processing nodes, see [Native Csound Opcodes](../instrument_design/csound_opcodes.md) and [Orchestron Virtual Opcodes](../instrument_design/orchestron_nodes.md).

Use an insert for a single stereo path or a shared return for parallel processing. Effects with separate signal inputs need explicit routing. For example, [Ducker](../supplied/ducker.md) uses a kick to control a bass line, while the [Vocoder](../supplied/vocoder.md) uses speech to shape a carrier.

In **Mix**, select the effect and open **Instrument controls**. Adjust **Live** settings as you listen. For **Requires restart**, stop and restart the instruments. To explore a graph, open the effect in **Instrument Design** and choose **Fit**.

## Effect Guides

<!-- manual-contents:start -->
- [Stereo Chorus](../supplied/stereo_chorus.md)
- [Ducker](../supplied/ducker.md)
- [Compressor Effect](../supplied/compressor_effect.md)
- [Tube Overdrive](../instrument_design/tube_overdrive.md)
- [Stereo Delay](../instrument_design/stereo_delay.md)
- [Stereo Flanger](../instrument_design/stereo_flanger.md)
- [Autopanner](../instrument_design/autopanner.md)
- [Parametric Equalizer](../instrument_design/parametric_equalizer.md)
- [Stereo Widener](../supplied/stereo_widener.md)
- [Bit Crusher](../supplied/bit_crusher.md)
- [Harmonizer](../supplied/harmonizer.md)
- [Vocoder](../supplied/vocoder.md)
- [Granular Capture: Stutter, Freeze and Grains](../instrument_design/granular_capture.md)
- [Granular Clouds](../instrument_design/granular_clouds.md)
- [Stereo Moog Filter](../instrument_design/stereo_moog_filter.md)
- [Stereo Auto Wah Wah](../instrument_design/stereo_auto_wah_wah.md)
- [Trance Gate](../instrument_design/trance_gate.md)
<!-- manual-contents:end -->

<!-- pagebreak -->

## Inserts and Sends

An **insert** processes a strip's entire signal. Open **Mix → Routing**, click **＋ Add insert** on the strip or Master, and choose a saved continuous effect. The numbered list shows the order in which effects process the signal. Use the effect's own Mix control for dry/wet balance.

An **effect send** adds a parallel path to a separate effect instrument, called a **return**. Several instruments can share it, each with its own send level. See [Audio Mixer and Routing](audio_mixer_and_routing.md) for the routing controls.

## Add a Shared Send Effect

1. Stop the instruments before changing the rack or routing. In **Mix → Rack → Add instrument/effect**, select the saved effect. It appears as a continuous instrument with its own mixer strip.
2. Connect the effect's output to **Master**. Keep each source instrument's main output connected to Master as well, so its original signal remains audible.
3. In **Mix → Routing**, click the source’s stereo output jack, choose **Send**, and click the return’s stereo input.
4. On the source strip, adjust **Send → [effect name]** to control how much signal reaches the effect. New sends start at silence; try **−12 dB** initially. **Post-fader** follows the source's volume and balance; **Pre-fader** is independent of those controls. Repeat for other instruments that should share the effect.
5. Start the instruments, balance the send levels and the return's fader while listening, then **Save Performance**. Existing send levels remain adjustable during playback.

For a parallel return, use **wet-only** output where supported, so the original signal is not added twice. For example, set Stereo Flanger's **Mix to 1**. The supplied Stereo Delay includes dry audio, and Granular Capture passes dry audio while inactive; these are generally better used as inserts. Check the individual effect guide for routing and mix settings.

**Navigation:** [Up](../supplied/supplied.md) | [Previous](../supplied/granular_synthesis.md) | [Next](../supplied/stereo_chorus.md)
