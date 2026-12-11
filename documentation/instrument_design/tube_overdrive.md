# Tube Overdrive

**Navigation:** [Up](../supplied/categories/drive.md) | [Previous](../supplied/overdrive.md) | [Next](../supplied/bit_crusher.md) | [Effects A–Z](../supplied/effect_index.md)

[Download Tube Overdrive](../../examples/instruments/Tube_Overdrive.orch.instrument.json)
and import it using **Instrument Design → Import**. This separate continuous
instrument adds warm stereo saturation with standard Csound opcodes. The original
[Overdrive](../supplied/overdrive.md) example remains available for comparison.

## Use as an insert

1. Import the instrument and open **Perform** with the instruments stopped.
2. Open **Mix → Routing**, click **＋ Add insert** on the source strip or Master, and choose **Tube Overdrive**.
3. Set its performance controls, then start the instruments. Controls marked **Live** respond during playback; restart the rack for controls marked **Requires restart**.
4. Adjust Output to match the untreated level when judging the sound. Save Performance to retain that instance's settings.

The stereo input and output use the exact channel names `left` and `right`.
The output is fully processed, with independent left/right signal paths. If used
as a return instead, mix the dry and processed signals using the routing and
send levels; the patch has no internal dry/wet control.

## Controls

| Controller | Minimum | Maximum | Default | Scale |
| --- | ---: | ---: | ---: | --- |
| Drive (dB) | 0 | 24 | 12 | Linear |
| Tone (Hz) | 2,000 | 12,000 | 6,500 | Logarithmic |
| Output (dB) | −18 | +6 | −3 | Linear |

![Tube Overdrive drive, tone and output controls](../../screenshots/supplied/tube_overdrive_controls.png)

**Drive** increases gain before saturation. Start around 3–6 dB for subtle color,
12 dB for moderate breakup, and 18–24 dB for stronger overdrive. Input level also
determines how hard the effect is driven. **0 dB Drive is not bypass.**

**Tone** sets the output low-pass cutoff: lower values soften the highs; higher
values retain more bite. **Output** trims the processed level. Partial gain
compensation reduces level changes as Drive increases, but does not equalize
perceived loudness. Positive output gain can exceed full scale; lower Output or
the downstream mixer gain if the meter clips.

Each instance has its own Drive, Tone and Output settings. Native performance bundles and both CSD export modes retain these settings. Adjust them in the rack controls.

## How the graph works

![Tube Overdrive stereo graph and performance controllers](../../screenshots/tube_overdrive_graph.jpg)

Both channels follow the same chain:

```text
Stereo Input → atone (20 Hz) → butterlp (12 kHz)
             → biased tanh → atone (10 Hz) → butterlp (Tone)
             → compensated Output gain → Stereo Output
```

The input filters tame rumble and very bright frequencies before the sound reaches the saturation stage. The curve bends the two halves of the waveform differently, adding even and odd harmonics. The **Tone** filter shapes the brightness after saturation.

Try a bright lead at **Drive 6 dB**, then play the same phrase at **18 dB**. Lower **Output** to match the original loudness so you can hear how the tone changes. If high notes sound harsh, reduce **Drive** first. Lower **Tone** to soften the remaining highs.

References: [Csound tanh](https://csound.com/docs/manual/tanh.html),
[tube-distortion techniques](https://csoundjournal.com/ezine/winter1999/processing/index.html).

**Navigation:** [Up](../supplied/categories/drive.md) | [Previous](../supplied/overdrive.md) | [Next](../supplied/bit_crusher.md) | [Effects A–Z](../supplied/effect_index.md)
