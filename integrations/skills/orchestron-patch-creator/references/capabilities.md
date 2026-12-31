# Patch Creator capabilities and handoffs

Run `uv run --locked orchestron_patch_cli --json capabilities` in the skill directory.
The client reports the installed [command paths](commands.md) and generator profile.
An online check also reports the server catalog size. For the exact sockets of
an installed opcode use `opcodes get NAME`. Start with a copy of an existing
instrument when the sound depends on its wiring.

| Goal | Direct command or generator support | Full graph, preservation or handoff |
| --- | --- | --- |
| Discover and generate | `templates list`, `opcodes list`, `opcodes get`, `spec validate`, `graph render` | Only the generator profile names are valid layer and effect shortcuts. Catalog discovery covers the broader native graph. |
| Save a MIDI instrument | `patch create` with Melody, Bass, Percussion, Drones or Effects/Noise. Formulas and typed rack controls are supported. | Save incomplete designs as templates. Normal writes preflight the proposed graph. |
| Edit existing sound | `patch get`, `patch edit` for literals, formula maps, managed files and FM voices | Targeted edits preserve unrelated nodes, cables, positions, groups, case ownership and control IDs. `patch update` replaces the whole graph after review. |
| Design an effect or generator | `graph validate` and `patch import` accept native instruments, including Continuous sources and processors. | Supply full stereo groups, exact inlets and outlets, synthesis graph and type. Use Instrument Design for visual pairing, cable dragging, group repair or layout. |
| Use branches, legato or interacting FM | Preserve these when editing. Import or replace complete native graphs. | Use the app to construct branches interactively, test case selection or inspect voice controls. Generator layers have no branch, legato or FM-network shorthand. |
| Work with files | `asset upload` then `--asset` for GEN01, SoundFont or ADSYN references. `patch export` packages the files. | Restore portable ZIPs through app import or Performance Creator `patches import`. Sample Player maps, rack cartridges and controller MIDI assignments belong in Perform. |
| Verify the result | `spec validate --online`, `graph validate` or `patch compile`. `patch audition` renders a stereo WAV. | For a sample map, custom bus arrangement, live keyboard, held-controller changes or monitor listening, use Perform. Performance Creator can render a staged song. |

## Native graphs

Use [the workflow](workflow.md#edit-an-existing-instrument) to fetch a same-server
instrument and review the exact replacement. Work with the instrument envelope,
including `name` and `graph`. A raw graph from `graph render` is for inspection.
Keep `schema_version` (2 for If/Switch), node and connection IDs, case ownership,
formula bindings, `audio_interface` and `ui_layout`. Use `instrument_type: continuous`
and `always_on: true` together for Continuous instruments. Give processors named
inlets. An inlet-free source can run on its own. See [routing](contracts.md#midi-and-audio-routing).

```bash
uv run --locked orchestron_patch_cli --json opcodes get oscil3
uv run --locked orchestron_patch_cli --json graph validate /work/voice.orch.instrument.json
uv run --locked orchestron_patch_cli --json patch import /work/voice.orch.instrument.json --name "Voice study"
uv run --locked orchestron_patch_cli --json patch update PATCH_ID /work/voice.orch.instrument.json --native
```

Reissue a preview with `--apply TOKEN` only if the target and the proposed diff
are correct. Re-fetch on a revision conflict. Use `patch edit` for small changes.
For an expression map use `--formulas FILE` with the [documented format](workflow.md#edit-an-existing-instrument).

## Uploads and FM voice edits

Upload once per file. Keep the returned receipt beside the working graph. Bind it
to an existing, compatible node on that server. Pass the same input flags to
`graph validate`, `patch import`, `patch edit` or `patch audition`. Uploading
creates a managed asset. A graph preview or audition leaves the library unchanged.

```bash
uv run --locked orchestron_patch_cli --json asset upload /work/voice.wav --out /work/voice-receipt.json
uv run --locked orchestron_patch_cli --json patch edit PATCH_ID --asset table_node=/work/voice-receipt.json
uv run --locked orchestron_patch_cli --json patch edit PATCH_ID --fm6 synth=/work/operators.json
uv run --locked orchestron_patch_cli --json patch edit PATCH_ID --dx7 dx=/work/bank.syx --voice-number 4
uv run --locked orchestron_patch_cli --json patch export PATCH_ID --out /work/portable.orch.instrument.zip
```

Replace `table_node`, `synth` and `dx` with the actual node IDs. Supply audio
to a GEN01 file table, `.sf2` to `sfload` or `.het`/`.hetro` to `adsyn`.
Never supply a raw path inside a node. A SoundFont upload uses the same command.

For `fm6_voice` supply a JSON file such as `{"ipreset":0,"algorithm":3,"feedback":25}`.
Custom voice fields require preset zero. Change wired inputs at their source.
For `fm_dx7` choose a one-based voice number for a cartridge dump. Loading this
voice changes the instrument. To store a bank on one rack instance use
Performance Creator `edit rack bank`. Finish with [audio validation](audio_validation.md).
