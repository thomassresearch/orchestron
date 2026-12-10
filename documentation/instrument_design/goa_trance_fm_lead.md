# Goa Trance FM Lead

**Navigation:** [Up](../supplied/categories/leads.md) | [Previous](../supplied/goa_ray_lead.md) | [Next](hsb_mono.md) | [Instruments A–Z](../supplied/instrument_index.md)

<a id="goa-trance-fm-lead-pitch-dependent-filter-guards"></a>

<a id="exact-stability-boundary"></a>

<a id="portable-graph-representation"></a>

<a id="reproduction-and-validation"></a>

Import the [Goa Trance FM Lead instrument](../../examples/instruments/Goa_Trance_FM_Lead.orch.instrument.json), save it in Instrument Design, then add it to Perform. Assign a MIDI channel and route its output through the mixer to Master. Use a piano roll or melodic track on that channel to play it.

## Play and shape the sound

The instrument combines cross-FM synthesis with two resonant high-pass filters. Start with its default performance settings and a modest mixer level. Play a short repeating note. Adjust **Modulation Index** and **Modulation Index 2** to hear each side of the cross-modulation, then change **Ratio** to alter their pitch relationship. **HP cutoff** and **Reson** shape the high-pass filters. Save Performance to keep the settings for that rack instance.

![Goa Trance FM Lead modulation, filter and ratio controls](../../screenshots/supplied/goa_trance_fm_lead_controls.png)

The filters track pitch and velocity differently in the two channels. Resonance is limited automatically at settings that would otherwise make a filter unstable. The requested control value is retained, but effective resonance can stop increasing as you move higher in the register. The guard is evaluated for each new note.

Resonant gain can still exceed full scale. Leave mixer headroom, especially for high notes or chords. The guard prevents the known filter runaway; it does not act as an output limiter.

<!-- pagebreak -->

## Edit the instrument

Clone the patch before experimenting with the filters. Start at a low mixer level and compare a bass note with a high lead note.

Follow the two modulation paths into the filters. Each channel has its own cutoff response, so listen in stereo while changing **Ratio**.

![Cross-modulation and separate filter paths in Goa Trance FM Lead](../../screenshots/supplied/goa_trance_fm_lead_graph.png)

**Navigation:** [Up](../supplied/categories/leads.md) | [Previous](../supplied/goa_ray_lead.md) | [Next](hsb_mono.md) | [Instruments A–Z](../supplied/instrument_index.md)
