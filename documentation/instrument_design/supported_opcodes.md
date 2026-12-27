# Opcode and Building Block Reference

**Navigation:** [Up](instrument_design.md) | [Previous](instrument_import_export.md) | [Next](../performance/performance.md)

The [Opcode Catalog](opcode_catalog_and_documentation.md) contains **229** building blocks. Find a name in its category below. Linked names open a guide or example.

<a id="how-to-use-this-appendix"></a>

## How to Use This Reference

**Origin** tells you where the building block comes from.

- **Csound** calls a Csound opcode. Some catalog names select a particular signal rate or argument set. For example, `samphold_a` uses the audio form of `samphold`.
- **Orchestron** identifies a synthesizer, control, graph tool or shortcut supplied by the editor. Its name may have no direct equivalent in the Csound manual.
- **STK plugin** requires the [Csound STK plugin and its sound files](stk_instruments.md).

**Inputs** and **Outputs** give the port count and signal types in order. Read **a** as audio, **k** as control, **i** as initialization, **S** as text and **f** as a phase-vocoder frame. A dash means there are no ports on that side. Open **?** on the node to check optional inputs, defaults and accepted signal types.

## Category Counts

| Category | Count |
| --- | --- |
| analysis | 2 |
| constants | 5 |
| control_flow | 2 |
| delay | 14 |
| distortion | 5 |
| dynamics | 3 |
| envelope | 13 |
| filter | 27 |
| fm | 19 |
| math | 14 |
| midi | 15 |
| mixer | 4 |
| modulation | 15 |
| noise | 4 |
| oscillator | 24 |
| output | 1 |
| physical_modeling | 32 |
| reverb | 4 |
| routing | 4 |
| soundfont | 3 |
| spectral | 9 |
| tables | 4 |
| utility | 6 |

## Opcode Index

### analysis

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| follow2 | Csound | 3 (a, k, k) | 1 (a) | Envelope follower with independent attack and release controls. |
| rms | Csound | 3 (a, i, i) | 1 (k) | RMS envelope follower for an audio signal. |

### constants

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| const_a | Orchestron | - | 1 (a) | Audio-rate constant value. |
| const_i | Orchestron | - | 1 (i) | Init-rate constant value. |
| const_k | Orchestron | - | 1 (k) | Control-rate constant value. |
| const_s | Orchestron | - | 1 (S) | String constant value. |
| [perf_controller](performance_controls.md) | Orchestron | - | 1 (i) | Virtual opcode that adds a knob, integer stepper or switch to each rack instance. |

### control_flow — editor constructs

These nodes generate structured Csound conditionals; they are not ordinary opcode calls. [If, Switch and Drumset](control_flow.md) documents note-start selection and the managed Case Result boundary.

| Construct | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [If](control_flow.md) | Orchestron | 2 (i, i) | 1 or 2 (a) | Select True/False by an init-rate comparison for each voice. |
| [Switch](control_flow.md) | Orchestron | 1 (i) | 1 or 2 (a) | Select a named numeric case or mandatory Default for each voice. |

### delay

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| comb | Csound | 4 (a, k, i, i) | 1 (a) | Comb filter / feedback delay. |
| delay | Csound | 3 (a, i, i) | 1 (a) | Simple non-interpolating audio delay line. |
| [delay1](timing_and_comparisons.md) | Csound | 2 (a, i) | 1 (a) | Delay an audio signal by one sample. |
| delayk | Csound | 3 (k, i, i) | 1 (k) | Control-rate delay line. |
| delayr | Csound | 2 (i, i) | 1 (a) | Read tap from a classic delay-line memory buffer. |
| delayw | Csound | 1 (a) | - | Write into the delay-line memory buffer. |
| deltap | Csound | 1 (k) | 1 (a) | Read a delay tap using linear interpolation. |
| deltap3 | Csound | 1 (k) | 1 (a) | Read a delay tap using cubic interpolation. |
| flanger | Csound | 4 (a, k, k, i) | 1 (a) | Flanger effect with delay modulation and feedback. |
| [granular_clouds](granular_processing.md#generate-a-cloud-with-granular_clouds) | Orchestron | 29 (a, a, i, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k, k) | 2 (a, a) | Stereo live grains, phrase tails, freeze and tempo sync. |
| [stereo_capture](granular_processing.md#repeat-a-slice-with-stereo_capture) | Orchestron | 13 (a, a, k, k, k, k, i, i, i, i, i, i, i) | 2 (a, a) | Orchestron stereo stutter, freeze and granular processor. |
| vcomb | Csound | 6 (a, k, k, i, i, i) | 1 (a) | Variable-time comb reverb with controllable loop time. |
| vdelay3 | Csound | 4 (a, k, i, i) | 1 (a) | Variable delay line with cubic interpolation. |
| vdelayxs | Csound | 6 (a, a, a, i, i, i) | 2 (a, a) | Stereo variable delay with high-quality sinc interpolation. |

### distortion

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| clip | Csound | 4 (a, i, i, i) | 1 (a) | Signal clipper with selectable transfer curves. |
| distort1 | Csound | 6 (a, k, k, k, k, i) | 1 (a) | Waveshaping distortion with configurable transfer curve. |
| [fold](../supplied/bit_crusher.md) | Csound | 2 (a, k) | 1 (a) | Hold samples to reduce the effective sample rate. |
| powershape | Csound | 3 (a, k, i) | 1 (a) | Power-law waveshaper for controllable nonlinear distortion. |
| [mirror](../supplied/foldover.md) | Csound | 3 (a, k, k) | 1 (a) | Reflect an audio signal between lower and upper thresholds. |

### dynamics

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [compress2](dynamics_and_compression.md) | Csound | 9 (a, a, k, k, k, k, k, k, i) | 1 (a) | Compressor, limiter, expander and gate with an audio sidechain and dBFS thresholds. |
| dam | Csound | 6 (a, k, i, i, i, i) | 1 (a) | Dynamic amplitude processor (downward compressor/noise suppressor). |
| limit | Csound | 3 (a, k, k) | 1 (a) | Hard clamp limiter. |

### envelope

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| adsr | Csound | 4 (i, i, i, i) | 1 (k) | Uses `madsr`. Control-rate ADSR envelope. |
| envlpxr | Csound | 8 (k, i, i, i, i, i, i, i) | 1 (k) | Control-rate envelope with optional release scaling controls. |
| expon | Csound | 3 (i, i, i) | 1 (k) | Control-rate exponential segment between two points. |
| expseg | Csound | 9 (i, i, i, i, i, i, i, i, i) | 1 (k) | Control-rate exponential breakpoint envelope generator. |
| expsega | Csound | 9 (i, i, i, i, i, i, i, i, i) | 1 (a) | Audio-rate exponential breakpoint envelope generator. |
| expsegr | Csound | 5 (i, i, i, i, i) | 1 (k) | Control-rate exponential envelope with release segment. |
| linenr | Csound | 4 (k, i, i, i) | 1 (k) | Control-rate envelope with note-release stage. |
| linseg | Csound | 7 (i, i, i, i, i, i, i) | 1 (k) | Control-rate linear breakpoint envelope generator. |
| linsegr | Csound | 5 (i, i, i, i, i) | 1 (k) | Control-rate linear breakpoint envelope with release segment. |
| madsr | Csound | 6 (i, i, i, i, i, i) | 1 (k) | MIDI release-sensitive ADSR envelope. |
| mxadsr | Csound | 6 (i, i, i, i, i, i) | 1 (k) | Extended MIDI release-sensitive ADSR envelope. |
| transegr | Csound | 7 (i, i, i, i, i, i, i) | 1 (k) | Control-rate transition envelope with release-triggered final segment. |
| linseg_a | Csound | 7 (i, i, i, i, i, i, i) | 1 (a) | Uses `linseg`. Audio-rate linear breakpoint envelope; holds its final value. |

### filter

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [atone](filters_and_equalization.md) | Csound | 3 (a, k, i) | 1 (a) | Audio-rate high-pass filter complementary to tone. |
| [atonek](filters_and_equalization.md) | Csound | 3 (k, k, i) | 1 (k) | Control-rate high-pass filter complementary to tonek. |
| [atonex](filters_and_equalization.md) | Csound | 4 (a, k, i, i) | 1 (a) | Cascaded atone high-pass filters with a sharper cutoff. |
| butterbp | Csound | 4 (a, k, k, i) | 1 (a) | Second-order Butterworth band-pass filter. |
| butterbr | Csound | 4 (a, k, k, i) | 1 (a) | Second-order Butterworth band-reject filter. |
| butterhp | Csound | 3 (a, k, i) | 1 (a) | Second-order Butterworth high-pass filter. |
| butterlp | Csound | 3 (a, k, i) | 1 (a) | Second-order Butterworth low-pass filter. |
| diode_ladder | Csound | 6 (a, k, k, i, i, i) | 1 (a) | Diode ladder low-pass filter model. |
| exciter | Csound | 5 (a, k, k, k, k) | 1 (a) | Harmonic exciter that adds controlled upper partials. |
| fofilter | Csound | 5 (a, k, k, k, i) | 1 (a) | Formant filter. |
| [mode](physical_modeling.md#shape-a-drum-stroke) | Csound | 4 (a, k, k, i) | 1 (a) | Mass-spring-damper resonator for acoustic body modes. |
| moogladder | Csound | 3 (a, k, k) | 1 (a) | Moog ladder low-pass filter. |
| moogladder2 | Csound | 3 (a, k, k) | 1 (a) | Nonlinear Moog-style ladder filter with audio-rate modulation support. |
| moogvcf | Csound | 5 (a, k, k, i, i) | 1 (a) | Moog ladder voltage-controlled filter emulation. |
| [pareq](filters_and_equalization.md) | Csound | 6 (a, k, k, k, i, i) | 1 (a) | Parametric equalizer with peaking, low-shelf and high-shelf modes. |
| resonx | Csound | 6 (a, k, k, i, i, i) | 1 (a) | Multi-layer resonant band-pass filter. |
| rezzy | Csound | 5 (a, k, k, i, i) | 1 (a) | Resonant low-pass or high-pass filter. |
| skf | Csound | 5 (a, k, k, i, i) | 1 (a) | Sallen-Key low-pass or high-pass filter. |
| statevar | Csound | 5 (a, k, k, i, i) | 4 (a, a, a, a) | State-variable filter with simultaneous HP/LP/BP/BR outputs. |
| tbvcf | Csound | 6 (a, k, k, k, k, i) | 1 (a) | TB-303 style voltage-controlled filter model. |
| vclpf | Csound | 4 (a, k, k, i) | 1 (a) | Virtual-analog low-pass filter. |
| [zdf_1pole](filters_and_equalization.md) | Csound | 4 (a, k, k, i) | 1 (a) | One-pole zero-delay feedback filter with selectable low-pass, high-pass, or allpass output. |
| [zdf_1pole_mode](filters_and_equalization.md) | Csound | 3 (a, k, i) | 2 (a, a) | One-pole zero-delay feedback filter with simultaneous low-pass and high-pass outputs. |
| [zdf_2pole](filters_and_equalization.md) | Csound | 5 (a, k, k, k, i) | 1 (a) | Two-pole zero-delay feedback filter with seven selectable response modes. |
| [zdf_2pole_mode](filters_and_equalization.md) | Csound | 4 (a, k, k, i) | 3 (a, a, a) | Two-pole zero-delay feedback filter with simultaneous low-pass, band-pass, and high-pass outputs. |
| [zdf_ladder](filters_and_equalization.md) | Csound | 4 (a, k, k, i) | 1 (a) | Four-pole zero-delay feedback Moog ladder low-pass filter. |
| [zfilter2](filters_and_equalization.md) | Csound | 6 (a, k, k, i, i, i) | 1 (a) | Custom IIR filter with control-rate pole damping and frequency warping. |

### fm

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [STKBeeThree](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM organ inspired by Hammond organs. |
| [STKFMVoices](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK FM singing-voice instrument with vowel and spectral-tilt controls. |
| [STKHevyMetl](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM instrument for metallic timbres. |
| [STKPercFlut](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM percussive flute instrument. |
| [STKRhodey](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM electric piano inspired by Rhodes pianos. |
| [STKTubeBell](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM tubular-bell instrument. |
| [STKWurley](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-operator FM electric piano inspired by Wurlitzer pianos. |
| crossfmi | Csound | 9 (k, k, k, k, k, i, i, i, i) | 2 (a, a) | Interpolating crossed frequency-modulation oscillator pair. |
| crossfmpmi | Csound | 9 (k, k, k, k, k, i, i, i, i) | 2 (a, a) | Interpolating crossed frequency/phase-modulation oscillator pair. |
| crosspmi | Csound | 9 (k, k, k, k, k, i, i, i, i) | 2 (a, a) | Interpolating crossed phase-modulation oscillator pair. |
| [fm6_voice](fm6_voice.md) | Orchestron | 10 (k, i, i, i, i, i, i, i, i, i) | 1 (a) | Dry six-operator voice, eight algorithms and preset editor. |
| [fm_dx7](dx7_voice.md) | Orchestron | 6 (i, i, k, i, i, i) | 1 (a) | Edit and play a DX7 voice or SysEx bank with native release (0) or a release limit of 1–120 seconds. |
| fmb3 | Csound | 10 (k, k, k, k, k, i, i, i, i, i) | 1 (a) | B3 organ FM model. |
| fmbell | Csound | 12 (k, k, k, k, k, k, i, i, i, i, i, i) | 1 (a) | Bell FM model. |
| fmmetal | Csound | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Metallic FM model. |
| fmpercfl | Csound | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Percussive flute FM model. |
| fmrhode | Csound | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Rhodes electric piano FM model. |
| fmvoice | Csound | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Voice-like FM model. |
| fmwurlie | Csound | 11 (k, k, k, k, k, k, i, i, i, i, i) | 1 (a) | Wurlitzer electric piano FM model. |

### math

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| a_mul | Orchestron | 2 (a, a) | 1 (a) | Multiply two audio signals. |
| [cpspch](csound_opcodes.md#pitch-and-tuning) | Csound | 1 (k) | 1 (k) | Convert octave.pitch-class notation to Hz at control rate. |
| [cpspch_i](csound_opcodes.md#pitch-and-tuning) | Csound | 1 (i) | 1 (i) | Convert octave.pitch-class notation to Hz at initialization. |
| [cpstun](csound_opcodes.md#pitch-and-tuning) | Csound | 3 (k, k, k) | 1 (k) | Look up a scale degree whenever the trigger is nonzero. |
| [cpstuni](csound_opcodes.md#pitch-and-tuning) | Csound | 2 (i, i) | 1 (i) | Look up a scale degree in a tuning table at initialization. |
| [cpsxpch](csound_opcodes.md#pitch-and-tuning) | Csound | 4 (i, i, i, i) | 1 (i) | Convert a pitch class to Hz using equal divisions of a chosen interval. |
| k_mul | Orchestron | 2 (k, k) | 1 (k) | Multiply two control signals. |
| [max](timing_and_comparisons.md) | Csound | 4 (k, k, k, k) | 1 (k) | Return the largest of two to four control-rate values. |
| [max_a](timing_and_comparisons.md) | Csound | 4 (a, a, a, a) | 1 (a) | Uses `max`. Return the largest of two to four audio-rate values. |
| [max_i](timing_and_comparisons.md) | Csound | 4 (i, i, i, i) | 1 (i) | Uses `max`. Return the largest of two to four init-rate values. |
| [min](timing_and_comparisons.md) | Csound | 4 (k, k, k, k) | 1 (k) | Return the smallest of two to four control-rate values. |
| [min_a](timing_and_comparisons.md) | Csound | 4 (a, a, a, a) | 1 (a) | Uses `min`. Return the smallest of two to four audio-rate values. |
| [min_i](timing_and_comparisons.md) | Csound | 4 (i, i, i, i) | 1 (i) | Uses `min`. Return the smallest of two to four init-rate values. |
| tanh | Csound | 1 (a) | 1 (a) | Hyperbolic tangent function for audio waveshaping and limiting. |

### midi

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| ctrl7 | Csound | 5 (i, i, k, k, i) | 1 (k) | Explicit-channel MIDI CC reader, including continuous instruments. |
| initc7 | Csound | 3 (i, i, i) | - | Initialize a shared MIDI CC once at instrument startup with a normalized value. |
| ampmidi | Csound | 2 (i, i) | 1 (i) | Generate init-rate amplitude from MIDI note velocity. |
| ampmidicurve | Csound | 3 (k, k, k) | 1 (k) | Map MIDI velocity to gain using dynamic range and curve exponent. |
| ampmidid | Csound | 2 (k, i) | 1 (k) | Map MIDI velocity to amplitude using a decibel range. |
| cpsmidi | Csound | - | 1 (i) | Read active MIDI note pitch as cycles-per-second. |
| [cpsmidib](csound_opcodes.md#pitch-and-tuning) | Csound | 1 (i) | 1 (k) | Read the incoming MIDI note with pitch bend at control rate. |
| [cpsmidib_i](csound_opcodes.md#pitch-and-tuning) | Csound | 1 (i) | 1 (i) | Read the incoming MIDI note with pitch bend at initialization. |
| [cpsmidinn](csound_opcodes.md#pitch-and-tuning) | Csound | 1 (k) | 1 (k) | Convert a MIDI note number to Hz at control rate. |
| [cpsmidinn_i](csound_opcodes.md#pitch-and-tuning) | Csound | 1 (i) | 1 (i) | Convert a MIDI note number to Hz at initialization. |
| [cpstmid](csound_opcodes.md#pitch-and-tuning) | Csound | 1 (i) | 1 (i) | Tune the incoming MIDI note with a custom scale table. |
| [midi_legato](midi_legato.md) | Orchestron | - | 2 (k, k) | Opt-in monophonic phrases, immediate pitch and smoothed velocity. |
| midi_note | Orchestron | 1 (i) | 2 (k, k) | Combines `cpsmidi` and `ampmidi` for pitch and velocity. |
| midictrl | Csound | 3 (i, i, i) | 1 (k) | Read a MIDI controller value with optional scaling. |
| notnum | Csound | - | 1 (i) | Read the MIDI note number for the current note event. |

### mixer

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [hrtfmove2](autopanner.md) | Csound | 3 (a, k, k) | 2 (a, a) | Position a mono sound for stereo headphones. |
| mix2 | Orchestron | 2 (a, a) | 1 (a) | Mix two audio signals. |
| ntrpol | Csound | 3 (a, a, k) | 1 (a) | Linear crossfade between two audio signals. |
| pan2 | Csound | 3 (a, k, i) | 2 (a, a) | Stereo panner. |

### modulation

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [changed2](timing_and_comparisons.md) | Csound | 4 (k, k, k, k) | 1 (k) | Pulse when any monitored value changes after the first control cycle. |
| jitter | Csound | 3 (k, k, k) | 1 (k) | Control-rate segmented random line generator. |
| lfo | Csound | 3 (k, k, i) | 1 (k) | Low-frequency oscillator for control-rate modulation. |
| [metro](timing_and_comparisons.md) | Csound | 2 (k, i) | 1 (k) | Emit regular pulses at the specified frequency in Hz. |
| portk | Csound | 3 (k, k, i) | 1 (k) | Control-rate portamento/slew limiter with optional init value. |
| random | Csound | 2 (k, k) | 1 (k) | Control-rate random value generator between a minimum and maximum. |
| randomh | Csound | 5 (k, k, k, i, i) | 1 (k) | Control-rate random sample-and-hold generator with update frequency control. |
| randomi | Csound | 5 (k, k, k, i, i) | 1 (k) | Control-rate interpolated random generator with update frequency control. |
| release | Csound | - | 1 (k) | Return 1 during note release phase and 0 otherwise. |
| [samphold](timing_and_comparisons.md) | Csound | 4 (k, k, i, i) | 1 (k) | Control-rate sample-and-hold processor. |
| [samphold_a](timing_and_comparisons.md) | Csound | 4 (a, a, i, i) | 1 (a) | Uses `samphold`. Pass audio while the gate is nonzero and hold the last sample while it is zero. |
| [swept_gate](swept_gate.md) | Orchestron | 6 (k, i, i, i, i, k) | 2 (a, a) | Orchestron swept triangle gate with LFO and sample-and-hold random panning. |
| [trigger](timing_and_comparisons.md) | Csound | 3 (k, k, k) | 1 (k) | Pulse on rising, falling or bidirectional threshold crossings. |
| vibr | Csound | 4 (k, k, i, i) | 1 (k) | Simple vibrato control oscillator with table lookup. |
| vibrato | Csound | 9 (k, k, k, k, k, k, k, k, i) | 1 (k) | Randomized vibrato generator. |

### noise

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [instance_noise](waveguide_string.md#vary-repeated-plucks) | Orchestron | 1 (k) | 2 (a, i) | Per-instance white noise and a separate seed for each note. Connect the seed to waveguide_string for independent pluck variation. |
| noise | Csound | 4 (k, k, i, i) | 1 (a) | Variable-color random audio noise. |
| pinker | Csound | - | 1 (a) | Pink noise generator. |
| pinkish | Csound | 2 (a, i) | 1 (a) | Pinkening filter for shaping white noise toward a pink spectrum. |

### oscillator

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [STKMoog](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK sampled-wave synthesizer with swept formant filters. |
| [STKSimple](stk_instruments.md) | STK plugin | 10 (i, i, k, k, k, k, k, k, k, k) | 1 (a) | STK wavetable and noise synthesizer with filters and an ADSR envelope. |
| [adsyn](oscillators_and_resynthesis.md) | Csound | 3 (k, k, k) | 1 (a) | Resynthesize sinusoidal partials from an uploaded hetro analysis file. |
| fof | Csound | 15 (k, k, k, k, k, k, k, k, i, i, i, i, i, i, i) | 1 (a) | Formant/granular source using sinusoid bursts. |
| fof2 | Csound | 15 (k, k, k, k, k, k, k, k, i, i, i, i, k, k, i) | 1 (a) | FOF source with per-grain phase indexing and glissando. |
| foscili | Csound | 7 (k, k, k, k, k, i, i) | 1 (a) | Audio-rate FM oscillator with harmonic ratios. |
| gbuzz | Csound | 7 (k, k, k, k, k, i, i) | 1 (a) | Generalized buzz oscillator with controllable harmonics. |
| grain | Csound | 10 (k, k, k, k, k, k, i, i, i, i) | 1 (a) | Classic granular synthesis oscillator with table-based grains. |
| grain2 | Csound | 9 (k, k, k, i, k, i, i, i, i) | 1 (a) | Easy-to-use granular synthesis texture generator. |
| grain3 | Csound | 13 (k, k, k, k, k, k, i, k, i, k, k, i, i) | 1 (a) | Granular oscillator with independent frequency and phase modulation controls. |
| granule | Csound | 22 (k, i, i, i, i, i, i, i, i, i, k, i, k, i, i, i, i, i, i, i, i, i) | 1 (a) | Multi-voice granular processor with independent gap and grain-size controls. |
| [hsboscil](oscillators_and_resynthesis.md) | Csound | 8 (k, k, k, i, i, i, i, i) | 1 (a) | Oscillator with independent cyclic tonality and octave brightness controls. |
| moog | Csound | 9 (k, k, k, k, k, k, i, i, i) | 1 (a) | Mini-Moog style synthesizer model source. |
| oscil3 | Csound | 4 (k, k, i, i) | 1 (a) | Cubic-interpolating oscillator with low distortion. |
| oscili | Csound | 3 (k, k, i) | 1 (a) | Classic interpolating oscillator. |
| poscil3 | Csound | 4 (k, k, i, i) | 1 (a) | High-precision cubic interpolating oscillator. |
| syncphasor | Csound | 3 (k, a, i) | 2 (a, a) | Audio-rate normalized phase generator with sync trigger I/O. |
| vco | Csound | 5 (k, k, i, k, i) | 1 (a) | Band-limited voltage-controlled oscillator. |
| vco2 | Csound | 6 (k, k, i, k, k, i) | 1 (a) | Improved anti-aliased analog-style oscillator. |
| voice | Csound | 8 (k, k, k, k, k, k, i, i) | 1 (a) | Formant-based vocal source synthesizer. |
| vosim | Csound | 8 (k, k, k, k, k, k, i, i) | 1 (a) | Vocal formant synthesis using overlapping sinusoidal bursts. |
| phasor | Csound | 2 (k, i) | 1 (a) | Audio-rate normalized phase ramp; accepts audio-rate frequency. |
| [singer](singer_node.md) | Orchestron | 2 (k, k) | 2 (a, a) | Plays prepared solo or choir Score phrases through a stereo patch. |
| [sample_player](sample_player_node.md) | Orchestron | - | 2 (a, a) | Plays the WAV, MP3 or M4A assigned to the exact note on this rack instance. |

### output

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| outs | Csound | 2 (a, a) | - | Stereo output sink. |

### physical_modeling

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [STKBandedWG](stk_instruments.md) | STK plugin | 16 (i, i, k, k, k, k, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK banded waveguide model of bowed bars, glasses, and bowls. |
| [STKBlowBotl](stk_instruments.md) | STK plugin | 10 (i, i, k, k, k, k, k, k, k, k) | 1 (a) | STK blown-bottle model with a Helmholtz resonator and jet excitation. |
| [STKBlowHole](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK clarinet model with register and tone holes. |
| [STKBowed](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK bowed-string waveguide instrument. |
| [STKBrass](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK brass waveguide instrument with lip and slide controls. |
| [STKClarinet](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK single-reed clarinet waveguide instrument. |
| [STKDrummer](stk_instruments.md) | STK plugin | 2 (i, i) | 1 (a) | STK drum synthesizer using sampled raw waves and one-pole filters. |
| [STKFlute](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK flute waveguide instrument with jet and breath controls. |
| [STKMandolin](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK mandolin model with paired strings and sampled body responses. |
| [STKModalBar](stk_instruments.md) | STK plugin | 16 (i, i, k, k, k, k, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK modal percussion instrument with bar and bell presets. |
| [STKPlucked](stk_instruments.md) | STK plugin | 2 (i, i) | 1 (a) | STK Karplus-Strong plucked-string instrument. |
| [STKResonate](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK noise-driven resonator with pole and zero controls. |
| [STKSaxofony](stk_instruments.md) | STK plugin | 16 (i, i, k, k, k, k, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK saxophone-like reed waveguide instrument. |
| [STKShakers](stk_instruments.md) | STK plugin | 14 (i, i, k, k, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK stochastic percussion and environmental-sound models. |
| [STKSitar](stk_instruments.md) | STK plugin | 2 (i, i) | 1 (a) | STK plucked-string sitar model. |
| [STKStifKarp](stk_instruments.md) | STK plugin | 8 (i, i, k, k, k, k, k, k) | 1 (a) | STK stiff-string model with pickup, sustain, and stretch controls. |
| [STKVoicForm](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK four-formant voice synthesizer with voiced and unvoiced excitation. |
| [STKWhistle](stk_instruments.md) | STK plugin | 12 (i, i, k, k, k, k, k, k, k, k, k, k) | 1 (a) | STK whistle model with a pea and fipple modulation. |
| dripwater | Csound | 8 (k, i, i, i, i, i, i, i) | 1 (a) | Stochastic dripping-water physical model source. |
| marimba | Csound | 11 (k, k, i, i, i, k, k, i, i, i, i) | 1 (a) | Physical model of a marimba bar and resonator. |
| pluck | Csound | 6 (k, k, i, i, i, i) | 1 (a) | Karplus-Strong plucked-string model. |
| [prepiano](physical_modeling.md) | Csound | 17 (i, i, i, i, i, i, k, k, i, i, i, i, i, i, i, i, i) | 2 (a, a) | Stereo prepared-piano physical model with detuned strings, hammer controls, rattles and rubbers. |
| sekere | Csound | 5 (i, i, i, i, i) | 1 (a) | PhISEM sekere shaker model. |
| sleighbells | Csound | 8 (k, i, i, i, i, i, i, i) | 1 (a) | PhISEM sleigh bells model. |
| wgbow | Csound | 8 (k, k, k, k, k, k, i, i) | 1 (a) | Waveguide bowed-string model. |
| wgbowedbar | Csound | 9 (k, k, k, k, k, i, i, i, i) | 1 (a) | Waveguide bowed-bar model. |
| wgclar | Csound | 10 (k, k, k, i, i, k, k, k, i, i) | 1 (a) | Waveguide clarinet model. |
| wgflute | Csound | 10 (k, k, k, i, i, k, k, k, i, i) | 1 (a) | Waveguide flute model. |
| [waveguide_string](waveguide_string.md#excite-a-string) | Orchestron | 10 (a, i, i, i, i, i, i, i, i, k) | 2 (a, a) | Virtual string model with separate string and bridge outputs. |
| wgpluck2 | Csound | 5 (i, k, i, k, k) | 1 (a) | Waveguide plucked string model with pick and reflection controls. |
| [wguide1](physical_modeling.md#tune-a-delay-loop) | Csound | 4 (a, k, k, k) | 1 (a) | Tune a single delay loop with low-pass damping and feedback. |
| wguide2 | Csound | 4 (a, k, k, k) | 1 (a) | Two-point waveguide resonator. |

### reverb

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| freeverb | Csound | 6 (a, a, k, k, i, i) | 2 (a, a) | Stereo Freeverb processor with room size and high-frequency damping controls. |
| platerev | Csound | 9 (i, i, k, i, i, i, i, a, a) | 2 (a, a) | Physical-model plate reverb with stereo output taps. |
| reverb2 | Csound | 4 (a, k, k, i) | 1 (a) | Schroeder reverb processor. |
| reverbsc | Csound | 7 (a, a, k, k, i, i, i) | 2 (a, a) | 8-delay-line stereo FDN reverb based on Sean Costello's design. |

### routing

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| inleta | Csound | 1 (S) | 1 (a) | Receive an audio-rate signal from a named instrument inlet port. |
| inletk | Csound | 1 (S) | 1 (k) | Receive a control-rate signal from a named instrument inlet port. |
| outleta | Csound | 2 (S, a) | - | Send an audio-rate signal to a named instrument outlet port. |
| outletk | Csound | 2 (S, k) | - | Send a control-rate signal to a named instrument outlet port. |

### soundfont

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| sfinstr3 | Csound | 8 (i, i, k, k, i, i, i, i) | 2 (a, a) | Play a SoundFont instrument as stereo audio with cubic interpolation. |
| sfload | Csound | - | 1 (i) | Load a SoundFont2 file and return a file handle. |
| sfplay3 | Csound | 8 (i, i, k, k, i, i, i, i) | 2 (a, a) | Play a SoundFont preset as stereo audio with cubic interpolation. |

### spectral

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| pvsanal | Csound | 7 (a, i, i, i, i, i, i) | 1 (f) | Phase-vocoder analysis from an audio input to an fsig stream. |
| pvscale | Csound | 5 (f, k, k, k, k) | 1 (f) | Transpose spectral audio by multiplying its frequencies by a ratio. |
| pvshift | Csound | 6 (f, k, k, k, k, k) | 1 (f) | Shift fsig partial frequencies by a fixed amount in Hz. |
| pvsmooth | Csound | 3 (f, k, k) | 1 (f) | Smooth fsig amplitude and frequency trajectories with lowpass filtering. |
| pvsmorph | Csound | 4 (f, f, k, k) | 1 (f) | Morph between two fsig streams by amplitude and frequency interpolation. |
| pvsosc | Csound | 8 (k, k, k, i, i, i, i, i) | 1 (f) | Generate oscillator spectra directly as an fsig stream. |
| pvsvoc | Csound | 5 (f, f, k, k, k) | 1 (f) | Cross-synthesize fsig amplitudes and excitation frequencies. |
| pvswarp | Csound | 7 (f, k, k, k, k, k, k) | 1 (f) | Warp and shift the spectral envelope of an fsig stream. |
| pvsynth | Csound | 2 (f, i) | 1 (a) | Resynthesize audio from an fsig stream via overlap-add. |

### tables

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| [GEN](gen_table_editor.md) | Orchestron | - | 1 (i) | Editor construct for drawing or loading a Csound function table. Connect its table number to an oscillator or lookup node. |
| ftgen | Csound | 12 (i, i, i, i, i, i, i, i, i, i, i, i) | 1 (i) | Create a function table at init time using a GEN routine. |
| ftgenonce | Csound | 12 (i, i, i, i, i, i, i, i, i, i, i, i) | 1 (i) | Generate a function table once and reuse it across instances. |
| vco2init | Csound | 6 (i, i, i, i, i, i) | 1 (i) | Precompute band-limited wavetable sets for vco2 oscillators. |

### utility

| Opcode | Origin | Inputs | Outputs | Short Description |
| --- | --- | --- | --- | --- |
| downsamp | Csound | 2 (a, i) | 1 (k) | Convert an audio signal to control-rate by downsampling. |
| k_to_a | Csound | 1 (k) | 1 (a) | Uses `interp`. Interpolate control signal to audio-rate. |
| maxalloc | Csound | 1 (i) | - | Limit simultaneous instrument allocations for the compiled instrument. |
| [timeinsts](timing_and_comparisons.md) | Csound | - | 1 (k) | Elapsed seconds since this instrument instance started. |
| upsamp | Csound | 1 (k) | 1 (a) | Convert a control signal to audio-rate by repeating k-values. |
| xtratim | Csound | 1 (i) | - | Extend current note duration by an additional init-time amount. |

**Navigation:** [Up](instrument_design.md) | [Previous](instrument_import_export.md) | [Next](../performance/performance.md)
