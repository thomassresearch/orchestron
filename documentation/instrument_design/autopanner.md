# Autopanner

**Navigation:** [Up](../supplied/categories/movement.md) | [Previous](stereo_flanger.md) | [Next](trance_gate.md) | [Effects A–Z](../supplied/effect_index.md)

[Download Autopanner](../../examples/instruments/Autopanner.orch.instrument.json)
and import it with **Instrument Design → Import**. This Continuous stereo effect
uses a smooth sine wave to move the balance between left and right. Each input
stays in its original channel; the effect never sums or cross-feeds them.

## Use as an insert

1. With instruments stopped, open **Perform → Mix → Routing**.
2. Click **＋ Add insert** on a source strip or Master and choose **Autopanner**.
3. Enter your performance's tempo and the number of quarter-note beats per full cycle.
4. Start the instruments. Controls marked **Live** respond during playback. Restart the rack for settings marked **Requires restart**.
5. Save Performance to retain that instance's values.

Use an insert for the full sweep. A parallel send leaves the original signal
audible alongside the panned return and reduces the apparent movement.
The grouped Stereo Input and Stereo Output both expose `left` and `right`.
The instrument needs routed audio, not MIDI notes.

## Controls

| Controller | Range | Default | Scale |
| --- | --- | --- | --- |
| Tempo (BPM) | 40–180 | 120 | Linear |
| Beats per cycle | 0.125–16 | 4 | Linear |
| Depth | 0–1 | 1 | Linear |

One complete cycle lasts `60 × Beats per cycle / Tempo` seconds. At 120 BPM,
four beats take two seconds; one beat takes half a second. Fractional beats are
supported. Beats count quarter notes regardless of the sequencer's meter.
The full range is approximately 0.0417–24 seconds per cycle.

**Tempo is manual.** The effect does not read performance tempo, follow arranger
position, or align to its bars. Starting the effect resets its phase to the
center, moving toward the right first. Arranger seeks do not reset this cycle.

**Depth 0** passes both channels through unchanged. **Depth 1** alternately
attenuates each channel to silence. At the center of a full-depth sweep, each
channel has gain 0.5 (about −6 dB). Each channel's gain stays between zero and one;
the effect adds no gain, latency, feedback or tail. A signal present only on the
left stays on the left and fades in and out; it is not transferred to the right.
For identical left/right input, the summed amplitude stays constant throughout
the sweep at a fixed Depth, although perceived loudness can vary.

![Autopanner per-instance controls in Perform](../../screenshots/autopanner_controls.png)

<!-- pagebreak -->

## Editable graph and exports

Try a sustained chord with the same sound on both channels. Set **Tempo** to 120 and **Beats per cycle** to 4. Start at **Depth 0**, then try **0.5** for a gentle sway and **1** for a full sweep. Listen for the chord to return to the center moving right every two seconds.

Open the effect in **Instrument Design** to follow the two signal paths. The native Csound opcode `poscil3` generates the slow wave that turns one side down as the other rises. Another native Csound opcode, `upsamp`, brings the Depth control to audio rate.

Native bundles and both CSD export modes retain each instance’s settings.

![Autopanner graph in Instrument Design](../../screenshots/autopanner_graph.png)

**Navigation:** [Up](../supplied/categories/movement.md) | [Previous](stereo_flanger.md) | [Next](trance_gate.md) | [Effects A–Z](../supplied/effect_index.md)
