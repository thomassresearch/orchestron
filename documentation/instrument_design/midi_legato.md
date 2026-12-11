# Monophonic Legato

**Navigation:** [Up](orchestron_nodes.md) | [Previous](dx7_voice.md) | [Next](performance_controls.md)

<a id="implementation-references"></a>

## Phrase Behavior

Use the Orchestron virtual opcode `midi_legato` to play a melody with one continuous voice. Hold C, press E, then release E while still holding C. The pitch jumps to E and back to C without repeating the attack. Leave a gap before the next note to start a fresh phrase.

## Wire a legato instrument

1. In **Instrument Design**, add one `midi_legato` node from **MIDI** to the main graph of a MIDI instrument. Keep it outside If and Switch cases.
2. Connect **Frequency (Hz)** to the oscillator’s control-rate frequency input. Use **Velocity** in an amplitude or blowing-pressure formula. For inputs that need the starting pitch or velocity only, use the native Csound opcodes `cpsmidi` and `ampmidi`.
3. Add at least one native Csound `madsr` envelope to shape the phrase. The patch requires this envelope to compile. Other native release or turnoff opcodes are unsupported in a legato graph.
4. Recompile and restart the instrument if it was running. Play overlapping notes, then repeat them with gaps to compare the attacks.

## Shape the phrase

Touching or overlapping notes share the same envelope, oscillator motion and vibrato. The newest held note takes priority. Pitch changes immediately, while velocity changes smoothly. Releasing the newest note restores the pitch and velocity of the previous held note.

After a gap, the next note starts a new attack even if the previous release is still audible. The new phrase uses the latest performance control settings. If a short gap sounds connected, lengthen it slightly so the release and the next attack fall in separate control cycles.

Stopping a sequencer releases its own notes. Use **MIDI panic** to release the whole phrase.

<a id="steel-string-guitar-example"></a>

<a id="expressive-tenor-saxophone-example"></a>

Hear the difference between a continuous phrase and separately articulated notes in [Legato Guitar and Tenor Saxophone](../supplied/legato_instruments.md).

**Navigation:** [Up](orchestron_nodes.md) | [Previous](dx7_voice.md) | [Next](performance_controls.md)
