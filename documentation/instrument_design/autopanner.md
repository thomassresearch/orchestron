# Autopanner

**Navigation:** [Up](../supplied/categories/movement.md) | [Previous](stereo_flanger.md) | [Next](trance_gate.md) | [Effects A–Z](../supplied/effect_index.md)

Try a bright repeating pluck. **Classic** sweeps across stereo. **3D Binaural** moves the sound around your head.

## Set up the insert

1. [Download Autopanner](../../examples/instruments/Autopanner.orch.instrument.json) and choose **Instrument Design → File → Import**. Give the new copy a different name if you want to keep the three-control version.
2. Stop the instruments. In **Perform → Mix → Routing**, click **＋ Add insert** on the source strip or Master and select **Autopanner**. A parallel send weakens the movement by mixing the original sound back in.
3. Enter **Tempo (BPM)** in **Mix → Rack** and start the instruments. All controls are live. Save the performance to keep your settings.

## Hear the difference

**Classic** starts in the center and moves right. At 120 BPM, four beats take two seconds. **Depth 0** passes both channels through unchanged. At **Depth 1**, each side fades to silence in turn. A left-only input stays on the left.

Put on stereo headphones and enable **3D Binaural**. Listen for a clockwise orbit every six seconds. The source rises and falls every four seconds and travels between 1 and 3 metres every twelve seconds.

![Autopanner with 3D Binaural enabled and three MIDI assignments on channel 3](../../screenshots/autopanner_controls.png)

<!-- pagebreak -->

## Shape the path

Each low-frequency oscillator (LFO) takes `60 × Beats per cycle / Tempo` seconds per cycle. Beats are quarter notes and can be fractional. The three LFOs start with the effect and keep running through mode changes. Switching modes briefly crossfades the outputs. Arranger tempo changes and seeks leave the motion alone.

| Group | Control | Range | Default |
| --- | --- | --- | --- |
| Motion | Tempo (BPM) | 40–180 | 120 |
| Motion | 3D Binaural | Off / On | Off (Classic) |
| Classic | Beats per cycle | 0.125–16 | 4 |
| Classic | Depth | 0–1 | 1 |
| Azimuth | Orbit | −1, 0, +1 | +1 |
| Azimuth | Center / Sweep depth | −180° to 180° / 0–180° | 0° / 90° |
| Elevation | Center / Depth | −40° to 90° / 0–65° | 15° / 35° |
| Distance | Center / Depth | 1–8 m / 0–4 m | 2 m / 1 m |
| Distance | Air absorption | 0–1 | 0 |
| Each 3D axis | Beats per cycle | 2–64 | 12 azimuth, 8 elevation, 24 distance |
| Each 3D axis | Phase | 0–360° | 0° |

**Use a 44.1 or 48 kHz engine for 3D.** At other rates the effect stays in Classic and compilation reports a warning. Binaural mode averages the left and right inputs into one moving source, so opposite-polarity signals can cancel.

**Azimuth** sets the horizontal direction. Front is 0°, right is +90°, behind is 180° and left is −90°. **Orbit +1** turns clockwise as seen from above. **−1** reverses it. Center sets the starting direction at zero phase. Choose **0** to sweep either side of Center by the selected Sweep depth. A full orbit ignores Sweep depth.

**Elevation** moves above and below ear level (0°). **Distance** halves the level each time the distance doubles. Raise **Air absorption** to soften high frequencies as the source recedes. Motion stops at the limits of −40° and 90° or 1 and 8 m until the wave returns within range. Leave room on both sides of Center for a smooth sine wave.

**Try a fixed position.** Set Orbit to 0 and all three 3D depths to 0. Set the centers to +90°, 0° and 1 m to put the sound beside your right ear. Then set Azimuth Center to 0°, Sweep depth to 90° and Phase to 90°. The sweep now starts on the right when you restart the effect.

Try moving Elevation Center by hand while the azimuth LFO turns. To repeat the movement, assign **MIDI CC** 22 to Elevation Center and draw a curve in [Arrange](../performance/instrument_automation.md). The example above also maps Sweep depth to CC 21 and Distance Center to CC 23. [Automatic](../performance/performance_controllers.md#receive-midi-cc-in-a-performance) follows the host instrument on channel 3. Set Orbit to 0 to hear Sweep depth.

<!-- pagebreak -->

## Editable graph and exports

In **Instrument Design**, follow the upper path from Stereo Input. The Classic oscillator (`poscil3`) and Depth control set separate gains for left and right. The lower path averages the input, applies distance gain and optional low-pass filtering, then sends the result to [Csound’s hrtfmove2](csound_opcodes.md#binaural-positioning). Three `phasor` nodes drive the independent cycles. The two crossfades on the right select what reaches Stereo Output.

![Autopanner graph with the Classic path above the three motion oscillators and binaural renderer](../../screenshots/autopanner_graph.png)

A head-related transfer function (HRTF) describes how sound from a given direction reaches each ear. The supplied measurements represent one model head. Height and front–back cues can vary from listener to listener. The binaural path adds a short processing delay. Distance is a level and tone effect, with no simulated room or Doppler shift.

Native bundles retain the graph and per-instance settings. Both [performance CSD exports](../performance/performance_import_export.md) include the matching pair of HRTF files. Keep them with the extracted project even if the effect starts in Classic.

**Navigation:** [Up](../supplied/categories/movement.md) | [Previous](stereo_flanger.md) | [Next](trance_gate.md) | [Effects A–Z](../supplied/effect_index.md)
