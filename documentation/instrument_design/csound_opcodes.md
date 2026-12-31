# Working with Native Csound Opcodes

**Navigation:** [Up](instrument_design.md) | [Previous](input_formula_assistant.md) | [Next](timing_and_comparisons.md)

These examples show how to wire selected Csound opcodes in Orchestron. Start with the sound or behaviour you want. For a complete list of supported nodes, see the [Opcode and Building Block Reference](supported_opcodes.md).

## Choose a task

Sample a changing signal, remove low frequencies, make room for a kick drum, create a continuously rising tone or model an acoustic instrument. For models that require an additional plugin, see [STK Plugin Opcodes](stk_instruments.md).

<!-- manual-contents:start -->
- [Timing, Triggers and Signal Comparisons](timing_and_comparisons.md)
- [Filters and Equalization](filters_and_equalization.md)
- [Dynamics and Compression](dynamics_and_compression.md)
- [Oscillators and Additive Resynthesis](oscillators_and_resynthesis.md)
- [Physical Modeling](physical_modeling.md)
<!-- manual-contents:end -->

## Catalog names and Csound names

A **native Csound opcode** is an operation that Csound provides directly. Most catalog entries use the same name as the Csound operation. Some expose a particular form under a different name. Use the left column to search in Orchestron and the middle column to look up the underlying operation in the Csound manual.

| Catalog name | Csound opcode | What the node selects |
| --- | --- | --- |
| `linseg_a`, `samphold_a` | `linseg`, `samphold` | Audio-rate output |
| `min_a`, `max_a` | `min`, `max` | Audio-rate comparison |
| `min_i`, `max_i` | `min`, `max` | Comparison at initialization |
| `cpsmidinn_i`, `cpspch_i`, `cpsmidib_i` | `cpsmidinn`, `cpspch`, `cpsmidib` | Frequency at note start |
| `k_to_a` | `interp` | Interpolation from control to audio rate |
| `adsr` | `madsr` | Four envelope controls with MIDI release |

The catalog’s `adsr` mapping is easy to miss because Csound also has an opcode named `adsr`. Choose the `madsr` node to access its additional inputs.

## Pitch and tuning

Connect the **Hz** output to the frequency input of an oscillator such as `oscili`. Choose a node according to the pitch information you have.

| Starting point | Node | Try it |
| --- | --- | --- |
| MIDI note number | [cpsmidinn](https://csound.com/docs/manual/cpsmidinn.html) | Enter `69` for 440 Hz or `69.5` for a quarter tone higher. You can also wire `notnum` to the input. |
| Octave and pitch class | [cpspch](https://csound.com/docs/manual/cpspch.html) | Try `8.00` for middle C, `8.09` for A and `8.11` for B. |
| MIDI note with pitch bend | [cpsmidib](https://csound.com/docs/manual/cpsmidib.html) | Set **Bend range** to `2` for two semitones in each direction. |
| Equal divisions of an interval | [cpsxpch](https://csound.com/docs/manual/cpsxpch.html) | Set **Period ratio** to `2` and **Divisions** to `19` for 19 steps per octave. **Base Hz** sets the frequency of pitch `0.00`. |

The first three nodes follow changes at control rate. Use `cpsmidinn_i`, `cpspch_i` or `cpsmidib_i` to keep the initial frequency for the note. Pitch bend requires bend messages reaching Csound. The [host MIDI helper](../configuration/midi_setup_and_inputs.md#troubleshooting-midi-inputs) skips them. SCORE exports, Sample Player voices and legato phrases use the unbent note.

### Play a custom scale

1. Add **GEN** and open the [GEN Table Editor](gen_table_editor.md). Choose **GEN02**, **ftgenonce**, table number `0` and size `8`. Turn off **Normalize table**.
2. Enter the values `2, 2, 440, 69, 1, 1.5`. The first four numbers give the step count, repeating frequency ratio, base frequency and base key. The remaining numbers give one ratio per step.
3. Connect the GEN output to **Tuning table** on [cpstmid](https://csound.com/docs/manual/cpstmid.html). Play MIDI notes 69, 70 and 71. You should hear 440, 660 and 880 Hz.
4. To choose the scale position yourself, use [cpstuni](https://csound.com/docs/manual/cpstuni.html) with **Index** set to `70`. For changes during a note, use [cpstun](https://csound.com/docs/manual/cpstun.html). A nonzero **Trigger** reads the current index and table. Zero holds the last frequency.

If the result stays at 0 Hz, check the table number, normalization and step count. Allow room for the four header values and every ratio.

## Binaural positioning

In **mixer**, connect a mono signal to [`hrtfmove2`](https://csound.com/docs/manual/hrtfmove2.html). Set azimuth and elevation in degrees. Route the left and right ear signals to the matching stereo outputs. Try [Autopanner](autopanner.md) for a moving source with distance controls.

Orchestron selects the 44.1 or 48 kHz files supplied with Csound. They use [KEMAR measurements](https://sound.media.mit.edu/resources/KEMAR.html) by Bill Gardner and Keith Martin, © 1994 MIT Media Lab. Other rates produce the same mono signal at both outputs and a compile warning.

## Read the examples

The letters on ports tell you when a value can change. An **i** input takes a value at initialization, **k** follows control updates and **a** carries individual audio samples. Open **?** on the node to check the rates it accepts.

A prefilled required input gives you a starting value in Orchestron. Leaving an optional input unset usually lets Csound supply its default. When an example produces mono audio, connect it to both inputs of `outs` to hear it in the centre.

**Navigation:** [Up](instrument_design.md) | [Previous](input_formula_assistant.md) | [Next](timing_and_comparisons.md)
