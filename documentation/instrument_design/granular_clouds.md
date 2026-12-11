# Granular Clouds

**Navigation:** [Up](../supplied/categories/granular_fx.md) | [Previous](granular_capture.md) | [Next](../supplied/categories/multi_fx.md) | [Effects A–Z](../supplied/effect_index.md)

This supplied stereo effect instrument uses the [granular_clouds virtual opcode](granular_processing.md#generate-a-cloud-with-granular_clouds). Its rack controls let you shape the grains while you play.

Turn a guitar, voice or whole mix into a shifting stereo texture. Granular Clouds records incoming audio and plays overlapping fragments called grains. The original sound stays audible at the default **Wet mix** of 40%.

1. Import and save [Granular Clouds](../../examples/instruments/Granular_Clouds.orch.instrument.json) in Instrument Design if it is missing from your library.
2. With the engine stopped, add it as a stereo insert on a strip in [Mix](../performance/audio_mixer_and_routing.md). Open **Instrument controls** and start playback.
3. Play a phrase, then pause. After 300 ms of silence the effect holds the phrase for four seconds, fading over the final two. New input brings back live playback.
4. For a sustained pad, turn **Freeze** on while the sound is playing. Move **Position** to explore the recording. Release Freeze to record again.

## Shape the texture

**Buffer** sets the recording length from 0.25 to 8 seconds. Changing it requires a restart, which clears the recording. All other settings work live. **Position** moves from the newest usable sound at 0% to the oldest at 100%. **Position randomness** scatters grains around that point. Grains shorten when there is too little recorded audio for their speed and length.

- **Grain size** sets the length from 5 to 500 ms. **Grains per second** sets the launch rate from 1 to 100. At most 32 grains play at once. Excess launches are skipped.
- **Window** selects 0 for Hann, 1 for sine or 2 for Tukey. Tukey keeps a longer full-volume middle. **Timing randomness** varies the spacing. **Amplitude randomness** makes some grains quieter.
- **Reverse probability** sets the share played backward. Use 0% for forward only, 50% for a mix or 100% for reverse only.
- **Transpose** shifts by up to two octaves in either direction. **Pitch randomness** adds a random interval before quantisation. The total shift stays within two octaves.
- **Grain pan spread** scatters grains across the stereo field. **Dry pan** and **Wet pan** balance each path separately, from −100 left to +100 right. Zero preserves both channels. **Reverb** affects only grains. **Output** adjusts the combined level.

![Granular Clouds controls grouped by recording, grains, pitch and playback](../../screenshots/supplied/granular_clouds_controls.png)

## Pitch and timing

**Quantisation** snaps transposition intervals relative to the recording. It does not detect the key of your source. For a shimmering major chord, set **Pitch randomness** to 12 and **Quantisation** to 6.

| Setting | Quantisation | Grain interval |
| --- | --- | --- |
| 0 | Off | 1/64 |
| 1 | Chromatic | 1/32 triplet |
| 2 | Major | 1/32 |
| 3 | Natural minor | 1/16 triplet |
| 4 | Major pentatonic | 1/16 |
| 5 | Minor pentatonic | 1/8 triplet |
| 6 | Major triad | 1/8 |
| 7 | Minor triad | 1/4 triplet |
| 8 | — | 1/4 |

Turn **Tempo sync** on to replace the free launch rate with **Grain interval** at the performance tempo. Isolated audition uses 120 BPM. Grain size stays in milliseconds. For distinct echoes try interval 6, size 80 ms and timing randomness 0%.

## Control the phrase tail

**Automatic tail** listens for both channels to stay below **Silence** for the **Silence duration**. Raise the threshold if background noise prevents the hold. The hold excludes the quiet gap. **Cloud duration** includes **Fade-out**, which cannot exceed the duration.

Switch **Trigger** on to hold the latest audio manually. Switch it off before triggering again. If you trigger over sustained sound, the next onset after a brief gap returns to live recording. **Freeze** takes priority over a timed hold. A freeze before any sound has arrived holds silence. The dry signal always follows the input.

<!-- pagebreak -->

## Instrument graph

The left and right inputs feed the [Granular Clouds virtual opcode](granular_processing.md#generate-a-cloud-with-granular_clouds). The bank of rack controls sets how the node records, scatters and blends the grains before sending them to Stereo Output.

![Granular Clouds stereo inputs and rack controls feeding the granular processor](../../screenshots/supplied/granular_clouds_graph.png)

**Navigation:** [Up](../supplied/categories/granular_fx.md) | [Previous](granular_capture.md) | [Next](../supplied/categories/multi_fx.md) | [Effects A–Z](../supplied/effect_index.md)
