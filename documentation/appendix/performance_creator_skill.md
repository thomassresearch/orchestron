# Orchestron Performance Creator Skill

**Navigation:** [Up](appendix.md) | [Previous](patch_creator_skill.md) | [Next](composition_creator_skill.md)

Use [Orchestron Performance Creator](https://github.com/thomassresearch/orchestron/blob/main/integrations/skills/orchestron-performance-creator/SKILL.md) to compose, edit, import, validate and save performances using instruments in the library. It guides an agent through the `orchestron_cli` utility, with references for musical form, harmony, rhythm, routing and mixing.

## What It Does

The agent discovers available patches, starts a staged edit, assigns rack instruments, connects their audio paths and adds melodic, drummer, controller or arpeggiator material. It can write a YAML/JSON score for longer arrangements, adjust per-instance sound settings, program note timing and drum rolls, and configure mixer levels and sends. The built-in Master needs no extra speaker instrument.

Before saving, the agent validates the staged performance against the backend. Commit saves the result; creating or updating a live session is a separate, optional step. Existing insert chains are retained, while insert creation and reordering use the app.

Ask the agent to group the bass, drums and automation for a chorus, then move or copy the chorus as one named clip group. A copy shares its musical patterns. Ask for a local variation when only one repeat should change. The agent can check pitch ranges and possible duplicate patterns before you reopen the song in Arrange.

The skill selects a device for each part: Drummer Sequencers for drum-kit grooves and fills, Melodic Sequencers for repeating bass, riffs and chord patterns, and Score Sequencers for long passages or independently timed overlapping notes. Song length alone does not require Score Sequencers: reusable pads and arranger groups build longer sections. Explicit user choices and existing devices are preserved unless a change is requested.

Custom Drummer patterns support individual MIDI keys, step positions and velocities, with different patterns on each pad. Use `edit add-drummer --hits "35@0:115 38@4:98" --pad-hits "2=35@0:120 54@7:65"` or `hits` lists in a YAML/JSON score. Steps start at zero, velocities range from 1 to 127, and new MIDI keys add rows automatically. An empty hits list creates silence. See [custom drum patterns](../../integrations/skills/orchestron-performance-creator/references/drummer_patterns.md) for examples, timing and rolls.

Ask the agent to save a named version in a project folder, branch from an earlier take, or move the working copy and its history to another folder. To transfer the complete song, ask for a full-tree ZIP. Importing it creates a separate project with its working copy, branches, instruments and referenced audio. [CLI commands and examples](../../integrations/skills/orchestron-performance-creator/references/projects.md)

## Example Agent Prompt

> Read `integrations/skills/orchestron-performance-creator/SKILL.md` and follow its references. Use the backend at `http://localhost:8000/api`. First list available instruments and choose a drum kit, bass and pad from the library. Create a new 32-bar performance named “Night Drive” at 120 BPM in 4/4 and C minor: four bars of drums, an evolving bass section, a pad-led middle, and a short ending. Keep the bass and pad harmonically compatible, route the instruments to Master, and set balanced levels. Validate and save it without changing existing performances or starting playback. Report the instrument choices and arrangement.

If suitable instruments are missing, the agent should report that and use the Patch Creator skill when creating the missing sounds is part of the request. Avoid assuming that example patch names exist in every library.

## Stage and Save

From the repository root, the agent starts a new edit with:

```bash
uv run --project integrations/skills/orchestron-performance-creator \
  orchestron_cli --json edit begin --new --arranger clips --name "Night Drive"
```

After populating the staged rack, routes and music, validate and save:

```bash
uv run --project integrations/skills/orchestron-performance-creator \
  orchestron_cli --json edit validate
uv run --project integrations/skills/orchestron-performance-creator \
  orchestron_cli --json edit commit
```

See [composition workflow](https://github.com/thomassresearch/orchestron/blob/main/integrations/skills/orchestron-performance-creator/references/composition_workflow.md) and [score specs](https://github.com/thomassresearch/orchestron/blob/main/integrations/skills/orchestron-performance-creator/references/score_spec.md) for detailed authoring instructions.

## Use an Accepted Composition

[Composition Creator](composition_creator_skill.md) develops melodic candidates
through listening and selection, then exports `orchestron-score.json`. Performance
Creator imports score versions 1 and 2, including per-note velocity and local
meter/subdivision/beat-rate timing. Version 2 checks explicit event overlap and pad
boundaries. Polyphonic parts become coordinated voice tracks on the instrument's
MIDI channel, preserving normal editable note/chord cells.

Start a new clip performance, bind the score’s channels to suitable instruments,
connect their outputs, then use `edit adapt-score --file /absolute/path/orchestron-score.json --id night-drive`.
The new song adopts the supplied tempo. Using the same handoff ID again keeps one copy of the music.
Review the clips, then validate and save.

## Combine Both Skills

Ask the agent to create and validate a new sound with Patch Creator, then read Performance Creator and discover the saved patch in the backend library. It can add that patch to a new performance, connect its Stereo Output to Master, write complementary parts, validate and save. Include the desired names, musical constraints and playback preference in the same request. Creating the patch, saving the performance and starting playback are separate operations.

**Navigation:** [Up](appendix.md) | [Previous](patch_creator_skill.md) | [Next](composition_creator_skill.md)
