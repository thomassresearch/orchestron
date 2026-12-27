# Foldover

**Navigation:** [Up](categories/drive.md) | [Previous](../instrument_design/tube_overdrive.md) | [Next](bit_crusher.md) | [Effects A–Z](effect_index.md)

Foldover is a Continuous stereo wavefolder for West Coast synthesis. A peak that crosses a threshold turns back toward the centre of the waveform. Push it far enough and it crosses the opposite threshold, where it turns again. Each turn adds harmonics to a simple bass or lead.

1. If Foldover is missing from your library, [download Foldover](../../examples/instruments/Foldover.orch.instrument.json), import it in **Instrument Design → File → Import** and save it.
2. Stop the instruments. In **Perform → Mix → Routing**, choose **＋ Add insert → Foldover** on a sine or triangle source such as [Ambient Rounded Sub](../instrument_design/ambient_techno.md). The insert returns both channels to the same strip.
3. In **Mix → Mixer**, select the strip and open **Instrument controls**. Hold a low note with **Mix** at 1. Sweep **Fold** up from 0 and listen for the point where the smooth tone starts to buzz. Play harder to reach that point sooner.

## Live controls

| Control | Range | Default |
| --- | --- | --- |
| Fold | 0 to 1 | 0.5 |
| Symmetry | −1 to 1 | 0 |
| Mix | 0 to 1 | 1 |

All three controls follow changes during playback.

- **Fold** raises the input drive. Quiet sources need more drive to start folding.
- **Symmetry** at zero folds both sides equally. Positive settings fold positive peaks first. Negative settings fold negative peaks first.
- **Mix** runs from the unchanged dry signal at 0 to the fully processed sound at 1.

<p align="center">
  <img src="../../screenshots/supplied/foldover_controls.png" alt="Foldover on Ambient Rounded Sub with the three Live knobs at Fold 0.5, Symmetry 0 and Mix 1" width="350" />
</p>

To keep the bass steady while the harmonics move, set **Mix** to 0.35 and [automate Fold](../performance/instrument_automation.md) over a sustained note.

<!-- pagebreak -->

## Hear the difference

The dashed orange line shows one cycle of a 125 Hz sine. The solid line shows the recorded output at **Mix 1**. Compare the number of turns in the first two panels. In the third, only the positive peak reaches the fold threshold.

![One sine cycle with the peaks folded back, folded repeatedly at higher drive and folded on just one side with positive Symmetry](../../screenshots/supplied/foldover_waveforms.png)

With **Symmetry 0**, a sine produces odd harmonics. Moving away from centre adds even harmonics, including the octave. If high notes sound metallic, reduce **Fold** or play an octave lower. Strong folding can cause aliasing.

## Instrument Design graph

Follow **Stereo Input** to the upper path for left and the lower path for right. Each channel has its own native Csound [mirror node](../instrument_design/supported_opcodes.md#distortion). Open the [formula](../instrument_design/input_formula_assistant.md) on **Signal** to see how Fold raises the gain from 1× to 64× and Symmetry shifts the signal before it reflects between −1 and +1.

![Foldover graph with shared controls on the left, independent mirror and atone nodes above and below the stereo input, and two dry and wet crossfades before Stereo Output](../../screenshots/supplied/foldover_graph.png)

The formula feeding Csound’s [atone filter](../instrument_design/filters_and_equalization.md#atone-high-pass-filters) subtracts the bias and compensates for the drive. The 8 Hz high-pass filter removes any remaining DC offset. Each `ntrpol` blends the dry input with that channel’s processed signal. The three Orchestron [performance controllers](../instrument_design/performance_controls.md) share their settings across both channels.

**Navigation:** [Up](categories/drive.md) | [Previous](../instrument_design/tube_overdrive.md) | [Next](bit_crusher.md) | [Effects A–Z](effect_index.md)
