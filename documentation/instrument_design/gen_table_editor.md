# GEN Table Editor

**Navigation:** [Up](editor_constructs.md) | [Previous](editor_constructs.md) | [Next](control_flow.md)

<a id="gen-table-editor-gen-meta-opcode"></a>

**GEN** is an Orchestron editor construct for creating Csound function tables. Connect its table-number output to an oscillator, envelope or lookup node that reads the table.

<a id="why-the-gen-meta-opcode-exists"></a>

## Choose how to edit a table

Drawing a curve and entering exact Csound arguments are two ways to edit the same table. Use the graph to shape the sound, then adjust individual values in **Routine Parameters**.

## Opening The GEN Editor

- Add the **GEN** node from the **tables** category to the graph.
- Click the thumbnail or **GEN** button. Give the node a name such as *Filter envelope* so you can identify it later.

## Editor Overview

The header keeps **GEN Routine**, **Table Number**, **ftgen** / **ftgenonce**, **Table Size** and **Normalize table** visible while you scroll. Choose **Expand** for a larger drawing area. The footer keeps **Undo**, **Redo**, **Cancel** and **Save GEN** available.

![GEN07 filter envelope with the generated Csound table overlaid below](../../screenshots/instrument_gen_editor_structured_preview.png)

## Draw a curve

Choose **GEN07** for straight lines, **GEN08** for smooth splines or **GEN17** for steps. Try a filter envelope with GEN07. Choose **Match end to start**, add a high point near the left edge, then add two lower points at the same height to create a sustained level.

- **Point** adds a breakpoint when you click empty space. Drag a point to move it. Double-click an interior point or select it and press **Delete** to remove it.
- **Draw** replaces the span you trace in either direction. Points outside it stay in place. The editor simplifies your stroke to fit the available arguments. One **Undo** restores the entire previous shape.
- **Jump** in GEN07 creates two values at the same position. Click at the new level to create a vertical edge.
- Select a point to enter its **Position** and **Value**. The corresponding numeric row is highlighted. With the plot focused, use Left and Right to select a point, Up and Down to adjust its value and Shift with Left or Right to move an interior point horizontally.
- Choose **Index** or **%** for the horizontal axis. For the vertical axis, choose **Auto**, 0 to 1, −1 to 1 or **Custom**. Changing the view leaves the stored values intact.
- Set **X divisions** to 16 for sixteenth-table spacing and **Y interval** to 0.05 for steps of five hundredths. Zero disables snapping on that axis. Hold **Shift** while dragging to bypass the grid.

GEN07 and GEN08 store lengths between successive points. GEN08 accepts fractional lengths and requires them to be positive. Changing **Table Size** preserves the lengths. Compare **Segment total** with the size and choose **Fit to table** to stretch or compress the segments. For GEN07, short definitions leave a zero-filled tail and long ones are cut off.

GEN17 starts at position zero. Each value holds until the next point and the final value holds to the end. Keep positions in ascending order. For a lookup such as note numbers, turn normalization off to preserve exact values.

## Table Generation Mode (Top Section)

### Opcode Mode

Switch between **ftgen** and **ftgenonce** in the header. GEN01 always uses **ftgen**. The other choice stays visible and disabled for that routine.

### Routine Selection

You can choose from structured editors for common routines and a named routine option:

- `GEN01` - Audio File
- `GEN02` - Value List
- `GEN07` - Segments
- `GEN08` - Cubic Spline Segments
- `GEN10` - Harmonic Sine Partials
- `GEN11` - Harmonic Cosine Partials
- `GEN17` - Step Table From x/y Pairs
- `GEN19` - Sinusoidal Partials with DC Offset
- `GEN20` - Window / Distribution Function
- `GENpadsynth` (named routine)
- Custom routine number / raw arguments

### Core Table Fields

- **Advanced → Routine Number** for a custom routine
- `Table Number`
- `Table Size`
- **Advanced → Start Time** (ignored by `ftgenonce`)
- `Normalize table` (positive GEN number vs negative GEN number behavior)

`Table Size` can be `0` only for `GEN01`; other routines require a positive size. The maximum table size is `4194304` samples, and raw or structured GEN argument lists are capped at 512 entries. Raw argument text is limited to 8192 characters, with each token limited to 512 characters.

## Supported Routine Editors (Structured UI)

| Routine | Purpose | Main Parameters In Editor |
| --- | --- | --- |
| `GEN10` | Harmonic sine partial amplitudes | Harmonic amplitude list |
| `GEN11` | Harmonic cosine partials | harmonic count, lowest harmonic, multiplier |
| `GEN02` | Literal value list | Numeric value list |
| `GEN07` | Segments | Start value + repeated length/value rows |
| `GEN08` | Cubic spline segments | Start value + repeated length/value rows |
| `GEN17` | Step table from x/y pairs | x/y pairs (editable list) |
| `GEN19` | Sinusoidal partials with independent phase and DC offset | repeated partial number / strength / phase / offset rows |
| `GEN20` | Window / distribution | window type, max, optional parameter (for selected windows) |
| `GEN01` | Load audio file into table | uploaded asset, skip time, format, channel |

### Edit values and partials

Drag a bar in GEN02 to set a value or in GEN10 and GEN19 to set a partial’s strength. Choose its index for precise entry. Add and remove rows in **Routine Parameters**. GEN11 derives its bars from the harmonic count, lowest harmonic and multiplier. Its preview shows up to 512 partials. In GEN20, change the window type and any optional parameter to see the window shape.

The 512-argument limit allows 255 segments in GEN07 or GEN08, 256 pairs in GEN17 and 128 partials in GEN19.

## GEN19: Sinusoidal Partials with DC Offset

Choose **GEN19** and add a row for each sinusoid. Each row emits four arguments in order: **Partial number**, **Strength**, **Phase (°)**, **DC offset**. Partial numbers are positive frequency ratios, including fractions; strengths may be negative. The offset is added after strength scaling. Phase uses degrees.

The initial row is `1, 1, 0, 0`. For an `hsboscil` octave window, use `1, 0.5, 270, 0.5`, table size `1024`, and disable normalization. Use a power-of-two table size or that size plus one. Up to 128 partials fit the 512-argument limit. Both `ftgen` and `ftgenonce` support these rows; **Normalize table** selects `19` or `-19`.

Existing GEN19 patches with raw arguments keep their raw editor and values on save/reload. Structured rows take precedence if a configuration also contains old raw arguments. See the [Csound GEN19 reference](https://csound.com/docs/manual/GEN19.html).

![GEN19 partial strengths, summed waveform and numeric rows](../../screenshots/instrument_gen_editor_gen19.png)

## `GENpadsynth` (Named Routine)

Orchestron supports a named GEN routine for padsynth (`GENpadsynth`).

- Select the `GENpadsynth` routine option.
- Enter the six profile parameters followed by the amplitudes of successive partials. Numeric arguments display an estimated spectral envelope and partial distribution. Expressions remain editable as text.
- Argument order follows the Csound `GENpadsynth` documentation.

<p align="center">
  <img src="../../screenshots/instrument_gen_editor_padsynth_raw_args.png" alt="GENpadsynth editor using raw arguments" width="980" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>GENpadsynth named routine using raw arguments input.</em></p>

## Custom / Raw Routine Arguments

For routines without a dedicated structured editor:

- Use the raw arguments editor.
- Separate tokens by commas or new lines.
- Quote string literals manually (for example `"file.wav"`).
- Prefix an argument with `expr:` to force raw Csound expression rendering without quotes.
- Keep raw argument lists within the accepted limits: 512 tokens total, 512 characters per token, and 8192 characters for the raw text field.

Examples:

```text
1, 0.5, expr:1024*2, "file.wav"
```

## GEN01 Audio File Workflow (Important)

Use **GEN01** to load a sound file into a table.

### Uploaded Asset

- Click `Upload Audio File`
- Select an audio file (UI accepts common formats such as WAV/AIFF/FLAC/MP3/OGG and `audio/*`)
- Use the uploaded sound in the table. When you export the instrument, the ZIP includes the sound.

<p align="center">
  <img src="../../screenshots/instrument_gen_editor_gen01_uploaded_asset.png" alt="GEN01 editor with uploaded audio asset" width="980" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>GEN01 table setup using an uploaded sound file.</em></p>

Drag the marker over the waveform to set **Skip Time** in seconds. Choose a channel or **All**. If the sound cannot be previewed, you can still edit the numeric settings. The preview requires a decodable file and supports less than 64 MiB of decoded audio for the selected channels.

### Additional GEN01 Parameters

- `Skip Time`
- `Format`
- `Channel`

### Upload Limits and Notes

The default limit is **64 MiB per file**. If a file is too large, trim unused audio and upload the shorter version. Your installation may also limit the total number and size of stored sounds. Removing an instrument keeps its uploaded sounds, so contact the person managing the installation if storage is full.

## Preview Panel

The drawing shows your input values. Normalization scales the output to a peak magnitude of one without rewriting those values. Local plots are estimates. Open **Preview** for the effective generator, flattened arguments and generated line. **Copy** copies the line.

### Verify with Csound

Choose **Verify with Csound** to generate a table without starting or interrupting playback. Compare the dashed amber result with the teal estimate. The numbers show the generated length, minimum and maximum. After a change, verify again to refresh the comparison.

Verification supports numeric GEN02, GEN07, GEN08, GEN10, GEN11, GEN17, GEN19 and GEN20. It checks the table data independently of the rest of the instrument. Uploaded sounds, named routines and raw expressions are excluded. A failed check leaves your draft intact.

## Save Behavior

- **Save GEN** applies the table settings to this node. Save the instrument to keep them in your library.
- Closing without saving leaves the previous GEN node settings unchanged.

**Navigation:** [Up](editor_constructs.md) | [Previous](editor_constructs.md) | [Next](control_flow.md)
