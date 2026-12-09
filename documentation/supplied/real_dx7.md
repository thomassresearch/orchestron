# Real DX7

**Navigation:** [Up](instruments.md) | [Previous](almost_dx7.md) | [Next](legato_instruments.md)

Real DX7 is a 16-voice Melody instrument built around the [DX7 Voice Editor](../instrument_design/dx7_voice.md) and its `fm_dx7` virtual opcode. The graph reads MIDI key and velocity and sends a centered signal to Stereo Output.

## Try Real DX7

Import [Real DX7](../../examples/instruments/Real_DX7.orch.instrument.json) in Instrument Design and save it. With the engine stopped, add it in **Perform → Mix → Rack**, route **Stereo Output → Master** and play notes on its assigned MIDI channel.

The **Tine Keys** electric piano uses three modulator–carrier pairs in algorithm 5. Play softly and then strike the same key harder to hear how velocity changes the attack.

## Choose banks and presets in Perform

Choose the sound for each rack instance in Perform under **Instrument controls → Bank / Preset**. Preset **00** plays the saved editor voice, including your edits or an imported program. Presets **01–32** play the numbered sounds in the selected bank. A held note keeps the sound it had at key-down through release. [DX7 banks](../performance/performance_controllers.md#dx7-banks)

## Edit the saved voice

Open the instrument in Instrument Design and click **DX7**. [Import a SysEx program](../instrument_design/dx7_voice.md#import-a-yamaha-dx7-sysex-program) or adjust the operators and audition the result. Choose **Apply to draft**, save the instrument and select **00** in Perform to hear the edited voice.

**Navigation:** [Up](instruments.md) | [Previous](almost_dx7.md) | [Next](legato_instruments.md)
