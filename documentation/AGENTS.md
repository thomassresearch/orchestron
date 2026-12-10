# Orchestron manual guidance

Keep reusable tasks and short musical examples in the User Manual. Put complete patch descriptions in the Instrument and Effect Guide. The image requirements below apply to full guides. In a walkthrough, include the images that help the reader complete the task.

- Write for end users working in the Orchestron app. Describe what musicians can do, where to find the controls, and what to expect when they use them.
- Distinguish standard Csound opcodes from Orchestron virtual opcodes and from complete instruments. Identify the origin of an opcode when introducing it, and describe instruments as playable patches that can use opcodes as building blocks.
- Include technical details when they help musicians make a choice, complete a task, or troubleshoot in the app. Keep developer implementation details in the technical references.

## Where a new patch belongs

Both manuals are English-only. [User Manual](manual.json) and [Instrument and Effect Guide](supplied/manual.json) have independent reading orders. Declare each page once across both manifests, using paths relative to `documentation/`. Cross-link between manuals where useful.

- Give each distinct instrument or effect one chapter under `supplied/`. Use a unique, stable snake_case filename across both manuals to preserve Wiki URLs. Use the patch name as the opening H1 so musicians can find it in the A–Z index. Keep same-name alternate exports together and explain the differences. Give separately named patches their own chapters, even when comparing them.
- Choose the primary category by what a musician wants to play or change. A note-triggered riser belongs under instruments. A processor that needs incoming audio belongs under effects. Use the existing category IDs below and consult the linked section for the musical descriptions.

| Section | Category IDs in reading order | Alphabetical index |
| --- | --- | --- |
| [Supplied Instruments](supplied/instruments.md) | `bass`, `leads`, `pads`, `keys`, `guitars_winds`, `ensembles`, `plucks`, `drums`, `sound_fx`, `samplers_templates` | [Instruments A–Z](supplied/instrument_index.md) |
| [Standard Effects](performance/standard_effects.md) | `dynamics_level`, `filters_eq`, `drive`, `delay_reverb`, `movement`, `spatial`, `pitch_voice`, `granular_fx`, `multi_fx` | [Effects A–Z](supplied/effect_index.md) |

In `supplied/manual.json`, add the chapter to one category's `children` beside comparable sounds. Include `path` and a short `summary` describing the sound and musical use. For effects, include `routing` with the typical insert, shared return or separate input setup. Use optional `alsoIn` for other relevant category IDs in the same section. For example, a lead that doubles as a bass can use `"alsoIn": ["bass"]`. This adds an **Also try** link while keeping one chapter and one alphabetical entry.

## Writing a patch chapter

- Link directly to each supplied JSON or ZIP in `examples/instruments/`. Verify the exact filename, patch name, controls and routing against the export and the app. Tell readers to import asset bundles intact. For unfinished templates, explain what to complete before the instrument can appear in Perform.
- Give a short playing or listening exercise. For instruments, mention useful registers, articulation, velocity or note maps where relevant. For effects, identify the source, input paths, output and dry/wet balance. Include a table of rack control names, ranges and defaults where available. Explain when changes take effect.

- Introduce the sound and its musical use, then explain import, setup and routing. Follow with performance controls, the editable instrument graph and links to related building blocks. In a comparison, make each patch and its images easy to identify.
- Show the **Perform controls** for each patch that exposes them. Explain what to listen for as you change a setting. Show the relevant performance panel for instruments with special controls such as banks or sample assignments.
- Show the **Instrument Design graph** for each patch. Explain the main signal path in words so musicians can follow even a large graph at PDF size.
- Show specialized editors where they matter, such as FM6 and DX7. Include a routing view for sidechains, vocoders and other setups with separate input paths. Add a visualization when it clarifies an audible result, such as an EQ response.
- Capture the supplied patch in Orchestron. Save images in `screenshots/`, give them descriptive alt text and place them beside the relevant instructions. Check readability in the rendered PDF.

## Updating navigation and checking the guide

1. Load the guide with `loadManual('documentation').guide` from [tools/manual.mjs](../tools/manual.mjs). Use `navigation(guide, entry)` to update both navigation lines on every affected page, including neighbouring chapters. **Up** follows the primary category. **Previous** and **Next** stay in the guide. Preserve the A–Z shortcut on category and patch pages.
2. Use `contents(entry)` to refresh the blocks delimited by `manual-contents:start` and `manual-contents:end` on the primary category, affected secondary categories and the section's A–Z page. Keep one `indexOf` page per section. Its table lists each chapter once by title with its primary category. The PDF builder supplies page numbers.
3. Run `make docs-check` and `git diff --check` from the repository root. Confirm that every new export has a working download link and that the chapter appears in its category and alphabetical index.
4. For guide content changes, rebuild with `node tools/build_user_docs_pdf.mjs --guide --keep-temp`. Inspect the changed pages, screenshots, bookmarks and index links in `documentation/instrument_effect_guide.pdf`. Follow the [PDF audit instructions](../tools/README.md#user-manual).
5. Preview both manuals together with `node tools/sync_github_wiki.mjs "$(mktemp -d)"`. Check the category breadcrumbs, A–Z links and sidebar. The [existing Wiki workflow](../.github/workflows/wiki-sync.yml) publishes both manuals from `main`.
