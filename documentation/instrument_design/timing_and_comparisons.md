# Timing, Triggers and Signal Comparisons

**Navigation:** [Up](csound_opcodes.md) | [Previous](csound_opcodes.md) | [Next](filters_and_equalization.md)

## Turn a smooth LFO into steps

To hear a stepped filter sweep, connect an LFO to the signal input of `samphold` and a `metro` pulse to its gate. Set **metro** to 4 Hz and connect the held output to a filter cutoff. You should hear four changes per second. Keep the LFO output within the filter’s cutoff range.

A nonzero gate passes the signal through. Zero holds the last sample. A control pulse opens the gate for a whole control cycle. For sample-by-sample timing, choose `samphold_a`, the audio version of Csound’s `samphold`, and use an audio gate.

## Choose a trigger

- **changed2** watches one to four control values. It ignores the first cycle and pulses when any value changes.
- **trigger** detects a threshold crossing. Set mode to 0 for rising, 1 for falling or 2 for either direction.

## Measure time or delay a sample

**timeinsts** measures seconds since the current instrument instance started. **delay1** delays audio by one sample.

## Compare signals

**min** and **max** compare two to four control values. Use **min_a** or **max_a** for audio and **min_i** or **max_i** for values set at initialization. Connect inputs in order. Chain nodes to compare more than four values.

See the Csound references for [samphold](https://csound.com/docs/manual/samphold.html), [metro](https://csound.com/docs/manual/metro.html), [changed2](https://csound.com/docs/manual/changed2.html) and [trigger](https://csound.com/docs/manual/trigger.html).

**Navigation:** [Up](csound_opcodes.md) | [Previous](csound_opcodes.md) | [Next](filters_and_equalization.md)
