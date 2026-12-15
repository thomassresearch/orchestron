# Project folders and version history

Folder paths are relative to the backend library. Use an empty string for Library root. Create the destination first. A folder filter distinguishes performances with the same name.

```sh
orchestron_cli --json performances folders create 'Live/November'
orchestron_cli --json performances folders list
orchestron_cli --json performances list --folder 'Live/November'
orchestron_cli --json edit begin --new --arranger clips --name 'Evening' --folder 'Live/November'
```

After writing the music, save a named checkpoint. On a new project this creates its working copy and root checkpoint together. Later checkpoints capture the staged configuration and select the new checkpoint as the next parent. Set `PROJECT_ID` to the returned `performance_id`.

```sh
orchestron_cli --json edit versions save 'Original'
orchestron_cli --json edit versions save 'Extended ending'
orchestron_cli --json edit begin --replace --performance "$PROJECT_ID" --version 'Original'
# Edit the song for the alternate take.
orchestron_cli --json edit versions save 'Short ending'
orchestron_cli --json edit versions list
```

`--replace` keeps a recovery copy beside the previous draft even if it was dirty. Inspect the returned `recoveryFile` with `orchestron_cli --json --session-file PATH edit inspect`. A runtime stays attached to the original file's recovery copy. Release it before switching if you are done with it.

Opening a checkpoint starts a fresh edit session with that take's instruments and music. Use a distinct global `--session-file PATH` to keep another draft. Open the saved working copy with `edit begin --performance ID`. To keep the current music and choose another parent, use `edit versions branch NAME_OR_ID` or `edit versions save LABEL --parent NAME_OR_ID`. Each label is unique across the project. Rename one with `edit versions rename OLD NEW`.

Run `edit commit` to save staged music and the selected branch as the working copy. Use `edit commit --folder PATH` to move the project and its checkpoints together. A stale working-copy save returns a conflict.

For deletion, review `edit versions list` and its parent IDs. Run `edit versions delete VERSION --mode reroot` to keep the children, or use `--mode subtree` to remove the entire branch. Supply every known descendant ID with `--expected-descendants ID ...`. Omit the list for a leaf. A changed descendant set returns a conflict. Removing the current base also updates the working copy. The client follows this revision change only when it started with the exact earlier revision. An intervening writer still causes a commit conflict.

## Import one performance or instrument

For a native JSON or ZIP, preview the complete plan before writing.

```sh
orchestron_cli --json performances import show.orch.zip --folder 'Live/November' --on-conflict rename --dry-run
orchestron_cli --json performances import show.orch.zip --folder 'Live/November' --on-conflict rename
orchestron_cli --json patches import kit.orch.instrument.json --on-conflict fail
```

Each invocation stages its own upload. The backend checks destination revisions again at commit.
Choose `fail`, `rename`, `skip` or `overwrite`. Skip reuses the matching library instrument.
With duplicate names, choose the existing folder or add `--performance-id ID` and repeat
`--patch-target SOURCE_ID=DESTINATION_ID` as needed. Explicit write targets need skip or overwrite.
Use `--no-include-performance` for instruments alone. With `--no-include-patches`, every active
and historical rack binding must resolve to an existing instrument. Missing and ambiguous
dependencies fail before the library changes. Native exports preserve both reversible rack edits and
instrument types. CSD requests omit Undo history. The project-tree commands below transfer checkpoints.

JSON errors report `stateChanged` as false for rejected plans, true for confirmed writes
and null when a response was lost before the outcome was known. Check `appliedSteps`
and `unconfirmedSteps` before retrying. A committed library write can succeed even if writing
the local draft fails.

## Transfer an entire project

Export reads the saved working copy and all checkpoints from the backend. Commit first if the archive should include staged edits as the working copy. Import restores a separate project in the selected folder and returns its new ID. The ZIP carries historical instrument definitions and referenced audio along with the music.

```sh
orchestron_cli --json performances export-tree "$PROJECT_ID" --output 'Evening.orch.zip'
orchestron_cli --json performances import-tree 'Evening.orch.zip' --folder ''
```
