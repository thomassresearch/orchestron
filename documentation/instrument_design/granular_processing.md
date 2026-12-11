# Granular Processing

**Navigation:** [Up](orchestron_nodes.md) | [Previous](performance_controls.md) | [Next](swept_gate.md)

The **delay** category contains two Orchestron virtual opcodes for processing stereo audio. Choose `granular_clouds` to scatter grains across a recording or `stereo_capture` to repeat a slice on command.

In a Continuous effect graph, connect the left and right inlet signals to `aleft` and `aright`. Route `aleftout` and `arightout` to the matching outlets. Keep the channels separate. The node shares timing between them.

## Generate a cloud with granular_clouds

Set the recording length with `ibuffer` before starting the instrument. Feed in a phrase, raise the wet level and increase `kdensity` to hear more grains overlap. Use `ksize` for grain duration and `kposition` to move through the recorded sound. Increase `kspray` to vary where each grain begins.

Raise `kfreeze` to hold the recording. Use `ktrigger` for a timed tail, with `kduration` and `kfade` controlling how it ends. Up to 32 grains can overlap. Only the buffer length is fixed at startup.

For a ready-made insert with rack controls, see [Granular Clouds](granular_clouds.md).

## Repeat a slice with stereo_capture

This node keeps two seconds of stereo history. Set `islice` at initialization. Raise `kstutter` to repeat the recent slice, or use `kfreeze` to hold it. A rising edge on `kcapture` replaces the snapshot. Return the input to zero before triggering it again.

Enable `kgranular` to play overlapping grains from live history or the held slice. With Stutter, Freeze and Granular off, the dry signal passes through. Restarting clears the buffers.

For MIDI switches and a step pattern, see the [Granular Capture effect](granular_capture.md).

**Navigation:** [Up](orchestron_nodes.md) | [Previous](performance_controls.md) | [Next](swept_gate.md)
