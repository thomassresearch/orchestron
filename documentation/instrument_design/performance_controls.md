# Performance Controller

**Navigation:** [Up](orchestron_nodes.md) | [Previous](midi_legato.md) | [Next](granular_processing.md)

Use the Orchestron virtual opcode `perf_controller` to add a control to an instrument when performers should be able to adjust its sound without editing the graph. Each rack instance can retain different values.

## Define a Controller

Add `perf_controller` from Constants in Instrument Design. Click its gear button and configure:

| Type | Configuration | Perform control |
| --- | --- | --- |
| Float | Minimum, Maximum, Default, linear/logarithmic Scale, Label, Controller Group | Existing knob with exact numeric entry |
| Integer | Whole-number Minimum, Maximum and Default, Label, Controller Group; linear only | Up and down arrows above an editable number |
| Bool | On/Off Default, Label, Controller Group | Switch with On/Off displayed below it, output `0` or `1` |

**Float** is the starting type. Choose **Integer** for whole steps, such as a transpose control from −12 to 12 semitones. Choose **Bool** for a switch such as **Vibrato on**.

Enter a label and fixed values in the dialog. For Float and Integer, set the minimum below the maximum and keep the default within that range. A logarithmic scale needs a positive minimum.

Switching to Integer rounds the values. Check that the minimum and maximum still differ before saving. Switching to Bool turns defaults below `0.5` off and all others on.

For a logarithmic attack-time control, choose Float, minimum `0.001`, maximum `5`, default `0.01`, and label `Attack (s)`. Connect `iout` to the envelope’s I-rate attack input, then save the patch. All three types use the same numeric `iout` socket and existing compatible connections. Instruments automatically use live updates when every connected input accepts K-rate.

![Controller Group in the controller configuration dialog](../../screenshots/performance_controller_group_configuration.png)

## Organize controls into groups

Set **Controller Group** in the gear dialog to organize related controls, such as Oscillator, Filter or Envelope. The optional field accepts up to 128 characters. Names are case-sensitive; surrounding spaces are ignored. Leave it blank for ungrouped controls.

Matching group names appear inside one labeled border in Perform. Groups and controls follow their order in the patch. Group names survive native import/export and do not affect values, MIDI assignments or sound. Renaming a group does not require restarting the rack.

## Use the controls in Perform

Save the instrument, add it to a rack, and adjust its controls. See [Using Performance Controls](../performance/performance_controllers.md) for MIDI assignments, saving and the Live / Requires restart labels.

**Navigation:** [Up](orchestron_nodes.md) | [Previous](midi_legato.md) | [Next](granular_processing.md)
