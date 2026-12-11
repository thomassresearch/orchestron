# Stereo Delay

**Navigation:** [Up](../supplied/categories/delay_reverb.md) | [Previous](../supplied/categories/delay_reverb.md) | [Next](../supplied/reverse_echo.md) | [Effects A–Z](../supplied/effect_index.md)

[Download Stereo Delay](../../examples/instruments/Stereo_Delay.orch.instrument.json)
and import it using **Instrument Design → Import**. This continuous stereo effect
adds tempo-synced echoes while returning the original left and right channels at
unity gain.

## Use as an insert

1. With instruments stopped, open **Perform → Mix → Routing**.
2. Click **＋ Add insert** on a source strip or Master and choose **Stereo Delay**.
3. Set Tempo to your performance's BPM and Beats to the desired echo interval.
4. Start the instruments. Controls marked **Live** respond during playback; restart the rack for settings marked **Requires restart**.
5. Save Performance to retain that instance's settings.

The named stereo input and output channels are `left` and `right`. The effect
already includes dry audio; using it as a parallel return also adds that dry
signal to the mix. It has no dry/wet control or limiter. Overlapping echoes can
exceed full scale, especially with high Feedback; allow headroom in the source
or downstream mixer.

## Controls

| Controller | Minimum | Maximum | Default | Scale |
| --- | ---: | ---: | ---: | --- |
| Tempo (BPM) | 40 | 180 | 120 | Linear |
| Beats | 1 | 16 | 4 | Linear |
| Feedback | 0 | 0.9 | 0.5 | Linear |
| Stereo | 0 | 1 | 0.5 | Linear |

![Stereo Delay tempo, beat interval, feedback and stereo spread](../../screenshots/supplied/stereo_delay_controls.png)

**Tempo and Beats** set the interval to `60 × Beats / Tempo` seconds, rounded to
the nearest audio sample. At 120 BPM, Beats 1 means 0.5 seconds and Beats 4 means
2 seconds. Fractional Beats are supported. The full range is approximately
0.333–24 seconds. Beats counts quarter-note beats, independent of the sequencer's
meter. Enter Tempo manually; this instrument does not read sequencer tempo.

**Feedback** scales every echo. At 0.5, the first echo is multiplied by 0.5, the
second by 0.25, the third by 0.125, and so on. Zero produces only the unchanged
dry signal. This gain is applied before the Stereo blend.

**Stereo** controls echoes only. At zero, every echo preserves its original
left/right channels. At one, each echo uses the average `(left + right) / 2`:
the first goes entirely left, the second entirely right, then left again.
Intermediate values linearly blend these behaviors. Averaging keeps identical
left/right input from doubling in level; a one-sided signal becomes half as
large in the fully panned branch, and opposite-phase channels can cancel there.

Native bundles and both CSD export modes retain the selected instance values.

<a id="editable-graph-and-validation"></a>

## Edit the sound

Open the saved instrument in Instrument Design to explore its delay paths and performance controls. Clone it before changing the graph if you want to keep the supplied version.

![Stereo Delay graph with its four performance controllers](../../screenshots/stereo_delay_graph.png)

The patch uses native Csound opcodes `delay` and `flanger` for the echoes, `upsamp` for signal conversion, and `inleta` and `outleta` for routing. Orchestron’s `mix2` combines signals, and its [perf_controller virtual opcode](performance_controls.md) exposes the rack controls.

Long intervals with high Feedback need long
render tails; the instrument does not extend the export duration automatically.

References: [Csound flanger](https://csound.com/docs/manual/flanger.html),
[Csound delay](https://csound.com/docs/manual/delay.html).

**Navigation:** [Up](../supplied/categories/delay_reverb.md) | [Previous](../supplied/categories/delay_reverb.md) | [Next](../supplied/reverse_echo.md) | [Effects A–Z](../supplied/effect_index.md)
