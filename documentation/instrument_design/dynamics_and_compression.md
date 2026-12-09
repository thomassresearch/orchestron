# Dynamics and Compression

**Navigation:** [Up](csound_opcodes.md) | [Previous](filters_and_equalization.md) | [Next](oscillators_and_resynthesis.md)

Use `compress2` to reduce peaks in a sound or make one sound quieter when another plays.

## Compress one signal

Connect the same audio signal to **aasig** and **acsig**. Route the output to your audio path. The detector follows the peaks of the signal you hear.

## Duck a sound with a sidechain

Connect a sustained pad to **aasig** and a kick drum to **acsig**. The kick now controls how much the pad is reduced. Listen to the pad as you adjust the release time. A longer release makes the pad take longer to return to its previous level.

## Set the response

[`compress2`](https://csound.com/docs/manual/compress2.html), in **dynamics**, processes `aasig` using peak detection on the separate `acsig` sidechain. Gate and knee levels use dBFS. Editor defaults are -90 dB gate, -52/-30 dB knees, ratio 3, attack 0.01 s, release 0.1 s and lookahead 0.05 s. Lookahead adds audio latency. The detector and ratio controls accept control or init rate; lookahead is init rate.

![compress2, pareq and hsboscil nodes with their audio, control and table inputs](../../screenshots/instrument_compress2_pareq_hsboscil.jpg)

The screenshot also shows [pareq](filters_and_equalization.md#adjust-a-band-with-pareq) and [hsboscil](oscillators_and_resynthesis.md). Each has a mono audio output.

**Navigation:** [Up](csound_opcodes.md) | [Previous](filters_and_equalization.md) | [Next](oscillators_and_resynthesis.md)
