# Orchestron

Here’s the strange, delightful thing about music software: most of it assumes the instrument already exists. Then it gives you knobs. "Orchestron" flips that around.

You don’t load a synthesizer.
You invent one.

Orchestron is a visual instrument workshop built on the power of Csound — not a preset browser, not a plugin rack, not a timeline with tracks stacked like office paperwork. You design sound from signal flow upward. Oscillators, envelopes, filters, physical models, control signals — connect them, and the instrument comes alive while you hear it.

Read the complete user documentation in [user_documentation.md](documentation/user_documentation.md).

Download the [User Manual (PDF)](documentation/user_documentation.pdf) or browse the [Instrument and Effect Guide](documentation/supplied/supplied.md) ([PDF](documentation/instrument_effect_guide.pdf)).

[Try it with Docker](#install-and-open-orchestron) · [Play *Evening at the Lake* in the Csound Web IDE](https://ide.csound.com/editor/cY2vOMFTGj823JGQSe3u)

## Inside Orchestron

### Instrument Design

The plucked notes in *Evening at the Lake* come from this 18-node patch. Follow the green `foscili` oscillator through the high-pass and low-pass filters to the stereo panner. Hover or focus a socket to highlight its signal path. Select a node to edit its input values, or use **ƒx** to shape a connected signal. The three lit keys are a C major chord. Turn **Color** and play it again to hear the FM timbre change.

![Prism FM Pluck in Instrument Design, with C, E and G held above the wired oscillator, filters and stereo panner](screenshots/instrument-design-prism-fm-pluck.png)

Tap a low [Tabla](documentation/supplied/tabla.md) stroke and adjust its pitch bend, or hold a note on [Veil · Comb Swarm](documentation/supplied/veil_comb_swarm.md) and raise Feedback to hear six tuned delay loops ring. Find them under **Percussion** and **Drones** in the library after import. Use **Drones** for your own sustained MIDI instruments.

Open **Real DX7** to play a velocity-sensitive electric piano. Its **DX7** editor includes 32 presets for synth-pop, darkwave and new wave, alongside a Custom slot and [a shared library of 32-voice banks](documentation/instrument_design/dx7_voice.md#export-a-voice-or-build-a-bank). Import or export single voices and complete banks as Yamaha SysEx files. Pick a sound, click an operator and audition its four-stage envelope on the next note. In Perform, each DX7 instance has **Bank** and **Preset** selectors and a single-line dot-matrix display with the sound name in larger type after the bank and preset numbers. Step through available banks and presets with the arrows beside each selector. Click the magnifying glass to search factory and loaded cartridge sounds by bank or preset name. Preset **00** plays the voice saved in the instrument editor. Click **Edit voice** to shape the sound while playing. Stop the instruments to store a variation on just that instance or load a library bank into one of 16 cartridge slots, then click **Save**. Imported operator and pitch envelope rates and levels above 99 are preserved and play at 99. Each new note takes the selected preset. Both CSD modes include the cartridges and the same Csound voice code used for live playback. Set **Max release (s)** to **0** for the native tail or **1–120** to limit it. At the voice limit, a new note can take over a fading voice. [Sample instrument](examples/instruments/Real_DX7.orch.instrument.json) · [DX7 voice editor](documentation/instrument_design/dx7_voice.md) · [Perform bank and preset controls](documentation/performance/performance_controllers.md#dx7-banks)

[Tune an oscillator](documentation/instrument_design/csound_opcodes.md#pitch-and-tuning) from MIDI notes or pitch classes. Divide an octave into 19 equal steps, or enter your own frequency ratios in a GEN02 table and play the scale from a keyboard.

Open the [GEN Table Editor](documentation/instrument_design/gen_table_editor.md) from a GEN node to draw an envelope, shape a waveform or edit harmonic levels. Drag points for precise changes or sketch over part of a curve. **Verify with Csound** overlays the generated table on the preview.

For samples, SoundFonts and `adsyn` analysis files, [attach the file in the node editor](documentation/instrument_design/instrument_import_export.md#attaching-a-file) and wait for the filename before saving. If a replacement fails, the previous file stays attached.

Write English or German lyrics under a melody with [Solo Singer](documentation/supplied/solo_singer.md). Press a key on the [Score keyboard](documentation/performance/score_sequencers.md#draw-and-edit-notes) to hear the pitch immediately on piano before writing words or rendering vocals. Open **Lyrics** in Score and click the pencil to [enter words or edit a line in place](documentation/performance/score_sequencers.md#edit-an-existing-line). You can work on the whole line or just the selected notes. After changing a melody, [repair missing syllables](documentation/performance/score_sequencers.md#repair-lyrics-after-editing-notes) and preview their timing before applying the line. Drag the divider above **Vocals** to give the notes or lyrics more room. [Shape pitch, dynamics and vibrato](documentation/performance/score_sequencers.md#shape-expression-in-the-piano-roll) directly over the notes in the piano roll. [Choose a shared curve or edit one harmony part](documentation/performance/score_sequencers.md#choose-who-sings-a-curve). In a mixed choir, Tension and Breathiness apply to the singers that support them. Pinch or hold **Ctrl** and turn the wheel over the piano roll to zoom the timeline. All edited curves stay visible together. The selected control has handles and the other curves appear in lighter colours. Choose **Phrase** to shape a swell across several notes with just three points. Switch to **Note** to accent one word or use **Simplify** to thin out an older curve. Voices that support breathiness and tension offer those controls in the same bar. You can [sing two words on one note](documentation/performance/score_sequencers.md#time-two-words-on-one-note). Drag an edge to adjust a syllable boundary or [drag the centre to move the whole word](documentation/performance/score_sequencers.md#move-a-whole-word). If the previous syllable would carry over too briefly to sing, the next syllable snaps to the note start. Singer can [fit the syllables of a corrected word](documentation/performance/score_sequencers.md#correct-the-performance) to its held notes. Timing errors identify the track, pattern and word. Right-click a word to [correct its pronunciation](documentation/performance/score_sequencers.md#correct-the-performance). Pick a sound by its highlighted letters in an example word and hear the installed voice sing it. In Arrange, select Solo Singer in **Compact rack** and click **Instrument controls**. Below the timeline, choose a voice and set [Number of singers](documentation/performance/score_sequencers.md#prepare-a-choir) from 1 to 32 for a solo or choir. Choose [Harmony](documentation/performance/score_sequencers.md#generate-harmony-from-one-score) to sing up to four parts from one melody. Assign a voice to each part or mix the roster, then balance the parts by ear. [Edit the backing lines in Score](documentation/performance/score_sequencers.md#edit-harmony-in-the-piano-roll), hear them on piano and give each part different pitch changes over one sustained syllable. Pitch edits change only the selected notes. **Regenerate** adjusts automatic backing pitches around your edits. [Expand a part to edit one singer](documentation/performance/score_sequencers.md#edit-one-singer), even in Unison. Change a single pitch or give that singer a separate rhythm inside a held note. Reducing the singer count keeps those edits for later. [Follow a bassline or chords](documentation/performance/score_sequencers.md#follow-a-bassline-or-chords) from another track, or choose smoother voice leading using the vocal scale alone. Singer selects the first pattern with playable notes. Even a single bass note can guide the backing voices. For a solo, choose **New take** to try another rendition. The same take number reproduces the same delivery with unchanged music, voice and renderer settings. [**Prepare vocals**](documentation/performance/score_sequencers.md#sing-a-melody) shows progress for solos and choirs. If **Play** needs to render new vocals, a [progress bar](documentation/performance/score_sequencers.md#play-after-a-singer-change) shows how many voice parts are ready. Playback starts automatically. [Transfer prepared vocals](documentation/performance/performance_import_export.md#transfer-singer-vocals) to another installation or render them in standalone Csound with the SCORE or MIDI export.

### Perform · Arranger

That pluck has a part called *Lantern reflections*. Read down the timeline to see where it answers the bamboo flute. The expanded *Light on the water* lane shows how a handful of pad patterns become a 144-bar arrangement. The transport beside **BPM** shows the playhead time and total song length to the nearest hundredth of a second. Hold a note and turn a control marked **Live** to hear it change. Audio file and CSD exports reproduce those movements when sequenced. Open **Controllers** on a track to adjust its instrument with compact knobs, steppers and toggles below the timeline.

![Evening at the Lake in Arrange, with the pad lane expanded to show its nested groups and repeated patterns alongside the flute and pluck parts](screenshots/perform-arrange-evening-at-the-lake.png)

Open **?** in the arranger and choose a topic for step-by-step help in English, German, French or Spanish.

In melodic patterns, the step number, properties menu and **HOLD** share one row, keeping note and chord fields aligned across all 128 steps. [Melodic step editing](documentation/performance/sequencer_tracks_and_steps.md)

Drag a selection rectangle from anywhere on the arranger background, including an instrument header row or the space below the tracks. Hold the mouse near the bottom edge while selecting to scroll to lower lanes. Drag a selected header to move them together, drag an outer edge to resize them, or press **Delete** to leave gaps.

Recover a chorus or drum fill from an earlier take with **Project → History → Browse clips**. Find the take by its full version name and choose **Browse clips** on the right. Select the clips, then paste them into the open arrangement. Copies from a checkpoint keep their own patterns. [Copy clips between versions](documentation/performance/multitrack_arranger.md#copy-clips-between-versions)

Drag across the position ruler above the arranger tracks to loop any passage. Release to enable **Loop**, and turn it off to clear the range. To repeat several clips across all tracks, click the first clip header, Shift-click the last on the same track, and turn on **Loop** in the playback controls. Playback includes any gaps between the clips. When you change the loop or seek during playback, the [playhead and song clock](documentation/performance/multitrack_arranger.md#play-and-jam) follow the audio you hear.

To play along, open **Keyboard** and click the MIDI channel and instrument name beside the piano roll name. Choose the instrument you want to play from the channel list. The keyboard follows the tonic and mode of playing patterns, so Db and Db minor agree when both use Aeolian. [Piano roll controls](documentation/performance/piano_rolls.md#piano-roll-controls)

Right-click a Perform keyboard key and choose **Memorize** to collect notes and Autochords. In **Arrange**, open the [Scratchpad](documentation/performance/piano_rolls.md#keyboard-scratchpad) beside **Song Materials**. Hold a badge to hear it through the selected keyboard, even with the keyboard closed. Drag a badge onto a melodic step or into the Score grid.

Performance Creator can automate strip levels, pan, effect sends and Master fades with MIDI CC curves. It can also arrange and move named song sections across tracks, vary one loop repetition, review pitches, save named takes, branch from earlier versions, and transfer a whole project between libraries. [Performance Creator guide](documentation/appendix/performance_creator_skill.md)

**[Song Materials](documentation/performance/multitrack_arranger.md#reuse-music-across-performances)** keeps favourite grooves, fills and chord sequences from different projects together. Collect clips or sections with their sounds. Press Play on a card to hear it at its original tempo or the open song’s tempo, then drag it into another performance. Reuse rack instruments, bring along private inserts or play just the patterns through a new sound. Before inserting a part, review any shared MIDI controls. The dialog identifies affected instruments, mixer gain, balance and sends, including Master. **Edit → Delete** asks you to confirm the entry by name and leaves music already placed in songs intact.

Open **?** in the **Song Materials** or **Scratchpad** header for help in English, German, French or Spanish.

![Song Materials beside the arranger](screenshots/song-materials-library.png)

### Perform · Mixer

In **Mix → Rack**, [adjust each instrument](documentation/performance/performance_controllers.md#tune-a-rack-instrument) with knobs, steppers and switches. Read their values side by side in the bottom row. Give each [Trance Gate](documentation/instrument_design/trance_gate.md) its own rhythm. Choose separate MIDI channels and CC numbers for direct gating and LFO sweeps, or share a controller across several gates. Switch either input on or off during playback.

Use [Autopanner](documentation/instrument_design/autopanner.md) for a Classic stereo sweep or switch on **3D Binaural** with headphones at 44.1 or 48 kHz. Set separate cycles for direction, height and distance to make a sound circle, rise and drift away.

[MIDI automation](documentation/performance/audio_mixer_and_routing.md#automate-a-fader-pan-or-send) moves mixer and instrument controls as you play. A fixed mark shows where a knob or fader starts. Save during a sweep and the original mix is ready for the next take. To keep a sound you hear, open **⋯** and choose **Use current value as initial value**.

At the start of the song, the pad and Master meters are already moving while the percussion is still silent. Each strip has its own gain, stereo balance and sends. Bring up the flute’s reverb send to move it further into the room, or assign it a MIDI CC and draw the move on a controller sequencer. Master and independent effects share a configurable mixer channel (default 16).

![Live mixer for Evening at the Lake, with stereo meters, instrument faders, individual reverb sends and a pinned Master strip](screenshots/perform-mixer-evening-at-the-lake.png)

### Perform · Routing

Routing shows every rack instrument, including those you play only from the keyboard. **Show all** fits the graph without moving cards. Select a warning to locate its instrument, then choose **Back to overview** to restore your previous view.

[Granular Clouds](documentation/instrument_design/granular_clouds.md) turns live stereo input into overlapping grains. Freeze a phrase, spread its pitches across a chord and pan the dry sound and cloud independently.

In *Sunlit Strings*, two instances of the same physical guitar model play a duet. Choose **Auto layout** to place Tube Overdrive below the lead guitar. Follow the two purple cables down to the insert and back to the strip. Drag additional insert cards beside or above one another. Their jacks turn toward the neighboring effect. Both guitars send to one reverb. Select a cable to see its left/right mapping and adjust the send gain. To change a connection during playback, choose **Stop to edit routing** beside **Instrument controls**.

![Sunlit Strings routing graph, with two guitars, a Tube Overdrive insert, a shared reverb and the selected pre-fader send feeding the reverb](screenshots/perform-routing-sunlit-strings.png)

## Install and open Orchestron

Start [Docker](https://docs.docker.com/get-docker/) and review the [voice terms and download options](INSTALL.docker.md#before-you-start). If upgrading from a single container, stop it first. Compose reuses your `orchestron_data` library.

[Download docker-compose.release.yaml](https://raw.githubusercontent.com/thomassresearch/orchestron/main/docker-compose.release.yaml) as **`compose.yaml`** in an empty folder. In that folder, create the external library volume once, then start the latest Orchestron and Singer images. Skip the first command if the volume already exists.

```sh
docker volume create orchestron_data
docker compose up -d
```

See the [Docker installation guide](INSTALL.docker.md#published-images) for macOS, Linux and PowerShell download commands.

Open [Orchestron on localhost](http://localhost:8000/client/). In **Instrument Design**, choose **New instrument → Playable instrument → Create**, click **Audition**, then press **C4** on the on-screen keyboard. Switch on **Autochord** and press C4 again to hear the triad.

Once [Singer is ready](INSTALL.docker.md#verify-the-installation), choose **CHiAKi**, **Lenz Blair**, **Triton**, **Shirane Kan**, **Luther**, **Yura Sashoune** or **Mimosa AI** in **Mix → Rack**. Try the English and German [Score demos](documentation/performance/score_sequencers.md#sing-a-melody) offline. Prepare every part before rehearsal and [export the full native ZIP](documentation/performance/performance_import_export.md#transfer-singer-vocals) to play the vocals on another installation.

To play a hardware keyboard or send notes and controllers from a DAW, connect the [host MIDI helper](host-midi-helper/README.md) and [select its input](documentation/configuration/midi_setup_and_inputs.md).

To explore the arrangement pictured above, download the [Evening at the Lake performance](examples/performances/Evening_at_the_Lake.orch.json) with GitHub’s **Download raw file** button. Stop the audition, open **Perform → Project → Import**, select the file, import the performance and its patches, then press **Play**. In **Project**, choose a **Save folder** or create a nested folder such as `Live/November`. To reopen the song, choose its **Load folder** and then **Load Performance**. Open **Project → History** to save a named version, load an earlier take and branch from it. Click the pencil beside a version to rename it. Use its trash button to delete it and choose whether to keep its branches. **Save Performance** updates your working copy. **Export with history** downloads that copy and every branch together. Open the ZIP with **Project → Import** and choose its destination folder. [Version history guide](documentation/performance/performance.md#save-versions-and-branch)

If several instruments or performances have the same name in the destination, [import under a new name](documentation/instrument_design/instrument_import_export.md#conflict-resolution-patch-name-already-exists) to keep the existing copies. Editing the current instrument or switching tabs during upload cancels a pending import. If the library already accepted it, your newer draft stays open. Choose **Refresh list** if the imported instrument has not appeared after a connection failure.

Orchestron processes native imports and exports in chunks. Performance bundles can contain up to 128 MiB of JSON by default, including instrument definitions. See [import and export limits](documentation/performance/performance_import_export.md#assets-and-export-limits).

In the same folder, use `docker compose stop` to stop both services and `docker compose start` to reopen your saved work. Run `docker compose up -d` to [update both images](INSTALL.docker.md#stop-restart-and-update). [First-song walkthrough](documentation/getting_started.md) · [Native macOS](INSTALL.macos.md) · [Native Linux](INSTALL.linux.md) · [Native Windows](INSTALL.windows.md)

## Built With Codex

This application was built using the Codex App with `GPT-5.3-Codex`, `GPT-5.4`, `GPT-5.5`, `GPT-5.6-Sol` and `GPT-6.x-Astra` using **Extra High** reasoning effort. I started development and expected to hit a limit at some point where things fell apart, but that never happened up to now, given me a good intuition on how powerful today's coding agents have become...

## How it works

### From opcode graph to signal path

Each patch compiles to a Csound instrument. Wire audio- and control-rate signals, shape inputs with comparisons, conditional formulas and math functions, or use a **Switch** on MIDI note number to give each drum its own synthesis branch. Expose a parameter as a performance knob and two copies of the same instrument can have different settings. At rack level, named stereo ports carry those signals through inserts, pre- or post-fader sends, shared returns and Master. If a cable closes a feedback loop, the routing view highlights the connections involved. [Graph editor](documentation/instrument_design/graph_editor.md) · [Mixer and routing](documentation/performance/audio_mixer_and_routing.md)

Use **metro**, **changed2** or **trigger** to drive **samphold** for control signals or **samphold_a** for audio. **timeinsts** tracks note age in seconds, **delay1** shifts audio by one sample, and **min** and **max** compare values directly in the graph. [Opcode rates and examples](documentation/instrument_design/timing_and_comparisons.md)

### Five ways to drive a rack

Choose **+ Add track…** below the arrangement to pick a track type and destination and start with a clip. Use **Move to…** (⇄) beside Solo to move an entire track to another instrument or **Unassign instrument** to silence it. The group’s **⋮ → Change MIDI channel…** changes the input for every track on that instrument.

![Moving a Score track from Studio Piano to Strings](screenshots/arranger-move-track.png)

In the [Score editor](documentation/performance/score_sequencers.md#edit-score-notes), drag either edge of a note to shorten it to 1/32 while keeping the grid set to sixteenths. The vocal editor appears only when the track directly drives an instrument that uses the Singer opcode. Switching instruments keeps your lyrics.

On a Score track connected to Singer, [Arrange shows each word below the notes](documentation/performance/multitrack_arranger.md#edit-a-pattern) where its first syllable starts. Zoom in to read closely spaced lyrics. You can leave unfinished variations in the pattern library and [play the arrangement](documentation/performance/score_sequencers.md#play-after-a-singer-change).

A **Melodic** sequencer programs steps, chords and strums. **Score** places notes at a resolution of 20,160 ticks per quarter note. **Drummer** adds velocity and ratchets per hit. **Controller** sends stepped MIDI CC values, interpolated curves or [rhythmic gates](documentation/performance/controller_sequencers.md#gate-mode). Set the pulse length once and use **HOLD** to join steps. An **Arpeggiator** turns held chords into rhythmic notes. Choose its input and target instrument once in the ARP header. **Controllers** beside **OUT** adjusts the sound for all its chord lanes. Use **Add chord lane** for a Melodic or Score part, or select the ARP as an existing lane’s destination.

![Arpeggiator on CH05 with Melodic and Score chord lanes driving a synth on CH06](screenshots/arranger-arp-routing.png)

Automate a Continuous effect from a MIDI controller or draw curves in [Arrange](documentation/performance/instrument_automation.md). In **Mix → Rack**, assign CCs to **Live** controls. **Automatic** follows the insert’s instrument or the mixer channel. Change channels during playback or select **Off** to pause the curves. Audio and both CSD exports include the saved movements.

![Three Autopanner automation lanes beneath Tidal Glass](screenshots/effect_midi_automation.png)

To leave room for kick and bass, add [Stereo Highpass Filter](documentation/supplied/stereo_highpass_filter.md) as an insert on a pad or reverb return. Adjust the cutoff and switch between 12 and 24 dB/oct while listening to the full mix.

For West Coast wavefolding, add [Foldover](documentation/supplied/foldover.md) to a sine or triangle bass. Raise **Fold** to turn the peaks back on themselves, shift **Symmetry** to favour one side of the waveform and lower **Mix** to bring back the original bass.

In Arrange, **Apply** keeps pending edits together and **Cancel** discards them. An asterisk beside the performance name marks unsaved changes. **Save Performance** writes the song, rack and mix to the library and leaves pending drafts open. [Saving a performance](documentation/performance/performance.md)

The instrument editor checks your graph without creating library entries or playback sessions. If another tab saved the instrument first, use **Clone** to preserve your draft.

If another tab saved the performance first, your edits stay open. Choose **Clone** to save them separately or reload the newer performance. See [saving and workspace recovery](documentation/configuration/persistence_and_defaults.md).

Refreshing the library keeps live controls connected. If you revise an instrument in the current rack, [restart the engine](documentation/performance/live_status_and_safety_controls.md#editing-during-playback) to hear the changes.

Right-click a pattern, group or supergroup in Arrange and choose **Mute** to hear the song without it. Grey diagonal stripes keep the notes visible. Choose **Unmute** to bring it back at the same beat.

The **Add content** picker uses the timeline colours and symbols for patterns, groups and supergroups. Group and supergroup previews show their children in playback order.

Open **⋮ → [Manage patterns](documentation/performance/multitrack_arranger.md#manage-patterns)** beside a track name to see how often each pattern appears. Remove unused variations individually or in one batch. **Undo** restores them together.

Drag a single clip header to free space on another track of the same sequencer type. A vertical drag keeps its start beat, and one **Undo** returns it to the original track. Hold **Option** (Mac) or **Alt** (Windows/Linux) before dragging to place a copy on the same track or another compatible track.

To copy several clips across tracks, rectangle-select them and Option/Alt-drag any selected header horizontally. The copies keep their tracks and spacing. For an exact passage, drag across the ruler and right-click the highlighted range to **Copy section** or **Close time**. Right-click the playhead at the destination to **Insert time**, **Paste and insert**, or **Paste and overwrite**.

Right-click a clip header to colour its outline and lightly tint its background while preserving the colours of its patterns and groups. Use the pencil beside an arranger track title to rename it. The Inspector keeps the track-order buttons in place and asks for confirmation before removing a track. With the engine stopped, right-click an instrument header and choose **Delete instrument group** to delete its tracks, clips and automation. If an ARP or another track uses the instrument, it stays in the rack and its arranger row disappears. Assign a new track to the instrument to show the row again. Only rows with tracks require confirmation. One **Undo** restores the entire row. Removing a standalone track also takes one Undo step and keeps earlier edits available. In Arrange, the confirmation identifies a single item by type and name or shows the selection count. Choose **Cancel** or press **Escape** to keep the selection. Tracks share a tempo and can use different meters and subdivisions. For three bass pulses against two drum hits, set the bass track’s playback speed to **3:2** and leave the drums at **1:1**. Drag a clip’s right edge to the right side of the arranger and hold it there to extend the song in one gesture. When moving a whole clip, hold the pointer near either timeline edge to scroll slowly. Drag farther past the edge to scroll up to ten times faster. Drag the repeat handle on a pattern or phrase, enter a total under **Repeat…**, or use **Fill to clip end**. Each placement shares the source pattern. Select individual bars to group them or choose **Create variation for selection** to give those bars a new shared pattern. For an independent ending, select the copied clip headers or their named group and choose **Make selected clips independent**. Click a transposition badge to change just that pattern, group or supergroup placement. **Σ** marks a pattern total that includes enclosing offsets. The badge expresses the result at the scale root. Right-click a melodic or Score pattern’s badge and choose **Apply transposition** to write those pitches into an independent pattern. Choose **Replace with…** from a pattern, group or supergroup’s context menu to swap in same-length content from the track. Select a clip header to rename the clip in the Inspector. Select a pattern, group or supergroup to see its linked uses across the track. Use the Inspector pencil to rename them all at once, or the move controls to reorder content. Double-click a pattern to edit its linked uses. Open **Shared content** in the editor toolbar and choose **Create variation here** for a single placement. Click the amber **Apply** button in the arranger toolbar to keep your edits together. You can add a Score track with the engine stopped, audition its pattern with **Play edit**, then apply the edits and close the editor to hear the pattern at its place in the song. In **Live**, you can launch saved patterns while the arrangement plays. Use **Sync To** to restart one melodic pattern with another when both are launched in Live. Song playback and **Play edit** stay independent. Each melodic sequencer has one vote for the scale and mode of new patterns. If there’s no clear winner, new patterns start in C major (Ionian). The melodic editor groups scale, mode and timing in one responsive row. Open **Actions** in its toolbar for **Markov Generator** or **Clear Steps**. In the [Markov Generator](documentation/performance/sequencer_tracks_and_steps.md#markov-generator), resize the window to enlarge the 3D graphs. Drag percentages to edit weights, drag nodes to fade them, and recall ten pitch and ten duration presets across the performance. The pattern preview sits beside the playback controls. Use **Add track** on an instrument header to layer Melodic, Score, Drummer and Controller clips. Set **CC** on a Controller track to automate an insert alongside the notes. The track follows the instrument’s MIDI channel. Double-click its pattern to edit a curve, steps or gate pulses below the timeline. Choose the mode in **Settings**. The header shows the shared MIDI input channel and opens **Controllers** and **Automation**. Use [Add controller lanes](documentation/performance/instrument_automation.md) to create empty lanes or curves for selected mapped controls and fixed `midictrl` CCs. Turn the wheel over the tracks to scroll vertically or over the ruler to zoom. Pinch or hold **Ctrl** and turn the wheel to zoom anywhere in the track window, including over instrument headers. The same gestures work with **Follow playhead** on during playback. Use **Collapse all** for a compact timeline of musical clips and automation. Alt/Option-click an instrument name to expand just that instrument, or choose **Expand all** to reopen every instrument. Each sequencer has its own row with its clips, Mute and Solo. Compatible clips can move between lanes and instruments at the same beat. [Multitrack arranger](documentation/performance/multitrack_arranger.md) · [Sequencer timing](documentation/performance/sequencer_timing.md)

Select two or more arranger clips across tracks and choose **Group clips**. Each named group has its own outline, and a clip can belong to several groups. Group labels scroll behind the fixed track headers. Hover or focus a group label to see its members, drag it to move them, or hold **Option/Alt** while dragging to copy them. If another clip blocks the drop, the arranger identifies the clip and shows the overlap in master beats, even for hidden automation. Whole-clip, ruler and checkpoint copies preserve every complete group in the selection. See [Named clip groups](documentation/performance/multitrack_arranger.md#named-clip-groups).

### How Rust workers render a guitar duet

Each guitar in *Sunlit Strings* has its own random sequence for pluck variation. If both drew from the same random stream, they would have to render together to draw the same values in the same order. The planner checks for shared state and partitions the performance graph at whole-instrument boundaries. Independent signal paths can then run in separate Csound processes. Their audio meets in a final process that runs the shared effects, Master and output.

Python coordinates the workers and schedules events. Inside each worker, a Rust loop delivers MIDI and control changes at the synthesis step, calls Csound’s `performKsmps()` and transfers audio through shared memory. For polyphonic instruments with verified independent voices, a sustained chord can activate a helper on a spare CPU while held notes continue sounding. Perform selects a single renderer when the graph or host cannot support a parallel split. [Guitar duet bundle](examples/performances/Sunlit_Strings_Independent_Plucks.orch.json) · [Graph partitioning](specifications/parallel-csound-rendering/whole-instrument-partitioning.md) · [Rust render loop](backend/app/engine/rust_worker/README.md)

Parallel playback also supports the STK saxophone and SoundFont instruments that connect `sfload` directly to `sfinstr3`. For small ensembles, compare both modes before choosing one. Coordinating workers can take longer than rendering the instruments together.

The Perform footer uses the available space for worker CPU readings, with **Playback buffer** next to **Parallel playback** on the right. Hover over **Single fallback** or focus it with Tab to see why parallel playback was unavailable, including any error the server encountered while checking resources. Independent voices can use an extra CPU during heavy chords and return it for another instrument after sustained low load. [Live status and troubleshooting](documentation/performance/live_status_and_safety_controls.md#footer-status-bar)

### Export a performance or render audio

Choose **Perform → Project → Export…** to save an editable performance, render a stereo mix or prepare a Csound package. **Audio file** renders WAV, AIFF, FLAC or MP3 at 48 or 44.1 kHz with `ksmps=1`. Minimize the dialog to keep working. The thin progress bar below **Project** cycles through up to five active exports. Select it to review, download or cancel individual exports. [Audio export guide](documentation/performance/performance_import_export.md#render-an-audio-file)

![Audio file export settings](screenshots/performance-audio-export.png)

### Export the song as Csound

Open **Perform → Project → Export… → Csound** and export a standard Csound `.csd` you can read, edit and render outside Orchestron. The default **SCORE (.csd)** option embeds notes and controller events in the score. It automatically reuses repeated bars when this saves space and preserves playback exactly. Comments above each shared pattern identify the instrument or MIDI controller and list the measures and times where it plays. **MIDI** pairs the orchestra with a separate MIDI file. Both packages include each instrument’s user-defined opcodes in shared `.udo` files. The export dialog lets you place these files and other assets in `assets/` or beside the CSD. Each package includes a command to render a 48 kHz, 32-bit float WAV with the effect tails intact. [CSD export guide](documentation/performance/performance_import_export.md#render-with-csound)

For songs with vocals, choose [Singer audio format](documentation/performance/performance_import_export.md#transfer-singer-vocals) in either CSD mode. Keep the default 32-bit float WAV for the original sound, or choose 24-bit FLAC, Opus at 160 kbps or MP3 at 256 kbps to reduce the download size.

For a smaller **SCORE** export, select [Remove unused instrument branches](documentation/performance/performance_import_export.md#remove-unused-instrument-branches). A drumkit playing only kick and snare can leave out the other drum voices. Keep the option off if you plan to add more sounds by editing the score.

Hear what those exports sound like and open their Csound source in the Web IDE. [Evening at the Lake](https://ide.csound.com/editor/cY2vOMFTGj823JGQSe3u) · [Sunlit Strings — A Guitar Duet](https://ide.csound.com/editor/YI93mfrDDAFyDtk7ZyIn) · [Grain of Salt](https://ide.csound.com/editor/QDGRs0r2DmBLGqXYKFmk) · [More Orchestron songs by Thomassresearch](https://ide.csound.com/profile/Thomassresearch)
