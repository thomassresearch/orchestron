---
name: orchestron-patch-creator
description: Use when creating, editing, validating, compiling, or importing Orchestron Instrument Design patches from sound descriptions or structured specs through orchestron_patch_cli, including synthesis, effects, envelopes, opcode input formulas, and perf_controller knobs for per-performance instrument customization.
---

# Orchestron Patch Creator

Use `orchestron_patch_cli` for Instrument Design. First identify whether the input is a generator spec, native instrument or existing library instrument. Read the [capability and handoff matrix](references/capabilities.md) for supported operations and the [shared contracts](references/contracts.md) for controller timing, routing and formats. Use the running FastAPI backend for writes. Never edit SQLite.

## CLI Entry Point

Resolve this skill's directory from the location of this `SKILL.md`, whether it is
in a plugin installation, a standalone installation, or a repository checkout.
Python 3.13 and `uv` are required; first use installs the locked dependencies.
From that directory:

```bash
uv run --locked orchestron_patch_cli --api-url http://localhost:8000/api -h
```

From another working directory, add `--project "/absolute/path/to/this-skill"`
to `uv run --locked`. Keep authored specs and audio outside the installed skill;
use absolute input/output paths when running from its directory.

Repository development example, from the repository root:

```bash
uv run --locked --project integrations/skills/orchestron-patch-creator orchestron_patch_cli --json health
```

or use the thin wrapper:

```bash
uv run --locked --project integrations/skills/orchestron-patch-creator \
  python integrations/skills/orchestron-patch-creator/scripts/orchestron_patch_cli.py --json health
```

Use `--json` for agent-readable output and retry hints. If the backend is not running, ask for the correct `--api-url` or whether to start it with `make run` from an available Orchestron repository checkout. The plugin contains the client tools, not the backend application.

## Choose the input

- Use `patch create` for a new MIDI generator spec. A native graph is a separate format.
- Use `patch import FILE` to create a copy from a native JSON definition or API document. Keep asset-backed JSON on its original server. Transfer assets between servers with intact native ZIP bundles.
- Use `patch edit ID --set NODE.PARAM=JSON_VALUE` for an existing literal or `--formulas FILE` for a formula map. Existing wiring, groups, case ownership and other formulas stay intact.
- `patch update ID FILE` regenerates the graph from a spec. Add `--native` to replace it with an entire native graph. Both edit and update preview changes first. Inspect the controller IDs and apply only the intended diff with `--apply TOKEN`. See [native graph editing](references/workflow.md#edit-an-existing-instrument).

## Generator workflow

1. Read `references/workflow.md` for the end-to-end creation process.
2. Read `references/patch_spec.md` before writing a YAML/JSON spec.
3. Read `references/template_families.md` to choose the smallest suitable template family.
4. Read opcode references only as needed:
   - `references/opcodes_core.md` for required MIDI/envelope/gain/pan/output nodes.
   - `references/opcodes_synthesis.md` for source and synthesis opcodes.
   - `references/opcodes_effects.md` for filters, distortion, delay, and reverb.
   - `references/performance_controllers.md` for authoring `perf_controller` knobs for per-performance ADSR, distortion, or other instrument settings.
   - Use the original Csound opcode reference at https://csound.com/docs/manual/PartReference.html for detailed opcode semantics when the local reference is not enough.
5. Write a structured patch spec.
6. Use `formulas:` in the spec when an opcode input should scale or combine existing connections without helper opcodes.
7. Run `spec validate`.
8. Run `graph render` if you need to inspect graph JSON.
9. Normal writes compile the proposed graph before saving. Use `--template` to keep an incomplete design. Add `--compile` to check a template explicitly.
10. For a completed playable instrument, finish with [audio and spectrogram validation](references/audio_validation.md): render representative notes and tails, complete numerical and controller checks, then generate and **open both Mel and log-STFT spectrograms** as the last test. Inspect the images before reporting verification; repeat after any sound correction.

The optional audio utility runs from the skill directory with `uv run --locked --extra audio python scripts/render_spectrograms.py audition.wav --out-dir spectrograms`. It analyzes an existing recording without requiring the backend. See the validation reference for repository/global commands, analysis settings, and interpretation.

## Core Commands

```bash
uv run --locked orchestron_patch_cli --json capabilities --offline
uv run --locked orchestron_patch_cli --json templates list
uv run --locked orchestron_patch_cli --json spec validate patch.yaml
uv run --locked orchestron_patch_cli --json graph render patch.yaml --out patch.graph.json
uv run --locked orchestron_patch_cli --json patch list
uv run --locked orchestron_patch_cli --json patch create patch.yaml --name "Evolving FM Pad" --compile
uv run --locked orchestron_patch_cli --json patch update PATCH_ID patch.yaml --compile
uv run --locked orchestron_patch_cli --json patch update PATCH_ID patch.yaml --apply TOKEN
uv run --locked orchestron_patch_cli --json patch compile PATCH_ID
```

## Required Graph Principles

The CLI enforces these defaults in generated graphs:

- Use `cpsmidi` for played MIDI note pitch.
- Use `ampmidi` for played MIDI velocity.
- Connect `ampmidi.iscal` from a `const_i` node with value `1.0`.
- Use `madsr` for the main amplitude envelope.
- Connect `madsr.iatt`, `madsr.idec`, `madsr.islev`, and `madsr.irel` from I-rate sources: generated `const_i` defaults, or `perf_controller.iout` when the user wants rack customization.
- Use `foscili` only for one carrier plus one modulator. It derives carrier and modulator frequencies from `kcps`, `xcar`, and `xmod`, with `kndx` as the modulation index.
- For interacting FM operators, switch to a full native graph with `oscil3`, `fm6_voice` or `fm_dx7` as appropriate. The generator's `foscili` layers are independent pairs. See [native graph operations](references/capabilities.md#native-graphs).
- Use patch spec `formulas:` for simple scaling or combination at an opcode input, for example `0.1 * in1`; formulas are stored in `graph.ui_layout.input_formulas` and compiled like GUI-edited formulas.
- Scale source amplitude with velocity and envelope before sound generation.
- Use `pan2` to distribute mono signals to left/right.
- End every generated graph with one **Stereo Output** block: two `outleta` nodes named `left` and `right`, grouped in `graph.audio_interface` as the main stereo output and collapsed via `graph.ui_layout.audio_blocks`. Connect `pan2.aleft`/`aright` to their respective `asignal` inputs. See `references/graph_rules.md` for the saved representation.
- Stereo Output is an editor construct, not a backend opcode named `__stereo_output`. Do not serialize that catalog command, generate direct `outs`, or leave the output channels ungrouped. Store channel names directly in `params.sname`.
- In Perform, route the Stereo Output through the mixer to Master for playback.

## Performance Customization

For Sample Player, import the supplied sampler instrument into the library if missing.
Choose **Add instrument/effect** in the rack, then edit the stopped instance's sample map.
A MIDI instrument can have one `sample_player` at the root, outside branches and
separate from `midi_legato`. Keep the stereo output and mixer routing. Use Performance
Creator's `edit samples` commands for WAV, MP3 or supported M4A. Maps belong to rack
instances. An empty map may compile silently. Test playback using a mapped note.
Native performances include originals and playback files. CSD archives use playback files.

Give `perf_controller` a stable ID, `controller_type` (`float`, `integer` or numeric
`bool`), `label` and optional `controller_group`. Define the range and default
for its type. Use [the working example](references/performance_controllers.md).
Read `update_mode` before planning a live edit. [All wired destinations](references/contracts.md#performance-controls)
determine when changes take effect. Hand the node IDs and ranges to Performance Creator
for per-instance values and MIDI assignments. Use temporary `patch audition --value`
overrides to compare sounds without changing a saved default.

## Error Handling

When a CLI command fails, read the structured `error.retry` field and adjust the spec or backend URL. Do not update an existing patch after failed validation or failed compile preflight.
