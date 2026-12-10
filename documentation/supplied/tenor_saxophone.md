# Tenor Saxophone — Expressive Legato

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](lake_bamboo_flute.md) | [Next](categories/ensembles.md) | [Instruments A–Z](instrument_index.md)

Import and save this instrument in Instrument Design, then add it to the rack. Play overlapping notes to sustain one breath. Compare the same phrase on the [legato guitar](legato_instruments.md).

[Tenor Saxophone — Expressive Legato](../../examples/instruments/Tenor_Saxophone_Expressive_Legato.orch.instrument.json)
uses one continuous STK reed model with velocity-sensitive breath, reed response,
filtering and loudness. Play concert A♭2–E5 (MIDI 44–76); there is no automatic
tenor transposition. Route **Stereo Output → Master** in Perform.

The reed sound has extra body around 850 Hz and presence around 2,400 Hz. Try playing the same phrase softly and then with stronger attacks to hear how the upper harmonics change.

Velocities 1–95 cover normal playing, 96–114 progressively add growl, and 115–127
blend in a sustained overblown octave squeal. Hard connected notes can provoke
the squeal; softer notes and held-note fallback restore their own velocity.
Gaps restart a 10–35 ms tongue contour followed by 80 ms settling; release is
100 ms. Tone, Growl, Squeal and Vibrato are 0–1 performance controls, with defaults
0.5, 0.35, 0.65 and 0.2. Zero Growl/Squeal disables its added effect. Knob changes
apply at the next phrase, while note velocity remains live throughout legato.

Wide leaps can change the tone of the reed. The [Csound STK plugin](../instrument_design/stk_instruments.md) and its
rawwave data are required and included in Orchestron's Docker image. The [example guide](../../examples/instruments/tenor_saxophone/README.md) includes import instructions, control translations and WAV previews.

![Expressive tenor saxophone tone, growl, squeal and vibrato controls](../../screenshots/supplied/tenor_saxophone_expressive_legato_controls.png)

<!-- pagebreak -->

## Instrument graph

Follow the breath and pitch paths into the reed model. The filters shape its tone, while a second pitch path adds the overblown octave at high velocities.

![Tenor saxophone reed model, expression and octave paths](../../screenshots/supplied/tenor_saxophone_expressive_legato_graph.png)

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](lake_bamboo_flute.md) | [Next](categories/ensembles.md) | [Instruments A–Z](instrument_index.md)
