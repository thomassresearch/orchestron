# Stereo Chorus

**Navigation:** [Up](categories/movement.md) | [Previous](categories/movement.md) | [Next](../instrument_design/stereo_flanger.md) | [Effects A–Z](effect_index.md)

[Download Stereo Chorus](../../examples/instruments/Stereo_Chorus.orch.instrument.json)
and import it in **Instrument Design**. Save it, then stop the instruments and open **Perform → Mix → Routing**. Add **Stereo Chorus** as an insert on the source strip.

Play a sustained chord and increase **Amount** gradually. Listen for the sound to thicken as the delayed voices move against the original. **Amount** ranges from `0.001` to `0.1` seconds (default `0.02`); **LFO Frequency Multiplier** ranges from `0.1` to `10` (default `1`). Higher Amount increases modulation depth and wet delay. Check each control's **Live** or **Requires restart** label.

![Stereo Chorus modulation speed and depth](../../screenshots/supplied/stereo_chorus_controls.png)

Update older copies before using large Amount values, then restart the rack.

<!-- pagebreak -->

## Instrument graph

A slow oscillator varies the time of the short delays. Each channel mixes the moving copies with its original signal. Raise **LFO Frequency Multiplier** to hear the movement speed up.

![Chorus modulation and parallel delay paths](../../screenshots/supplied/stereo_chorus_graph.png)

**Navigation:** [Up](categories/movement.md) | [Previous](categories/movement.md) | [Next](../instrument_design/stereo_flanger.md) | [Effects A–Z](effect_index.md)
