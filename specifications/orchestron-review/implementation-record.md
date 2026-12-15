# Orchestron review implementation

Review baseline `12fc6bd2`, 15 December 2026. IDs retain the review's priority order.
All **32 actions** are implemented on `codex/orchestron-review-32`, with the original 12 high, 16 medium and four lower priority items below. See [development checks](../../DEVELOPMENT.md) for the repeatable commands. The [Patch Creator matrix](../../integrations/skills/orchestron-patch-creator/references/capabilities.md) and [Performance Creator matrix](../../integrations/skills/orchestron-performance-creator/references/capabilities.md) distinguish direct commands, structured inputs, preservation and workflows that still use the app.

## Final verification

The comparison uses the review baseline and the final production sources at `7c71ccfa`. Percentages are rounded from covered counts, so the last decimal can differ from a truncated tool display.

| Suite | Passing cases | Statements or lines, baseline → final | Branches, baseline → final |
| --- | ---: | ---: | ---: |
| Backend, Python sequencer | 4,306 | 90.93% → 91.88% | 82.41% → 83.65% |
| Frontend, Vitest | 2,077 | 76.27% → 82.11% | 70.69% → 73.95% |
| Patch Creator | 32 | 75.67% → 88.34% | 64.21% → 75.42% |
| Performance Creator | 635 | 78.05% → 86.65% | 66.58% → 75.00% |

- `make check` passed with Cython, including all eight package and draft-lock checks. `make check-fast`, both creator contract suites, frontend strict usage checks, `make docs-check` and workflow lint passed. The API test adapter still emits a Starlette deprecation warning for its use of httpx.
- The same 4,306 cases passed with Cython. Each run covered 114 modules in 177 isolated invocations. MIDI, markers, status and preparation fingerprints agreed. The native wheel passed forced Python, Cython, Rust worker and stale-binary checks outside the checkout.
- Python coverage measures statements. Frontend coverage measures lines across all source files. All 390 executable frontend files ran, up from 359 of 379. Coverage of branch outcomes on changed lines was 333/394 for the backend, 969/1,156 for the frontend and 1,226/1,572 across both creators. Uncovered decisions remain, especially in `App.tsx` and arranger history.
- The CLI trace observed all 18 Patch Creator and 143 Performance Creator command paths. The counts include rejections after parsing. The extracted plugin test exercises both clients against two disposable HTTP libraries. The package includes byte-identical copies of 177 skill files. The packaged release is 0.2.0.
- Chromium exercised real startup, recovery, concurrent saves, retry, import, upload and the Markov worker. The browser and extracted-plugin gates use mock realtime audio. The MIDI gate exercised five Rust tests plus a Rust client on a live Python socket. The manual and link checks covered both English manuals.
- The Docker frontend and complete Linux app builds passed. A container with networking isolated and temporary SQLite served the browser, compiled without library writes, passed Csound syntax validation and preserved the winning edit after a stale PUT. Hosted CI, physical MIDI devices and subjective listening were outside these local checks.
- The original scan found 57 repeated TypeScript blocks. No pairs met the same 80-token, seven-line threshold after refactoring. Of 19 remaining Python matches, 17 are synchronized standalone sources. Two are common field declarations in distinct request models and error envelopes. The scan also retains the externally callable Csound `inputMessage` binding.

The notes after the checklist give individual regression cases and local synthetic measurements. Counts there describe each checkpoint. Timing and allocation figures depend on workload and hardware.

## Priority 1

- [x] **I1 · Browser saves** — Protect another writer’s changes. Send the loaded revision. A stale save returns 409 and preserves both drafts.
- [x] **I2 · Browser saves** — Flush current recovery on explicit Save. Reload must restore the confirmed music or show a distinct recovery-pending warning.
- [x] **S1 · Patch Creator** — Reject native graphs at the generator boundary. Reject the wrong input format before writing. Support a lossless native graph path.
- [x] **S2 · Performance Creator** — Make ordinary imports atomic and folder-aware. Resolve IDs, folder and conflicts up front. Commit one staged plan. Roll back all writes on error.
- [x] **S3 · Performance Creator** — Protect the existing edit session. Refuse replacement unless explicitly requested. Keep the old draft recoverable.
- [x] **S7 · Performance Creator** — Transfer types and Undo dependencies. Move active and historical definitions together and remap every binding in a fresh library.
- [x] **S4 · Both skills** — Compile the proposed graph before committing. Compile without library writes, keep templates separate and preserve the original on failure.
- [x] **I3 · Browser saves** — Accept a successful write before refreshing the list. Install the returned ID and revision immediately. Retrying must preserve one record.
- [x] **I4 · Live editing** — Enforce generation checks on coordinated updates. Reject stale generations before preparation and at application. Leave winning music and CCs intact.
- [x] **I5 · Live editing** — Limit session identity to actual dependencies. Ignore unrelated changes and reconcile pending edits when an in-use patch changes.
- [x] **I8 · Host MIDI** — Repair the helper handshake and message formats. Test a real Rust inventory and note batch through the Python socket, then bound the queue and unify clocks.
- [x] **T1 · Test coverage** — Gate the fixes on cross-component regression tests. Run real browser saves, Rust-to-Python messages, CLI writes and PCM continuity checks against fixtures.

## Priority 2

- [x] **S9 · Performance Creator** — Handle last-lane removal and runtime ownership. Explicitly clear or reject the update. Offer safe cleanup for CLI-owned sessions.
- [x] **I6 · Validation** — Validate controller values during performance preflight. Reuse the compiler’s definition and range checks. Identify the exact owner and node.
- [x] **I9 · Browser loads** — Check whether a load is still current before writes. Make stale loads side-effect-free. Plan hydration and recheck identity before commit.
- [x] **I7 · Audio** — Handle 32-bit PCM counter rollover. Use wrap-safe ring indexing. Verify every sample and event across the boundary at multiple rates.
- [x] **R1 · Audio** — Send controller deltas on the render response path. Publish touched nodes with revisions and gap recovery. Keep full snapshots for resynchronization.
- [x] **R2 · Recovery** — Debounce the expensive snapshot build. Build once per burst. Preserve explicit flushes and the newest edit after failures.
- [x] **R3 · Backend** — Reuse distinct patches within a request. Resolve each ID once. Keep per-instance routes, samples and controls separate.
- [x] **R4 · Backend** — Avoid full graph reconstruction on catalog reads. Serve derived metadata and invalidate just the changed definitions.
- [x] **R5 · Backend and CLI** — Avoid redundant body and archive buffers. Retain early byte limits, use a single counted stream or spool, and stream CLI transfers.
- [x] **S5 · Both skills** — Align local validation and runtime conversion. Check supplied fields, IDs, ports, types and modes. Assert the emitted request and fix the stale variable.
- [x] **S6 · Both skills** — Correct contradictory instructions. Use one current contract table and executable examples checked against each release.
- [x] **S8 · Both skills** — Publish a capability and handoff matrix. Distinguish generation, preservation and GUI handoffs. Prioritize graph editing, rack operations and renders.
- [x] **D3 · Shared logic** — Consolidate repeated editing and timing behavior. Extract common transformations behind parity tests. Keep clock ownership and device-specific behavior separate.
- [x] **D2 · Test coverage** — Move tests to active production paths. Transfer unique assertions to live entry points before moving fixtures or retiring adapters.
- [x] **T3 · Test coverage** — Run the relevant suites on pull requests. Add path-aware checks and the same isolated Csound runner locally and in CI.
- [x] **T2 · Test coverage** — Cover editor and recovery failure branches. Exercise history-only asset recovery, canceled imports, scoped edits, disconnects and render failures.

## Priority 3

- [x] **D1 · Maintenance** — Remove verified private leftovers in small groups. Start with private wrappers and duplicated graph helpers. Recheck builds, public bindings and tests.
- [x] **R6 · Format handling** — Derive required versions in one history pass. Compute feature needs once and test versions required only by Undo history.
- [x] **R7 · Browser rendering** — Keep a stable visual animation loop. Scope the loop to playback and visibility. Update timing data without restarting for position alone.
- [x] **D4 · Shared logic** — Synchronize standalone skill copies. Generate shared pure code or enforce parity fixtures, retaining independent plugin operation.

## Implementation and regression notes

### Persistence, validation and playback

- **D1** — Removed 20 backend, 29 frontend and one CLI definition after checking references, including bindings and entry points. Retired the test-only virtual MIDI sink and exercised the real fallback and scheduled batch paths. Kept the app store independently cacheable. The focused backend suite covers MIDI, sequencing and formula contracts.

- **I1, I2, I3, R2** — The editor retains its own revision across recovery and checkpoints. A stale or unversioned draft can be cloned. Both Save paths adopt returned IDs immediately. Explicit recovery includes deferred edits and warns on failure. The store tests cover stale recovery, controller bursts, concurrent edits, list failures, pending writes, playback and retry.

- **I9** — Loading checks the request, workspace and engine before restoration. The API resolves missing active and historical IDs in one transaction against the expected revision. Regression tests cover out-of-order loads, workspace and engine changes, mismatched names, invalid second definitions, stale revisions and idempotence.

- **R6, D4** — One traversal collects active and historical format needs. The same 19 Undo fixtures run in Python, TypeScript and the standalone CLI. The transposition validator, timing migration, formula grammar and version module have canonical sources and a byte-for-byte synchronization check in `tools/sync_skill_contracts.py`.

- **I4** — The public revision advances on applied music. Both clients retain their own acknowledged generation. Coordinated changes compare it before preparation and at application, including arpeggiator races and compensating updates. API and store tests preserve both sides of the 120/137 BPM conflict.

- **S3, S9** — Locked begin, explicit replacement with recovery, server checks and runtime ownership cover corrupt drafts, parallel commands, failed writes and quota cleanup. The CLI and real API tests check empty note, controller and arpeggiator pushes before mixer changes. Arpeggiator inputs avoid targets and duplicates. All 454 Performance Creator tests passed.

- **I5** — The running engine tracks rack dependencies in stable order. Catalog changes elsewhere keep sends, incoming CCs and session reuse live. A changed dependency requests an explicit restart, with edits seeded into the new engine and no replay of stale revisions. Checked both renderer choices, delayed responses and workspace replacement in 372 focused tests with a clean TypeScript check.

- **I7, R7** — Power-of-two PCM capacity preserves a six-second minimum and uses 4 MiB at 48 kHz. The real worker and worklet transfer distinct stereo samples, transport and events across wrap at 44.1, 48 and 96 kHz. The visual clock retains one frame request through 60 position updates and suspends while hidden. The 93 focused tests, TypeScript and targeted lint passed.

- **I6, R3** — Validation and creation share one request-scoped resolver. SQL assertions cover 1, 4 and 16 instances, explicit and legacy routing and a second definition. One shared patch now needs one SELECT per operation. Controller preflight identifies the instance and node without blocking repairable saves. The 121 focused backend tests and all 461 Performance Creator tests passed. Both session conversion paths now preserve separate DX7 and control assignments.

- **R4** — Patch lists use a revision index and fetch changed documents in the same database snapshot. Cached projections expire with the application’s opcode profile. The browser merges the saved document locally. The original 128 × 64-node workload went from 128 graph decodes to zero on warm reads, with a 0.39 ms median service call over seven repetitions here. Tests cover a separate writer, template conversion, metadata, deletion and addition. All 17 backend cases passed with native permissions and 351 store tests passed.

- **S4** — Browser and both CLIs compile drafts through a bounded endpoint without allocating a patch or a session. Revision-checked updates preserve the winning document. Tests cover a 128-character name, engine settings, no SQL writes or temporary runtimes, header-only formulas, valid formula set/clear, template bypass and a writer racing compilation. Passed 90 focused skill tests, 62 frontend tests, 3 API cases, TypeScript and Ruff.

- **S1** — Split generator, native import, targeted edit and full replacement paths. Preview tokens cover the target ID, revision and proposed content. Added merge semantics for formula maps and preserved native stereo groups, control flow, layout, types, asset references and stable IDs. The 35 focused skill tests and 56 subtests cover rejected inputs, concurrent edits, rack overrides, a schema-2 branch and a Continuous template with GEN audio.

- **S5** — Generator sockets come from the catalog through `tools/sync_skill_contracts.py`. Validation rejects malformed values, duplicate keys, port conflicts and incompatible wiring. Repeated source layers have deterministic IDs. Online validation compiles an unsaved graph. Structured and legacy controller settings share a validator, and request-model tests check Curve, Step and Gate output. The legacy assignment path uses the same DX7 expansion as the routed path. Both skill suites passed with 503 tests and 94 subtests.

- **S2 / S7** — Ordinary CLI imports stage a streamed upload, resolve names, folders, IDs and revisions, then submit a single transaction. Missing bindings, repeated targets and ambiguous overwrites fail before any writes. Save and native transfers include instrument types, original and playback assets, and both material and instrument deletion history. CSD requests exclude editing history. Reuse and overwrite decisions carry the revision shown to the user. Tests cover separate libraries, Undo and Redo, skipped definitions, ambiguous folders, stale edits, rollback after writing an asset, a lost reply and a failed local save. Both skill suites passed with 515 tests and 94 subtests, alongside 57 focused backend tests, browser model tests and TypeScript checks.

- **R5** — Persisted JSON limits apply before parsing and return one owned byte string. Peak traced middleware allocation for 1, 8 and 32 MiB bodies was 1.06×, 1.06× and 1.12×. The original 32 MiB case reached 2.12×. The two CLIs stream archive transfers with bounded buffers, file-backed JSON encoding, SHA-256 checksums, CRC verification and atomic no-replace publication. Covered overflow, cancellation, disconnect, incomplete transfers, corrupt ZIPs, publication races and a portable native patch with a managed WAV.

- **I8** — Rust now uses the WebSocket upgrade request, protocol 1 registration and inventory acknowledgements, stable native selectors, validated note/CC bytes, and one clock. A bounded callback queue counts losses, drops stale batches and triggers a source-specific release. Five Rust unit tests, a Rust-to-Uvicorn socket test with a simulated hot-plug, and Python MIDI and session tests passed. The regression checks active notes, sustain, contention and unrelated sources. No physical device was used.

- **R1** — Deliver one value-map copy per touched owner per MIDI block, coalesce observer deltas by node, track per-connection event loss, and retrieve a new baseline on reconnect, gaps and failed refreshes. Compilation and GET supply full snapshots. The browser indexes active assignments, keeps later MIDI over stale replies, and skips routing and serialization for value-only changes. In a local synthetic 16 × 64 rack the same one-node change sent 110 bytes vs 36,629 at baseline. With two observers and 400 measured iterations, median delivery through enqueue was 4.1 vs 23.3 µs, and serializing both messages took 9 vs 1,012 µs using the same observer bus. These measurements exclude synthesis, sockets and the audio device. 46 focused backend and 410 frontend tests passed, including both renderer paths and observer overflow.

### Shared code and integrated workflows

- **D2** — Checked all 21 test-only candidates. Retired 20 (including the earlier test MIDI sink) and the downstream wrappers that became unreachable. Tests now use the active CSD archive writer, streamed asset paths, PCM copier/resampler, backend frame projection, real sampler fixture through import and rack selection, embedded export controls, window gestures, scoped arranger Save and Undo, and mixer routing with fan-in and formulas. Kept the Csound `inputMessage` compatibility binding used in native per-voice probes. Focused checks passed across backend, Performance Creator, TypeScript, ESLint, Ruff and Vitest.

- **D3, backend** — One musical boundary implementation owns pad switching, gate releases and loop remapping. Shared event delivery keeps renderer and scheduled delays separate. The export service now uses the offline clock's step and finish methods, with immutable controller positions for original curves. Render vs offline parity, the wall-clock adapter, queues, owned releases and timing were checked in 197 tests plus 59 focused CSD cases. GEN validation, MIDI discovery and orchestra generation share decimal coercion, including rejection of overflowing decimals. 29 focused compiler/GEN checks passed.

- **D3, editor and transport** — Shared copy-on-write note and drum edits, track normalization and playback overlays preserve hidden cells, queue acknowledgments and edited versus sounding pads. Pattern panels share drag, selection and playhead handling. GEN and SoundFont references share a parser with tested legacy size rules. All 2,000 frontend tests, lint, TypeScript and Vite passed. The full backend run caught two deterministic timing suites still asking to manually step a wall clock. They now use the offline clock, with separate real-thread ratchet and strum checks. All 117 focused timing cases passed.

- **S8, verified audio** — Performance Creator can render a draft or submit, inspect, continue, cancel and download an isolated job. The WAV path checks the sample format, size and frame count before publishing. The render tests cover 44.1 and 48 kHz, floating-point PCM, integer normalization, credential isolation, failures and both CSD modes. The CLI caught a stale worker status that allowed a second peak decision. The server now acknowledges each choice once. Five CLI and 17 backend cases passed.

- **S8, instrument creation** — A catalog-backed native preflight and an isolated draft audition accept generator specs, native definitions or saved instruments as appropriate. Patch Creator can attach managed media receipts, edit an FM6 voice and import DX7 SysEx. Standalone clients share audio routing, render and transfer helpers. Native FM6 and DX7 fixtures exposed optional cable IDs, now preserved by the API. Real float WAVs were verified for five input paths including a named stereo processor and an inlet-free Continuous generator. A managed WAV and a SoundFont header fixture survived archive transfer to an empty library. These tests do not evaluate listening quality.

- **T3, repeatable local gates** — Locked coverage.py and matching Vitest/V8 versions, a child-process-aware collector and Make targets for the full isolated backend, both skills, portable contract checks and a fast subset. The compact gate passed 80 tests plus 38 subtests and lint. The first clean skills run exposed a subprocess relying on an inherited source path. Its explicit environment passed with the complete suites and the seven plugin package checks.

- **T2, disconnect recovery** — An instrumented API run stopped returning during sample upload after the source and decoded playback had been written. A deterministic cancellation probe confirmed that the polling watcher could start another receive after cancellation. It now waits for the post-body ASGI disconnect and exits on a shared completion signal. Both disconnect and completion paths release temporary storage. Eight API cases passed including historical native sample transfer.

- **S8, rack and engine** — Added stopped-engine replacement, channel and order edits, DX7 cartridge management, synthesis settings and insert assignment, reordering and bypass. The server reports normalized engine settings for validation and live comparisons. Custom cabling is preserved. Restorable rack edits capture devices, routes, sample assets, sends, layout, controllers and MIDI, including material histories and prior/next free channels. Removal refuses unhandled users and backups protect legacy edits and replacement. The 512 Performance Creator tests exercised independent libraries, an Undo-only sampler, conflicts on reused channels, nested user-defined stereo groups and Master. Names and colours use the existing device and definition fields.

- **S8, live devices** — Temporary launch/release by saved pattern ID or legacy pad, independent device transport and sparse Mute/Solo updates use the live command endpoints. Optional configuration revisions guard application at the render boundary. Composer Stop respects attached keyboards, manual CC sources and auditions. All five source types launched a tenth pattern without rewriting authored music. Nine focused API checks and 21 client tests passed.

- **S8, runtime settings** — Compare the current draft against acknowledged local settings and the live snapshot. Only changed controller fields, CC assignments and mixer fields are submitted with revisions. Conflicting edits are rejected before writes. An explicit `--sync-settings` reasserts authored settings after inspection. Unchanged music skips preparation. A real two-writer API test preserved competing balance and control changes, rejected the same-field conflict, and advanced the generation once for a coordinated CC edit.

- **S8, Markov** — Import or export preset banks for either arrangement format. Generate deterministic, unplaced Sequencer, Score and Drummer patterns with the browser solver under Node.js 24. The real CLI tests cover retained hidden data, exact Score durations, preview, conflicts, invalid banks, missing runtimes and Undo/Redo. The sync check compares the packaged solver, writer, tick units and preset validator to their application sources.

- **T1, I1–I5** — `make browser-test` builds the full frontend with the fixture substitution, opens Chromium against a fresh API and checks stored IDs, revision conflicts, Clone with a failed refresh, delayed responses, recovery failure and retry, playback reload, named import cancellation and compiled instrument updates. The shared Save path now guards clones as well. It keeps edited IDs in the correct tab and preserves new drafts during delayed responses. `make host-midi-test` drives Rust through the Python sockets. Deterministic worklet, worker, CLI and service regressions run alongside these integration checks.

- **T2, service boundaries** — Simultaneous observer and audio disconnects used to stop the same engine twice. The lifecycle lock now protects a second running check. Tests cover reconnect, heartbeat ownership and expiry, all transport commands, replaced host clocks, catalog deletion, cancellation and client loss after a peak decision, encoder timeout, disk errors and rejection of invalid audio metadata.

- **T2, D3, editors** — Chromium exercises startup, recovery, imports and the actual Markov worker. Vitest covers all other executable modules, including stereo rename preview, drag cancellation, sample restoration after transfer, linked/local playback, library conflicts and Song Materials. Shared pad controls retain device-specific timing and payloads. An invalid removal index leaves the first pad intact. Tested the same loops and local clock changes before and after extraction. The frontend run passed 2,044 tests with 79.97% line and 73.12% branch coverage. Song Materials went from 19.03% to 61.57% branch coverage (165/268).

- **T2, render worker cleanup** — The instrumented macOS run exposed a permission race in a process-group probe after cancellation. Reap an exited leader during retries and still require evidence of group exit. Deterministic tests also cover a lingering child and a persistent permission failure. The focused render and API selection passed 100 tests.

- **S6, S8** — Both standalone guides ship the same controller, routing and format contracts, a command index generated from the installed parser, and separate matrices for direct commands, structured input, preservation and GUI handoffs. Release tests exercise the published generator, score and song examples, check command paths, flags and links, and round-trip rendered audio through the spectrogram tools. An extracted 0.2.0 plugin ran both CLIs and its bundled Markov solver outside the checkout. All 31 Patch Creator, 567 Performance Creator and 7 packaging tests passed. The isolated skill coverage run exercised 9,555 of 11,415 statements and 3,864 of 5,372 branches.

- **T3, pull requests** — The application workflow selects Python, frontend, creator, browser, Rust bridge and Windows draft-lock jobs by changed paths. Shared application changes run all six. The native playback matrix remains independent. Each measured suite uploads coverage and reports branch outcomes on edited lines. The aggregate Application checks job can be selected in branch protection. Local verification passed actionlint, seven CI tests, the fast and documentation gates, and the focused cross-client checks (231 Python and 156 frontend cases). Hosted runs and repository settings are outside this checkout.

### Additional regression findings

- **I1, I9, checkpoint follow-up** — A new regression reproduced a false conflict when deleting the working copy's base checkpoint. The API returns the two working revisions under the same database lock. Both clients advance only from the exact previous revision. Selecting a checkpoint now reads the target before any restoration and guards the transaction with that revision. A later writer, a superseded request or an engine start leaves the winning state intact. The 65 frontend, 7 API/service and 15 CLI project and transfer cases passed.

- **D1, D3, T2, pad follow-up** — The repeated scan found one channel helper newly without callers and a redundant test import. Reused the channel helper, removed the import and checked strict TypeScript usage. Melodic, drum and controller edits now preserve other pads by reference. The regression cases caught out-of-range pad operations affecting edge pads and a three-beat drum clear resetting the grid from 18 to 16 steps. The same hierarchy checks and raw GEN argument formatting serve all applicable modes. Lint, 2,057 frontend tests and the production build passed.

- **D3, D4, timing and grouping** — Status computes the audible transport position once and serializes all local clocks with the same timing function. The API test distinguishes a global eight-step transport from simultaneous triplet and six-step device grids. The skill mirror check now includes visible clip window membership and v8/v9 grouping rules. All 122 focused backend and 37 focused skill cases passed.

- **D3, T2, file editors** — GEN, SoundFont and `adsyn` uploads now share cancellation, draft ownership and retry handling. Replacing a selection, clearing it, switching nodes or unmounting prevents late writes. The first failed replacement keeps the previous file. The browser test holds a real upload, checks Save, reloads the selection and verifies a catalog icon. All 40 focused tests and strict TypeScript checks passed.

- **S2, S7, T2, revisioned imports** — Direct API tests reproduced two incomplete strict plans that could commit. A reused instrument needs its revision and a strict rack cannot fall back to an unrelated local ID. Stale active, historical or project revisions leave both catalogs untouched. A successful import embeds destination types and removes foreign version parents. The focused API suite passed 11 cases and the creator passed 12 transfer cases.

- **S2, S7, T2, browser choices** — For bundles without definitions, the browser now pins the matched revisions of both active and Undo-only instruments. It prefers exact IDs and accepts only unique name matches for reuse. A localized warning blocks ambiguous overwrites. The 126 focused tests and Chromium scenario verify that a renamed copy preserves both originals.

- **R5, D3, T2, import costs** — A staged commit of 64 definitions with 128 nodes each called the definition validator 192 times. It now calls it 64 times, including when just one patch is selected. Peak traced allocations during the full commit fell from 23.9 MB to 18.3 MB on this host. Asset discovery reads layouts and the transaction reuses validated graphs. The 120-case backend selection covered ZIP, versions, storage and imports. A separate migration test confirms that a retired Master cannot be imported through a second definition key.

- **R4, D3, T2, asset collection** — Startup and quota retries use one protected scan of the JSON columns. They retain filename sets instead of reconstructing two libraries. With 128 patches of 128 nodes each and 128 performances of 300 events each, peak traced allocations fell from 31,157,828 to 134,545 bytes. All 53 focused tests passed, including exact startup and quota reference sets, concurrent writes, historical assets and material pins.

- **D1, D3, T2, keyboard** — The final repeated frontend block handled black and white key input separately. A single renderer now owns focus, pointer cancellation and note release. Theory and color computation runs for the 96 displayed keys when theory changes. Both key colors share ownership and release tests. All 55 keyboard, store and panel cases passed.

- **I4, T2, S8** — CLI Play, Seek and audition start reject music changed since attachment. Play rechecks on the server, with a compensating stop only for its own engine start. The CLI can audition a freshly inspected implicit rack and legacy score scale data survives normalization. All 32 focused tests passed including real catalog reads, ambiguity, copy, note/CC delivery, panic, session cleanup, stale writes and transport races.

- **S9, T2** — Starting and stopping a CLI audition alongside song playback now transfers responsibility for stopping the engine. Previously one order cut off playback and the other left a running engine. All four ownership/order cases and separate explicit sessions passed, including an older draft.

- **R3, T2, S8** — Verified actual CLI commands against the API for per-instance controller edits, sample assignment and pruning, stereo sends, repeated effect setup and Master. Two assignments of a source now fetch its graph once. All 12 focused tests passed.

- **T2, S5, D3** — Tested file-based arranger operations from the parser through the committed draft. Fitting an empty song now uses the same minimum as the browser. Sections, structure and migration share the clip extent calculation. Invalid batch envelopes and mismatched occurrence lanes fail before mutation. The 62 focused tests include score adaptation retries, legacy migration and recovery, scoped transposition, cross-lane groups and independent automation duration.

- **D3, T2** — Score velocity, timing and strumming use one pass over events with shared precedence and cursor rules. Handoffs and automation copies share ID traversal with separate sets of references. Passed 279 focused tests and two checks for per-copy drum rows, placement paths, payload IDs and untouched external bindings. A separate trace of the two CLI entry points observed dispatch of all 18 Patch Creator and 143 Performance Creator commands. This count includes domain rejections after argument parsing.

- **T1, T3, S1, S2, S7** — `make skill-acceptance` now runs the extracted wrapper scripts with isolated Python imports against two disposable HTTP servers. The 53-command song workflow passed. The additional checks release the owned runtime, verify MIDI and SCORE archives, dry-run and import the native ZIP into an empty library, compare arrangement and history, replay Undo/Redo, and verify the cross-client graph edit. Audio is mocked in this gate.

- **I3, I9, T1, T2** — Four failing App tests showed a late instrument upload could still commit after changing tabs, editing or unmounting, and a delayed success could open over a newer draft. Import ownership now covers preview, conflict decisions, refresh and opening the result. A failed list refresh after a successful write offers a list-only retry. Chromium verified one import, the later description and one GET on retry. All 2,077 Vitest cases passed, with at least one executed line in each of 390 files containing executable lines. The entry point is exercised through React Strict Mode. The editor and sequencer workspace render separately in the real browser.

- **S3, S8, T3** — A second offline CLI process cannot replace or back up a locked draft. A distinct draft remains usable. Releasing the lock allows explicit replacement and exact recovery. Tested in a fresh locked Python 3.13 environment on macOS. Performance Creator changes select the same check on a Windows runner. The Windows job awaits hosted CI.

- **S4, S5, S6, T2, D3, D4** — A score with channel 17 previously played on channel 16. A fractional pad or velocity was truncated and the string `"false"` enabled a track. Both creators now reject duplicate input fields through the same portable JSON/YAML reader. Newly entered out-of-range values and ambiguous loop references leave the draft unchanged. Legacy library normalization remains separate. The command and structured forms produced identical API requests for groups, super-groups and the newly documented 32-beat pause. The focused run passed 242 cases and 45 subtests, including seven Patch Creator HTTP failures that prevented library writes.
