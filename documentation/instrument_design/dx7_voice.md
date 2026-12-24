# DX7 Voice Editor

**Navigation:** [Up](orchestron_nodes.md) | [Previous](fm6_voice.md) | [Next](midi_legato.md)

Use the Orchestron virtual opcode `fm_dx7` to play a six-operator FM voice, edit a preset or import a Yamaha DX7 program. For a simpler synthesizer with ADSR envelopes, see [FM6 Voice](fm6_voice.md).

<a id="try-real-dx7"></a>

For a playable example with MIDI and stereo output already connected, see [Real DX7](../supplied/real_dx7.md).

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

![Tine Keys with its selected operator, four envelope stages and audition keyboard](../../screenshots/dx7_voice_editor.png)

## Import a Yamaha DX7 SysEx program

To load a Yamaha DX7 **.syx** file, choose **Import SysEx** in the voice editor. A single-voice dump has one entry. A 32-voice bank lists each program by slot, name and algorithm. Select a program and click **Use voice** to bring it into the editor. The editor keeps imported operator and pitch envelope rates and levels up to 127. The graph and playback treat values above 99 as 99.

![Selecting an imported DX7 voice and its algorithm](../../screenshots/dx7_sysex_import.png)

## Audition and save a voice

Click **Audition** and play the keyboard in the editor. The next note uses the current editor settings, including a changed algorithm or imported program. **Apply to draft** keeps the edits. **Cancel**, **Close** or Escape restores the voice you opened, including its name. Save the instrument to keep the voice for later or include it in a CSD export.

## Export a voice or build a bank

**Export voice .syx** downloads the sound currently in the editor, including unsaved edits. **Voice name** holds up to ten printable ASCII characters. You can import the file in another instrument or [store it on a rack instance](../performance/performance_controllers.md#dx7-banks).

Open **Manage banks** in either voice editor. The library is shared by instruments and performances on this Orchestron server.

1. Choose **New bank** for 32 initialized programs, **Copy factory bank** for a starting collection, or **Duplicate** to work on a copy of the open bank. Give it a **Bank name**.
2. Select a program, then click **Store current voice**. The highlighted number is the destination. Confirm before replacing an existing sound.
3. Click **Save bank** to keep the collection in the library. **Export bank .syx** downloads all 32 programs, including unused positions. Bank names are separate from voice names.
4. To revise a sound, select its program and click **Edit voice**. Change its name or sound, reopen **Manage banks**, store the voice in the desired position and save the bank again.

![Stage Collection with program 01 selected for preview and Tine Keys still in the editor](../../screenshots/dx7_bank_editor.png)

**Preview program** lets you compare programs with the keyboard. Start **Audition** in Instrument Design or **Start instruments** in Perform, then click a program and play a note. **End preview** returns to your current voice. Select **To program** and use **Copy**, **Move** or **Swap** to arrange the bank. **Clear** restores an initialized voice.

**Import voice or bank** puts a single voice in the selected position or opens a whole cartridge as a new bank. To rename a saved bank, change **Bank name** and save it. **Delete bank** removes the library entry. Performance copies and downloaded files stay intact. Canceling an instrument edit leaves previously saved library changes in place.

## Set release time and voice limits

Double-click the **Max release (s)** input socket on the graph node. Leave it at **0** for the native envelope or enter **1–120** seconds, including fractional values. For example, **5** gives a long pad up to five seconds after key-up. Shorter tails end naturally and you can hold the key as long as you like. You can also wire a performance controller to this input. Each note keeps the setting it had at key-down.

![Setting a five-second maximum release on the fm_dx7 node](../../screenshots/dx7_max_release.png)

DX7 voices free their slots once all carriers reach silence and their remaining envelope stages stay silent. This can happen while you hold a percussive sound. A voice that swells again on key-up keeps its slot. If the instrument also has another sound source or an effect with its own tail, that sound can continue. With **maxalloc**, each new note takes a free slot first. At the limit, the quietest released voice fades out over 8 ms as the new note starts. When every slot holds a pressed key, the oldest voice fades.

<a id="choose-banks-and-presets-in-perform"></a>

To select sounds on a rack instance, see [DX7 banks in Perform](../performance/performance_controllers.md#dx7-banks).

**Navigation:** [Up](orchestron_nodes.md) | [Previous](fm6_voice.md) | [Next](midi_legato.md)
