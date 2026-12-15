# Performance Creator capabilities and handoffs

Use the installed `orchestron_cli --json capabilities` and the [command index](commands.md).
`client.commandPaths` lists the commands on this machine. `backend.status` describes
the server check. Use `render capabilities` separately for installed audio formats.
Read the [shared contracts](contracts.md) for controller timing and version selection.

Keep an external `--session-file` per song and server. The CLI uses a local file lock
on POSIX or Windows. The examples use POSIX shell quoting. In WSL run Python and
uv inside WSL and use Linux paths throughout. Only Markov generation needs Node.js 24.
Do not share a draft between different hosts or operating systems during an edit.

| Task | Direct commands | Structured data, preservation or handoff |
| --- | --- | --- |
| Arrange and compose | `edit inspect`, `patterns`, `clips`, `groups`, `clip-groups`, `sections`, `transpose`, `undo`, `redo` and `batch` under `edit` | Use [song input](song_schema.md) for whole motifs, repeats, local timing, sparse Score, ARP settings and transposition. Use the app for visual gestures, the Song Materials library, composer clipboard or uncommitted GUI drafts. |
| Reuse legacy pads | `edit add-melodic`, `add-drummer`, `add-score-sequencer`, `step-timing`, `ratchets`, `strum` and `apply-score` | These commands edit legacy sessions. For clips use pattern payloads or `edit adapt-score`. Migration is explicit and preserves a recovery file. |
| Change a sound | `edit instruments list`, `edit performance-controllers` and `edit automation` | Patch Creator owns shared graph construction. Performance Creator can list, set and clear formulas on saved patches. Work with a stable rack ID and node IDs. |
| Program controller movement | `edit automation map`, `generate`, `curve` and `reconcile`, or `edit mixer` assignments | Generic [Curve, Step and Gate](step_timing.md#controller-gate-mode) lanes use song settings and musical payloads. The legacy curve shortcut creates Curve mode. Use Perform to draw curves interactively. |
| Manage the rack | `edit add-instrument`, `rack`, `insert`, `routes`, `samples`, `mixer` and `add-standard-effects` under `edit` | See [rack and routing](#rack-and-routing). Preserve custom buses or adjust them in the mixer. Use the app for visual colors, rack layout and device monitoring. |
| Generate patterns | `edit markov import`, `export` and `generate` | Supply a preset bank and an existing pattern. Edit probability grids and audition interactive variations in the GUI. |
| Perform and audition | `edit transport`, `edit device`, `edit audition`, runtime management and `sessions` commands | Temporary playback, lane Mute/Solo and launch phase stay out of saves and exports. Use the GUI for hardware input selection, keyboard playing, meters and speaker monitoring. |
| Transfer and render | `edit commit`, `edit versions`, `performances import`, `export-tree`, `import-tree`, `edit export` and `edit render` | Native transfer includes reversible dependencies. CSD exports select playable dependencies. Audio jobs have separate lifetimes. Use Patch Creator to inspect spectrograms of downloaded WAVs. |

## Rack and routing

Discover actual binding IDs first. The commands below illustrate separate edits.
Stop the attached engine before changing the rack, channels, sample maps, insert
ownership, cartridges or synthesis settings. `--dry-run` on rack and insert commands
checks the proposed state online. Repeat the chosen command without that flag and
with `--expected-revision N` from the inspected draft. Verify, commit and rebuild.

```bash
orchestron_cli --json edit instruments list
orchestron_cli --json edit rack set lead --patch PATCH_ID --channel 3 --before bass --dry-run
orchestron_cli --json edit rack remove lead --include-lanes --dry-run
orchestron_cli --json edit rack bank keys --slot 1 --file /work/keys.syx --dry-run
orchestron_cli --json edit rack engine --sr 48000 --ksmps 32 --software-buffer 128 --hardware-buffer 512 --dry-run
orchestron_cli --json edit insert set lead --processor filter --processor delay --dry-run
orchestron_cli --json edit insert set lead --clear --dry-run
orchestron_cli --json edit insert bypass filter on
orchestron_cli --json edit samples assign --binding sampler --note 60 --file /work/hit.wav
orchestron_cli --json edit validate
```

- Reorder within a group of playable or Continuous instances. Preserve compatible settings on replacement. `--reset-overrides` clears instance controls, mappings, sample map and cartridges on replacement. Resolve conflicting automation before applying it. Retain the reported recovery file.
- Check the lane list before `--include-lanes`. Clip removal records reversible history. Legacy removal creates a recovery copy. Detach owned processors first. Preserve assets needed for Undo.
- Insert order follows repeated `--processor` arguments. `--clear` detaches processors. A processor uses its declared main ports. Change custom routing in the [mixer](effect_routing.md) if simple chain construction cannot preserve it. Bypass is a mixer setting and can be pushed live.
- DX7 cartridges use slots 1–16. Use `--clear` instead of `--file` to remove a cartridge. Set `--control-rate` or `--ksmps` for the performance. Browser buffering remains a workspace preference.
- Import the supplied sampler instrument if absent and add a binding to it. The app uses **Add instrument/effect**. Map each stopped instance separately. WAV, MP3 and supported M4A files are accepted. Check `edit samples list --binding ID` before replacing a note.

## Markov and device playback

Use the IDs of the staged lane and its saved patterns. Choose populated one-based
melody and duration preset slots. The seed is a 32-bit unsigned integer.

```bash
orchestron_cli --json edit markov export --output /work/banks.json
orchestron_cli --json edit markov import --file /work/other-banks.json --dry-run
orchestron_cli --json edit markov generate --lane bass --base riff --id take-42 --melody 1 --duration 1 --seed 42 --dry-run
orchestron_cli --json edit device play --lane bass
orchestron_cli --json edit device launch --lane bass --definition riff
orchestron_cli --json edit device output --lane bass --mute --no-solo
orchestron_cli --json edit device output --lane bass --no-mute
orchestron_cli --json edit device release --lane bass
orchestron_cli --json edit device stop --lane bass
```

Import or export preset banks on either arrangement type. Use `--replace` for
intentional bank replacement. Generate an unplaced pattern on a Melodic, Drummer
or Score clip lane. Inspect the events and place it explicitly. Existing patterns
and clips remain intact. Generation supports dry runs and Undo.

Use `edit create-runtime --start` or attach a matching session. Push intended
changes before launch. `edit transport` owns the song cursor. Manual devices
can run independently. Clip launch uses a saved definition ID, including patterns
beyond eight slots. For legacy launch use `--pad 1` through `--pad 8`. Release
only a launch owned by this draft. Lane output changes leave the clock running.
Use `--revision` to reject stale output edits. These controls differ from saved
mixer strip mute and solo.

`edit push-runtime` sends changed music and controls. A mapping coordinated with
music can affect one owner per push. Check [live updates](performance_controllers.md#apply-to-an-attached-runtime)
before retrying a conflict. Rebuild on topology changes or last-lane removal.
See [runtime ownership](song_workflow.md) before detaching or deleting a runtime.

## Render and export

These commands read the staged performance. Use a fresh output path each time.

```bash
orchestron_cli --json edit export --mode native --output /work/song.orch.zip
orchestron_cli --json edit export --mode midi --samples-in-subfolder --output /work/song-midi.zip
orchestron_cli --json edit export --mode score --approximate-controller-curves --controller-curve-tolerance 2 --output /work/song-score.zip
orchestron_cli --json render capabilities
orchestron_cli --json edit render --output /work/song.wav --sample-rate 48000 --bits 24
```

MIDI and SCORE CSD archives accept `--no-samples-in-subfolder` for flat placement.
SCORE alone accepts `--[no-]approximate-controller-curves`,
`--[no-]use-original-controller-curves` and tolerance 1–10. Native transfer
preserves history. Use [project transfer](projects.md) for a saved version tree.

Direct audio renders use the server's MIDI rendering path. Check format availability.
For synchronous output the default cancels if the peak exceeds full scale.
Use `--normalize` for a normalized render, or `--on-peak normalize` to normalize
only on an over-level result. `--on-peak continue` accepts clipping risk.

For an asynchronous job, keep the private job file outside the project and use
the original API URL. Do not share or commit this file. Run `render continue`
only on `awaiting_confirmation`, and `render download` only on `completed`.

```bash
orchestron_cli --json edit render --job-file /work/private-job.json
orchestron_cli --json render status /work/private-job.json
orchestron_cli --json render wait /work/private-job.json
orchestron_cli --json render continue /work/private-job.json --normalize
orchestron_cli --json render wait /work/private-job.json
orchestron_cli --json render download /work/private-job.json --output /work/final.wav
```

To abandon a pending job use `render cancel /work/private-job.json`.
Check downloaded file metadata and the reported peak. Hand the WAV to Patch
Creator's `scripts/render_spectrograms.py`. Report listening separately.
