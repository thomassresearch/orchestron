# Audio mixer and routing

**Navigation:** [Up](performance.md) | [Previous](sample_player.md) | [Next](performance_controllers.md)

<a id="control-api"></a>

Open **Perform**, then select **Mix** beneath the project and transport controls. In the row directly below **Mix**, choose **Mixer** for channel strips, **Rack** for instruments or **Routing** for audio connections. In **Mixer**, select a strip to adjust its gain, balance and existing sends. Open **Routing** to connect its outputs. The pinned Master controls audio routed into it. A **Direct Audio Output** badge identifies paths that bypass Master. These strips still respond to their own fader, balance, mute and solo.

Leaving Mixer releases its visible meters. When you return, the channel bank recalls its scroll position and shows current levels. Audio keeps playing while you work in another view.

The **?** beside **Arrange / Live / Mix** explains how the three Mix pages work together. For help with channel levels, instrument assignments or audio connections, select **Mixer**, **Rack** or **Routing** and use the **?** in that row. Help is available in English, German, French and Spanish.

![Mixer integrated help](../../screenshots/mixer-integrated-help.png)

<a id="mix-in-the-workspace-preview"></a>

## Mix a performance

Open **Mix → Mixer** to balance the performance. Scroll the instrument and return strips left or right. **Master** stays on the right, and the stereo **Audio Output** meter below the strips shows what reaches the speakers. If Master is muted and that meter still moves, look for a strip marked **Direct Audio Output**. Mute that strip to check its contribution.

![Mix → Mixer with the First Sound strip on the left, Master on the right and the stereo Audio Output meter below](../../screenshots/first-performance-mixer.png)

Leave **Samples** open and start a preview. Use the kit’s **Mute** to silence and restore it, **Solo** to hear it on its own, or the dB field to match its level. These controls and the selected insert’s **Bypass** stay at the top of the strip. Scroll inside the lower part of the strip for pan, sends and routing.

![A running sample preview below its channel, with gain, Mute, Solo and a named insert beside Bypass](../../screenshots/perform-mix-sample-comparison.png)

Select a strip name and open **Instrument controls** to adjust the instrument and its insert effects together. Shift-click another strip name or compact rack entry to add it to the selection. Shift-click it again to remove it. A plain click selects a single instrument. The Inspector and **Samples** follow the most recently selected instance. Its patch number and MIDI channel distinguish two copies of the same sound.

To automate an effect, assign a CC to a **Live** control in **Mix → Rack**. Its [Effect MIDI channel](performance_controllers.md#receive-midi-cc-in-a-performance) follows the insert owner or mixer automatically. Choosing a fixed channel changes only that effect’s control input. The strip’s gain, balance and send assignments keep their own routing.

![Compact knobs for Ambient Wavetable Cloud, its Stereo Chorus insert and Ambient Rounded Sub in the expanded dock](../../screenshots/perform-mix-instrument-controls.png)

When **Instrument controls** leaves less room above the editor, the gain faders turn horizontal. The cyan fill runs from silence at the left edge to the knob. Read or enter the exact gain in the dB field beside it.

![Compact mixer strip with the cyan gain fader set to −14.4 dB](../../screenshots/compact-mixer-gain.png)

When the editor fills the pane, its header brings the focused channel, Master and the stereo **Audio Output** meter with it. On a short or narrow screen, use **Mixer channel** to switch between the focused instrument and Master. You can mute Master, adjust its level or compare a Master insert while the same sample or instrument stays open.

To hear an insert change on a sustained sound, open **Keyboard** and hold a note or Autochord. You can start the chord in Live and carry it into Mix. With Space or Enter held on a piano key, drag a live insert knob with the mouse. On a touch screen, hold the key with one finger and turn the knob with another. Selecting an instrument for editing keeps the keyboard on its original MIDI channel.

![A held keyboard chord while adjusting the routed instrument’s filter cutoff in Mix](../../screenshots/perform-mix-held-chord.png)

Use **Compact rack → Instrument controls** to open the whole selection below the Arrange timeline, or in Mix when opened from Live. In the full **Mix → Rack**, adjust controls directly on each instrument card. **Samples** and **Routing** follow the most recently selected instrument. In Arrange or Live, **Manage rack** opens the full Rack. In Mix, select **Rack** in the second navigation row to assign, reorder or remove instruments.

Open **Routing** while listening to inspect destinations, exact channel mappings, the routing diagram and diagnostics. Gain, balance, Mute/Solo, existing send controls and eligible insert Bypass work during playback. To change connections, choose **Stop to edit routing** to the right of **Instrument controls**. To change the rack, choose **Stop to edit rack** in **Rack**.

![Routing toolbar during playback, with Stop to edit routing beside Instrument controls](../../screenshots/routing-playback-toolbar.png)

## Build your first mix

1. In Instrument Design, choose **New instrument → Playable instrument**, name the draft and **Save** it. Create and save an **Audio effect** when you need a processor. The built-in effect is a stereo pass-through starter; add your processing inside its graph.
2. Open **Compact rack**, choose **＋** and select the saved instrument. Read the MIDI channel on its entry. To change it, open **Mix → Rack**. Guided instruments connect to the fixed internal Master automatically. For existing patches, inspect their destination labels and use **Route through Master** if needed.
3. Choose **Mix → Mixer**. Above each instrument name, a small label shows its rack patch number and MIDI channel, for example **Patch 2 · MIDI Ch. 3**. Continuous instruments and effects show **Patch 4 · Continuous**. Patch numbers match the rack even when insert processors have no separate mixer strip. Each strip header selects its source for the routing editor. The Master strip stays pinned at the right; scroll horizontally when the rack has many strips. Strips follow the instrument rack’s order, with note-triggered instruments before continuous returns. Stop the instruments and drag the rack’s `::` handles to reorder within either group. This changes display order only; insert processors remain in their owner’s insert chain.
4. Start with 0 dB gain and centered Pan / Balance. Open **Mix → Routing** to connect outputs and add inserts while stopped. Click **Check routing** in the graph toolbar.
5. Click **Start Instruments** and play via a piano roll, sequencer or MIDI input. Change gain, balance, mute/solo and existing send settings while listening. Watch strip meters and the final Audio Output meter.
6. Use **Save Performance** to retain this mix. Stop the engine before adding/removing routes, replacing assignments or reordering inserts.

<p align="center">
  <img src="../../screenshots/perform_mixer_sends_inserts_master.png" alt="Ratchet drums demo mixer with patch numbers, MIDI channels, continuous effect labels and pinned Master" width="900" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Live “Ratchet drums demo” mixer, stopped: the strips show their rack patch numbers and MIDI channels or Continuous above their names, with Master pinned at the right. World Drumkit and Flute have post-fader send controls for Reverb Effect; both sends are set to silence (−∞ dB). This performance has no insert processors.</em></p>

## Automate a fader, pan or send

In **Mix → Mixer**, expand **MIDI automation** on the strip and choose a CC for **Gain**, **Pan / Balance**, or an existing send. On a controller sequencer, select the same CC and MIDI channel, then draw a curve or enter steps. The strip keeps its initial setting until the first matching message arrives. Choosing a different CC or **Off** restores that setting.

The moving fader or knob and the amber readout show the live MIDI value. A stationary mark shows your initial position. Hover to compare both values and check the channel and CC. Adjust the control by hand to change both values. The next matching CC can move it again.

To keep a position you like, tap **⋯**, right-click the control or press **Shift+F10** with the control focused. Choose **Use current value as initial value**. **Save Performance** stores the initial values, MIDI assignments and sequencer edits. You can save while the mix is moving.

![Glass Keys gain, balance and send following MIDI, with the menu for keeping the live gain](../../screenshots/mixer_midi_live.png)

**Pause** holds the song’s values for **Resume**. **Stop** restores the initial positions of the controls last moved by the song, even if the engine stays on. Independent Manual pads and live MIDI can still drive the mix while the engine runs. A loop continues from the current mix. A natural ending lets tails ring out before the next fresh Play restores the starting mix.

For example, set a reverb send to **−18 dB** and assign its CC. On a [Step Mode controller track](controller_sequencers.md#step-editor-and-reset-value), enable **No startup reset**. Leave bars 1–8 empty, start increasing the send at bar 9 and reach **116** (0 dB) at bar 16. Save there, then stop and play again. The first eight bars still use −18 dB.

Playable strips and their sends listen on the instrument’s MIDI channel. Master and independent effects, including shared returns, listen on the **Mixer MIDI channel**. Set it on Master. It defaults to **16** and works even when there is no instrument on that channel. If an arpeggiator uses the same input channel, assigned mixer controls still receive their CCs, even when the arpeggiator is off. In Bypass, the arpeggiator also forwards the CC to its output channel.

![Mixer MIDI assignments for a playable instrument, a reverb return and Master](../../screenshots/mixer_midi_automation.png)

In this example, channel 3 CC 21 controls how much Feral Wire enters the reverb. Assigning gain on the Reverb strip would change the wet level for all sources. Channel 16 CC 23 fades the mix reaching Master. Audio routed directly to Audio Output bypasses that fade.

Gain and sends reach silence at value 0. A strip reaches unity (0 dB) at 106 and a send at 116. Pan centers exactly at 64. Multiple controls assigned to the same channel and CC move together. Audio file and both CSD exports follow the sequenced moves through release tails. An unused assignment adds no Csound processing.

## Signal flow

| Path | Processing order |
| --- | --- |
| Instrument | Summed voices → Perform inserts → pan/balance → fader → destination |
| Pre-fader send | After inserts → send amount → destination |
| Post-fader send | After pan/balance and fader → send amount → destination |
| Return | Summed inputs → effect patch → inserts → balance → return fader |
| Master | Incoming routes → internal stereo bus → inserts → balance → Master fader → Audio Output |

Effects drawn inside an instrument graph run per voice. Perform inserts receive summed voices. Each inserted effect is a dedicated rack instance. Reordering an insert changes explicit connections; if custom connections no longer form a simple chain, **Custom routing** preserves those connections.

Additional output groups retain their own port names and mappings. They share the owning strip's gain and mute; inserts process the designated main output. Custom routes can express other processing arrangements.

### Inserts versus shared returns

An **insert** processes one strip in series after its voices are summed. Stop the instruments and open **Mix → Routing**.

1. Click **＋ Add insert** on an instrument, return or Master card. Choose a saved continuous effect with matching audio inputs and outputs. Repeat to append another instance.
2. To insert at a particular position, click the purple cable between two stages and choose an effect. The menu names both ends. Clicking the first cable inserts before the first processor. Clicking the return cable appends after the last one.
3. The numbered rows on the owning card show processing order from top to bottom. Drag a row’s grip and release at the highlighted line in the same list. You can also open the row menu and choose **Move earlier** or **Move later**.
4. Open the row or the processor card’s **⋯** menu for **Bypass**, **Edit patch** or **Remove insert**. Removing an insert reconnects the remaining serial chain and removes its nested inserts. The library patch remains available.

Press **Escape** to close an insert menu and return to the control that opened it. Clicking elsewhere, tabbing out of the menu or switching windows also dismisses it.

![The effect picker opened from a purple cable in the Glass Keys insert chain, with the search field focused.](../../screenshots/perform-routing-insert-chain.png)

To lay out a chain by hand, drag each effect by its heading. Place the next effect to the right and its input faces left. Stack it below the preceding effect and its input moves to the top. The output at the other end of the purple cable turns to meet it. You can reverse either direction or turn a corner. The numbered insert list on the strip sets the processing order. **Save Performance** remembers your card positions.

![Guitar insert chain with a downward connection from Tube Overdrive to Stereo Chorus, a rightward connection to Stereo Delay and an upward return to the guitar.](../../screenshots/perform-routing-insert-positions.png)

To nest an effect, click **＋ Add insert** on the processor’s own card. Rack patch numbers distinguish copies of the same effect. Bypass is also available during playback.

For a custom-wired chain, edit individual connections in the graph. Removing an insert from a custom chain preserves connections between the surviving instances. Removing an entire instrument from the rack also removes its dedicated inserts, their connections and their mixer settings.

A **return** is a continuous rack instance that can receive sends from several sources and has its own mixer strip. Add it with **Add instrument/effect**, connect its output to Master, then add sends from the source strips. For a parallel reverb/delay arrangement, design the return patch to output the desired wet signal; the starter pass-through would merely add another copy of the dry signal.

### Compare inserts with Bypass

Choose a processor in the strip’s **Inserts** selector and press **Bypass**. Press **Bypassed** to hear the effect again. The selector includes nested effects and shows each processor’s rack patch number, so you can distinguish two copies of the same patch. In **Instrument controls**, each insert card also has its own Bypass. Both controls follow the same processor. You can compare inserts during playback with several instruments selected. Open the strip’s **Inserts** list to see the full chain. Stop the instruments to reorder or remove an insert.

Bypass passes that effect’s main input to its main output, using the declared channel order. A 20 ms crossfade suppresses abrupt transitions. The selected effect’s output, including its tails, fades out; downstream effects keep processing and can retain their own tails. The bypassed processor keeps receiving audio and running internally, so reactivation retains its current state. Live bypass does not reduce CPU use.

For example, bypassing Distortion in `Instrument → EQ → Distortion → Reverb` lets Reverb receive the EQ output directly. Other inserts, including inserts nested inside the bypassed processor, retain their own states. Strip gain/balance and mute/solo still apply. Additional effect outputs have no dry substitute and fade to silence. Bypass requires matching main input/output channel counts; an incompatible mapping disables the button. Bypass does not infer or compensate a patch’s internal processing latency.

The control is available only on continuous instances assigned as inserts, not on standalone generators, shared returns or note instruments. New inserts default to Active. Each instance’s state survives Save/Load, Clone, autosave and native JSON/ZIP bundles without changing its library patch. Match listening levels when comparing effects that change volume.

Both **CSD (MIDI)** and **CSD (SCORE)** omit bypassed effect synthesis, initialization, performance-controller channels and assets used only by those effects. Incoming audio connects directly to downstream consumers; necessary strip and route controls remain. Exported CSDs contain no live bypass crossfade stage. Native exports retain all effect definitions so they can be reactivated after import.

<p align="center">
  <img src="../../screenshots/perform_insert_bypass.png" alt="Mixer insert chain with an active effect and a bypassed effect" width="900" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Each insert has its own Bypass control and explicit state. The remaining chain stays active.</em></p>

### Add a stereo send

1. Stop the engine. Add the saved effect as a rack instance and use its **Route through Master** button to connect its main output.
2. Open **Mix → Routing** and leave **Individual ports** off. Click the instrument’s stereo output socket and choose **Send**.
3. Choose the return by name or click its highlighted input jack. **Choose on graph** dismisses the list while you place the cable. The new cable shows its channel mapping and gain.
4. On the source strip, find **Send → [return name]**. New sends start at silence; enter a value such as -12 dB to hear the return.
5. Choose **Post-fader** when the send should follow the source's fader/balance, or **Pre-fader** for an independent send amount. The source's Mute still silences either kind of send.

Adding a send does not replace the main output route. Avoid adding duplicate connections: parallel paths sum and can increase output level. Up to 1,024 individual channel connections and 64 rack instances (including processors, excluding internal Master) are supported; a stereo pair uses two connections.

## Controls

- Faders span −60 to +12 dB, with an exact-silence position below −60. Clearing the numeric value selects silence. Double-click resets to 0 dB.
- Sends span silence to +6 dB. New sends start silent and post-fader. Pre/post can change during playback.
- Rotary controls support vertical dragging, arrow keys, Page Up/Down, Home/End, exact numeric editing and double-click reset. Shift-drag provides finer adjustment.
- Stereo balance preserves both channels at unity in the center and attenuates the opposite channel toward either side. Explicit mono-to-stereo routing uses equal-power pan. Custom mono mappings stay unchanged.
- Mute blocks all outgoing paths, including pre-fader sends. Processors keep running, allowing downstream tails to decay.
- Multiple solos are allowed. Solo preserves required upstream inputs and downstream processors. Soloing a return excludes its sources' unrelated dry branches. Mute takes precedence. Master has no Solo control.
- Gain, balance, send and mute/solo changes take 20 ms. A sequenced change on the first beat also takes 20 ms in playback and exports. For a silent opening, save the fader at silence and start your fade from there.

Meters show stereo peak and RMS. CLIP indicates a peak at or above 0 dBFS; no automatic limiting, normalization or clipping is applied. The final **Audio Output** meter includes Master and direct paths. Connectivity diagnostics describe structure; meters measure actual audio activity.

## Routing and repair

Open **Mix → Routing**. Each card is one rack instance. Its rack number, MIDI channel or **Continuous** label, and short ID distinguish copies of the same instrument. Master and the final **Audio Output** have separate cards. Drag a card by its heading to arrange it, then use **Save Performance**. To move a card with the keyboard, Tab to its heading and use the arrow keys. Hold Shift for one-pixel adjustments. Card positions survive reopening, autosave and native performance export/import. Performances without saved positions open with an automatic layout. Pinch on the canvas for fine zoom adjustments. Select an instrument and choose **Instrument controls** to open its knobs. To change the rack, choose **Rack** beside **Routing**.

Routing opens with all cards in view, including instruments with no track or audio connection. When you return, it keeps your zoom and position unless a new card falls outside the view. In that case it fits the graph again. **Show all** clears the feedback filter and fits every card without changing card positions.

1. With the instruments stopped, click an output jack and choose **Main output**, **Send** or **Custom routing**.
2. Choose a destination by name or click a highlighted input. **New effect from library…** creates a dedicated return and shows its onward output. Choose Master for a compatible stereo output or connect the output manually. Press **Escape** to cancel a pending connection. Clicking away or moving focus out of an open port menu also discards the pending cable. Use **Choose on graph** to close the menu and place the cable with the mouse or keyboard.
3. Stereo sockets connect both channels in their declared order. Turn on **Individual ports** to wire a single channel, cross left and right, or connect an auxiliary output to a particular inlet. **Custom routing** also exposes the **Before inserts** output and **Insert return** input.
4. Select a cable to inspect its exact channels and processing stages. **Reconnect source** or **Reconnect destination** moves that end while retaining the send’s settings. **Remove** deletes the selected connection. For a single-channel repair, enable **Individual ports** first and select that channel’s cable.

Choose **Auto layout** to replace manual card positions and fit the signal path on screen. Serial inserts sit below their strip in processing order. Follow the purple feed down to the first effect, across the chain and back up from the last effect. Main and Send cables use separate lanes around intervening cards.

![The lead guitar feeds Tube Overdrive through two facing jacks. Separate Main and Send cables connect the guitars to Master and Reverb Effect.](../../screenshots/perform-routing-sunlit-strings.png)

A dashed cable shows an automatic direct output. A patch with a direct output can reach the speakers independently on each channel. An explicit main route redirects that channel. Sends and custom routes can run alongside the main route. Select a send to adjust its gain or pre/post tap while listening.

Use the rows on each strip card to edit its [insert chain](#inserts-versus-shared-returns). Purple cables show the feed from **Before inserts** and the return to the processed strip. A shared return has its own strip and accepts sends from multiple instruments.

Select a destination card and choose **Incoming connections** to find a cable by its source and channel mapping, even when several cables overlap. In **Exact channel mapping**, choose one channel to reconnect or remove it individually. A missing instance or port stays visible in the graph so you can select and reconnect its cable. Select a processor with an invalid owner to remove that assignment.

When parallel cables share a destination group, **Remove** deletes the selected cable or channel. **Remove connection group** deletes all the connections in that group together. The button shows how many channels it will remove.

**Route through Master** replaces the selected strip's main routes with stereo connections to the designated Master in this performance. Sends and custom routes are retained. Master is a fixed internal stereo output with volume, balance, mute, meters and effect inserts. It is always available, has no editable patch and occupies no library entry or rack slot. Its controls and inserts belong to the performance. **Audio Output** remains available as an editable starter for custom output processors.

New guided instruments connect to Master automatically. Loading an older performance preserves its authored direct/custom paths. Master gain or mute affects only paths routed into Master: a direct strip can still be audible. Check the **Direct Audio Output** badge and the final Audio Output meter when tracking down sound that remains after lowering Master.

Topology changes require stopping the engine. **Stop to edit routing** makes that action explicit. Existing mixer controls remain live, including with **Parallel playback** enabled: faders, balance, mute, solo, sends and insert bypass continue to affect the sound. Invalid references and genuine feedback cycles block playback and CSD export. Broken routes remain available for repair. Unused ports, incomplete stereo pairs and parallel direct/processed paths are warnings.

### Troubleshoot routing and silence

Routing checks run automatically while the diagram is open in **Mix → Routing**. The number beside **Check routing** counts the reported issues. Click the button to repeat the check and open the full report inside the graph. A red outline marks an error. Amber marks a warning, such as an unused port or a muted strip. Enable **Individual ports** to see which channel of a stereo pair needs attention. Meters show measured audio activity.

Select a diagnostic to highlight its card or cable. The view moves only as far as needed to reveal the card. Choose **Back to overview** to restore the zoom and position from before the first diagnostic you selected. Neither action changes the wiring.

![Routing highlights an unconnected Supersaw alongside two instruments routed to Master. Back to overview is beside Show all.](../../screenshots/routing-diagnostic-overview.png)

Invalid insert assignments appear in red, including an insert whose processor or owning strip is missing, or which refers to itself. These errors are detected even when all visible connections to the deleted instance have already been removed. Backend validation failures appear directly beside **Check routing**. After an edit, the graph clears the previous check and displays results for the current mix.

Feedback loops appear above the mixer strips as soon as their connections are present. Each path lists instrument and effect names, instance IDs (to distinguish repeated uses of a patch), MIDI channels, exact audio ports and processing stages. **Before inserts** is the instrument's raw output; **Processed strip** is its output after insert returns; **Input** feeds the effect's processing. Ordinary insert chains returning to their owner's strip are valid.

Choose **Show offending connections** to open the routing diagram and enable **Only feedback connections**. Red borders and **Feedback loop** badges identify the affected strips, inserts, sends and route groups. Select a cable to inspect its exact channel mapping or remove an individual channel connection. Turn off the filter to inspect surrounding routes. Highlights update immediately after a routing edit, and all connections become visible again once the loop is gone.

The display shows one closed path for each connected group of feedback loops and highlights every cyclic connection in that group. A group may contain additional overlapping loops. Unrelated incoming routes and downstream output routes are not highlighted. Break every remaining loop, including both stereo channels; muting, bypassing or lowering a send does not remove its processing dependency.

For example, sending a lead's processed strip into its own Reverb insert closes **Lead → Reverb → Stereo Widener → Lead**. Use a separate shared Reverb instance with its own output return if that is the intended effect. The filtered routing view below shows a shorter loop between Glass Keys and its insert.

<p align="center">
  <img src="../../screenshots/perform-routing-canvas-feedback.png" alt="Filtered routing canvas with the processed Glass Keys send and its insert return highlighted in red" width="1000" style="max-width: 100%; height: auto;" />
</p>

| Symptom or diagnostic | What to check |
| --- | --- |
| Repair route / Missing reference | Restore the referenced patch or select the affected cable and reconnect its source or destination to the correct port. |
| Invalid insert ownership | Repair the insert assignment that refers to a missing instance or to itself. Removing audio connections alone does not repair an invalid insert assignment. |
| Feedback cycle | Follow the named path and choose **Show offending connections**. Remove or redirect a connection on every affected channel. Playback and CSD export remain blocked until all cycles are resolved. |
| Connect an audio output / Select an audio source | Follow the source to an output sink; route audio into effects that require inputs. |
| Complete stereo mapping / Unused ports | Check both channel mappings and the declared audio groups. These structural warnings do not prove a patch is silent. |
| Review parallel output paths | Check whether both direct and processed copies intentionally reach the output. Serial insert chains, including Master inserts, do not trigger this warning. |
| Muted or silent path | Clear Mute or raise a fader/send from silence; also check active solos and whether the source is producing notes/audio. |
| CLIP | Reduce gain along the contributing paths. No limiter is applied automatically. |

The same routing diagnostics appear in CSD exports. A serial insert feeds back into its owner's strip before reaching Audio Output. A parallel-output warning means the other branch can reach Audio Output through a separate exit, such as a shared effect return or an additional output from an insert processor.

<p align="center">
  <img src="../../screenshots/perform_routing_diagnostics_silent_path.png" alt="The graph report identifies the muted Glass Keys strip" width="900" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Glass Keys has a valid route to Master. Selecting its mute warning brings the strip into view.</em></p>

<p align="center">
  <img src="../../screenshots/perform_routing_invalid_insert.jpg" alt="Routing diagnostics showing an invalid insert assignment and its failed routing check beside Check routing" width="900" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Selecting the missing insert in the report reveals its card and the option to remove the invalid assignment.</em></p>

## Persistence and compatibility

Save Performance retains routes, strip gain, balance, mute, bypass, sends, inserts and instance settings. Clone and native exports preserve them too. Mixer automation recording is not included. See [Performance Import / Export](performance_import_export.md) for portable backups and offline rendering.

Older performances are upgraded when opened. Older Level controls become audio gain; they no longer scale note velocity, so velocity-sensitive instruments can change timbre. Authored note velocities are retained.

## Upgrading existing Masters

The current Master is a fixed output strip. Customized older Master instruments remain as processing instruments routed into it. If a legacy Master is missing, stop playback and use **Replace missing Master with internal output**. Select any flagged cable in the graph to check its channel mapping, then save the performance.

**Navigation:** [Up](performance.md) | [Previous](sample_player.md) | [Next](performance_controllers.md)
