# DX7 Voice Editor and Real DX7

**Navigation:** [Up](orchestron_nodes.md) | [Previous](fm6_voice.md) | [Next](control_flow.md)

Use Orchestron’s `fm_dx7` node to play a six-operator FM voice, edit a preset or import a Yamaha DX7 program. For a simpler synthesizer with ADSR envelopes, see [FM6 Voice and Almost DX7](fm6_voice.md).

## Try Real DX7

To try a complete instrument, import [Real DX7](../../examples/instruments/Real_DX7.orch.instrument.json) from the example instruments. Its **Tine Keys** electric piano uses three modulator–carrier pairs in algorithm 5. Play softly and then strike the same key harder to hear how velocity changes the attack.

## Connect the fm_dx7 node

Add **fm_dx7** from the **fm** category in a polyphonic note instrument. Connect **notnum** to **MIDI key**, **ampmidi** with a scale of 1 to **Velocity**, and the mono output to your instrument’s audio path. The initial voice is a sine tone. **Pitch bend** accepts semitones during a note.

![Real DX7 graph node showing the voice editor and five inputs](../../screenshots/dx7_node.png)

## Choose a factory preset

Click **DX7** on the node and open **Preset** to browse 32 sounds by instrument role. Try **Short Sub** with **Glass Strike** for a synth-pop bass line and arpeggio, **Low Mist** under **Wire Bass** for darkwave, or **Brass Stab** over **Clock Click** for new wave. The preset menu uses descriptive names. **Voice name** shows the original name stored in the SysEx program.

The sounds come from Aquanode’s original cartridges 1, 2 and 4, released under CC0. They are included with Orchestron and work offline. [Original cartridges](https://github.com/aquanodemusic/aquanode-soundscapes/tree/c050fabf402a60f1e8946b1bdc62bfb8ac2a6e92/dexed) · [License](https://github.com/aquanodemusic/aquanode-soundscapes/blob/c050fabf402a60f1e8946b1bdc62bfb8ac2a6e92/LICENSE)

## Keep a custom voice

**0 · Custom voice** recalls your own sound after browsing. Editing a preset copies the result into Custom, replacing the previous custom sound. Importing a program also puts it in Custom. **Apply to draft** keeps the selection and Custom together. **Cancel** restores both to the state they had when you opened the editor.

## Choose an algorithm and edit operators

Choose one of the 32 algorithms and click an operator in the diagram. Cyan carriers feed the audio output. Amber modulators feed other operators. Each card shows oscillator tuning, detune, output level and its envelope. A thicker connection indicates a higher source output level.

## Shape the envelopes

Adjust **Rate 1–4** and **Level 1–4** to reshape the envelope on the card and in the inspector. Each rate controls how quickly the envelope approaches its corresponding level. Level 3 holds while the key is down. Releasing the key starts the move toward Level 4. The dashed line marks key release and the horizontal scale compresses long stages. The inspector also offers ratio or fixed-frequency tuning, velocity sensitivity and keyboard scaling.

## Adjust pitch and modulation

Expand **Pitch and modulation** for the voice-wide pitch envelope and LFO. Use **Pitch bend** on the node to change pitch in semitones while a note sounds.

![A built-in DX7 preset with its selected operator, four envelope stages and audition keyboard](../../screenshots/dx7_voice_editor.png)

## Import a Yamaha DX7 SysEx program

To load a Yamaha DX7 **.syx** file, choose **Import SysEx** in the voice editor. A single-voice dump has one entry. A 32-voice bank lists each program by slot, name and algorithm. Select a program and click **Use voice** to bring it into the editor. The editor keeps imported operator envelope rates and levels up to 127. The graph and playback treat values above 99 as 99.

![Selecting an imported DX7 voice and its algorithm](../../screenshots/dx7_sysex_import.png)

## Audition and save a voice

Click **Audition** and play the keyboard in the editor. The next note uses the current editor settings, including a changed algorithm or imported program. **Apply to draft** keeps the edits. **Cancel**, **Close** or Escape restores the voice you opened, including its name. Save the instrument to keep the voice for later or include it in a CSD export.

## Set release time and voice limits

Double-click the **Max release (s)** input socket on the graph node. Leave it at **0** for the native envelope or enter **1–120** seconds, including fractional values. For example, **5** gives a long pad up to five seconds after key-up. Shorter tails end naturally and you can hold the key as long as you like. You can also wire a performance controller to this input. Each note keeps the setting it had at key-down.

![Setting a five-second maximum release on the fm_dx7 node](../../screenshots/dx7_max_release.png)

DX7 voices free their slots once all carriers reach silence and their remaining envelope stages stay silent. This can happen while you hold a percussive sound. A voice that swells again on key-up keeps its slot. If the instrument also has another sound source or an effect with its own tail, that sound can continue. With **maxalloc**, each new note takes a free slot first. At the limit, the quietest released voice fades out over 8 ms as the new note starts. When every slot holds a pressed key, the oldest voice fades.

## Choose banks and presets in Perform

Choose the sound for each rack instance in Perform under **Instrument controls → Bank / Preset**. Preset **00** plays the saved editor voice, including your edits or an imported program. Presets **01–32** play the numbered sounds in the selected bank. A held note keeps the sound it had at key-down through release. [DX7 banks](../performance/performance_controllers.md#dx7-banks)

**Navigation:** [Up](orchestron_nodes.md) | [Previous](fm6_voice.md) | [Next](control_flow.md)
