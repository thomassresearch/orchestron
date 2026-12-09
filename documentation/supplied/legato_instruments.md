# Legato Guitar and Tenor Saxophone

**Navigation:** [Up](instruments.md) | [Previous](real_dx7.md) | [Next](../instrument_design/steel_string_waveguide.md)

Import and save one of these instruments, then add it to the rack in Perform. Play two overlapping notes and repeat them with a short gap. The legato instruments use [Monophonic Legato](../instrument_design/midi_legato.md) to carry a phrase across overlapping notes.

## Steel-string guitar example

The supplied pair includes a [legato guitar](../../examples/instruments/Steel_String_Guitar_Legato.orch.instrument.json) and a [polyphonic guitar](../../examples/instruments/Steel_String_Guitar_Polyphonic.orch.instrument.json).
The legato patch rounds its pitch slide to equal-tempered semitones.
Connected notes preserve the decaying string without another pluck; the phrase's
initial velocity sets its pluck strength. A gap starts a new pluck and reads the
current performance controls. The Slide setting is a smoothing half-time, so
larger intervals take longer to reach their final fret. The matching polyphonic
patch gives each note its own pluck for chords and manually timed strums.
Both guitars use `wgpluck2` with velocity-sensitive pluck position and adjustable damping.
Since that model's pitch is fixed at initialization, a period-synchronous delay
readout transposes the ringing string. The guitar rounds the target pitch before
this readout, with no pitch smoothing afterward and no new excitation at fret changes.
Its default Slide half-time is 0.12 seconds so intermediate
frets have more distinct dwell times. Reset an existing rack override to adopt
this default.

## Expressive tenor saxophone example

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

The native model fixes pitch at initialization, so period-synchronous delay
readouts transpose the same reed signal for legato and overblowing. The readout
can add up to two initial note periods of delay, and wide leaps can color the
timbre. The graph stays editable using existing opcodes. Csound STK and its
rawwave data are required and included in Orchestron's Docker image. The [example guide](../../examples/instruments/tenor_saxophone/README.md) includes import instructions, control translations and WAV previews.

**Navigation:** [Up](instruments.md) | [Previous](real_dx7.md) | [Next](../instrument_design/steel_string_waveguide.md)
