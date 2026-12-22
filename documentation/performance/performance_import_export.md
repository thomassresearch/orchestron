# Performance Import / Export

**Navigation:** [Up](performance.md) | [Previous](live_status_and_safety_controls.md) | [Next](../supplied_workflows.md)

<a id="performance-export-export"></a>

<a id="what-gets-exported"></a>

<a id="offline-render-export-export-csd-midi--export-csd-score"></a>

<a id="performance-import-import"></a>

<a id="1-full-orchestron-performance-export-recommended"></a>

<a id="2-raw-sequencer-snapshot-json"></a>

<a id="import-options-dialog-performance-bundle"></a>

<a id="conflict-resolution-dialog"></a>

<a id="for-patches"></a>

<a id="for-performance"></a>

<a id="patch-id-remapping-during-performance-import"></a>

<a id="import-validation-resolvable-instruments-required"></a>

<a id="related-workflows"></a>

<a id="mixer-snapshot"></a>

<a id="performance-controller-settings-version-12"></a>

<a id="midi-controller-channel-selections-version-13"></a>

<a id="internal-master-version-14"></a>

<a id="saved-patterns-and-arrangement"></a>

<a id="performance-controller-midi-assignments"></a>

<a id="clip-transposition"></a>

Choose **Perform → Project → Export…**. Select **Performance** to keep editing in Orchestron, **Audio file** to listen or share, or **Csound** to render externally.

To move a few editable clips between songs on this installation, use [Song Materials](multitrack_arranger.md#reuse-music-across-performances). Exporting a performance includes the parts inserted into it. The rest of the materials library stays on this installation.

## Choose an export

| Action | Use it for | Result |
| --- | --- | --- |
| Audio file | Listen, share or master the mix | Stereo WAV, AIFF, FLAC or MP3 |
| Performance | Backup, sharing or later editing in Orchestron | A native `.orch.json` or `.orch.zip` bundle |
| History → Export with history | Transfer the saved working copy and all its branches | One `.orch.project.zip` archive |
| Csound (SCORE) | Offline rendering with notes and controllers in the Csound score | A ZIP containing CSD, assets, rendering instructions and any warnings |
| Csound (MIDI) | Offline rendering with a separate MIDI score | A ZIP containing CSD, MIDI, assets and rendering instructions |

Choose **Apply** in Arrange to include pending edits in your export. Auditions are temporary. To update the library copy too, choose **Save Performance**.

## Native performance export

Choose **Project → Export… → Performance** in any Perform view. The bundle preserves the project’s audio engine settings, the whole rack, instrument definitions, routes, Master and inserts, mixer settings, device names and channels, saved patterns, arrangement, transposition, instrument settings and MIDI mappings. Arranger Undo/Redo history is also retained when compatible.

When instruments use uploaded audio samples, SoundFonts, analysis files or selected Singer takes, Orchestron creates a ZIP containing the required assets. Otherwise it can use JSON. Keep the downloaded bundle intact for importing on another machine.

[Sample Player](sample_player.md) bundles keep every instance’s note map, including unused
instances, and include both the original uploads and the audio prepared for playback.

DX7 rack instances retain their current SysEx cartridge copies in native performance bundles. To transfer other [library banks](../instrument_design/dx7_voice.md#export-a-voice-or-build-a-bank), export each as a separate .syx file. Both CSD exports include the original `.syx` files for every loaded slot on exported instances, including inactive slots. Identical cartridges share a file. The package README lists the assignments. The orchestra embeds the voices used for playback. The asset-folder choice also applies to DX7 cartridges.

## Transfer Singer vocals

In [Score](score_sequencers.md#sing-a-melody), prepare the latest lyrics before exporting. **Performance** includes selected solo and choir takes, even for parts currently assigned to another instrument. **Selected vocals** estimates their uncompressed size. Repeated uses of the same recording count once. [Generated harmonies](score_sequencers.md#generate-harmony-from-one-score) travel with the rack settings and one stereo recording per prepared phrase. Editable-only transfers need preparation again. Both CSD modes include the harmony audio. Exchange MIDI keeps the written melody. Use a harmony-capable release when reopening these projects.

![Performance export with the selected vocal size, voice version and editable-only choice](../../screenshots/singer-export.png)

Leave **Editable only** unchecked to play matching takes on another installation without installing the voice. If space is tight, check it to send the music, lyrics, expression and voice settings without vocal recordings. The recipient needs the matching voice bank and Singer renderer to prepare those parts. Save an intact copy before replacing a project. Check the voice terms before sharing recordings.

**Audio file** and **Csound** use the selected range. Allow a little space before the first sung note to keep its opening consonant. If the range needs new vocals, keep the renderer available until preparation finishes. Use **Cancel** to stop CSD preparation. Later edits belong to the next export.

In **Project → Export… → Csound**, **Singer audio format** appears when the project has Singer voices or selected takes. Choose the format for the vocal files in either **SCORE** or **MIDI**. The choice resets to WAV when you reopen Csound.

![MIDI export with Opus selected for Singer audio](../../screenshots/singer-csd.png)

| Singer audio format | When to choose it |
| --- | --- |
| WAV · 32-bit float | Keep the original samples and the widest compatibility. This is the default. |
| FLAC · 24-bit | Compress without further loss after conversion to 24-bit samples. If peaks exceed full scale, choose WAV. |
| Opus · 160 kbps | Make a compact copy for sharing. Opus uses lossy compression. |
| MP3 · 256 kbps | Share a lossy copy with someone who uses an MP3-compatible Csound installation. |

For compressed formats, the exporting server needs the corresponding FFmpeg encoder and the recipient’s Csound installation needs a compatible decoder. If either is missing, export again with WAV. The setting leaves live playback, native bundles, other samples and the final Csound mix format unchanged.

Both **SCORE** and **MIDI** include dry stereo audio for the audible phrases. Keep the companion files together, then run the command in the package README. Csound applies gain, width and effects without Orchestron or a voice bank. Move the whole extracted folder together. To change the balance or ambience in Csound, keep the dry audio files and their relative paths intact. The MIDI melody is included for exchange. Editing its pitches leaves the recorded vocal unchanged. To change the sung notes or words, edit the native performance, prepare vocals and export again.

## Transfer a project with its history

1. Open the saved project. If you want current edits in its working copy, choose **Save Performance** first.
2. In **Project → History**, choose **Export with history**. The ZIP includes the last saved working copy, every named checkpoint, their instrument definitions, and the audio files those snapshots use. You can export while viewing any branch. For a Singer project, review the vocal size across all versions and choose **Export with history** again. **Editable only** omits vocal recordings from every version.
3. On the destination installation, stop the instruments, open **Project → Import** and select the ZIP. Choose a **Destination folder** and **Import as new project**. To create a folder first, use **Project → New folder**.
4. The imported working copy opens. In **History**, you can load any earlier checkpoint and branch from it. **Branch from here** follows the working copy’s saved position in the tree.

Each import creates an independent project. If the folder already contains a performance with the same name, the imported working copy gets a copy suffix.

![Importing a saved working copy and its versions into a selected folder](../../screenshots/perform-project-archive-import.png)

## Import a performance

1. Choose **Project → Import** and select an Orchestron performance bundle.
2. In the import options, choose whether to import the performance, its patch definitions, or both. Import both for a self-contained transfer.
3. Resolve any existing names in the conflict dialog.
4. Check the rack and routing, then play and save the imported performance.

![Choose the performance and patch definitions to import](../../screenshots/perform_import_options_dialog.png)

For patch-name conflicts, choose overwrite, rename or skip. For the performance itself, choose overwrite or rename. To omit the performance, change the import options. If several entries match the name in the selected folder, [choose a new name](../instrument_design/instrument_import_export.md#conflict-resolution-patch-name-already-exists).

When you skip definitions or import a performance without them, Orchestron looks for the original instrument ID first. It can also reuse a uniquely named instrument. This includes instruments needed only by Undo or Redo. If a selected instrument changes during import, review the choices again. Check any unresolved assignments before playback.

![Resolve existing patch and performance names](../../screenshots/perform_import_conflict_dialog.png)

## Render an audio file

1. Choose **Apply** for any pending edits in Arrange, set a finite song end and disable looping.
2. Choose **Project → Export… → Audio file**. Select a format and sample rate. Orchestron renders directly at **48 kHz** by default or **44.1 kHz** with a one-sample control interval (`ksmps=1`). Live engine settings stay unchanged.
3. Choose the bit depth or MP3 bitrate. Leave normalization off to preserve the mix, or enable it to set the highest sample peak to −1 dBFS. If a conversion may clip, you can still choose normalization before encoding.
4. Choose **Render audio**. The export captures the arrangement and mix at that moment. Choose **Minimize** to keep editing or open **Project → Export…** again to start another render.
5. The browser tries to download each file when it is ready. If it blocks multiple downloads, select the progress bar and choose **Download** for each file you need.

![Audio export with WAV, sample rate, bit depth and normalization controls](../../screenshots/performance-audio-export.png)

| Format | Choose it for | Options |
| --- | --- | --- |
| WAV | Mastering and further mixing with extra headroom | 32-bit float (default), 24-bit or 16-bit PCM |
| AIFF | Audio workstation interchange | 24-bit (default) or 16-bit PCM |
| FLAC | Smaller lossless copies | 24-bit (default) or 16-bit |
| MP3 | Sharing and listening | 320 (default), 256, 192 or 128 kbps |

The duration estimate includes two seconds for effects. One-shot samples near the end can extend it. The progress bar measures rendered audio time, so a difficult passage can take longer than its playing time. MIDI events are delivered at their calculated sample positions. Timing may differ slightly from a separate MIDI file.

![Rendering progress with elapsed and remaining time, speed, Minimize and Cancel](../../screenshots/performance-audio-progress.png)

### Follow background exports

The thin bar below **Project** shows a different export every second. For example, **2/5** means you are looking at the second of five exports. Hover over the bar or focus it with the keyboard to pause the rotation. When space is tight, look for an underline and a count on **Project**. Exports continue while you use **Instrument Design** or **Audio Settings**. Return to **Perform** to check progress.

![Progress below Project while five audio exports run](../../screenshots/background-tasks-toolbar.png)

Select the bar to reopen a single task or see all **Background tasks**. Choose **Details** to check timing or respond to a clipping warning. **Cancel** stops only that export and removes its unfinished audio. To stop every active export, choose **Cancel all** and confirm. **Clear completed** removes finished tasks from the list without affecting downloaded files.

![Background tasks with individual progress bars, Details, Cancel and Cancel all](../../screenshots/background-tasks-list.png)

By default you can have five active exports in one tab. Queued exports and those waiting for a decision also count. When you reach the limit, wait for a task to finish or cancel one. You can still export an editable performance or Csound package.

By default, the server cancels a render after 15 minutes without contact. Each successful status check restarts the full 15-minute countdown. Returning to the same tab before the timeout lets it reconnect. Use **Download** for restored results. Completed files expire after 30 minutes. The default maximum length is 30 minutes including tails. An unavailable format requires server support.

## Render with Csound

1. Finish the arrangement and set a finite song end. Disable looping for the offline export.
2. Open **Project → Export… → Csound**. Each time you open Csound, **SCORE (.csd)** is selected to embed events in the score. For a separate MIDI file, choose **MIDI (.mid)**.
3. When the performance uses instrument opcodes, samples or cartridges that need companion files, leave **Place companion files in the assets/ subfolder** checked to keep them in `assets/`, or clear it to put them beside the CSD. For SCORE exports with controller sequencers, choose **Maximum deviation** in the same dialog. Select **Export CSD** to continue.
4. Extract the ZIP. Open the included `README.txt` and run its Csound command from the extracted directory.
5. Read `WARNINGS.txt` when present before relying on the rendered result.

The packages render at **48 kHz**, `ksmps=1`, with **32-bit float WAV** output and effect release tails. Keep those settings when you need the documented timing and controller accuracy. Floating-point output retains headroom; check levels before converting to an integer audio format.

For a routed [Autopanner](../instrument_design/autopanner.md) or another instrument using `hrtfmove2`, keep the two 48 kHz `.dat` files in the extracted package. All active instances share the pair. Native performance bundles use Orchestron’s built-in data.

**SCORE** can store a repeated bar of notes or controller changes once and play it at several measure positions. Orchestron uses this automatically when it reduces the CSD size and preserves the exact timing and event order. A variation, such as a shorter final chord, can still appear as individual events alongside the repeated bars. If you edit the CSD, changing a shared pattern affects every measure that uses it.

In `<CsScore>`, the comment above each shared pattern identifies the instrument or gives the MIDI channel and controller number. Each uninterrupted run has its own line. Here, instrument 1 plays the pattern in measures 2 and 3, skips measure 4 and returns to the pattern in measure 5.

```csound
; Pattern 67 | Instrument 1
;   Measures 2-3 | 00:02-00:06
;   Measures 5-8 | 00:08-00:16
```

Measure numbers follow the arranger. Times count minutes and whole seconds from the start of the export. Each range ends at the end of its last measure or at the export cutoff, whichever comes first. Release tails are excluded. To find the individual calls, look under each measure heading for the pattern number in the fourth field after `i` (`p4`).

Live playback and both exports use the same Csound synthesis code for **fm_dx7**. For a sample-by-sample comparison, set the live performance to 48 kHz and `ksmps=1` and use the same preset, note and controller timings, and mix. A different live control interval changes when the DX7 envelopes update.

Audio file and both CSD exports start from the mixer and rack’s initial settings and follow sequenced changes to **Live** controls while a note sounds. If a Step or Gate track has [No startup reset](controller_sequencers.md#step-editor-and-reset-value) enabled, empty opening steps leave the receiver at its starting value. SCORE shares CC automation across consumers and stores constant rack controls at initialization. Both modes include instrument instance settings and seed enabled manual MIDI controller values on their selected channels. Live keyboard gestures are not recordings and are not added to the exported arrangement.

Each user-defined instrument opcode (UDO) has its own `.udo` file, including helper opcodes. Instruments that use the same opcode share one file. To edit its implementation, follow the `#include` path in the main CSD. Keep the extracted folder structure when moving or sharing a render package.

The folder choice also applies to Sample Player audio, GEN01 samples, SoundFonts, DX7 cartridges and analysis files.
The CSD resolves these files relative to its extracted folder. A Sample Player note triggered just
before the end of the range can play to completion before the effect tail ends.

### Remove unused instrument branches

In **Project → Export… → Csound**, choose **SCORE (.csd)** and check **Remove unused instrument branches** to make a smaller file for this arrangement. Leave it unchecked (the default) if you plan to edit the CSD to play other notes or velocities later. This option affects only the exported copy.

For example, if the [Analog Drumkit](../supplied/analog_drumkit.md) plays only bass drum and snare, the export can leave out the other 15 drum voices. Look above the instrument in `<CsInstruments>` to see what remains.

```csound
; Optimized for exported score
; Switch kit | Retained 2 of 17 explicit cases
; MIDI notes: 35 (Bass drum), 38 (Snare)
; Other MIDI notes select Default Silence
```

Orchestron checks each rack instance against the notes in the exported range, including transposed notes and arpeggios. It can remove unused [If and Switch](../instrument_design/control_flow.md) branches selected by note number, simple velocity comparisons or fixed values. It keeps uncertain branches, including those selected by changing controls or formulas. Shared controls and files stay in the package when another part still needs them.

![SCORE export with Remove unused instrument branches unchecked, controller accuracy and companion-file location](../../screenshots/performance-csound-export.png)

## Controller accuracy

Both exports include [Gate Mode](controller_sequencers.md#gate-mode) pulses, HOLD extensions and automatic resets. Curve approximation does not change gate timing.

SCORE export preserves eligible original controller curves. Where a curve needs approximation, **Maximum deviation** accepts **1–10 CC units**, default **1**, on the 0–127 MIDI scale. A larger allowance can reduce data at the cost of accuracy. Changing the allowance may have no effect when original curves can be used directly. Step patterns and abrupt resets retain their events.

Any actual curve approximation is described in the exported warnings. MIDI export retains the captured MIDI events.

## Which instruments are rendered

Native bundles retain the complete rack. Offline CSD exports select note instruments assigned to devices and continuous instruments used by routes, Master or inserts. Assigned devices count even when stopped or empty. Continuous generators with direct output are included; unused rack instances and their exclusive assets are omitted.

Bypassed inserts pass their inputs onward without processing. Their exclusive assets are omitted from the CSD package, while native bundles preserve them for later use. Direct output paths retain their documented Master bypass behavior.

## Assets and export limits

Upload or import samples, SoundFonts and analysis files through Orchestron so you can include them when sharing a project.

Offline exports must be finite. The range and its absolute end are limited to 65,536 transport steps, with at most 16 notes on one step and an event budget of 200,000. If an export exceeds a limit, shorten or simplify the exported arrangement.

Native export and import share a default limit of 128 MiB for the performance and its embedded instrument definitions together. For ZIP files, the limit applies to the unpacked JSON. CSD export requests use the same limit. Saving a performance and recovering the workspace each have a separate 128 MiB default. If you transfer a bundle between installations, check that the destination allows the same sizes.

Orchestron uploads your file once while you choose how to handle conflicts. Cancelling clears the temporary copy. If the preview expires after 15 minutes, select the file again. The original file stays unchanged.

## Compatibility and recovery

Use a current Orchestron version to open performances using newer features. Older supported performances retain their music when imported; missing newer settings receive defaults. Review routing and the internal Master when opening older files. Incompatible arranger history may be discarded with a notice while the performance remains usable.

If you receive a raw sequencer snapshot, you may also need the matching instruments. Choose a native performance export for a complete backup.

See [saving and workspace recovery](../configuration/persistence_and_defaults.md), [instrument import/export](../instrument_design/instrument_import_export.md), or the [optional authoring tools](../appendix/performance_creator_skill.md).

**Navigation:** [Up](performance.md) | [Previous](live_status_and_safety_controls.md) | [Next](../supplied_workflows.md)
