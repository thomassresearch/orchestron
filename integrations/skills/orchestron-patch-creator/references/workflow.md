# Patch Creation Workflow

## 1. Interpret The Sound Description

Convert the user's words into a synthesis family, sources, modulation, envelope, filters, effects, and output behavior. Preserve uncertainty as parameter ranges or conservative defaults; do not invent complex graph structure unless the description requires it.

Common routing clues:

- Warm, analog, saw, square, bass, lead: use `subtractive`.
- Evolving, glassy, bell, metallic, phase modulation, operator: use `fm_pad`.
- Breath, wind, hiss, percussion noise, texture: use `noise_texture`.
- Plain sine, simple tone, test patch: use `simple_osc`.

## 2. Choose The Smallest Family

Start with the smallest family that explains the target sound. Add effects after the source and envelope are plausible. Prefer one or two source layers; add more layers only when the description clearly asks for width, detune, or parallel timbres.

## 3. Write A Patch Spec

Use `references/patch_spec.md`. Keep the spec explicit and readable. Include `name`, `description`, `family`, `envelope`, `layers`, optional `effects`, and `output`.

Add `formulas` only when an opcode input should scale or combine existing generated graph connections. If you are not sure about node IDs, render the graph first, inspect `graph.nodes[].id` and `graph.connections`, then add formula targets such as `osc_vco2.kamp`.

For settings the user wants to tune per performance, add `performance_controllers` with stable IDs, useful ranges and defaults. See [performance controllers](performance_controllers.md). Render first when the target input ID is uncertain. Preserve an existing controller ID when changing its label or range.

## 4. Validate Before Backend Writes

Run:

```bash
uv run --locked orchestron_patch_cli --json spec validate patch.yaml
```

This checks supported families/opcodes and local graph invariants: `cpsmidi`, `ampmidi` with `const_i` scale `1.0`, `madsr` with I-rate constant/controller ADSR inputs, valid controller configurations, mono-to-stereo `pan2`, and a final Stereo Output block with two connected, named outlets and the main stereo mapping. Backend compile preflight also checks controller target ports and signal compatibility.

## 5. Inspect The Graph When Needed

Run:

```bash
uv run --locked orchestron_patch_cli --json graph render patch.yaml --out patch.graph.json
```

Inspect node IDs and connections if the resulting patch might be complex or if compile diagnostics mention missing ports.

This is also the safest way to author input formulas: render once, identify the target input and source connection, then add `formulas:` to the spec and validate again.

## 6. Create Or Update Through The Backend

Run create/update with compile preflight:

```bash
uv run --locked orchestron_patch_cli --json patch create patch.yaml --compile
uv run --locked orchestron_patch_cli --json patch update PATCH_ID patch.yaml --compile
```

Normal writes send the draft to `POST /api/patches/compile` first. This generates ORC and CSD using the engine defaults without creating a library entry or playback session. Explicit `--compile` also checks a template. If another client saves the same instrument while you are compiling, the update fails with HTTP 409. Reload and apply the intended changes to the new revision.

The generated Stereo Output exposes `left` and `right` ports. In Perform, route its stereo group through the mixer to Master to deliver audio. Compile success alone does not establish that performance route.

For shared output gain, apply the formula to `output_pan2.asig` before the stereo split. On Csound 6.18, applying matching scaling formulas directly to both outlet inputs can silence the right channel at runtime even though compilation succeeds. Verify both channels when using per-outlet formulas.

### Edit an existing instrument

Use `patch get ID --out FILE` to write a new native JSON file. The file includes asset references. It works on the same server. To move audio to another server, keep the ZIP from Instrument Design intact and use its import workflow or Performance Creator’s bundle import.

```bash
uv run --locked orchestron_patch_cli --json patch get PATCH_ID --out saved.orch.instrument.json
uv run --locked orchestron_patch_cli --json patch import saved.orch.instrument.json --name "Instrument copy"
uv run --locked orchestron_patch_cli --json patch edit PATCH_ID --set env_attack_const.value=0.04
uv run --locked orchestron_patch_cli --json patch edit PATCH_ID --set env_attack_const.value=0.04 --apply TOKEN
uv run --locked orchestron_patch_cli --json patch update PATCH_ID revised.orch.instrument.json --native
```

Use an actual ID and parameter from the fetched graph. For strings, preserve the JSON quotes, for example `--set 'attack.label="Rise"'`. A wired input needs an edit to its source or a formula. A file for `--formulas` is a map from `NODE.PORT` to an expression and its input bindings. Only keys in the file are replaced. Use Performance Creator’s `patches formulas clear` to remove one.

Edit and update return a read-only preview with the changed IDs, connections, formulas and graph sections. Check for controller deletions, changed case membership, audio interface or layout changes. Review any affected rack overrides before replacing a graph. Run the same command with `--apply` and the returned `data.applyToken` for the exact reviewed change. A different revision or proposed graph requires a new preview. Targeted edits preserve all unrelated graph data. Updating from a spec intentionally rebuilds the graph. Native updates retain the supplied original IDs and preserve the higher supported graph schema.

## 7. Iterate

If compile succeeds but the sound is not close enough, change source ratios, envelope times, filter cutoff/resonance, gain balance, and effects first. Change template family only when the source family is clearly wrong.

## 8. Finish With Audio And Spectrogram Validation

For a completed playable instrument, render a representative MIDI audition, including note-off and enough time for release and built-in effects to decay. Complete numerical checks for finite samples, clipping, both channels and velocity response, plus relevant controller minimum/default/maximum auditions. Include retriggers or chords when the instrument is intended for them.

As the last test, generate and open both Mel and log-frequency STFT images using [audio validation](audio_validation.md). Inspect harmonic/pitch evolution, modulation, channel balance, attacks and effect tails against the intended sound. Use identical analysis settings and matching MIDI timings/render durations for comparisons. Fix unexpected behavior and repeat the checks after the final sound change.

Generating PNGs is not visual inspection. Report separately what was rendered, numerically checked, visually inspected and actually listened to; spectrograms cannot establish subjective sound quality. An intentionally incomplete template does not need a playable audition.

## Move an instrument with its assets

Use `orchestron_patch_cli --json patch export ID --out tone.orch.instrument.zip` to bundle the graph and managed files.
The report includes the archive members, size and SHA-256 digest. Use a new path.
The standalone JSON from `patch get ID --out tone.orch.instrument.json` refers to existing files on the same backend.
To restore a portable ZIP on another backend, use the app's instrument import dialog or
Performance Creator's `orchestron_cli --json patches import tone.orch.instrument.zip --on-conflict rename`.
