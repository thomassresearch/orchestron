# STK Plugin Opcodes

**Navigation:** [Up](instrument_design.md) | [Previous](physical_modeling.md) | [Next](orchestron_nodes.md)

Each STK node is a Csound plugin opcode you can wire into an instrument. Search for `stk` to find the 27 Synthesis Toolkit models in the `physical_modeling`, `fm`, and `oscillator` categories. They include strings, winds, percussion, voices, organs, and electric pianos. Each node produces one mono audio signal; connect it to both `outs` inputs for centered stereo output.

## Check the plugin and sounds

STK instruments need the [Csound STK plugin](https://github.com/csound/plugins) and its rawwave sounds. If a patch compiles but playback reports a missing STK instrument or sample, check that both are installed on the computer running Csound.

## Play a note and set controllers

- `ifrequency` and `iamplitude` are init-rate inputs: frequency in Hz and note amplitude from 0 to 1. Use `cpsmidi` for note pitch; apply envelopes or gain after the audio output for continuous level changes.
- `STKDrummer` uses the frequency to select a drum sample. Connect `cpsmidi` and play MIDI drum notes. `STKDrummer`, `STKPlucked`, and `STKSitar` have no documented controller inputs.
- The other nodes expose the manual's controller number/value pairs in order. The controller number is prefilled with the documented number. Set or connect its paired `kv` value to enable that control. Both ports accept init-rate or control-rate sources, so controller values can change during a note.
- Unset controller values omit the entire pair and retain STK's instrument defaults. You can enable a later pair without filling earlier pairs. For example, set only `kv7` to `3` on `STKBandedWG` to send instrument preset controller `16` with value `3`.
- Most values range from 0 to 127, but preset selectors use model-specific ranges. `STKShakers` uses controller **1071**, not a MIDI CC in the 0–127 range, for its instrument selection. Check the node's `?` help for each controller's meaning.

## Try a different instrument preset

Play a repeated note through [STKBandedWG](https://csound.com/docs/manual/STKBandedWG.html). Compare its initial sound with **kv7** set to **3**. Leave the other controller values unset to hear the effect of that preset alone.

**Navigation:** [Up](instrument_design.md) | [Previous](physical_modeling.md) | [Next](orchestron_nodes.md)
