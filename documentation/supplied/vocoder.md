# Vocoder

**Navigation:** [Up](categories/pitch_voice.md) | [Previous](harmonizer.md) | [Next](categories/granular_fx.md) | [Effects A–Z](effect_index.md)

[Download Vocoder](../../examples/instruments/Vocoder.orch.instrument.json), import and save it in **Instrument Design**, and add it as a Continuous rack instrument. In custom routing, connect speech to `speech_left`/`speech_right`, a harmonically rich carrier to `sound_left`/`sound_right`, and the effect's `left`/`right` outputs to Master. Remove direct source-to-Master routes to hear only the effect.

Each speech channel shapes its corresponding carrier channel independently. Feed mono speech to both speech channels. The effect runs without MIDI notes.

Hold a bright synth chord and speak a phrase into the speech input. Listen for the rhythm and vowels of your voice coming through the chord. Try the same phrase with a softer pad to compare the clarity of the words.

For a recorded vocal, assign a spoken phrase to a key in [Sample Player](../performance/sample_player.md). Route it to **speech** and a sustained Ambient Wavetable Cloud chord to **sound**. Trigger the recording while holding the chord.

![Sample Player and Ambient Wavetable Cloud feeding the separate Vocoder inputs](../../screenshots/supplied/vocoder_routing.png)

## Shape the voice

![Vocoder spectral detail, gain, compression and carrier mix](../../screenshots/supplied/vocoder_controls.png)

**Spectral Detail** ranges from 16 to 128 (default 80). Lower it for a smoother sound or raise it to bring out finer details of the voice.

**Dry Mixin** adds some of the original carrier sound. Start at the minimum (0.0001) to hear the vocoded sound clearly. Raise it toward 0.1 if you want the chord to continue through pauses in the speech.

**Output Compression Ratio** controls syllable peaks. Start at 4:1. Turn it down to 1:1 for the original dynamics or up toward 10:1 to even out the volume. Check the output level as you increase compression because the effect also raises the gain.

**Output Gain (dB)** trims the result from −24 to 0 dB (default −6). Set the mix and compression ratio, then use Output Gain to place the result in the performance. All four controls update live for each rack instance.

The processed sound arrives slightly after the input. When playing live, try holding the chord just before you start each phrase so the first syllable has a sound to shape.

## Instrument graph

Follow the speech signal through its filters to the analysis stage. Its changing spectrum shapes the carrier on each side. The patch blends in the dry carrier before compressing the stereo output.

![Vocoder showing speech analysis and carrier processing on both channels](../../screenshots/supplied/vocoder_graph.png)

**Navigation:** [Up](categories/pitch_voice.md) | [Previous](harmonizer.md) | [Next](categories/granular_fx.md) | [Effects A–Z](effect_index.md)
