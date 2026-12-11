# Steel String Guitar — Legato

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](steel_string_independent_plucks.md) | [Next](../instrument_design/steel_string_waveguide.md) | [Instruments A–Z](instrument_index.md)

Compare how a plucked string and the [tenor saxophone](tenor_saxophone.md) respond to the same legato phrase. Import and save one of these instruments, then add it to the rack in Perform. Play two overlapping notes and repeat them with a short gap. The legato instruments use [Monophonic Legato](../instrument_design/midi_legato.md) to carry a phrase across overlapping notes.

Route the stereo output to Master.

## Steel-string guitar example

The supplied pair includes a [legato guitar](../../examples/instruments/Steel_String_Guitar_Legato.orch.instrument.json) and a [polyphonic guitar](steel_string_polyphonic.md).
The legato patch rounds its pitch slide to equal-tempered semitones.
Connected notes preserve the decaying string without another pluck; the phrase's
initial velocity sets its pluck strength. A gap starts a new pluck and reads the
current performance controls. The Slide setting is a smoothing half-time, so
larger intervals take longer to reach their final fret. The matching polyphonic
patch gives each note its own pluck for chords and manually timed strums.
Both guitars use the native Csound opcode `wgpluck2` with velocity-sensitive pluck position and adjustable damping.
Listen for individual frets as you slide between notes. The default Slide half-time is 0.12 seconds so intermediate
frets have more distinct dwell times. Reset an existing rack override to adopt
this default.

![Legato guitar with Slide half-time at 0.12 seconds](../../screenshots/supplied/steel_string_guitar_legato_controls.png)

<!-- pagebreak -->

Follow the [legato node](../instrument_design/midi_legato.md) into the pitch path. It lets one pluck ring while you move between frets.

![Legato guitar graph with one ringing string and a pitch slide](../../screenshots/supplied/steel_string_guitar_legato_graph.png)


<a id="compare-the-polyphonic-guitar"></a>

<a id="expressive-tenor-saxophone-example"></a>

Compare [separate plucks for chords](steel_string_polyphonic.md) with [connected saxophone phrases](tenor_saxophone.md).

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](steel_string_independent_plucks.md) | [Next](../instrument_design/steel_string_waveguide.md) | [Instruments A–Z](instrument_index.md)
