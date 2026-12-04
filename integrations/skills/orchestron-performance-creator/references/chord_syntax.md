# Melodic Chord Syntax

Orchestron melodic sequencer steps persist GUI-compatible root note plus chord labels.

Supported chord labels:

```text
none, 5, maj, min, dim, aug, sus2, sus4, maj7, min7, dom7, m7b5, dim7, minmaj7
```

Accepted aliases include:

```text
C3      -> C3:none
C3m     -> C3:min
C3m7    -> C3:min7
C3min7  -> C3:min7
C3M7    -> C3:maj7
C3maj7  -> C3:maj7
C3:5    -> C3 and G3
C3:7    -> C3:dom7
```

Prefer explicit colon form in generated commands:

```bash
uv run --locked orchestron_cli edit add-melodic \
  --channel 2 \
  --steps "s0=C3:min7/4s s4=F3:dom7/4s s8=Bb2:maj7/4s s12=G2:dom7/4s"
```

Token rules:

- `s0=` assigns an event at absolute step 0.
- `/4s` sustains the event for 4 steps by writing hold continuation steps.
- `.` is a rest in `--grid-pattern`.
- `_` is a hold in `--grid-pattern`.
- Note names must include octave, for example `C3`, `Eb4`, `F#2`.

Grid example:

```bash
uv run --locked orchestron_cli edit add-melodic \
  --channel 2 \
  --grid-pattern "C3:min7 _ _ _ F3:dom7 _ _ _ Bb2:maj7 _ _ _ G2:dom7 _ _ _"
```

Pattern-pad example:

```bash
uv run --locked orchestron_cli edit add-melodic \
  --channel 2 \
  --pad 1 \
  --grid-pattern "C3 . . ." \
  --pad-grid-pattern "2=F3 . . ." \
  --pad-loop "A P4 A" \
  --pad-loop-group "A=1 2"
```

To shift selected attacks, use [per-note timing commands or score fields](step_timing.md). Compact note/chord tokens keep the syntax above.

To play a chord low-to-high or high-to-low, use [melodic strumming commands or score fields](step_strum.md). `edit strum set --track voice-1 --pad 1 --step 0 --direction up --spread 40` spaces its notes over 40% of one local grid step while preserving each note's duration. Discover the actual track ID with `edit sequencers list`.

Avoid arbitrary MIDI note arrays unless the implementation later extends the persisted model. Raw voicings do not round-trip cleanly through the current GUI chord selector.

For algorithmic composition, represent independent voices as separate melodic
tracks on the same instrument MIDI channel. Composition Creator's exporter does
this automatically. Score v2 validates explicit event overlap and supports
per-event velocity and local timing; see [score specs](score_spec.md).
