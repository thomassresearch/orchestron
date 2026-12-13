# Orchestron Performance Creator Skill

**Navigation:** [Up](appendix.md) | [Previous](patch_creator_skill.md) | [Next](composition_creator_skill.md)

Use **Performance Creator** to arrange music with instruments in your library. Describe the sections, the parts you want to hear and how the music should develop.

## What It Does

The agent can choose instruments, set up tracks, connect effects and balance the mix. You can ask for a saved performance to open later or request playback separately. Use **Mix** to add or reorder inserts.

Ask the agent to group the bass, drums and automation for a chorus, then move or copy the chorus as one named clip group. A copy shares its musical patterns. Ask for a local variation when only one repeat should change. The agent can check pitch ranges and possible duplicate patterns before you reopen the song in Arrange.

Ask for a Drummer track for grooves and fills, a Melodic track for repeating bass lines or chords, or a Score track for longer passages with overlapping notes. For a more human feel, ask for quieter offbeats, a slightly late snare or a drum roll that builds into the chorus.

Ask the agent to save a named version in a project folder, branch from an earlier take, or move the working copy and its history to another folder. To transfer the complete song, ask for a full-tree ZIP. Importing it creates a separate project with its working copy, branches, instruments and referenced audio.

## Automate the Mix

> Pan the lead from left to right over eight bars. Raise its reverb send during the breakdown, then fade Master over the last four bars. Keep the other instruments’ reverb sends unchanged.

Performance Creator can assign MIDI controllers and write the matching curves. It checks which controls already share a channel and controller number. To review the result, open **Mix → Mixer → MIDI automation** on each strip and compare the assignment with its controller lane in **Arrange**. A Master fade affects sounds routed through Master. See [Automate a fader, pan or send](../performance/audio_mixer_and_routing.md#automate-a-fader-pan-or-send).

## Example Agent Prompt

> Use Performance Creator. First list available instruments and choose a drum kit, bass and pad from the library. Create a new 32-bar performance named “Night Drive” at 120 BPM in 4/4 and C minor: four bars of drums, an evolving bass section, a pad-led middle, and a short ending. Keep the bass and pad harmonically compatible, route the instruments to Master, and set balanced levels. Validate and save it without changing existing performances or starting playback. Report the instrument choices and arrangement.

If a sound is missing, ask the agent to suggest a substitute from your library or create a new instrument with [Patch Creator](patch_creator_skill.md).

## Use an Accepted Composition

Once you choose a melody in [Composition Creator](composition_creator_skill.md), ask for the exported score and tell Performance Creator which sound should play each part.

> Arrange my accepted score as a new performance called “Night Drive”. Keep the tempo, note lengths and dynamics. Give the melody to Glass Pad and the bass to a warm mono synth. Save a first version so I can try another mix.

Open the result in **Arrange**. Listen for notes that carry across clip boundaries and check the balance in **Mix**. Overlapping voices may appear on separate tracks playing the same instrument.

## Combine Both Skills

Ask **Patch Creator** to save a new sound, then give **Performance Creator** its library name. For example, ask for a bell sound that answers the lead melody during the second half of each chorus.

**Navigation:** [Up](appendix.md) | [Previous](patch_creator_skill.md) | [Next](composition_creator_skill.md)
