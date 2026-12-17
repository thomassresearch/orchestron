# Real DX7

**Navigation:** [Up](categories/keys.md) | [Previous](piano_additive_synthesis.md) | [Next](categories/guitars_winds.md) | [Instruments A–Z](instrument_index.md)

Real DX7 is a 16-voice Melody instrument built around the [DX7 Voice Editor](../instrument_design/dx7_voice.md) and its `fm_dx7` virtual opcode. The graph reads MIDI key and velocity and sends a centered signal to Stereo Output.

## Try Real DX7

Import [Real DX7](../../examples/instruments/Real_DX7.orch.instrument.json) in Instrument Design and save it. With the engine stopped, add it in **Perform → Mix → Rack**, route **Stereo Output → Master** and play notes on its assigned MIDI channel.

The **Tine Keys** electric piano uses three modulator–carrier pairs in algorithm 5. Play softly and then strike the same key harder to hear how velocity changes the attack.

## Choose banks and presets in Perform

Choose the sound for each rack instance in Perform under **Instrument controls → Bank / Preset**. Preset **00** plays the saved editor voice, including your edits or an imported program. Presets **01–32** play the numbered sounds in the selected bank. A held note keeps the sound it had at key-down through release. [DX7 banks](../performance/performance_controllers.md#dx7-banks)

![Real DX7 bank and preset selectors with Tine Keys selected](../../screenshots/supplied/real_dx7_controls.png)

To make a variation for this performance, click **Edit voice**. Change the feedback while playing a phrase. New notes take the change. Stop the instruments and choose **Store in instance** to keep the variation in a cartridge, then save the performance. The original Tine Keys voice remains available at preset **00**. You can also [save a reusable bank](../instrument_design/dx7_voice.md#export-a-voice-or-build-a-bank).

## Edit the saved voice

Open the instrument in Instrument Design and click **DX7**. [Import a SysEx program](../instrument_design/dx7_voice.md#import-a-yamaha-dx7-sysex-program) or adjust the operators and audition the result. Choose **Apply to draft**, save the instrument and select **00** in Perform to hear the edited voice.

![DX7 voice editor with an operator and its envelope selected](../../screenshots/dx7_voice_editor.png)

<!-- pagebreak -->

## Instrument graph

The MIDI key selects the pitch and velocity shapes the attack. The [DX7 virtual opcode](../instrument_design/dx7_voice.md) generates one signal that the patch sends equally to the left and right channels.

![Real DX7 graph with MIDI inputs, FM voice and stereo output](../../screenshots/supplied/real_dx7_graph.png)

**Navigation:** [Up](categories/keys.md) | [Previous](piano_additive_synthesis.md) | [Next](categories/guitars_winds.md) | [Instruments A–Z](instrument_index.md)
