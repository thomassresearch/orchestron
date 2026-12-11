# Mandala Acid Lead

**Navigation:** [Up](categories/leads.md) | [Previous](jp_8000_supersaw.md) | [Next](minimoog_monophonic.md) | [Instruments A–Z](instrument_index.md)

Play a syncopated acid line with rests between phrases. The dotted-eighth echoes fill the gaps. Try MIDI 43–79.

## Play the instrument

[Download Mandala Acid Lead](../../examples/instruments/Mandala_Acid_Lead.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Set **Echo BPM** to the song tempo by hand. Raise **Squelch** for a brighter filter sweep. Use **Space** to move the repeats behind the direct lead.

| Control | Range | Default |
| --- | --- | --- |
| Squelch (Hz) | 180 to 3600 | 750 |
| Echo BPM | 110 to 175 | 145 |
| Space | 0 to 1 | 0.35 |

![Mandala Acid Lead controls in Perform](../../screenshots/supplied/mandala_acid_lead_controls.png)

<!-- pagebreak -->

## Instrument graph

A driven saw feeds a resonant ladder filter. An envelope opens it on each note. The delayed signal is filtered before it joins the direct sound and reverb.

![Mandala Acid Lead signal path in Instrument Design](../../screenshots/supplied/mandala_acid_lead_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/leads.md) | [Previous](jp_8000_supersaw.md) | [Next](minimoog_monophonic.md) | [Instruments A–Z](instrument_index.md)
