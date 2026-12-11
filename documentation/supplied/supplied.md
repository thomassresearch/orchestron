# Orchestron Instrument and Effect Guide

**Navigation:** [Next](instruments.md)

Choose an instrument or effect below and follow its download link. On GitHub, use **Download raw file** to save the JSON or ZIP. Import the complete file in **Instrument Design → File → Import**. Keep ZIP bundles intact so Orchestron can load their audio assets.

For a first walkthrough, try [playing a piano and adding effects](../supplied_workflows.md) in the [Orchestron User Manual](../user_documentation.md).

## Choose a sound or processor

<!-- manual-contents:start -->
- [Supplied Instruments](instruments.md)
- [Standard Effects](../performance/standard_effects.md)
<!-- manual-contents:end -->

Already know the name? Open [Instruments A–Z](instrument_index.md) or [Effects A–Z](effect_index.md).

## Add an instrument to a performance

A playable instrument creates sound from MIDI notes. With instruments stopped, choose **Compact rack → ＋** in Perform and select the saved patch. Use the MIDI channel on its rack entry for your piano roll or track. In **Mix → Routing**, check its Stereo Output connection to Master or an effect. In **Mix → Mixer**, balance the strip against the rest of the song.

A continuous effect processes incoming audio while the instrument engine runs. It needs an audio source, not a note track. Use an insert to process one strip, or a send and return to share an effect across several sources. The Standard Effects guide explains both.

Some continuous instruments generate their own sound without an input. Read the individual guide before choosing its routing. Keep initial levels low enough to leave headroom when combining sounds.

## Change and keep a sound

Select the rack entry and open **Instrument controls**. For a note instrument, play a fresh note after changing a setting. For an effect, follow the **Live** or **Requires restart** label. Choose **Save Performance** to keep the settings for that instance. See [using performance controls](../performance/performance_controllers.md).

For patches without rack controls, use **File → Clone** in Instrument Design to try changes without altering the original. Choose **Fit** for the full signal path, then zoom in on the nodes described in the guide. The screenshots show the supplied layout. For large graphs, follow one wire at a time in the app.

**Navigation:** [Next](instruments.md)
