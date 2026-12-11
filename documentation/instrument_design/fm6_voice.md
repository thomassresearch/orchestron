# FM6 Voice

**Navigation:** [Up](orchestron_nodes.md) | [Previous](orchestron_nodes.md) | [Next](dx7_voice.md)

The Orchestron virtual opcode `fm6_voice` is a dry six-operator synthesizer inspired by 1980s FM sounds. Each sine operator has its own tuning, level, velocity response and ADSR envelope. Operators modulate other operators or contribute directly to the output. The node uses simplified phase modulation and has no SysEx importer.

For Yamaha SysEx programs, use the [DX7 Voice Editor](dx7_voice.md). [Compare the two FM editors](orchestron_nodes.md#which-fm-editor-should-i-use).

<a id="start-with-almost-dx7"></a>

To play the supplied instrument or browse its 32 presets, see [Almost DX7](../supplied/almost_dx7.md).

## Design a voice

Add `fm6_voice` from the **fm** category and click its **FM6** button. The node initially shows frequency, velocity and preset sockets. Expand **Performance inputs** for the others; connected sockets stay visible when collapsed. Double-click a socket to edit its value or formula with the Input Formula Assistant.

![FM6 editor showing five modulators feeding one carrier, with percentage labels on the modulation arrows](../../screenshots/fm6_voice_editor.png)

1. Choose a starter or **Custom voice (0)**.
2. Choose an algorithm and follow the amber arrows from modulators or the cyan lines from carriers to **Dry output**. Thicker amber arrows carry more modulation. Thicker cyan lines indicate higher carrier levels. The loop on operator 6 shows voice feedback.
3. Click an operator in the diagram, or focus it and press **Enter** or **Space**. Drag a slider or type an exact value. Each operator shows its frequency ratio, detune in cents, envelope and level. The white tick on the level bar marks its level at minimum velocity. Hover over an operator for exact values. **Copy operator** and **Paste operator** transfer all its settings.
4. Adjust voice feedback above the diagram. Expand **Performance inputs** for brightness, envelope scaling, vibrato, feedback override and output gain.
5. To listen while editing, start **Audition** before opening **FM6**. Play the keyboard inside the editor or enable **Autoplay** to repeat the last note or chord while adjusting operators. Each new note takes the current voice, including its algorithm. Held notes and release tails finish with their original settings.
6. **Apply to draft** keeps your edits. **Cancel**, **Close**, **Escape** or clicking the backdrop restores the settings from when you opened the editor. Save the instrument to keep the voice in your library.

Editing an operator, a branch weight, voice feedback or the algorithm copies the starter into **Custom (0)**. Browsing starter presets preserves custom settings. The starter bank itself is unchanged by edits.

Graph-driven fields identify their source and preserve their connections and formulas. The corresponding performance fields are read-only. A connected preset input takes priority over the dialog selection: the dialog then browses voices while the graph decides which sounds. To hear custom edits in Almost DX7, disconnect the preset controller or extend its minimum to **0** and select **0**.

### Adjust a modulation branch

Drag an amber arrow or its percentage **up** to send more modulation to that destination, or **down** to send less. Click the arrow to enter an exact **Branch weight** from **0** to **1**. You can also focus it with **Tab** and use the arrow keys. The other branches keep their weights.

The arrow’s thickness and percentage show the source operator’s **Level × Branch weight**. For example, a level of **80%** and weight of **0.625** give **50.0%**. A weight of **0** leaves a dashed, silent route you can still select. A disabled source also sends **0.0%**. All branches start at **1** in starter voices and older patches. Weights follow their operator pair when you change algorithms. During audition each new note picks up your edits, and **Cancel** restores the opening weights.

![Shared modulation with four independent branches and the selected branch weight](../../screenshots/fm6_branch_weights.png)

## Eight algorithms

Arrows mean “modulates”; audible outputs are mixed. These are Orchestron numbers, not Yamaha's original numbering. Operator 6 can feed back into itself in every algorithm.

| No. | Name | Modulation paths | Audible operators |
| --- | --- | --- | --- |
| 1 | Three pairs | 2 → 1; 4 → 3; 6 → 5 | 1 + 3 + 5 |
| 2 | Two stacks | 3 → 2 → 1; 6 → 5 → 4 | 1 + 4 |
| 3 | Four plus two | 6 → 5 → 4 → 3; 2 → 1 | 1 + 3 |
| 4 | Deep stack | 6 → 5 → 4 → 3 → 2 → 1 | 1 |
| 5 | Parallel modulators | 2, 3, 4, 5, 6 → 1 | 1 |
| 6 | Shared modulation | 6 → 5; 5 → 1, 2, 3, 4 | 1 + 2 + 3 + 4 |
| 7 | Stack, pair and sine | 6 → 5 → 4; 3 → 2; 1 directly out | 1 + 2 + 4 |
| 8 | Six carriers | All operators directly out | 1 + 2 + 3 + 4 + 5 + 6 |

Three pairs suit layered electric pianos and bells; two stacks allow separately evolving layers. The deep stack produces complex metallic spectra. Six carriers works as a small additive organ: Brightness has no effect there, although operator-6 feedback still works.

## Operator controls

| Control | Range | Meaning |
| --- | --- | --- |
| Enabled | On/off | Silence this operator and its modulation contribution. |
| Ratio | 0.25–32× | Frequency relative to the played note. Fractional ratios support inharmonic sounds. Each tick on the left scale is an octave. The tall tick marks 1×. |
| Detune | −100–100 cents | Fine tuning relative to the ratio. The right scale centers on zero, with flat to the left and sharp to the right. The first 10 cents occupy half of each side so small offsets are visible. |
| Level | 0–100% | Volume for a carrier; modulation depth for a modulator. |
| Velocity sensitivity | 0–100% | At 0, velocity has no effect. At 100, level follows normalized velocity. |
| Attack | 0.001–10 s | Rise from zero to full level. |
| Decay | 0.001–20 s | Fall from full level to sustain. |
| Sustain | 0–100% | Level after attack and decay while held. |
| Release | 0.001–20 s | Fade from the current level after note-off. |

As you drag either tuning slider or type a value, the dot beneath its exact readout moves. For example, a ratio of **3×** falls between the **2×** and **4×** ticks, and a detune of **+6 cents** sits just to the right of center.

Each operator’s envelope redraws as you drag a slider or type a value. Dots mark the attack peak, the start of sustain, note-off and the end of release. The horizontal scale is logarithmic so you can see short stages alongside long ones. Sustain height shows the selected percentage. The drawing uses a short hold for illustration. When playing, the note holds until you release the key.

A modulator's envelope changes timbre; a carrier's envelope changes audible level. Short modulator decays create bright attacks with softer bodies.

## Opcode inputs and output

Connect `cpsmidi.kfreq` to Frequency and `ampmidi.iamp` to Velocity, with `ampmidi` scaled to **1**. No external amplitude envelope is needed: FM6 includes six operator envelopes. Connect its mono output through `pan2` to Stereo Output.

Frequency can change during a note. All other inputs initialize with each new note. FM6 supports polyphonic note-activated instruments; Continuous and `midi_legato` are not supported.

FM6 also exposes **Feedback override** and **Vibrato rate**. Override **−1** uses the voice's feedback; **0–100%** replaces it. Thus each starter retains its own feedback when switching presets. Vibrato rate spans **0.1–12 Hz**. Voice feedback spans **0–100%** and always belongs to operator 6.

Carriers use a fixed mix scale, so changing algorithms does not normalize loudness. Adjust carrier levels and Output as needed. Extreme ratios, modulation and feedback can produce aliasing on high notes; reduce those settings for cleaner tones.

**Navigation:** [Up](orchestron_nodes.md) | [Previous](orchestron_nodes.md) | [Next](dx7_voice.md)
