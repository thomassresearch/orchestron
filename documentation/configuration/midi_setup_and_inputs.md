# MIDI Setup and Inputs

**Navigation:** [Up](../performance/performance.md) | [Previous](../performance/performance_controllers.md) | [Next](../performance/piano_rolls.md)

Connect a MIDI keyboard or route notes from a DAW to play your instruments.

## External MIDI Input Binding In Orchestron

1. Open Instrument Design.
2. Use the Runtime panel `MIDI Input` dropdown.
3. Select the desired input:
   - `internal:loopback` for the built-in keyboard and sequencers
   - the input listed by the MIDI helper for your keyboard or DAW
4. Start the instrument session and play from your hardware/DAW.

The selected MIDI input is reflected in the Perform page footer status line.

<p align="center">
  <img src="../../screenshots/instrument_runtime_panel_midi_input_dropdown_open.png" alt="Runtime panel MIDI input dropdown" width="560" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Runtime panel MIDI input dropdown expanded with available MIDI inputs.</em></p>

## Internal Performance Controls Do Not Require External MIDI

These features generate MIDI/control events internally and do not require an external MIDI input device or host bridge:

- melodic sequencers
- controller sequencers
- arpeggiators
- piano rolls (on-screen keyboard)
- manual MIDI controller knob lanes

You can play an external keyboard alongside all of these sources. Switching the external input keeps the internal controls active.

## External MIDI Bridge

Use the [MIDI helper setup guide](../../host-midi-helper/README.md) to connect a hardware keyboard or DAW. Start the helper on the computer that has the MIDI input. In the Runtime panel, select that input and play a note to check the connection.

If no helper is running, `internal:loopback` remains available and internal performance tools still work.

## macOS Loopback Setup (IAC Driver)

For DAW/app -> Orchestron MIDI routing on macOS:

1. Open **Audio MIDI Setup**.
2. Open **MIDI Studio**.
3. Open **IAC Driver**.
4. Enable **Device is online**.
5. Add/select an IAC bus (for example `IAC Driver Bus 1`).
6. Route your DAW/app MIDI output to that IAC bus.
7. Select that input in Orchestron's Runtime panel.

## Troubleshooting MIDI Inputs

### No External MIDI Inputs Listed

- Ensure your OS/device/virtual bus is enabled (for example IAC Driver on macOS, ALSA/JACK route on Linux, loopMIDI on Windows).
- Check that the MIDI helper is running and connected to your Orchestron session.
- Wait for the helper to acknowledge the updated input list after plugging in a keyboard. If you updated the helper, select your input again.
- The helper forwards notes and control changes, including sustain. It ignores MIDI clock, program changes and pitch bend.
- If the helper reports an overflow, it releases that computer’s notes and pedals. Play the chord again.

<a id="perform-page-footer-shows-midi-input-internalloopback"></a>

### Perform shows Internal Loopback

- Internal app MIDI is working.
- External hardware/DAW MIDI will not reach the session until a helper-provided input is bound.

### Sequencer/Piano Roll Works But Hardware MIDI Does Not

- This usually means internal controls are working, but no external helper-provided MIDI input is bound.

## Related Pages

- [Runtime Panel and Compilation Workflow](../instrument_design/runtime_panel_and_compilation.md)
- [Live Status and Safety Controls](../performance/live_status_and_safety_controls.md)

**Navigation:** [Up](../performance/performance.md) | [Previous](../performance/performance_controllers.md) | [Next](../performance/piano_rolls.md)
