# Mixer Controls and Shared Effects

Build connections with [audio routing](effect_routing.md), then set the scalar mix controls. Mixer commands edit the staged performance; commit saves it and push-runtime applies compatible values to an attached runtime.

## Automate a fader, pan or send

Check `capabilities --offline` for `client.mixerAutomation.author`. Run
`edit mixer list` before choosing CCs and after adding lanes. The result includes
`effectiveChannels.strips` by binding ID, `effectiveChannels.sends` by route ID,
and `ccUsage` grouped by channel and CC. Check both `targets` (mixer controls and
mapped instrument nodes) and `sources` (controller sequencers and manual
controllers, including disabled ones). External MIDI and arpeggiator forwarding
can also deliver messages. Choose a free pair unless the controls should move
together. Sharing is allowed and is useful for both sides of a stereo send.

Use actual binding and route IDs from the staged song. These examples assume
`lead` is on channel 3 and has a stereo reverb send.

```bash
orchestron_cli --json edit mixer strip set --binding lead --gain-cc 21 --balance-cc 22
orchestron_cli --json edit mixer send set --route send-left --route send-right --gain-cc 23
orchestron_cli --json edit mixer channel set --channel 16
orchestron_cli --json edit mixer strip set --binding '$master' --gain-cc 24
orchestron_cli --json edit mixer list
```

- Playable strips and their sends follow the source instrument's MIDI channel.
  Master, continuous returns and their sends use the shared mixer channel (1–16,
  default 16). Direct output bypasses Master. Check existing lanes before changing
  the shared channel. Generic controller lanes retain their own target channels.
- Assign CC **0–119**. CC 0 is valid. Use `--gain-cc off` or `--balance-cc off`
  to remove a mapping while keeping the lane and static settings. `--pan-cc` is
  an alias for `--balance-cc`. Sends support gain only. Omitted controls stay
  unchanged. The static value applies until the first matching message.
- Controller **values** span 0–127. Choose curve endpoints for the intended
  level. A full-scale ramp goes above unity.

| Control | Value 0 | Value 1 | Reference point | Value 127 |
| --- | --- | --- | --- | --- |
| Strip or Master gain | Silence | −60 dB | 106 = 0 dB | +12 dB |
| Send gain | Silence | −60 dB | 116 = 0 dB | +6 dB |
| Pan / balance | Left | Near left | 64 = centre | Right |

### Write the movement

In a clip arrangement, add a generic `controller` lane with `channel` and
`settings.controllerNumber` matching the assignment. Leave `automationTarget`
unset. Reserve [instrument-bound automation](song_automation.md) for patch nodes.
For a 32-bar song in 4/4, [master-fade.json](../assets/master-fade.json) fades
Master from unity over the last four bars. It starts after 112 quarter notes.
Check the song length and IDs before applying it. Adjust the start and first
value for the actual ending and mix.

```bash
orchestron_cli --json edit apply-song --file assets/master-fade.json
orchestron_cli --json edit mixer list
orchestron_cli --json edit validate
```

For an eight-bar pan in 4/4, use channel 3, CC 22, `lengthBeats: 32` and
`curve: "0:0,0.5:64,1:127"`. For a reverb swell, send CC 23 on channel 3.
Changing the return's gain affects every source feeding that return.

For legacy pads, use `edit add-controller-sequencer --channel 3 --cc 23 --curve 0:0,1:116`.
A legacy score track with `type: controller` accepts `channel: 3` too.
For a manual source use `edit add-midi-controller --channel 3 --cc 23 --value 80`.
Both CLI commands accept repeated `--channel` flags and default to all channels
when omitted. Verify the intended scope before playback.

## Strip, return, and Master controls

From this skill's directory, after discovering the actual binding IDs:

```bash
uv run --locked orchestron_cli --json edit mixer list
uv run --locked orchestron_cli --json edit mixer strip set --binding lead --gain-db -6 --balance 0.25
uv run --locked orchestron_cli --json edit mixer strip set --binding reverb --gain-db -12
uv run --locked orchestron_cli --json edit mixer strip set --binding '$master' --gain-db -3
uv run --locked orchestron_cli --json edit mixer strip set --binding lead --mute
uv run --locked orchestron_cli --json edit mixer strip set --binding lead --no-mute --solo
uv run --locked orchestron_cli --json edit mixer strip set --binding lead --no-solo
uv run --locked orchestron_cli --json edit mixer strip set --binding lead --gain-db silence
```

Only specified fields change. `silence` stores `gainDb: null`; restore an audible level with another `--gain-db` value. Strip gain spans -60 to +12 dB and balance spans -1 to +1. New strips start at 0 dB, centered, unmuted and unsoloed. Master supports gain/balance/mute but no solo. Mixer gain changes audio, not MIDI note velocity.

Returns have ordinary strip controls. An instrument strip processes summed voices through its inserts, then balance and fader. Master processes its incoming stereo sum through Master inserts, balance, fader and final output. Direct Audio Output bypasses Master unless explicitly redirected by a main route.

## Stereo send settings

Each exact channel connection has a route ID. Discover both IDs for a stereo send:

```bash
uv run --locked orchestron_cli --json edit routes list --target reverb
```

The listing includes `kind`, `sourceStage`, `targetStage` and `send: {gainDb, tap}`. Use only IDs whose kind is `send`. Substitute the two actual IDs for `LEFT_ROUTE_ID` and `RIGHT_ROUTE_ID` below:

```bash
uv run --locked orchestron_cli --json edit mixer send set --route LEFT_ROUTE_ID --route RIGHT_ROUTE_ID --gain-db -12 --tap post
uv run --locked orchestron_cli --json edit mixer send set --route LEFT_ROUTE_ID --route RIGHT_ROUTE_ID --tap pre
uv run --locked orchestron_cli --json edit mixer send set --route LEFT_ROUTE_ID --route RIGHT_ROUTE_ID --gain-db silence
```

All selected routes are checked before saving; an invalid ID or value leaves the draft unchanged. A repeated `--route` makes the stereo update atomic. New sends start silent and post-fader. Send gain spans -60 to +6 dB, plus exact silence. Changing only the tap preserves the amount.

| Tap | Source signal |
| --- | --- |
| pre | After inserts, before strip balance and fader |
| post | After inserts, balance and fader |

Mute blocks outgoing paths including pre-fader sends. Multiple solos are possible; required upstream inputs/downstream processors remain connected and mute takes precedence. Gain, balance and send changes ramp over 20 ms. No limiter or normalization is automatically applied; use meters to assess the result.

## Save and live updates

```bash
uv run --locked orchestron_cli --json edit validate
uv run --locked orchestron_cli --json edit commit
uv run --locked orchestron_cli --json edit push-runtime
```

Mixer-only updates use the existing `/sessions/{id}/mixer` endpoint without recompilation or transport reset. Route/rack/patch-definition changes require runtime rebuild. Effect parameter overrides are separate from mixer settings; continuous effects need a rack restart to adopt new I-rate values. See [performance controllers](performance_controllers.md).

The saved mixer holds initial settings. During playback the session mixer’s `automation.controls` list shows temporary MIDI positions. Never copy those into staged settings unless explicitly asked to capture a live value. Pause holds song automation and Stop clears song-owned overrides.

MIDI assignments or a nondefault mixer channel require performance v38. The mixer stores `gainCC` on strips and sends, `balanceCC` on strips and `midiChannel` on the mixer. In the saved configuration, strip controls are `mixer.strips[bindingId]`, Master is `mixer.strips['$master']`, and send controls are `mixer.sends[routeId]`. Stereo routes keep separate IDs and values. Save/load, native bundles, and runtime rebuilds retain them, including insert-owned routes and instance overrides.

## TB303 Demo walkthrough

The saved example inspected on 2026-09-16 has this structure:

| Sources | Destination |
| --- | --- |
| The Real TB303, Analog Drumkit, FM bell, Furnace Techno Stab main outputs | Compressor Effect → Master |
| FM bell `dryl/dryr`, post-fader sends | Delay Effect |
| Furnace Techno Stab `left/right`, pre-fader sends | Delay Effect |
| Delay Effect output | Master, separately from the compressor |

There is no speaker instance, and Master consumes no rack slot. Its saved `insertOwners` is empty. The bell uses the same `dryl/dryr` ports for both dry routing and sends, demonstrating that a mixer send does not need a dedicated patch output.

Inspect a user's copy without changing it:

```bash
uv run --locked orchestron_cli --json performances get "TB303 Demo"
```

The response is under `result.config`. Map `instruments[].id` to `patchName`, then inspect `audioGraph.routes` and `mixer`; never assume the demo's UUIDs exist in another library. Its levels and compressor settings are mix-specific examples, not defaults for other music. Its delay has no exposed performance-controller knobs in this snapshot; the compressor exposes Rise, Fall, Upper, Lower and Threshold. Discover current node IDs/ranges before changing them.

The optional standard preset sends reverb through the compressor, whereas this demo returns its delay directly to Master. Both topologies use the same routing and mixer commands.
