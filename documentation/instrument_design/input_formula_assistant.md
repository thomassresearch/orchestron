# Input Formula Assistant

**Navigation:** [Up](instrument_design.md) | [Previous](graph_editor.md) | [Next](gen_table_editor.md)

The Input Formula Assistant shows the effective value of an input and lets you edit a constant or define how incoming signals are combined.

## When To Use It

Most commonly, you use it when **multiple outputs are connected to the same input**.

Examples:

- Mix two modulation sources before feeding a filter cutoff input
- Scale one source more than another (`in1 * 0.8 + in2 * 0.2`)
- Apply utility transforms (`abs(in1)`, `dbamp(in1)`) before an input

It is also useful for advanced cases with only one or even zero connected inputs:

- One input: reshape or scale the signal (`ceil(in1)`, `in1 * 0.5`)
- Zero inputs: edit a stored constant (`650`, `-0.25`, `1e-7`) or provide an expression (`ampdb(6)`)

## How To Open It

- Select the node and choose **ƒx** beside the input. You can also double-click the input socket or focus it and press Enter.
- The assistant opens for that exact target node + target input port.

## What The Assistant Shows

### Effective Value and Source

The initial field follows the compiler’s precedence:

| Source | Initial contents | Bright-green socket |
| --- | --- | --- |
| Saved formula | Saved expression | Yes |
| Connected signals | Connection token or sum | No |
| Stored value | Stored constant | Yes |
| Catalog default | Inherited default | No |
| Unset | Empty field | No |

A stored value overridden by a connection or formula appears separately as an **Inactive stored fallback**. The **After reset** line previews what will control the input once both saved layers are removed. Boolean constants are editable as their numeric equivalents, `0` and `1`.

![Editing the saxophone body filter’s stored CenterFreq of 650, with the reset default shown separately](../../screenshots/instrument_stored_input_editor.png)

### Connected Inputs (Token Mapping)

The left panel lists inbound connections to the target input and assigns tokens such as:

- `in1`
- `in2`
- `in3`

Each token shows source information (node/opcode/port) so you can see what signal you are referencing.

### Operator and Function Buttons

Use the arithmetic buttons directly or choose a group under **Insert Operator**. Select text before choosing a function to wrap it as the first argument. For example, select `left + right` and choose `limit()`, then fill in the two bounds.

| Group | What you can enter |
| --- | --- |
| Arithmetic | `+`, `-`, `*`, `/`, remainder `%`, parentheses and commas |
| Compare | `<`, `<=`, `>`, `>=`, `==`, `!=` |
| Logic | AND `&&`, OR `\|\|`, NOT `!`, selection `condition ? yes : no` |
| Range | `min(x, y, …)`, `max(x, y, …)`, `limit(value, low, high)` |
| Math | `abs`, `ceil`, `floor`, `round`, `frac`, `sqrt`, `pow(base, exponent)`, `exp`, natural logarithm `log` |
| Trigonometry | `sin(x)`, `cos(x)` with angles in radians |
| Audio | `ampdb(dB)` for amplitude, `dbamp(amplitude)` for decibels, `sr` for sample rate in Hz |

Use decimal numbers or scientific notation such as `1e-7`. Comparisons and logic return 1 for true and 0 for false. Any nonzero condition is true. To check a range, write `in1 >= 0 && in1 < 1`. Each comparison needs both operands.

Parentheses take priority, followed by unary signs and `!`, then multiplication, division and remainder, then addition and subtraction. Relational comparisons come before equality, then AND, OR and finally selection. Nested selections group from the right.

### Reading Signal Rates

Each token shows its rate. **I** is set at initialization, **K** updates every control block and **A** updates every sample. **Result rate** follows the fastest signal used in the expression. Continuous instruments show K for live performance controls. Offline exports read their initial values.

- Use I or K signals for comparisons, logic, the condition before `?`, the bounds of `limit` and the exponent of `pow`. For an audio level, connect an `rms` output or use `downsamp` on a smoothed envelope.
- Either branch of a selection can carry audio. On an input accepting both rates, `in1 > 0.5 ? in2 : 0` lets a K-rate control gate an A-rate signal.
- Use `limit(2 * max(left, right), 0, 1)` to double the louder of two level readings and cap the result at one. Use the token names shown in your own patch.

Each cable must still match its input socket. Open patches containing these new operations in a version of Orchestron that supports extended formulas.

### Formula Text Area

You can type directly into the formula field.

### Token Selection / Delete Helper

The assistant tokenizes the current expression and displays clickable tokens.

- Click a token to select that exact range in the text area.
- Use `Delete Selection` to remove the selected token/range quickly.

<p align="center">
  <img src="../../screenshots/instrument_input_formula_assistant_modal.png" alt="Input Formula Assistant modal" width="1000" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Input Formula Assistant with connected input tokens and editable formula.</em></p>

## Validation Rules

The formula must be syntactically valid before it can be saved.

Validation includes:

- Non-empty expression
- Valid numeric literals
- Supported characters/operators only
- Balanced parentheses
- Valid token ordering
- Known identifiers only (connected tokens, `sr` or supported function names)
- Correct argument counts and compatible signal rates

If validation fails:

- The formula text area border changes to an error style
- A list of validation errors is shown
- `Save input` is disabled

## Save / Reset / Cancel

- **Save input** stores an unconnected finite numeric literal directly as the input’s value, removing any previous formula. Arithmetic expressions and values entered on connected inputs use formula metadata and replace the obsolete stored value.
- **Reset input** removes both the stored value and saved formula for this input. Connections stay in place; otherwise the catalog default applies, or the input becomes unset. A required input without a remaining source fails compilation with a missing-input diagnostic.
- **Cancel** / **Close** discards dialog edits. Opening the dialog alone does not modify the patch.

### Specialized Inputs

`maxalloc.icount` accepts only a numeric literal. String inputs use literal text editing. Disconnect a literal-only or string input before editing its literal value. Stereo channel names remain managed by Stereo Input / Stereo Output configuration, and `zfilter2` coefficients retain their dedicated inline list editor. Stored values remain visible in socket tooltips and highlighting for these inputs too.

Collapsed Stereo Output blocks preserve the values and formulas on their underlying left/right audio inputs. Collapsed control-flow captures retain their existing edit restrictions.

## What Happens During Compile

- Inputs resolve in this order: saved formula → connected signals → stored value → catalog default → unset.
- If multiple connections target one input and **no** formula is defined, Orchestron falls back to summing the inbound signals.
- If a formula exists, the compiler resolves the token bindings and compiles the expression.
- Formula validation also happens backend-side, so invalid formulas fail compile with diagnostics.

## Formula Examples

### Weighted Mix

```text
in1 * 0.7 + in2 * 0.3
```

### Gain Conversion

```text
dbamp(in1)
```

### Rectified Modulation

```text
abs(in1)
```

### Constant Override

```text
0.5
```

### Sample-Rate-Aware Expression

```text
sr * 0.5
```

**Navigation:** [Up](instrument_design.md) | [Previous](graph_editor.md) | [Next](gen_table_editor.md)
