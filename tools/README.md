# Tools

Documentation tooling and native macOS MIDI diagnostics.

## GitHub Wiki

Edit both manuals in `documentation/`. The Orchestron manuals workflow validates relevant pull requests
and generates a combined Wiki preview. GitHub Wiki sync publishes from `main` when manual
Markdown, either manual manifest, screenshots, the generator or the sync workflow
changes. PDF-only changes skip publication. Run GitHub Wiki sync manually on
`main` to retry publication. The first time, initialize the GitHub Wiki with a page named
`Home` with any starter text. The first sync replaces that page with the shared landing page.
The previous version stays in Wiki history. The workflow uses the repository token with
Contents write permission and pushes to the Wiki's default branch.

Preview locally with `node tools/sync_github_wiki.mjs "$(mktemp -d)"` or pass an
existing empty directory as the argument. `Home.md` links to both manuals and their PDFs.
`_Sidebar.md` lists each manual and its first level of chapters, with shortcuts to
the guide's category lists and A–Z indexes. Full contents and
Up/Previous/Next stay within each manual. Breadcrumbs follow each page's manifest parents.
Links between manuals open Wiki pages. Instrument downloads and other repository files
stay on GitHub.

The manual roots use `User-Manual` and `Instrument-and-Effect-Guide`. Keep `Supplied`
as a compatibility page for old bookmarks. Other page names come from Markdown filenames,
so use unique names across both manuals, including when pages live in different folders.

Always generate both manuals in one pass. They share screenshots and one tracking
file (`.orchestron-wiki.json`). A partial export could prune the other manual's pages.
Keep the tracking file in the Wiki so renamed or removed pages and images can be pruned.
Generated pages and assets are replaced on sync. Unmanaged filename collisions stop
publication. Keep independently authored Wiki pages under distinct names.

## User manual

`documentation/manual.json` defines the User Manual. `documentation/supplied/manual.json`
defines the Instrument and Effect Guide. Each has its own reading order and navigation.
Each `root` is an ordered tree of `{ "path": "...md", "children": [...] }` entries with
paths relative to `documentation/`. Titles come from each page's opening H1.
Every Markdown file under that directory must appear exactly once across both trees or in
`excluded` with a nonempty `reason`. Keep developer material in `specifications/`
or other technical references outside the manual.

Each guide section has one A–Z page marked `indexOf` (`Instrument` or `Effect`).
Its siblings each have a unique `category` ID. Put each patch under one category
with a musical `summary` and, for effects, a `routing` description. Use `alsoIn`
for secondary category IDs within the section. Keep the original filenames to
preserve Wiki links. The PDF renderer adds the final page numbers to both A–Z tables.

When adding or reordering a page:

1. Update the manifest, including a reason for any exclusion.
2. Update each affected page's top and bottom `**Navigation:**` line. **Up** points
   to its manifest parent; **Previous** and **Next** follow the complete preorder sequence.
   The bottom navigation must follow all content. `navigation()` in `tools/manual.mjs`
   returns the required line.
3. Refresh the blocks between `manual-contents:start` / `manual-contents:end` comments.
   `contents()` returns the required list or table, including secondary links on
   category pages and the sorted entries on A–Z pages.
4. Preserve referenced heading anchors when renaming sections, with standalone
   `<a id="old-anchor"></a>` aliases or coordinated reference updates. Place screenshots
   beside their explanation, without a Screenshot/Screenshots heading. The manual is English-only.
5. Run `make docs-check`, then `git diff --check`.

`make docs-check` uses only Node and Python standard libraries. It validates coverage,
navigation, local links, heading anchors, images and prohibited headings, and runs the
manifest/link tests and save-hook regressions. No backend, audio engine or PDF renderer is needed.
CI runs it for documentation and related tooling changes.

Build the User Manual with `node tools/build_user_docs_pdf.mjs` and the Instrument and
Effect Guide with `node tools/build_user_docs_pdf.mjs --guide` (requires `wkhtmltopdf` and `uv`).
The PDF renderer omits both Markdown navigation lines. Once pagination settles,
`tools/add_pdf_navigation.py` uses pypdf through `uv` to place Previous, Up and Next
above the page footer. These links follow the selected manual sections and omit
destinations outside a partial build. Cover and contents pages have no navigation.
Keep the Markdown rows for the Wiki. Existing
`--output`, `--logo`, `--title` and `--keep-temp` options remain available. `--input`
selects a declared page and its descendants; excluded/unknown inputs fail.
`--check` validates without rendering. Cross-references never change the selected pages.
Links to selected pages retain their heading destinations; other repository files become
repository URLs in the PDF. An HTML architecture guide must be downloaded and opened locally.

The PDF preserves the custom dotted contents and cover/header/footer layout. Heading levels
follow manifest depth. Page-number reconciliation checks the entire rendered heading sequence
against wkhtmltopdf's outline, including nested and repeated headings. After rebuilding,
inspect the complete contents, chapter starts, nested guide entries and changed image layouts.

For an independent PDF audit, build with `--keep-temp` and run
`uv run --with pypdf python tools/check_user_docs_pdf.py --build-dir <printed-directory>`.
Add `--guide` when auditing the Instrument and Effect Guide. The audit checks the rendered contents numbers, both links on every contents row, all internal
link destinations, footer navigation and bookmark parentage against the manifest. Visual inspection is still required.

The [retained technical background](../specifications/manual-reference/README.md) contains
material removed from the end-user guide. Current behavior is defined by the linked source
contracts; historical format descriptions there are not a current compatibility matrix.

## Contents

- `midi_pulse.c`: MIDI note pulse sender (CoreMIDI output)
- `midi_stats.c`: MIDI note-on receiver statistics probe (CoreMIDI input)

## Build

From project root:

```bash
make midi-pulse-build
make midi-stats-build
```

Binaries:

- `./tools/midi_pulse`
- `./tools/midi_stats`

## `midi_pulse` (sender)

List destinations:

```bash
./tools/midi_pulse --list
```

Example:

```bash
./tools/midi_pulse --dest 0 --channel 1 --note 60 --interval-ms 5 --gate 0.2 --count 5000 --report-every 250
```

Useful options:

- `--dest <name|index>`
- `--channel <1-16>`
- `--interval-ms <ms>`
- `--gate <0.0-1.0>`
- `--count <N>`
- `--report-every <N>`
- `--verbose`

## `midi_stats` (receiver)

List sources:

```bash
./tools/midi_stats --list
```

Example:

```bash
./tools/midi_stats --dest 0 --channel 1 --report-every 250
```

Useful options:

- `--dest <name|index>`
- `--channel <1-16>`
- `--report-every <N>`
- `--count <N>`

What it reports:

- Event interval statistics: mean/std/min/max (ms)
- Jitter statistics vs first observed interval: ref/mean/abs_mean/std/min/max (ms)
- Timestamp coverage: how many events have non-zero CoreMIDI timestamps (`ts_ratio`)
- `timestamp_only` stats: interval/jitter computed only from event timestamps
- `arrival_vs_timestamp` stats: callback arrival time minus event timestamp

## Typical workflow

Terminal 1 (receiver):

```bash
./tools/midi_stats --dest 0 --channel 1 --report-every 250
```

Terminal 2 (sender):

```bash
./tools/midi_pulse --dest 0 --channel 1 --interval-ms 5 --gate 0.2 --count 5000 --report-every 250
```

Use the same MIDI bus/device and channel on both commands.

## Standalone skill contracts

Run `python3 tools/sync_skill_contracts.py` after updating the backend formula language,
timing migration, authored format rules or clip transposition validation. Commit the
refreshed skill copies together with the backend change. Use
`python3 tools/sync_skill_contracts.py --check` to verify a release without writing.
The standalone tools package these pure modules and run without a backend checkout.
The app and Performance Creator both exercise the history cases in
`backend/tests/fixtures/sequencers/authored_formats.json`.
