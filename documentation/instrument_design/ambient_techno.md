# Ambient Rounded Sub

**Navigation:** [Up](../supplied/categories/bass.md) | [Previous](../supplied/categories/bass.md) | [Next](../supplied/ebm_dw_ebm_analog_bass.md) | [Instruments A–Z](../supplied/instrument_index.md)

[Ambient Rounded Sub](../../examples/instruments/Ambient_Rounded_Sub.orch.instrument.json) offers sine/triangle bass, gentle saturation, low-pass tone and optional amplitude pulsing. Suggested MIDI notes **24–55**. Its two output channels are identical.

Import the JSON in Instrument Design and save it. Add it in Perform, assign a MIDI channel and route Stereo Output to Master. Play softly and firmly to compare the response. Both this instrument and [Ambient Wavetable Cloud](../supplied/ambient_wavetable_cloud.md) are dry, polyphonic and velocity-sensitive. Neither needs sample assets.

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

<a id="rounded-sub"></a>

| Control | Performance range | Default | MIDI CC | At CC127 |
| --- | --- | --- | --- | --- |
| Body | 0–0.5 | 0.15 | 24 | Triangle blend 0.5 |
| Tone | 80–2,000 Hz | 280 Hz | 25 | Base ×4, maximum 4,000 Hz |
| Warmth | 0–1 | 0.15 | 26 | Saturation amount 1 |
| Pulse Depth | 0–0.35 | 0 | 27 | Amplitude modulation depth 0.35 |
| Pulse Rate | 0.02–2 Hz | 0.15 Hz | 28 | Base ×4, maximum 4 Hz |

Warmth blends in a normalized soft saturation curve; zero bypasses saturation.
Body adds a small triangle
component to the sine. Tone filters their combined sound. Pulse Depth modulates
amplitude without changing pitch; Pulse Rate is in Hz and does not follow tempo.

<!-- pagebreak -->

![Ambient Rounded Sub tone, pulse, envelope and MIDI controls](../../screenshots/supplied/ambient_rounded_sub_controls.png)

To layer the bass with Ambient Wavetable Cloud, assign the two instruments to note channels 1 and 2. Both can receive their separate timbre controls on channel 16. The bass keeps a steady pitch while the cloud drifts above it.

## Envelope and output

| Control | Range | Default |
| --- | --- | --- |
| Attack | 0.005–0.25 s | 0.02 s |
| Decay | 0.03–2 s | 0.3 s |
| Sustain | 0–1 | 0.85 |
| Release | 0.03–3 s | 0.45 s |
| Output | −24–0 dB | −6 dB |
| MIDI Control Channel | 1–16 | 16 |

## Starting sounds

Start from defaults and keep all assigned CCs at zero for these recipes:

| Sound | Settings |
| --- | --- |
| Pure sub | Body 0, Warmth 0, Tone 2,000 Hz |
| Warm pulse | Body 0.35, Warmth 0.65, Pulse Depth 0.25, Pulse Rate 1.2 Hz |

<!-- pagebreak -->

## Instrument graph

<a id="instrument-graphs"></a>

<a id="ambient-rounded-sub"></a>

Follow the sine and triangle waves into the saturation and low-pass filter stages. The pulse changes the volume of the bass while its pitch stays steady.

![Rounded Sub oscillators, saturation, filter and pulse paths](../../screenshots/supplied/ambient_rounded_sub_graph.png)

<a id="wavetable-cloud"></a>

<a id="ambient-wavetable-cloud"></a>

See [Ambient Wavetable Cloud](../supplied/ambient_wavetable_cloud.md) for the upper layer and its controls.

**Navigation:** [Up](../supplied/categories/bass.md) | [Previous](../supplied/categories/bass.md) | [Next](../supplied/ebm_dw_ebm_analog_bass.md) | [Instruments A–Z](../supplied/instrument_index.md)
