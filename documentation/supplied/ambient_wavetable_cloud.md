# Ambient Wavetable Cloud

**Navigation:** [Up](categories/pads.md) | [Previous](categories/pads.md) | [Next](ebm_dw_dark_pwm_pad.md) | [Instruments A–Z](instrument_index.md)

[Ambient Wavetable Cloud](../../examples/instruments/Ambient_Wavetable_Cloud.orch.instrument.json) offers four morphing waveforms, three detuned voices, slow scanning and pitch drift, stereo width and an octave shimmer layer. Suggested MIDI notes **36–84**. Add shared rack delay/reverb for spacious ambience.

Shimmer adds an octave layer. The instrument's sustained
textures come from its oscillators and modulation. Waveforms range from a sine
through warm and hollow spectra to bright upper harmonics. At high pitches the
tables reduce upper harmonics; the octave layer fades away near its upper limit.

Import the JSON in Instrument Design and save it. Add it in Perform, assign a MIDI channel and route Stereo Output to Master. Play softly and firmly to compare the response. Both this instrument and [Ambient Rounded Sub](../instrument_design/ambient_techno.md) are dry, polyphonic and velocity-sensitive. Neither needs sample assets.

## Performance and MIDI controls

Performance settings apply when a new note starts. Existing notes retain their
base settings; MIDI CCs reshape held notes and release tails with a **30 ms
half-time**. Envelope and Output controls are performance-only.

**MIDI Control Channel** defaults to **16**, independently of the rack's note
channel. The control-channel knob is rounded to the nearest whole channel.
Set MIDI controller tracks to that channel and use **Reset Value 0**.
A CC value of **0** preserves the performance setting. Higher values add intensity
(this refers to the value of each assigned CC, not MIDI controller number 0).
New notes never reset shared CC values. Instances using the same control channel
share automation; choose a different channel to control copies independently.

The 14 performance controls use five rack groups: **Wavetable** (position, shimmer,
tone), **Motion** (scan depth, rate, drift), **Stereo** (detune, width), **Envelope**
(ADSR), and **Output & MIDI** (level, control channel).

![Ambient Wavetable Cloud controller groups](../../screenshots/ambient_cloud_controller_groups.png)

| Control | Performance range | Default | MIDI CC | At CC127 |
| --- | --- | --- | --- | --- |
| Wave Position | 0–1 | 0.3 | 102 | Position 1 |
| Scan Depth | 0–0.5 | 0.15 | 103 | Excursion 0.5 |
| Motion Rate | 0.005–1 Hz | 0.04 Hz | 104 | Base ×4, maximum 2 Hz |
| Drift | 0–8 cents | 1.5 cents | 105 | Pitch drift 8 cents |
| Detune | 0–20 cents | 5 cents | 106 | Side-voice detuning ±20 cents |
| Stereo Width | 0–1 | 0.65 | 107 | Full width |
| Shimmer | 0–0.5 | 0.1 | 108 | Octave-layer mix 0.5 |
| Tone | 200–12,000 Hz | 3,500 Hz | 109 | Base ×4, maximum 16,000 Hz |

Wave Position selects the center of the waveform scan. Scan Depth moves around
that center, clamped to 0–1. Separate slow oscillators vary each voice's scan and
pitch, with different rate ratios to avoid a short repeating movement.
Motion Rate controls their overall speed in Hz. Drift changes pitch over time;
Detune sets the fixed spacing between voices. Stereo Width 0 centers all voices.
Shimmer balances the fundamental voices with two voices one octave above.

<!-- pagebreak -->

## Shape a chord with MIDI

Hold a chord and raise CC109 from 0 to 64 to roughly double the tone cutoff. Raise CC104 by the same amount to double the scan speed. Both stop at the limits in the table. Leave some room below the maximum when you want to increase a setting during the phrase.

## Envelope and output

| Control | Range | Default |
| --- | --- | --- |
| Attack | 0.05–12 s | 2 s |
| Decay | 0.1–12 s | 3 s |
| Sustain | 0–1 | 0.85 |
| Release | 0.1–20 s | 6 s |
| Output | −24–0 dB | −6 dB |
| MIDI Control Channel | 1–16 | 16 |

Long releases overlap subsequent chords. Leave room in the mix for those tails and any external effects.

## Starting sounds

Start from defaults and keep all assigned CCs at zero for these recipes:

| Sound | Settings |
| --- | --- |
| Dark drone | Wave Position 0.08, Tone 700 Hz, Shimmer 0, Motion Rate 0.015 Hz |
| Shimmer | Wave Position 0.75, Shimmer 0.4, Tone 10,000 Hz, Stereo Width 0.9 |
| Drifting cloud | Scan Depth 0.4, Motion Rate 0.12 Hz, Drift 6 cents, Detune 12 cents, Stereo Width 1 |

<!-- pagebreak -->

## Instrument graph

The three detuned voices scan through their waveforms at slightly different speeds. Follow the octave layer into the mix, then trace the voices to the stereo output. Set **Stereo Width** to zero to hear them together in the center.

![Wavetable Cloud voice layers and stereo paths](../../screenshots/supplied/ambient_wavetable_cloud_graph.png)

**Navigation:** [Up](categories/pads.md) | [Previous](categories/pads.md) | [Next](ebm_dw_dark_pwm_pad.md) | [Instruments A–Z](instrument_index.md)
