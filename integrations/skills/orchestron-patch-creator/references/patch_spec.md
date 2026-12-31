# Patch Spec

Use YAML or JSON. YAML is easier for authoring; JSON works without PyYAML. The CLI accepts either. For original, detailed Csound opcode documentation, start at https://csound.com/docs/manual/PartReference.html.

## Top-Level Fields

- `name`: Patch name used when creating a patch unless `--name` overrides it.
- `description`: Patch description.
- `family`: One of `simple_osc`, `subtractive`, `fm_pad`, `noise_texture`.
- `instrument_type` accepts `melody`, `percussion`, `bass`, `drones` and `effects_noise`. For a Continuous source or processor use [native graph editing](workflow.md#edit-an-existing-instrument). Set synthesis timing on the performance in **Audio settings**.
- A generator spec needs a family, source layers or nonempty performance controller definitions. A saved native graph, raw graph or empty object is invalid here.
- `envelope`: Main `madsr` envelope.
- `layers`: Source layers. Omit to use family defaults.
- `effects`: Optional mono effect chain.
- `output`: Output pan configuration.
- `formulas`: Optional opcode input formulas stored in `graph.ui_layout.input_formulas`.
- `performance_controllers`: Optional ordered list of rack knob definitions; use `id`, `target` (`NODE.PORT`), `controller_type`, `label`, optional `controller_group` and the type-appropriate `min`, `max`, `default` and `scale`. See [performance controllers](performance_controllers.md) for the schema, validation, and an executable example.
- `is_template`: Optional boolean. Use only for intentionally incomplete or starter patches.

Use `spec validate FILE` for offline checks against the bundled socket profile.
Use `spec validate FILE --online` to compile the same draft on the selected server without saving.
Omit optional values to use defaults. Numbers must be finite JSON or YAML numbers.
Gain and envelope times are nonnegative, with `release_time: -1` as the default sentinel.
Use 0–1 for sustain and pan and an integer 0–3 for pan mode.
IDs become lowercase with underscores. Unnamed repeats receive a suffix such as `oscili_2`.
Give layers and effects explicit, distinct IDs for stable formula targets.
Supply each parameter once using its alias or the exact port ID. The generator owns pitch,
amplitude and signal-chain wiring. ADSR inputs can be replaced with performance controllers.

Unless labeled as complete examples, the YAML fragments extend a base spec with `name: Study` and `family: subtractive`. Add a single fragment at a time. Replace the corresponding list when trying another example.

## Envelope

The CLI creates one `madsr` node and initially feeds its required I-rate ADSR inputs from explicit `const_i` nodes. A `performance_controllers` entry targeting an ADSR port replaces that connection with `perf_controller.iout`:

```yaml
envelope:
  attack: 0.8
  decay: 1.4
  sustain: 0.72
  release: 3.5
  delay: 0
  release_time: -1
```

Field mapping:

- `attack` -> `const_i.value` -> `madsr.iatt`
- `decay` -> `const_i.value` -> `madsr.idec`
- `sustain` -> `const_i.value` -> `madsr.islev`
- `release` -> `const_i.value` -> `madsr.irel`
- `delay` -> optional `const_i.value` -> `madsr.idel`
- `release_time` -> optional `const_i.value` -> `madsr.ireltim`

The CLI also creates an `ampmidi` node and connects its required `iscal` input from `const_i.iout` with value `1.0`.

## Layers

Supported simple layer source opcodes are `oscili`, `vco2`, `foscili`, `noise`, and `pinker`.

All pitch-aware layers receive `cpsmidi.kfreq`. All amplitude-aware layers receive velocity/envelope-scaled control amplitude.

Each `foscili` layer supplies an independent FM pair. A network of interacting
operators needs a [native graph](capabilities.md#native-graphs). For explicit
`oscil3` wiring, use exact ports `amp`, `freq`, `ifn` and `iphs`. Drive the
carrier frequency with its base plus each audio-rate modulation signal scaled
to its maximum frequency deviation (index times modulator frequency).
`oscil3` is outside generator layer syntax.

This fragment creates two independent layers.

```yaml
layers:
  - id: carrier
    opcode: foscili
    gain: 0.55
    carrier_ratio: 1
    mod_ratio: 2
    mod_index: 1.4
    table: 1
  - id: air
    opcode: noise
    gain: 0.12
    color: 0.2
```

Each layer can include `params` for exact Orchestron port IDs. Named aliases are more readable where supported:

- `oscili.table` -> `ifn`
- `vco2.mode` -> `imode`
- `vco2.pulse_width` -> `kpw`
- `vco2.phase` -> `kphs`
- `foscili.carrier_ratio` -> `xcar`
- `foscili.mod_ratio` -> `xmod`
- `foscili.mod_index` -> `kndx`
- `foscili.table` -> `ifn`
- `noise.color` -> `beta`

## Effects

Supported effect opcodes are `butterlp`, `butterhp`, `moogladder`, `moogladder2`, `diode_ladder`, `distort1`, `flanger`, and `reverb2`.

Effects are applied in listed order:

```yaml
effects:
  - opcode: moogladder2
    cutoff: 3600
    resonance: 0.22
  - opcode: flanger
    delay: 0.004
    feedback: 0.18
    max_delay: 0.02
  - opcode: reverb2
    time: 2.8
    damping: 6000
```

Use `params` when an exact port ID is needed and no alias exists.

## Input Formulas

Use `formulas` when an opcode input should scale or combine existing input connections without inserting helper opcodes such as `a_mul` or `k_mul`.

The CLI stores formulas in the same shape used by the GUI:

```text
graph.ui_layout.input_formulas["TARGET_NODE::TARGET_PORT"]
```

Supported formula elements:

- input tokens: `in1`, `in2`, or explicit names such as `amp`, `dry`, `wet`
- decimal numbers: `0.1`, `.5`, `1`, `2.0`
- Arithmetic uses `+ - * / %`, unary signs, parentheses and finite numbers including `1e-7`.
- Compare with `< <= > >= == !=`, combine with `! && ||`, and select with `gate ? signal : 0`. Zero is false. Logical results are 0 or 1.
- Unary functions include `abs ceil floor ampdb dbamp sqrt exp log sin cos round frac`. Angles use radians.
- Use `min(x, y, ...)`, `max(x, y, ...)`, `limit(value, low, high)` and `pow(base, exponent)`.
- Comparison operands, Boolean inputs, selectors, bounds and exponents require I/K rates. Either selection branch may carry audio. The fastest input sets the result rate. Keep each cable compatible with its socket.
- literal: `sr`

When `inputs` is omitted, current inbound connections to the target are bound as `in1`, `in2`, and so on in graph order:

```yaml
formulas:
  - target: osc_vco2.kamp
    expression: "0.1 * in1"
```

Use explicit bindings when token names matter:

```yaml
formulas:
  - target: osc_vco2.kamp
    inputs:
      - token: amp
        source: osc_amp.kout
    expression: "amp * 0.25"
```

The source side of each binding must already be connected to the target input in the generated graph. Formula metadata does not create new graph connections.

Constant formulas need no inputs. Include the filter that owns the target.

```yaml
family: subtractive
effects:
  - opcode: moogladder2
formulas:
  - target: effect_1_moogladder2.xcf
    inputs: []
    expression: "sr / 24"
```

## Output

Generated graphs are mono internally. The CLI inserts `pan2` before a **Stereo Output** block with named `left`/`right` channels and the main stereo mapping. The saved graph uses paired `outleta` nodes and `audio_interface` metadata; see `graph_rules.md`. In Perform, route the group through the mixer to Master.

For output input formulas, use `output_left.asignal` and `output_right.asignal`. These replace the old `output_outs.left`/`output_outs.right` targets. Channel names are fixed literal parameters, so do not apply formulas to `sname`.

```yaml
output:
  pan: 0.5
  mode: 0
```

## Complete FM Pad Example

```yaml
name: Evolving FM Pad
description: Slow evolving FM-style pad with two harmonic layers and soft space.
family: fm_pad
envelope:
  attack: 1.5
  decay: 2.0
  sustain: 0.78
  release: 4.0
layers:
  - id: fm_a
    opcode: foscili
    gain: 0.52
    carrier_ratio: 1
    mod_ratio: 2
    mod_index: 1.3
    table: 1
  - id: fm_b
    opcode: foscili
    gain: 0.34
    carrier_ratio: 1
    mod_ratio: 3.01
    mod_index: 0.7
    table: 1
effects:
  - opcode: moogladder2
    cutoff: 4200
    resonance: 0.18
  - opcode: flanger
    delay: 0.003
    feedback: 0.2
    max_delay: 0.02
  - opcode: reverb2
    time: 3.2
    damping: 5000
output:
  pan: 0.5
```

## Structured If / Switch graphs

Use [full native graph editing](capabilities.md#native-graphs) or Instrument Design.

The high-level layer syntax does not generate branching. When editing a full graph, preserve `graph.control_flow` and `schema_version: 2`, including stable case IDs, exclusive `node_ids` membership, result markers, Silence and `ui_layout` formulas/collapse state. Existing formula transformations preserve unknown graph fields. See the [patch/API format](https://github.com/thomassresearch/orchestron/blob/main/documentation/instrument_design/control_flow.md#patchapi-format) and [complete analog drumkit template](https://github.com/thomassresearch/orchestron/blob/main/examples/instruments/template/analog_drumkit.patch.json). Do not lower the schema version when removing the last block.

## Optional monophonic legato

Use a full native graph. The generator has no legato shortcut.

A graph can contain one root-level `midi_legato` node (no inputs), exposing
`kfreq` and `kvelocity`. Preserve the required `cpsmidi`, `ampmidi` and `madsr`
spine: the I-rate MIDI nodes supply phrase-initial inputs; connect the live
outputs to K-rate pitch and amplitude/pressure inputs. `madsr` follows the phrase
gate. Connected notes preserve state; gaps restart initialization and read the
performance controllers. Velocity uses MIDI / 128 with a 10 ms half-time, pitch
has no glide. Keep overshoots in phrase contours, combined with live velocity.
The backend rejects duplicate/nested legato nodes, Continuous instruments, and
incompatible native release/turnoff constructs. Existing validation of envelope
controls, velocity scaling and Stereo Output remains mandatory.
