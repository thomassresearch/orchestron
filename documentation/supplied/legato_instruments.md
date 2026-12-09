# Legato Guitar and Tenor Saxophone

**Navigation:** [Up](instruments.md) | [Previous](real_dx7.md) | [Next](../instrument_design/steel_string_waveguide.md)

Compare how a plucked string and a sustained reed respond to the same legato phrase. Import and save one of these instruments, then add it to the rack in Perform. Play two overlapping notes and repeat them with a short gap. The legato instruments use [Monophonic Legato](../instrument_design/midi_legato.md) to carry a phrase across overlapping notes.

## Steel-string guitar example

The supplied pair includes a [legato guitar](../../examples/instruments/Steel_String_Guitar_Legato.orch.instrument.json) and a [polyphonic guitar](../../examples/instruments/Steel_String_Guitar_Polyphonic.orch.instrument.json).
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

### Compare the polyphonic guitar

Play a chord and shorten **Release** to hear how the notes die away when you lift your fingers. Each key starts its own string, so this version has no Slide control.

![Polyphonic guitar pluck, brightness, resonance, sustain and release controls](../../screenshots/supplied/steel_string_guitar_polyphonic_controls.png)

<!-- pagebreak -->

Follow each pluck through the string model and body resonances to the stereo output.

![Polyphonic guitar with a separate pluck for each note](../../screenshots/supplied/steel_string_guitar_polyphonic_graph.png)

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

Wide leaps can change the tone of the reed. The [Csound STK plugin](../instrument_design/stk_instruments.md) and its
rawwave data are required and included in Orchestron's Docker image. The [example guide](../../examples/instruments/tenor_saxophone/README.md) includes import instructions, control translations and WAV previews.

![Expressive tenor saxophone tone, growl, squeal and vibrato controls](../../screenshots/supplied/tenor_saxophone_expressive_legato_controls.png)

Follow the breath and pitch paths into the reed model. The filters shape its tone, while a second pitch path adds the overblown octave at high velocities.

![Tenor saxophone reed model, expression and octave paths](../../screenshots/supplied/tenor_saxophone_expressive_legato_graph.png)

**Navigation:** [Up](instruments.md) | [Previous](real_dx7.md) | [Next](../instrument_design/steel_string_waveguide.md)
