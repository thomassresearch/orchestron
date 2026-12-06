# Supported Opcodes

**Navigation:** [Up](instrument_design.md) | [Previous](instrument_import_export.md) | [Next](../performance/performance.md)

This reference lists **216** user-selectable opcodes and editor constructs in the Instrument Design catalog. Use the catalog search to find an opcode and its **?** button to open integrated help.

<a id="how-to-use-this-appendix"></a>

## How to Use This Reference

- Use the table for quick discovery (category, signal I/O, one-line purpose).
- In the app, click the `?` on an opcode node to open the integrated, localized documentation with port-level details and a Csound reference link.
- The `Inputs` / `Outputs` columns show port count and signal-rate shorthand.
- Signal legend: `a` = audio-rate, `k` = control-rate, `i` = init-rate, `S` = string, `f` = phase-vocoder frame signal.

## Category Counts

| Category | Count |
| --- | --- |
| analysis | 2 |
| constants | 5 |
| control_flow | 2 |
| delay | 13 |
| distortion | 5 |
| dynamics | 3 |
| envelope | 13 |
| filter | 27 |
| fm | 19 |
| math | 9 |
| midi | 10 |
| mixer | 3 |
| modulation | 15 |
| noise | 4 |
| oscillator | 23 |
| output | 1 |
| physical_modeling | 31 |
| reverb | 4 |
| routing | 4 |
| soundfont | 3 |
| spectral | 9 |
| tables | 4 |
| utility | 6 |

## Opcode Index

### analysis

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| follow2 | 3 (a, k, k) | 1 (a) | Envelope follower with independent attack and release controls. |
| rms | 3 (a, i, i) | 1 (k) | RMS envelope follower for an audio signal. |

### constants

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| const_a | - | 1 (a) | Audio-rate constant value. |
| const_i | - | 1 (i) | Init-rate constant value. |
| const_k | - | 1 (k) | Control-rate constant value. |
| const_s | - | 1 (S) | String constant value. |
| perf_controller | - | 1 (i) | Virtual per-instance performance setting with a labeled rack knob. |

### control_flow — editor constructs

These nodes generate structured Csound conditionals; they are not ordinary opcode calls. [If, Switch and Drumset](control_flow.md) documents note-start selection and the managed Case Result boundary.

| Construct | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| If | 2 (i, i) | 1 or 2 (a) | Select True/False by an init-rate comparison for each voice. |
| Switch | 1 (i) | 1 or 2 (a) | Select a named numeric case or mandatory Default for each voice. |

### delay

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| comb | 4 (a, k, i, i) | 1 (a) | Comb filter / feedback delay. |
| delay | 3 (a, i, i) | 1 (a) | Simple non-interpolating audio delay line. |
| delay1 | 2 (a, i) | 1 (a) | Delay an audio signal by one sample. |
| delayk | 3 (k, i, i) | 1 (k) | Control-rate delay line. |
| delayr | 2 (i, i) | 1 (a) | Read tap from a classic delay-line memory buffer. |
| delayw | 1 (a) | - | Write into the delay-line memory buffer. |
| deltap | 1 (k) | 1 (a) | Read a delay tap using linear interpolation. |
| deltap3 | 1 (k) | 1 (a) | Read a delay tap using cubic interpolation. |
| flanger | 4 (a, k, k, i) | 1 (a) | Flanger effect with delay modulation and feedback. |
| granular_clouds | 29 (a, a, i, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k) | 2 (a, a) | Stereo live grains, phrase tails, freeze and tempo sync. |
| stereo_capture | 13 (a, a, k, k, k, k, i, i, i, i, i, i, i) | 2 (a, a) | Orchestron stereo stutter, freeze and granular processor. |
| vcomb | 6 (a, k, k, i, i, i) | 1 (a) | Variable-time comb reverb with controllable loop time. |
| vdelay3 | 4 (a, k, i, i) | 1 (a) | Variable delay line with cubic interpolation. |
| vdelayxs | 6 (a, a, a, i, i, i) | 2 (a, a) | Stereo variable delay with high-quality sinc interpolation. |

### distortion

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| clip | 4 (a, i, i, i) | 1 (a) | Signal clipper with selectable transfer curves. |
| distort1 | 6 (a, k, k, k, k, i) | 1 (a) | Waveshaping distortion with configurable transfer curve. |
| fold | 2 (a, k) | 1 (a) | Artificial foldover effect for audio signals. |
| powershape | 3 (a, k, i) | 1 (a) | Power-law waveshaper for controllable nonlinear distortion. |
| mirror | 3 (a, k, k) | 1 (a) | Reflect an audio signal between lower and upper thresholds. |

### dynamics

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| compress2 | 9 (a, a, k, k, k, k, k, k, i) | 1 (a) | Compressor, limiter, expander and gate with an audio sidechain and dBFS thresholds. |
| dam | 6 (a, k, i, i, i, i) | 1 (a) | Dynamic amplitude processor (downward compressor/noise suppressor). |
| limit | 3 (a, k, k) | 1 (a) | Hard clamp limiter. |

### envelope

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| adsr | 4 (i, i, i, i) | 1 (k) | Control-rate ADSR envelope. |
| envlpxr | 8 (k, i, i, i, i, i, i, i) | 1 (k) | Control-rate envelope with optional release scaling controls. |
| expon | 3 (i, i, i) | 1 (k) | Control-rate exponential segment between two points. |
| expseg | 9 (i, i, i, i, i, i, i, i, i) | 1 (k) | Control-rate exponential breakpoint envelope generator. |
| expsega | 9 (i, i, i, i, i, i, i, i, i) | 1 (a) | Audio-rate exponential breakpoint envelope generator. |
| expsegr | 5 (i, i, i, i, i) | 1 (k) | Control-rate exponential envelope with release segment. |
| linenr | 4 (k, i, i, i) | 1 (k) | Control-rate envelope with note-release stage. |
| linseg | 7 (i, i, i, i, i, i, i) | 1 (k) | Control-rate linear breakpoint envelope generator. |
| linsegr | 5 (i, i, i, i, i) | 1 (k) | Control-rate linear breakpoint envelope with release segment. |
| madsr | 6 (i, i, i, i, i, i) | 1 (k) | MIDI release-sensitive ADSR envelope. |
| mxadsr | 6 (i, i, i, i, i, i) | 1 (k) | Extended MIDI release-sensitive ADSR envelope. |
| transegr | 7 (i, i, i, i, i, i, i) | 1 (k) | Control-rate transition envelope with release-triggered final segment. |
| linseg_a | 7 (i, i, i, i, i, i, i) | 1 (a) | Audio-rate linear breakpoint envelope; holds its final value. |

### filter

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| atone | 3 (a, k, i) | 1 (a) | Audio-rate high-pass filter complementary to tone. |
| atonek | 3 (k, k, i) | 1 (k) | Control-rate high-pass filter complementary to tonek. |
| atonex | 4 (a, k, i, i) | 1 (a) | Cascaded atone high-pass filters with a sharper cutoff. |
| butterbp | 4 (a, k, k, i) | 1 (a) | Second-order Butterworth band-pass filter. |
| butterbr | 4 (a, k, k, i) | 1 (a) | Second-order Butterworth band-reject filter. |
| butterhp | 3 (a, k, i) | 1 (a) | Second-order Butterworth high-pass filter. |
| butterlp | 3 (a, k, i) | 1 (a) | Second-order Butterworth low-pass filter. |
| diode_ladder | 6 (a, k, k, i, i, i) | 1 (a) | Diode ladder low-pass filter model. |
| exciter | 5 (a, k, k, k, k) | 1 (a) | Harmonic exciter that adds controlled upper partials. |
| fofilter | 5 (a, k, k, k, i) | 1 (a) | Formant filter. |
| mode | 4 (a, k, k, i) | 1 (a) | Mass-spring-damper resonator for acoustic body modes. |
| moogladder | 3 (a, k, k) | 1 (a) | Moog ladder low-pass filter. |
| moogladder2 | 3 (a, k, k) | 1 (a) | Nonlinear Moog-style ladder filter with audio-rate modulation support. |
| moogvcf | 5 (a, k, k, i, i) | 1 (a) | Moog ladder voltage-controlled filter emulation. |
| pareq | 6 (a, k, k, k, i, i) | 1 (a) | Parametric equalizer with peaking, low-shelf and high-shelf modes. |
| resonx | 6 (a, k, k, i, i, i) | 1 (a) | Multi-layer resonant band-pass filter. |
| rezzy | 5 (a, k, k, i, i) | 1 (a) | Resonant low-pass or high-pass filter. |
| skf | 5 (a, k, k, i, i) | 1 (a) | Sallen-Key low-pass or high-pass filter. |
| statevar | 5 (a, k, k, i, i) | 4 (a, a, a, a) | State-variable filter with simultaneous HP/LP/BP/BR outputs. |
| tbvcf | 6 (a, k, k, k, k, i) | 1 (a) | TB-303 style voltage-controlled filter model. |
| vclpf | 4 (a, k, k, i) | 1 (a) | Virtual-analog low-pass filter. |
| zdf_1pole | 4 (a, k, k, i) | 1 (a) | One-pole zero-delay feedback filter with selectable low-pass, high-pass, or allpass output. |
| zdf_1pole_mode | 3 (a, k, i) | 2 (a, a) | One-pole zero-delay feedback filter with simultaneous low-pass and high-pass outputs. |
| zdf_2pole | 5 (a, k, k, k, i) | 1 (a) | Two-pole zero-delay feedback filter with seven selectable response modes. |
| zdf_2pole_mode | 4 (a, k, k, i) | 3 (a, a, a) | Two-pole zero-delay feedback filter with simultaneous low-pass, band-pass, and high-pass outputs. |
| zdf_ladder | 4 (a, k, k, i) | 1 (a) | Four-pole zero-delay feedback Moog ladder low-pass filter. |
| zfilter2 | 6 (a, k, k, i, i, i) | 1 (a) | Custom IIR filter with control-rate pole damping and frequency warping. |

### fm

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| STKBeeThree | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM organ inspired by Hammond organs. |
| STKFMVoices | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK FM singing-voice instrument with vowel and spectral-tilt controls. |
| STKHevyMetl | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM instrument for metallic timbres. |
| STKPercFlut | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM percussive flute instrument. |
| STKRhodey | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM electric piano inspired by Rhodes pianos. |
| STKTubeBell | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM tubular-bell instrument. |
| STKWurley | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM electric piano inspired by Wurlitzer pianos. |
| crossfmi | 9 (k, k, k, k, k, i, i, i, i) | 2 (a, a) | Interpolating crossed frequency-modulation oscillator pair. |
| crossfmpmi | 9 (k, k, k, k, k, i, i, i, i) | 2 (a, a) | Interpolating crossed frequency/phase-modulation oscillator pair. |
| crosspmi | 9 (k, k, k, k, k, i, i, i, i) | 2 (a, a) | Interpolating crossed phase-modulation oscillator pair. |
| fm6_voice | 10 (k, i, i, i, i, i, i, i, i, i) | 1 (a) | Dry six-operator voice, eight algorithms and preset editor. |
| fm_dx7 | 6 (i, i, k, i, i, i) | 1 (a) | Play the editor voice or a factory preset with native release (0) or a release limit of 1–120 seconds. |
| fmb3 | 10 (k, k, k, k, k, i, i, i, i, i) | 1 (a) | B3 organ FM model. |
| fmbell | 12 (k, k, k, k, k, k, i, i, i, i, i, i) | 1 (a) | Bell FM model. |
| fmmetal | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Metallic FM model. |
| fmpercfl | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Percussive flute FM model. |
| fmrhode | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Rhodes electric piano FM model. |
| fmvoice | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Voice-like FM model. |
| fmwurlie | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Wurlitzer electric piano FM model. |

### math

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| a_mul | 2 (a, a) | 1 (a) | Multiply two audio signals. |
| k_mul | 2 (k, k) | 1 (k) | Multiply two control signals. |
| max | 4 (k, k, k, k) | 1 (k) | Return the largest of two to four control-rate values. |
| max_a | 4 (a, a, a, a) | 1 (a) | Return the largest of two to four audio-rate values. |
| max_i | 4 (i, i, i, i) | 1 (i) | Return the largest of two to four init-rate values. |
| min | 4 (k, k, k, k) | 1 (k) | Return the smallest of two to four control-rate values. |
| min_a | 4 (a, a, a, a) | 1 (a) | Return the smallest of two to four audio-rate values. |
| min_i | 4 (i, i, i, i) | 1 (i) | Return the smallest of two to four init-rate values. |
| tanh | 1 (a) | 1 (a) | Hyperbolic tangent function for audio waveshaping and limiting. |

### midi

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| ctrl7 | 5 (i, i, k, k, i) | 1 (k) | Explicit-channel MIDI CC reader, including continuous instruments. |
| initc7 | 3 (i, i, i) | - | Initialize a shared MIDI CC once at instrument startup with a normalized value. |
| ampmidi | 2 (i, i) | 1 (i) | Generate init-rate amplitude from MIDI note velocity. |
| ampmidicurve | 3 (k, k, k) | 1 (k) | Map MIDI velocity to gain using dynamic range and curve exponent. |
| ampmidid | 2 (k, i) | 1 (k) | Map MIDI velocity to amplitude using a decibel range. |
| cpsmidi | - | 1 (i) | Read active MIDI note pitch as cycles-per-second. |
| midi_legato | - | 2 (k, k) | Opt-in monophonic phrases, immediate pitch and smoothed velocity. |
| midi_note | 1 (i) | 2 (k, k) | Extract MIDI note frequency and velocity amplitude. |
| midictrl | 3 (i, i, i) | 1 (k) | Read a MIDI controller value with optional scaling. |
| notnum | - | 1 (i) | Read the MIDI note number for the current note event. |

### mixer

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| mix2 | 2 (a, a) | 1 (a) | Mix two audio signals. |
| ntrpol | 3 (a, a, k) | 1 (a) | Linear crossfade between two audio signals. |
| pan2 | 3 (a, k, i) | 2 (a, a) | Stereo panner. |

### modulation

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| changed2 | 4 (k, k, k, k) | 1 (k) | Pulse when any monitored value changes after the first control cycle. |
| jitter | 3 (k, k, k) | 1 (k) | Control-rate segmented random line generator. |
| lfo | 3 (k, k, i) | 1 (k) | Low-frequency oscillator for control-rate modulation. |
| metro | 2 (k, i) | 1 (k) | Emit regular pulses at the specified frequency in Hz. |
| portk | 3 (k, k, i) | 1 (k) | Control-rate portamento/slew limiter with optional init value. |
| random | 2 (k, k) | 1 (k) | Control-rate random value generator between a minimum and maximum. |
| randomh | 5 (k, k, k, i, i) | 1 (k) | Control-rate random sample-and-hold generator with update frequency control. |
| randomi | 5 (k, k, k, i, i) | 1 (k) | Control-rate interpolated random generator with update frequency control. |
| release | - | 1 (k) | Return 1 during note release phase and 0 otherwise. |
| samphold | 4 (k, k, i, i) | 1 (k) | Control-rate sample-and-hold processor. |
| samphold_a | 4 (a, a, i, i) | 1 (a) | Pass audio while the gate is nonzero and hold the last sample while it is zero. |
| swept_gate | 6 (k, i, i, i, i, k) | 2 (a, a) | Orchestron swept triangle gate with LFO and sample-and-hold random panning. |
| trigger | 3 (k, k, k) | 1 (k) | Pulse on rising, falling or bidirectional threshold crossings. |
| vibr | 4 (k, k, i, i) | 1 (k) | Simple vibrato control oscillator with table lookup. |
| vibrato | 9 (k, k, k, k, k, k, k, k, i) | 1 (k) | Randomized vibrato generator. |

### noise

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| instance_noise | 1 (k) | 2 (a, i) | Per-instance white noise and a separate seed for each note. Connect the seed to waveguide_string for independent pluck variation. |
| noise | 4 (k, k, i, i) | 1 (a) | Variable-color random audio noise. |
| pinker | - | 1 (a) | Pink noise generator. |
| pinkish | 2 (a, i) | 1 (a) | Pinkening filter for shaping white noise toward a pink spectrum. |

### oscillator

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| STKMoog | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK sampled-wave synthesizer with swept formant filters. |
| STKSimple | 10 (i, i, k, k, k, k, k, k, k, k) | 1 (a) | STK wavetable and noise synthesizer with filters and an ADSR envelope. |
| adsyn | 3 (k, k, k) | 1 (a) | Resynthesize sinusoidal partials from an uploaded hetro analysis file. |
| fof | 15 (k, k, k, k, k, k, k, k, i, i, i, i, i, i, i) | 1 (a) | Formant/granular source using sinusoid bursts. |
| fof2 | 15 (k, k, k, k, k, k, k, k, i, i, i, i, k, k, i) | 1 (a) | FOF source with per-grain phase indexing and glissando. |
| foscili | 7 (k, k, k, k, k, i, i) | 1 (a) | Audio-rate FM oscillator with harmonic ratios. |
| gbuzz | 7 (k, k, k, k, k, i, i) | 1 (a) | Generalized buzz oscillator with controllable harmonics. |
| grain | 10 (k, k, k, k, k, k, i, i, i, i) | 1 (a) | Classic granular synthesis oscillator with table-based grains. |
| grain2 | 9 (k, k, k, i, k, i, i, i, i) | 1 (a) | Easy-to-use granular synthesis texture generator. |
| grain3 | 13 (k, k, k, k, k, k, i, k, i, k, k, i, i) | 1 (a) | Granular oscillator with independent frequency and phase modulation controls. |
| granule | 22 (k, i, i, i, i, i, i, i, i, i, k, i, k, i, i, i, i, i, i, i, i, i) | 1 (a) | Multi-voice granular processor with independent gap and grain-size controls. |
| hsboscil | 8 (k, k, k, i, i, i, i, i) | 1 (a) | Oscillator with independent cyclic tonality and octave brightness controls. |
| moog | 9 (k, k, k, k, k, k, i, i, i) | 1 (a) | Mini-Moog style synthesizer model source. |
| oscil3 | 4 (k, k, i, i) | 1 (a) | Cubic-interpolating oscillator with low distortion. |
| oscili | 3 (k, k, i) | 1 (a) | Classic interpolating oscillator. |
| poscil3 | 4 (k, k, i, i) | 1 (a) | High-precision cubic interpolating oscillator. |
| syncphasor | 3 (k, a, i) | 2 (a, a) | Audio-rate normalized phase generator with sync trigger I/O. |
| vco | 5 (k, k, i, k, i) | 1 (a) | Band-limited voltage-controlled oscillator. |
| vco2 | 6 (k, k, i, k, k, i) | 1 (a) | Improved anti-aliased analog-style oscillator. |
| voice | 8 (k, k, k, k, k, k, i, i) | 1 (a) | Formant-based vocal source synthesizer. |
| vosim | 8 (k, k, k, k, k, k, i, i) | 1 (a) | Vocal formant synthesis using overlapping sinusoidal bursts. |
| phasor | 2 (k, i) | 1 (a) | Audio-rate normalized phase ramp; accepts audio-rate frequency. |
| sample_player | - | 2 (a, a) | Plays the WAV, MP3 or M4A assigned to the exact note on this rack instance. |

### output

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| outs | 2 (a, a) | - | Stereo output sink. |

### physical_modeling

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| STKBandedWG | 16 (i, i, k, k, k, k, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK banded waveguide model of bowed bars, glasses, and bowls. |
| STKBlowBotl | 10 (i, i, k, k, k, k, k, k, k, k) | 1 (a) | STK blown-bottle model with a Helmholtz resonator and jet excitation. |
| STKBlowHole | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK clarinet model with register and tone holes. |
| STKBowed | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK bowed-string waveguide instrument. |
| STKBrass | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK brass waveguide instrument with lip and slide controls. |
| STKClarinet | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK single-reed clarinet waveguide instrument. |
| STKDrummer | 2 (i, i) | 1 (a) | STK drum synthesizer using sampled raw waves and one-pole filters. |
| STKFlute | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK flute waveguide instrument with jet and breath controls. |
| STKMandolin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK mandolin model with paired strings and sampled body responses. |
| STKModalBar | 16 (i, i, k, k, k, k, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK modal percussion instrument with bar and bell presets. |
| STKPlucked | 2 (i, i) | 1 (a) | STK Karplus-Strong plucked-string instrument. |
| STKResonate | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK noise-driven resonator with pole and zero controls. |
| STKSaxofony | 16 (i, i, k, k, k, k, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK saxophone-like reed waveguide instrument. |
| STKShakers | 14 (i, i, k, k, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK stochastic percussion and environmental-sound models. |
| STKSitar | 2 (i, i) | 1 (a) | STK plucked-string sitar model. |
| STKStifKarp | 8 (i, i, k, k, k, k, k, k) | 1 (a) | STK stiff-string model with pickup, sustain, and stretch controls. |
| STKVoicForm | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-formant voice synthesizer with voiced and unvoiced excitation. |
| STKWhistle | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK whistle model with a pea and fipple modulation. |
| dripwater | 8 (k, i, i, i, i, i, i, i) | 1 (a) | Stochastic dripping-water physical model source. |
| marimba | 11 (k, k, i, i, i, k, k, i, i, i, i) | 1 (a) | Physical model of a marimba bar and resonator. |
| pluck | 6 (k, k, i, i, i, i) | 1 (a) | Karplus-Strong plucked-string model. |
| prepiano | 17 (i, i, i, i, i, i, k, k, i, i, i, i, i, i, i, i, i) | 2 (a, a) | Stereo prepared-piano physical model with detuned strings, hammer controls, rattles and rubbers. |
| sekere | 5 (i, i, i, i, i) | 1 (a) | PhISEM sekere shaker model. |
| sleighbells | 8 (k, i, i, i, i, i, i, i) | 1 (a) | PhISEM sleigh bells model. |
| wgbow | 8 (k, k, k, k, k, k, i, i) | 1 (a) | Waveguide bowed-string model. |
| wgbowedbar | 9 (k, k, k, k, k, i, i, i, i) | 1 (a) | Waveguide bowed-bar model. |
| wgclar | 10 (k, k, k, i, i, k, k, k, i, i) | 1 (a) | Waveguide clarinet model. |
| wgflute | 10 (k, k, k, i, i, k, k, k, i, i) | 1 (a) | Waveguide flute model. |
| waveguide_string | 10 (a, i, i, i, i, i, i, i, i, k) | 2 (a, a) | Virtual dual-polarization string with local sample feedback and compensated dispersion. |
| wgpluck2 | 5 (i, k, i, k, k) | 1 (a) | Waveguide plucked string model with pick and reflection controls. |
| wguide2 | 4 (a, k, k, k) | 1 (a) | Two-point waveguide resonator. |

### reverb

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| freeverb | 6 (a, a, k, k, i, i) | 2 (a, a) | Stereo Freeverb processor with room size and high-frequency damping controls. |
| platerev | 9 (i, i, k, i, i, i, i, a, a) | 2 (a, a) | Physical-model plate reverb with stereo output taps. |
| reverb2 | 4 (a, k, k, i) | 1 (a) | Schroeder reverb processor. |
| reverbsc | 7 (a, a, k, k, i, i, i) | 2 (a, a) | 8-delay-line stereo FDN reverb based on Sean Costello's design. |

### routing

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| inleta | 1 (S) | 1 (a) | Receive an audio-rate signal from a named instrument inlet port. |
| inletk | 1 (S) | 1 (k) | Receive a control-rate signal from a named instrument inlet port. |
| outleta | 2 (S, a) | - | Send an audio-rate signal to a named instrument outlet port. |
| outletk | 2 (S, k) | - | Send a control-rate signal to a named instrument outlet port. |

### soundfont

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| sfinstr3 | 8 (i, i, k, k, i, i, i, i) | 2 (a, a) | Play a SoundFont instrument as stereo audio with cubic interpolation. |
| sfload | - | 1 (i) | Load a SoundFont2 file and return a file handle. |
| sfplay3 | 8 (i, i, k, k, i, i, i, i) | 2 (a, a) | Play a SoundFont preset as stereo audio with cubic interpolation. |

### spectral

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| pvsanal | 7 (a, i, i, i, i, i, i) | 1 (f) | Phase-vocoder analysis from an audio input to an fsig stream. |
| pvscale | 5 (f, k, k, k, k) | 1 (f) | Transpose spectral audio by multiplying its frequencies by a ratio. |
| pvshift | 6 (f, k, k, k, k, k) | 1 (f) | Shift fsig partial frequencies by a fixed amount in Hz. |
| pvsmooth | 3 (f, k, k) | 1 (f) | Smooth fsig amplitude and frequency trajectories with lowpass filtering. |
| pvsmorph | 4 (f, f, k, k) | 1 (f) | Morph between two fsig streams by amplitude and frequency interpolation. |
| pvsosc | 8 (k, k, k, i, i, i, i, i) | 1 (f) | Generate oscillator spectra directly as an fsig stream. |
| pvsvoc | 5 (f, f, k, k, k) | 1 (f) | Cross-synthesize fsig amplitudes and excitation frequencies. |
| pvswarp | 7 (f, k, k, k, k, k, k) | 1 (f) | Warp and shift the spectral envelope of an fsig stream. |
| pvsynth | 2 (f, i) | 1 (a) | Resynthesize audio from an fsig stream via overlap-add. |

### tables

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| GEN | - | 1 (i) | Routine-aware function table generator (meta-opcode) that renders ftgen/ftgenonce from a specialized editor, including GEN19 sinusoidal partials with phase and DC offset. |
| ftgen | 12 (i, i, i, i, i, i, i, i, i, i, i, i) | 1 (i) | Create a function table at init time using a GEN routine. |
| ftgenonce | 12 (i, i, i, i, i, i, i, i, i, i, i, i) | 1 (i) | Generate a function table once and reuse it across instances. |
| vco2init | 6 (i, i, i, i, i, i) | 1 (i) | Precompute band-limited wavetable sets for vco2 oscillators. |

### utility

| Opcode | Inputs | Outputs | Short Description |
| --- | --- | --- | --- |
| downsamp | 2 (a, i) | 1 (k) | Convert an audio signal to control-rate by downsampling. |
| k_to_a | 1 (k) | 1 (a) | Interpolate control signal to audio-rate. |
| maxalloc | 1 (i) | - | Limit simultaneous instrument allocations for the compiled instrument. |
| timeinsts | - | 1 (k) | Elapsed seconds since this instrument instance started. |
| upsamp | 1 (k) | 1 (a) | Convert a control signal to audio-rate by repeating k-values. |
| xtratim | 1 (i) | - | Extend current note duration by an additional init-time amount. |

See [Physical steel-string guitar](steel_string_waveguide.md) for the editable excitation, string and body example.

**Navigation:** [Up](instrument_design.md) | [Previous](instrument_import_export.md) | [Next](../performance/performance.md)
