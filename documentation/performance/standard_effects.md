# Standard Effects

**Navigation:** [Up](../supplied/supplied.md) | [Previous](../supplied/basic_adsr_midi_instrument.md) | [Next](../supplied/effect_index.md)

Each supplied effect is a complete Continuous instrument with an editable graph. Import and save it in Instrument Design, then add it in Perform. For individual processing nodes, see [Native Csound Opcodes](../instrument_design/csound_opcodes.md) and [Orchestron Virtual Opcodes](../instrument_design/orchestron_nodes.md).

Use an insert such as [Cure Guitar FX](../supplied/cure_guitar_fx.md) for a single stereo path or share [Reverb Effect](../supplied/reverb_effect.md) across several strips with sends. Effects with separate signal inputs need explicit routing. For example, [Ducker](../supplied/ducker.md) uses a kick to control a bass line, while the [Vocoder](../supplied/vocoder.md) uses speech to shape a carrier.

In **Mix**, select the effect and open **Instrument controls**. Adjust **Live** settings as you listen. For **Requires restart**, stop and restart the instruments. To explore a graph, open the effect in **Instrument Design** and choose **Fit**.

<a id="effect-guides"></a>

## Browse by category

Choose what to change in the sound or use the alphabetical index to find an effect.

<!-- manual-contents:start -->
- [Effects A–Z](../supplied/effect_index.md)
- [Dynamics and Level](../supplied/categories/dynamics_level.md)
- [Filters and Equalization](../supplied/categories/filters_eq.md)
- [Distortion and Saturation](../supplied/categories/drive.md)
- [Delay and Reverb](../supplied/categories/delay_reverb.md)
- [Modulation and Movement](../supplied/categories/movement.md)
- [Stereo and Spatial Processing](../supplied/categories/spatial.md)
- [Pitch and Vocal Processing](../supplied/categories/pitch_voice.md)
- [Granular Processing](../supplied/categories/granular_fx.md)
- [Multi-Effects](../supplied/categories/multi_fx.md)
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

**Navigation:** [Up](../supplied/supplied.md) | [Previous](../supplied/basic_adsr_midi_instrument.md) | [Next](../supplied/effect_index.md)
