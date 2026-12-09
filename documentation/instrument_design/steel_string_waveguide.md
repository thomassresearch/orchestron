# Physical Steel-String Guitar

**Navigation:** [Up](../supplied/instruments.md) | [Previous](../supplied/legato_instruments.md) | [Next](ambient_techno.md)

**Steel String Guitar — Physical Model** is a polyphonic Melody instrument.
Each note has its own pluck and string state. Overlapping notes and manually timed
strums ring independently. The two existing steel-string guitars remain available.

Import `Steel_String_Guitar_Physical_Model.orch.instrument.json` from the
[native instrument download](../../examples/instruments/Steel_String_Guitar_Physical_Model.orch.instrument.json),
add it to Perform, and route its Stereo Output to Master. The output is centered
and dry. Play E2–E6 for the intended register; use note lengths to control damping.
There is no legato, sample playback, convolution, reverb, or pitch-transposition stage.

For the underlying virtual opcodes, see [Waveguide String and Instance Noise](waveguide_string.md). The Physical Model uses `waveguide_string`. Independent Plucks adds `instance_noise` for separate noise and seed sequences.

## Playing controls

For a duet, import [Steel String Guitar — Independent Plucks](../../examples/instruments/Steel_String_Guitar_Independent_Plucks.orch.instrument.json) or the complete [Sunlit Strings performance](../../examples/performances/Sunlit_Strings_Independent_Plucks.orch.json). Each rack assignment generates its own pick noise and a new string seed on every note. The same notes played from an engine restart reproduce the same attacks. With **Parallel playback** enabled, the two guitars can use separate workers while sharing the reverb.

These are [per-instance performance settings](../performance/performance_controllers.md).
Changes apply to new notes; held notes retain their settings.

| Control | Range | Default | Effect |
| --- | --- | --- | --- |
| Finger → Plectrum | 0–1 | 0.35 | Sharper contact and more attack brightness toward Plectrum. |
| Brightness | 0–1 | 0.55 | Contact softness and high-frequency retention inside the string. |
| Body resonance | 0–1 | 0.45 | Amount of fixed wooden-body resonances. |
| String sustain | 1–8×, logarithmic | 3 | Nominal string decay multiplier. |
| Release | 0.05–0.8 s, logarithmic | 0.18 s | Damping and final body fade after note-off. |
| Pluck position | 0.08–0.35 | 0.18 | Contact location as a fraction of string length. |
| Palm mute | 0–1 | 0 | Shorter, darker decay. |
| Natural variation | 0–1 | 0.2 | Small changes to contact, position and energy. |

Velocity changes excitation energy, contact duration and brightness. Natural
variation does not move note timing or wobble pitch. Chords and strums use the
individual note timing you author.

## Editable synthesis

The editable graph separates the pluck, string model, body resonance and output shaping. Clone the instrument before changing these blocks to keep the supplied sound available. The dry model leaves room for your own reverb or other mixer effects.

<a id="string-interface"></a>

## Graph and controls

![Editable physical guitar graph](../../screenshots/steel_string_waveguide_revision.png)

![Eight performance controls](../../screenshots/steel_string_waveguide_controls.jpg)

## Listen in context

Play the guitar dry first, then add a little room reverb and try overlapping notes. Compare the attack and decay against the other instruments in your arrangement.

## References

- [Csound mode](https://csound.com/docs/manual/mode.html): body resonators and Q.
- [Csound deltap3](https://csound.com/docs/manual/deltap3.html): fractional delay taps.
- [Csound setksmps](https://csound.com/docs/manual/setksmps.html): local sample processing.

**Navigation:** [Up](../supplied/instruments.md) | [Previous](../supplied/legato_instruments.md) | [Next](ambient_techno.md)
