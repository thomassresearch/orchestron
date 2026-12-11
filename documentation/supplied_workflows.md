# Working with Supplied Instruments and Effects

**Navigation:** [Up](user_documentation.md) | [Previous](performance/performance_import_export.md) | [Next](configuration/configuration.md)

Start with an electric piano, then try three ways to process sound. An **insert** changes one strip, a **send** lets several strips share an effect, and a **sidechain** lets one instrument control what happens to another.

## Play and shape an electric piano

1. Download [Almost DX7](../examples/instruments/Almost_DX7.orch.instrument.json). In **Instrument Design**, choose **Import**, open the file and **Save** the instrument.
2. Stop the instruments. In **Perform → Compact rack → ＋**, add **Almost DX7**. Check that **Stereo Output** reaches **Master** in **Mix → Routing**.
3. Select the rack entry and open **Instrument controls**. Set **Preset** to **1** for Tine Piano. Start the instruments and play a chord on the MIDI channel shown in the rack.
4. Hold the chord, lower **Brightness**, then play it again. Listen for a softer attack on the new notes. Almost DX7 reads these controls when each note starts. Try **Preset 2** for a second piano sound.

![Almost DX7 preset and tone controls in Perform](../screenshots/supplied/almost_dx7_controls.png)

Choose **Save Performance** to keep this piano sound in the song. Another instance of Almost DX7 can have different settings.

## Thicken the piano with an insert

Import and save [Stereo Chorus](../examples/instruments/Stereo_Chorus.orch.instrument.json) in **Instrument Design**. Stop the instruments and open **Perform → Mix → Routing**. On the piano strip, choose **＋ Add insert → Stereo Chorus**.

Start the instruments and play a sustained chord. Raise **Amount** gradually to hear the moving voices around the piano. For controls marked **Requires restart**, restart the instruments to hear the change. Other strips remain unaffected.

<!-- pagebreak -->

## Share a sweeping effect between two parts

Try this with the piano and a second instrument. Import and save [Stereo Flanger](../examples/instruments/Stereo_Flanger.orch.instrument.json), then stop the instruments.

1. In **Mix → Rack → Add instrument/effect**, add **Stereo Flanger**. In **Mix → Routing**, connect its output to **Master**. Keep both instruments connected to **Master** too.
2. Click the piano’s stereo output, choose **Send** and click the flanger’s stereo input. Repeat for the second instrument.
3. Set the flanger’s **Mix** to **1** so the return carries only the processed sound. Start playback. Raise the piano’s send from silence to **−12 dB**, then bring in the second send more gently.

The two parts now share the same sweep. Adjust each send to set how strongly it affects that part. Lower the return fader to hear both original sounds again.

## Make room for the kick with a sidechain

Save your current performance before opening the [Ducker Demo](../examples/performances/Ducker_Demo.orch.zip) with **Perform → Project → Import**. Start the arranger. Select **Ducker** and compare **Depth** at **0 dB** and **12 dB**. Listen for the bass dipping on each kick. Increase **Release** to hear the bass swell back more slowly.

![Bass passing through Ducker while a drum send controls the dip](../screenshots/supplied/ducker_routing.png)

Follow the two paths in **Mix → Routing**. The bass reaches Master only through **Ducker → Audio**. The kick goes to Master and sends a separate **Pre-fader** signal to **Control**. Lower the kick fader and listen for the dip continuing even as the kick fades.

## Explore the graph behind the sound

Open Almost DX7 in **Instrument Design** and choose **Fit**. Follow the wires from the controls to **FM6 Voice**, an Orchestron virtual opcode inside the instrument. To experiment with the graph while keeping the original sound, [clone the instrument](instrument_design/patch_toolbar_and_tabs.md) first.

The [Instrument and Effect Guide](supplied/supplied.md) covers individual sounds, controls and graphs. For more routing options, see [Audio Mixer and Routing](performance/audio_mixer_and_routing.md).

**Navigation:** [Up](user_documentation.md) | [Previous](performance/performance_import_export.md) | [Next](configuration/configuration.md)
